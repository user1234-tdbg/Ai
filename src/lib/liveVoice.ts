import { consumeSSE } from './sse.ts';
import { speakFullText, stopSpeaking } from './ttsPlayer.ts';

export type LiveVoiceStatus =
  | 'connecting'
  | 'listening'
  | 'speaking'
  | 'muted'
  | 'error'
  | 'closed';

export interface LiveTranscriptTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface LiveVoiceOptions {
  voiceName: string;
  language: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  customInstructions?: string;
  prewarmedStream?: MediaStream | null;
  onStatus: (status: LiveVoiceStatus, errorMessage?: string) => void;
  onInputTranscript: (text: string) => void;
  onOutputTranscript: (text: string) => void;
  onTurnComplete: () => void;
  onInterrupted: () => void;
  onLevels: (inputLevel: number, outputLevel: number) => void;
}

const TARGET_INPUT_RATE = 16000;
const MODEL_OUTPUT_RATE = 24000;

function downsampleTo16k(input: Float32Array, sourceRate: number): Int16Array {
  if (sourceRate === TARGET_INPUT_RATE) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const s = Math.max(-1, Math.min(1, input[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }

  const ratio = sourceRate / TARGET_INPUT_RATE;
  const newLength = Math.max(1, Math.round(input.length / ratio));
  const out = new Int16Array(newLength);

  for (let i = 0; i < newLength; i++) {
    const start = i * ratio;
    const end = Math.min(input.length, (i + 1) * ratio);
    let sum = 0;
    let count = 0;
    for (let j = Math.floor(start); j < Math.ceil(end) && j < input.length; j++) {
      sum += input[j];
      count++;
    }
    const sample = count > 0 ? sum / count : 0;
    const clamped = Math.max(-1, Math.min(1, sample));
    out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }
  return out;
}

function int16ToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const int16 = new Int16Array(bytes.buffer, 0, Math.floor(bytes.byteLength / 2));
  const float32 = new Float32Array(int16.length);
  for (let i = 0; i < int16.length; i++) {
    float32[i] = int16[i] / 32768;
  }
  return float32;
}

function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i] * samples[i];
  }
  const rms = Math.sqrt(sum / samples.length);
  return Math.min(1, rms * 3.8);
}

export class LiveVoiceController {
  private opts: LiveVoiceOptions;
  private ws: WebSocket | null = null;
  private inputCtx: AudioContext | null = null;
  private outputCtx: AudioContext | null = null;
  private mediaStream: MediaStream | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private processorNode: ScriptProcessorNode | null = null;
  private activeSources = new Set<AudioBufferSourceNode>();
  private nextStartTime = 0;
  private muted = false;
  private stopped = false;
  private isSpeaking = false;
  private lastInputLevel = 0;
  private lastOutputLevel = 0;
  private decayTimer: number | null = null;

  constructor(opts: LiveVoiceOptions) {
    this.opts = opts;
  }

  private wsReady = false;
  private micReady = false;
  private ownsMediaStream = false;
  private retryCount = 0;
  private retryTimer: number | null = null;
  private hadReady = false;
  private fallbackActive = false;
  private recognition: any = null;
  private fallbackBusy = false;
  private fallbackAbort: AbortController | null = null;
  private fallbackHistory: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  private fallbackRestartTimer: number | null = null;
  private fallbackMicAnalyser: { ctx: AudioContext; source: MediaStreamAudioSourceNode; proc: ScriptProcessorNode } | null = null;

  public async connect(): Promise<void> {
    this.stopped = false;
    this.wsReady = false;
    this.micReady = false;
    this.hadReady = false;
    this.retryCount = 0;
    this.fallbackActive = false;
    this.fallbackBusy = false;
    this.fallbackHistory = [...this.opts.history.slice(-20)];
    this.opts.onStatus('connecting');

    // Start AudioContext & mic capture in parallel with WebSocket (no waterfall wait).
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    this.inputCtx = new AudioCtx();
    try {
      this.outputCtx = new AudioCtx({ sampleRate: MODEL_OUTPUT_RATE });
    } catch {
      this.outputCtx = new AudioCtx();
    }
    void this.inputCtx.resume().catch(() => {});
    void this.outputCtx.resume().catch(() => {});

    this.decayTimer = window.setInterval(() => {
      if (this.fallbackActive && this.isSpeaking) {
        this.lastOutputLevel = 0.35 + Math.random() * 0.38;
      } else {
        this.lastOutputLevel *= 0.8;
      }
      this.lastInputLevel *= 0.8;
      this.opts.onLevels(this.lastInputLevel, this.lastOutputLevel);
    }, 40);

    // Serverless hosts (e.g. *.vercel.app) do not support persistent WebSockets:
    // jump straight into hands-free HTTP voice mode with 0ms connection lag.
    const isVercelHost =
      typeof window !== 'undefined' && /\.vercel\.app$/i.test(window.location.hostname);
    if (!isVercelHost) {
      this.openSocket();
    }

    const micPromise = (async () => {
      const prewarmed = this.opts.prewarmedStream;
      const hasLivePrewarmed =
        Boolean(prewarmed) &&
        prewarmed!.getAudioTracks().some((t) => t.readyState === 'live');

      if (hasLivePrewarmed && prewarmed) {
        this.mediaStream = prewarmed;
        this.ownsMediaStream = false;
        this.micReady = true;
        if (this.wsReady) {
          this.startMicStreaming();
          this.opts.onStatus(this.muted ? 'muted' : 'listening');
        }
        return true;
      }

      if (!navigator.mediaDevices?.getUserMedia) {
        this.opts.onStatus(
          'error',
          'Microphone non pris en charge par ce navigateur.'
        );
        return false;
      }
      try {
        this.mediaStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            channelCount: 1,
          },
        });
        this.ownsMediaStream = true;
        if (this.stopped) {
          this.cleanup();
          return false;
        }
        this.micReady = true;
        if (this.wsReady) {
          this.startMicStreaming();
          this.opts.onStatus(this.muted ? 'muted' : 'listening');
        }
        return true;
      } catch (err: any) {
        if (!this.stopped) {
          const msg =
            err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError'
              ? 'Accès au micro bloqué. Cliquez sur l’icône de cadenas/réglages dans la barre d’adresse (ou Paramètres Android → Applications → TDBG AI → Micro) puis choisissez « Autoriser ».'
              : 'Microphone inaccessible sur cet appareil.';
          this.opts.onStatus('error', msg);
        }
        return false;
      }
    })();

    const micOk = await micPromise;
    if (micOk && !this.stopped && isVercelHost) {
      this.startHttpVoiceFallback();
    }
  }

  private isSpeechRecognitionSupported(): boolean {
    return (
      typeof window !== 'undefined' &&
      Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition)
    );
  }

  private startHttpVoiceFallback(): void {
    if (this.stopped || this.fallbackActive) return;
    this.fallbackActive = true;

    // Close unused WebSocket cleanly if any
    if (this.ws) {
      try {
        this.ws.onopen = null;
        this.ws.onmessage = null;
        this.ws.onerror = null;
        this.ws.onclose = null;
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }

    if (!this.isSpeechRecognitionSupported()) {
      this.opts.onStatus(
        'error',
        'La reconnaissance vocale n’est pas prise en charge par ce navigateur. Essayez Chrome, Edge ou Safari.'
      );
      return;
    }

    // Monitor mic level gently so the voice sphere reacts while the user speaks
    if (this.inputCtx && this.mediaStream && !this.fallbackMicAnalyser) {
      try {
        const source = this.inputCtx.createMediaStreamSource(this.mediaStream);
        const proc = this.inputCtx.createScriptProcessor(2048, 1, 1);
        const silent = this.inputCtx.createGain();
        silent.gain.value = 0;
        proc.onaudioprocess = (e) => {
          if (this.stopped || this.muted || this.isSpeaking) return;
          const level = computeRms(e.inputBuffer.getChannelData(0));
          this.lastInputLevel = Math.max(this.lastInputLevel * 0.65, level);
        };
        source.connect(proc);
        proc.connect(silent);
        silent.connect(this.inputCtx.destination);
        this.fallbackMicAnalyser = { ctx: this.inputCtx, source, proc };
      } catch {
        // Non-fatal: orb still animates cleanly during speech output
      }
    }

    this.opts.onStatus(this.muted ? 'muted' : 'listening');
    if (!this.muted) {
      this.beginRecognitionTurn();
    }
  }

  private beginRecognitionTurn(): void {
    if (this.stopped || !this.fallbackActive || this.muted || this.fallbackBusy || this.isSpeaking) {
      return;
    }
    this.stopRecognition();

    const SpeechRec =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) return;

    const rec = new SpeechRec();
    const langCode =
      this.opts.language === 'en'
        ? 'en-US'
        : this.opts.language === 'es'
        ? 'es-ES'
        : 'fr-FR';
    rec.lang = langCode;
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;

    let finalTranscript = '';
    let sentThisTurn = false;
    let lastShownLength = 0;

    rec.onresult = (event: any) => {
      if (this.stopped || !this.fallbackActive) return;
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const piece = res?.[0]?.transcript || '';
        if (res.isFinal) {
          finalTranscript += piece;
        } else {
          interim += piece;
        }
      }
      const preview = `${finalTranscript}${interim}`.trim();
      if (preview) {
        const delta = preview.slice(lastShownLength);
        if (delta) {
          this.opts.onInputTranscript(delta);
          lastShownLength = preview.length;
        } else if (interim) {
          this.opts.onInputTranscript('');
        }
      }
    };

    rec.onerror = (ev: any) => {
      if (this.stopped || !this.fallbackActive) return;
      const errCode = ev?.error;
      if (errCode === 'not-allowed' || errCode === 'service-not-allowed') {
        this.opts.onStatus(
          'error',
          'Accès au micro bloqué. Autorisez le microphone dans les réglages du navigateur.'
        );
        return;
      }
      // Benign silence / aborted errors -> loop listening seamlessly
      if (!this.muted && !this.fallbackBusy && !this.isSpeaking) {
        this.scheduleNextRecognitionTurn(300);
      }
    };

    rec.onend = () => {
      if (this.recognition === rec) this.recognition = null;
      if (this.stopped || !this.fallbackActive || this.muted) return;
      const spoken = finalTranscript.trim();
      if (spoken && !sentThisTurn) {
        sentThisTurn = true;
        void this.sendHttpVoiceTurn(spoken);
      } else if (!this.fallbackBusy && !this.isSpeaking) {
        this.scheduleNextRecognitionTurn(220);
      }
    };

    this.recognition = rec;
    try {
      rec.start();
    } catch {
      this.scheduleNextRecognitionTurn(400);
    }
  }

  private scheduleNextRecognitionTurn(delayMs: number): void {
    if (this.fallbackRestartTimer !== null) {
      window.clearTimeout(this.fallbackRestartTimer);
    }
    this.fallbackRestartTimer = window.setTimeout(() => {
      this.fallbackRestartTimer = null;
      this.beginRecognitionTurn();
    }, delayMs);
  }

  private stopRecognition(): void {
    if (this.fallbackRestartTimer !== null) {
      window.clearTimeout(this.fallbackRestartTimer);
      this.fallbackRestartTimer = null;
    }
    if (this.recognition) {
      try {
        this.recognition.onresult = null;
        this.recognition.onerror = null;
        this.recognition.onend = null;
        this.recognition.abort();
      } catch {
        // ignore
      }
      this.recognition = null;
    }
  }

  private async sendHttpVoiceTurn(spokenText: string): Promise<void> {
    if (this.stopped || !this.fallbackActive) return;
    this.fallbackBusy = true;
    this.fallbackHistory.push({ role: 'user', content: spokenText });
    this.fallbackHistory = this.fallbackHistory.slice(-24);

    const controller = new AbortController();
    this.fallbackAbort = controller;

    const voiceStyleNote =
      'Mode conversation vocale en direct : réponds brièvement, naturellement et à l’oral (sans Markdown, sans listes à puces ni formules brutes). Ne te présente jamais spontanément.';
    const combinedInstructions = [this.opts.customInstructions || '', voiceStyleNote]
      .filter(Boolean)
      .join('\n');

    let reply = '';
    try {
      const resp = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          modelId: 'auto',
          thinkingLevel: 'minimal',
          style: 'concise',
          useWebSearch: false,
          autoFallback: true,
          language: this.opts.language,
          customInstructions: combinedInstructions,
          messages: this.fallbackHistory,
          attachments: [],
        }),
      });
      if (!resp.ok) {
        const e = await resp.json().catch(() => ({}));
        throw new Error(e.error || `Erreur vocale (${resp.status})`);
      }
      await consumeSSE(resp, (event, data) => {
        if (this.stopped || !this.fallbackActive) return;
        if (event === 'delta' && data.text) {
          reply += data.text;
          this.opts.onOutputTranscript(data.text);
        } else if (event === 'error') {
          throw new Error(data.error || 'Erreur pendant la réponse vocale.');
        }
      });

      const cleanReply = reply.trim();
      if (!cleanReply || this.stopped || !this.fallbackActive) {
        this.fallbackBusy = false;
        if (!this.stopped && !this.muted) this.scheduleNextRecognitionTurn(250);
        return;
      }

      this.fallbackHistory.push({ role: 'assistant', content: cleanReply });
      this.fallbackBusy = false;
      this.isSpeaking = true;
      this.opts.onStatus('speaking');

      const started = speakFullText(cleanReply, this.opts.language, {
        onEnd: () => {
          this.opts.onTurnComplete();
          this.isSpeaking = false;
          this.lastOutputLevel = 0;
          if (!this.stopped && this.fallbackActive) {
            this.opts.onStatus(this.muted ? 'muted' : 'listening');
            if (!this.muted) {
              this.scheduleNextRecognitionTurn(250);
            }
          }
        },
        onError: () => {
          this.opts.onTurnComplete();
          this.isSpeaking = false;
          this.lastOutputLevel = 0;
          if (!this.stopped && this.fallbackActive) {
            this.opts.onStatus(this.muted ? 'muted' : 'listening');
            if (!this.muted) {
              this.scheduleNextRecognitionTurn(350);
            }
          }
        },
      });
      if (!started) {
        this.opts.onTurnComplete();
        this.isSpeaking = false;
        if (!this.stopped && !this.muted) {
          this.opts.onStatus('listening');
          this.scheduleNextRecognitionTurn(250);
        }
      }
    } catch (err) {
      this.fallbackBusy = false;
      this.isSpeaking = false;
      if ((err as Error)?.name === 'AbortError' || this.stopped) return;
      this.opts.onStatus(
        'error',
        err instanceof Error ? err.message : 'Erreur de connexion vocale.'
      );
    } finally {
      if (this.fallbackAbort === controller) {
        this.fallbackAbort = null;
      }
    }
  }

  private scheduleReconnect(reason?: string): void {
    if (this.stopped || this.fallbackActive) return;
    if (!this.hadReady && this.retryCount >= 1) {
      // WebSocket endpoint unreachable (e.g. serverless deployment) -> switch seamlessly to HTTP voice mode
      this.startHttpVoiceFallback();
      return;
    }
    if (this.retryCount < 1) {
      this.retryCount += 1;
      this.wsReady = false;
      this.opts.onStatus('connecting');
      if (this.retryTimer !== null) window.clearTimeout(this.retryTimer);
      this.retryTimer = window.setTimeout(() => {
        this.retryTimer = null;
        if (!this.stopped && !this.fallbackActive) this.openSocket();
      }, 300);
      return;
    }
    this.opts.onStatus('error', reason || 'Connexion vocale interrompue. Appuyez sur Réessayer.');
  }

  private openSocket(): void {
    if (this.stopped) return;
    if (this.ws) {
      try {
        this.ws.onopen = null;
        this.ws.onmessage = null;
        this.ws.onerror = null;
        this.ws.onclose = null;
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }

    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const wsUrl = `${proto}://${window.location.host}/api/live`;
    const ws = new WebSocket(wsUrl);
    this.ws = ws;
    let failedThisSocket = false;

    ws.onopen = () => {
      if (this.stopped || this.ws !== ws) {
        ws.close();
        return;
      }
      ws.send(
        JSON.stringify({
          type: 'setup',
          voiceName: this.opts.voiceName,
          language: this.opts.language,
          history: this.opts.history.slice(-20),
          customInstructions: this.opts.customInstructions || '',
        })
      );
    };

    ws.onmessage = (event) => {
      if (this.stopped || this.ws !== ws) return;
      let msg: any;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }

      if (msg.type === 'ready') {
        this.wsReady = true;
        this.hadReady = true;
        this.retryCount = 0;
        if (this.micReady) {
          this.startMicStreaming();
          this.opts.onStatus(this.muted ? 'muted' : 'listening');
        }
      } else if (msg.type === 'audio' && typeof msg.data === 'string') {
        this.playChunk(msg.data);
      } else if (msg.type === 'inputTranscript' && typeof msg.text === 'string') {
        this.opts.onInputTranscript(msg.text);
      } else if (msg.type === 'outputTranscript' && typeof msg.text === 'string') {
        this.opts.onOutputTranscript(msg.text);
      } else if (msg.type === 'interrupted') {
        this.stopPlayback();
        this.opts.onInterrupted();
        this.opts.onStatus(this.muted ? 'muted' : 'listening');
      } else if (msg.type === 'turnComplete') {
        this.opts.onTurnComplete();
        if (this.activeSources.size === 0) {
          this.isSpeaking = false;
          this.opts.onStatus(this.muted ? 'muted' : 'listening');
        }
      } else if (msg.type === 'error') {
        failedThisSocket = true;
        if (!this.hadReady && this.retryCount < 2) {
          this.scheduleReconnect(msg.message);
        } else {
          this.opts.onStatus('error', msg.message || 'Erreur de connexion vocale.');
        }
      } else if (msg.type === 'closed') {
        if (!this.stopped) {
          if (!this.hadReady && this.retryCount < 2) {
            this.scheduleReconnect();
          } else {
            this.opts.onStatus('closed');
          }
        }
      }
    };

    ws.onerror = () => {
      if (this.stopped || this.ws !== ws) return;
      failedThisSocket = true;
      this.scheduleReconnect('Connexion vocale interrompue.');
    };

    ws.onclose = () => {
      if (this.stopped || this.ws !== ws) return;
      if (!failedThisSocket && !this.hadReady) {
        this.scheduleReconnect('Connexion vocale interrompue.');
        return;
      }
      if (!failedThisSocket) {
        this.cleanup();
      }
    };
  }

  private startMicStreaming(): void {
    if (!this.inputCtx || !this.mediaStream || this.sourceNode) return;
    const source = this.inputCtx.createMediaStreamSource(this.mediaStream);
    // 2048 frames gives low latency (~42ms at 48kHz) while remaining rock-solid on mobile.
    const processor = this.inputCtx.createScriptProcessor(2048, 1, 1);

    // Connect through a muted gain node so mic audio never echoes locally into speakers.
    const silentGain = this.inputCtx.createGain();
    silentGain.gain.value = 0;

    processor.onaudioprocess = (e) => {
      if (this.stopped || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      if (this.muted) {
        this.lastInputLevel = 0;
        return;
      }
      const channel = e.inputBuffer.getChannelData(0);
      const level = computeRms(channel);
      this.lastInputLevel = Math.max(this.lastInputLevel * 0.65, level);

      const pcm16 = downsampleTo16k(channel, this.inputCtx!.sampleRate);
      const base64 = int16ToBase64(pcm16);
      this.ws.send(JSON.stringify({ type: 'audio', data: base64 }));
    };

    source.connect(processor);
    processor.connect(silentGain);
    silentGain.connect(this.inputCtx.destination);

    this.sourceNode = source;
    this.processorNode = processor;
  }

  private playChunk(base64: string): void {
    if (!this.outputCtx) return;
    if (this.outputCtx.state === 'suspended') {
      void this.outputCtx.resume();
    }

    const float32 = base64ToFloat32(base64);
    if (float32.length === 0) return;

    const level = computeRms(float32);
    this.lastOutputLevel = Math.max(this.lastOutputLevel * 0.55, level);

    const buffer = this.outputCtx.createBuffer(1, float32.length, MODEL_OUTPUT_RATE);
    buffer.copyToChannel(float32 as Float32Array<ArrayBuffer>, 0);

    const source = this.outputCtx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.outputCtx.destination);

    const now = this.outputCtx.currentTime;
    const startAt = Math.max(this.nextStartTime, now + 0.025);
    this.nextStartTime = startAt + buffer.duration;

    this.activeSources.add(source);
    if (!this.isSpeaking) {
      this.isSpeaking = true;
      this.opts.onStatus('speaking');
    }

    source.onended = () => {
      this.activeSources.delete(source);
      if (this.activeSources.size === 0 && !this.stopped) {
        this.isSpeaking = false;
        this.lastOutputLevel = 0;
        this.opts.onStatus(this.muted ? 'muted' : 'listening');
      }
    };

    source.start(startAt);
  }

  private stopPlayback(): void {
    for (const src of this.activeSources) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // Ignore already stopped nodes
      }
    }
    this.activeSources.clear();
    this.isSpeaking = false;
    this.lastOutputLevel = 0;
    if (this.outputCtx) {
      this.nextStartTime = this.outputCtx.currentTime;
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.mediaStream) {
      for (const track of this.mediaStream.getAudioTracks()) {
        track.enabled = !muted;
      }
    }
    if (this.fallbackActive) {
      if (muted) {
        this.stopRecognition();
        this.fallbackAbort?.abort();
        stopSpeaking();
        this.isSpeaking = false;
        this.fallbackBusy = false;
        this.opts.onStatus('muted');
      } else {
        this.opts.onStatus('listening');
        this.beginRecognitionTurn();
      }
      return;
    }
    if (!this.isSpeaking) {
      this.opts.onStatus(muted ? 'muted' : 'listening');
    }
  }

  public disconnect(): void {
    if (this.stopped) return;
    this.stopped = true;
    try {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'stop' }));
      }
    } catch {
      // Ignore
    }
    this.cleanup();
  }

  private cleanup(): void {
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.decayTimer !== null) {
      window.clearInterval(this.decayTimer);
      this.decayTimer = null;
    }
    this.stopRecognition();
    this.fallbackAbort?.abort();
    this.fallbackAbort = null;
    if (this.fallbackActive) {
      stopSpeaking();
    }
    if (this.fallbackMicAnalyser) {
      try {
        this.fallbackMicAnalyser.proc.disconnect();
        this.fallbackMicAnalyser.source.disconnect();
      } catch {
        // Ignore
      }
      this.fallbackMicAnalyser = null;
    }
    this.fallbackActive = false;
    this.fallbackBusy = false;
    this.stopPlayback();

    try {
      this.processorNode?.disconnect();
    } catch {
      // Ignore
    }
    this.processorNode = null;

    try {
      this.sourceNode?.disconnect();
    } catch {
      // Ignore
    }
    this.sourceNode = null;

    if (this.mediaStream) {
      if (this.ownsMediaStream) {
        for (const track of this.mediaStream.getTracks()) {
          track.stop();
        }
      }
      this.mediaStream = null;
      this.ownsMediaStream = false;
    }

    if (this.ws) {
      try {
        this.ws.onopen = null;
        this.ws.onmessage = null;
        this.ws.onerror = null;
        this.ws.onclose = null;
        this.ws.close();
      } catch {
        // Ignore
      }
      this.ws = null;
    }

    if (this.inputCtx) {
      void this.inputCtx.close().catch(() => {});
      this.inputCtx = null;
    }
    if (this.outputCtx) {
      void this.outputCtx.close().catch(() => {});
      this.outputCtx = null;
    }
  }
}
