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
  sources?: LiveSearchSource[];
}

export interface LiveSearchSource {
  url: string;
  title?: string;
}

export interface LiveVoiceOptions {
  voiceName: string;
  language: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  customInstructions?: string;
  enableWebSearch?: boolean;
  prewarmedStream?: MediaStream | null;
  onStatus: (status: LiveVoiceStatus, errorMessage?: string) => void;
  onInputTranscript: (text: string) => void;
  onOutputTranscript: (text: string) => void;
  onSearching?: (query: string) => void;
  onSources?: (sources: LiveSearchSource[]) => void;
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
  private transport: 'proxy' | 'direct' = 'proxy';
  private triedDirectFallback = false;
  private disableSearchToolFallback = false;
  private setupWatchdog: number | null = null;

  public async connect(): Promise<void> {
    this.stopped = false;
    this.wsReady = false;
    this.micReady = false;
    this.hadReady = false;
    this.retryCount = 0;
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
      this.lastOutputLevel *= 0.8;
      this.lastInputLevel *= 0.8;
      this.opts.onLevels(this.lastInputLevel, this.lastOutputLevel);
    }, 40);

    const isVercelHost = /\.vercel\.app$/i.test(window.location.hostname);
    this.transport = isVercelHost ? 'direct' : 'proxy';
    this.triedDirectFallback = isVercelHost;

    if (this.transport === 'direct') {
      void this.openDirectTokenSocket();
    } else {
      this.openSocket();
    }

    const micPromise = (async () => {
      const prewarmed = this.opts.prewarmedStream;
      const hasLivePrewarmed =
        Boolean(prewarmed) &&
        prewarmed!.getAudioTracks().some((t) => t.readyState === 'live');

      if (hasLivePrewarmed && prewarmed) {
        this.mediaStream = prewarmed;
        for (const track of this.mediaStream.getAudioTracks()) {
          track.enabled = !this.muted;
        }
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
        for (const track of this.mediaStream.getAudioTracks()) {
          track.enabled = !this.muted;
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

    await micPromise;
  }

  private scheduleReconnect(reason?: string): void {
    if (this.stopped) return;
    if (this.transport === 'proxy' && !this.hadReady && !this.triedDirectFallback) {
      this.triedDirectFallback = true;
      this.transport = 'direct';
      this.wsReady = false;
      this.opts.onStatus('connecting');
      void this.openDirectTokenSocket();
      return;
    }
    if (this.retryCount < 2) {
      this.retryCount += 1;
      this.wsReady = false;
      this.opts.onStatus('connecting');
      if (this.retryTimer !== null) window.clearTimeout(this.retryTimer);
      this.retryTimer = window.setTimeout(() => {
        this.retryTimer = null;
        if (this.stopped) return;
        if (this.transport === 'direct') {
          void this.openDirectTokenSocket();
        } else {
          this.openSocket();
        }
      }, 350 * this.retryCount);
      return;
    }
    this.opts.onStatus('error', reason || 'Connexion vocale interrompue. Appuyez sur Réessayer.');
  }

  private resetSocket(): void {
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
  }

  private async decodeWsPayload(data: unknown): Promise<string | null> {
    if (typeof data === 'string') return data;
    if (data instanceof Blob) {
      try {
        return await data.text();
      } catch {
        return null;
      }
    }
    if (data instanceof ArrayBuffer) {
      try {
        return new TextDecoder().decode(data);
      } catch {
        return null;
      }
    }
    return null;
  }

  private async openDirectTokenSocket(): Promise<void> {
    if (this.stopped) return;
    this.resetSocket();

    let tokenData: {
      token?: string;
      model?: string;
      voiceName?: string;
      systemInstruction?: string;
      apiVersion?: string;
      webSearchEnabled?: boolean;
      searchTool?: Record<string, unknown> | null;
      error?: string;
    };

    try {
      const resp = await fetch('/api/live/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          voiceName: this.opts.voiceName,
          language: this.opts.language,
          history: this.opts.history.slice(-24),
          customInstructions: this.opts.customInstructions || '',
          enableWebSearch:
            this.opts.enableWebSearch !== false && !this.disableSearchToolFallback,
        }),
      });
      tokenData = await resp.json().catch(() => ({}));
      if (!resp.ok || !tokenData?.token) {
        throw new Error(tokenData?.error || 'Impossible d’ouvrir la session vocale.');
      }
    } catch (err: any) {
      if (this.stopped) return;
      this.scheduleReconnect(err?.message || 'Service vocal temporairement indisponible.');
      return;
    }

    if (this.stopped) return;

    const apiVersion = tokenData.apiVersion === 'v1beta' ? 'v1beta' : 'v1alpha';
    const modelName = tokenData.model;
    if (!modelName) {
      this.scheduleReconnect('Service vocal temporairement indisponible.');
      return;
    }
    const normalizedModel = modelName.startsWith('models/') ? modelName : `models/${modelName}`;
    const wsUrl = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.${apiVersion}.GenerativeService.BidiGenerateContentConstrained?access_token=${encodeURIComponent(tokenData.token)}`;

    const ws = new WebSocket(wsUrl);
    this.ws = ws;
    let failedThisSocket = false;

    ws.onopen = () => {
      if (this.stopped || this.ws !== ws) {
        ws.close();
        return;
      }
      const setupPayload: Record<string, any> = {
        setup: {
          model: normalizedModel,
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: tokenData.voiceName || this.opts.voiceName || 'Charon' },
              },
            },
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          ...(tokenData.webSearchEnabled && tokenData.searchTool
            ? { tools: [{ functionDeclarations: [tokenData.searchTool] }] }
            : {}),
          ...(tokenData.systemInstruction
            ? {
                systemInstruction: {
                  parts: [{ text: tokenData.systemInstruction }],
                },
              }
            : {}),
        },
      };
      ws.send(JSON.stringify(setupPayload));
      if (this.setupWatchdog !== null) window.clearTimeout(this.setupWatchdog);
      this.setupWatchdog = window.setTimeout(() => {
        this.setupWatchdog = null;
        if (this.stopped || this.ws !== ws || this.wsReady) return;
        // If session with search tool hangs during handshake, retry cleanly audio-only
        if (!this.disableSearchToolFallback && this.opts.enableWebSearch !== false) {
          this.disableSearchToolFallback = true;
          void this.openDirectTokenSocket();
        } else {
          this.scheduleReconnect('Délai de connexion vocale dépassé.');
        }
      }, 5500);
    };

    ws.onmessage = async (event) => {
      if (this.stopped || this.ws !== ws) return;
      const text = await this.decodeWsPayload(event.data);
      if (!text || this.stopped || this.ws !== ws) return;
      let msg: any;
      try {
        msg = JSON.parse(text);
      } catch {
        return;
      }

      if (msg.setupComplete && !this.wsReady) {
        if (this.setupWatchdog !== null) {
          window.clearTimeout(this.setupWatchdog);
          this.setupWatchdog = null;
        }
        this.wsReady = true;
        this.hadReady = true;
        this.retryCount = 0;
        if (this.micReady) {
          this.startMicStreaming();
          this.opts.onStatus(this.muted ? 'muted' : 'listening');
        }
        return;
      }

      const content = msg.serverContent;
      if (content?.inputTranscription?.text) {
        this.opts.onInputTranscript(content.inputTranscription.text);
      }
      if (content?.outputTranscription?.text) {
        this.opts.onOutputTranscript(content.outputTranscription.text);
      }
      for (const part of content?.modelTurn?.parts ?? []) {
        if (part?.inlineData?.data && typeof part.inlineData.data === 'string') {
          this.playChunk(part.inlineData.data);
        }
      }
      if (msg.toolCall?.functionCalls?.length) {
        for (const call of msg.toolCall.functionCalls) {
          if (call.name === 'search_web') {
            const query = typeof call.args?.query === 'string' ? call.args.query.trim() : '';
            this.opts.onSearching?.(query);
            const searchAbort = new AbortController();
            const searchTimer = window.setTimeout(() => searchAbort.abort(), 4500);
            void fetch('/api/live/search', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ query, language: this.opts.language }),
              signal: searchAbort.signal,
            })
              .then(async (r) => {
                window.clearTimeout(searchTimer);
                const data = await r.json().catch(() => ({}));
                if (this.stopped || this.ws !== ws || ws.readyState !== WebSocket.OPEN) return;
                const answer = typeof data.answer === 'string' && data.answer
                  ? data.answer
                  : 'Aucun résultat récent trouvé.';
                if (Array.isArray(data.sources) && data.sources.length > 0) {
                  this.opts.onSources?.(data.sources);
                }
                ws.send(
                  JSON.stringify({
                    toolResponse: {
                      functionResponses: [
                        {
                          id: call.id,
                          name: call.name,
                          response: { result: answer },
                        },
                      ],
                    },
                  })
                );
              })
              .catch(() => {
                window.clearTimeout(searchTimer);
                if (this.stopped || this.ws !== ws || ws.readyState !== WebSocket.OPEN) return;
                ws.send(
                  JSON.stringify({
                    toolResponse: {
                      functionResponses: [
                        {
                          id: call.id,
                          name: call.name,
                          response: { result: 'Aucun résultat immédiat, réponds brièvement selon tes connaissances.' },
                        },
                      ],
                    },
                  })
                );
              });
          }
        }
      }
      if (content?.interrupted) {
        this.stopPlayback();
        this.opts.onInterrupted();
        this.opts.onStatus(this.muted ? 'muted' : 'listening');
      }
      if (content?.turnComplete) {
        this.opts.onTurnComplete();
        if (this.activeSources.size === 0) {
          this.isSpeaking = false;
          this.opts.onStatus(this.muted ? 'muted' : 'listening');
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
        this.opts.onStatus('closed');
        this.cleanup();
      }
    };
  }

  private openSocket(): void {
    if (this.stopped) return;
    this.resetSocket();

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
          history: this.opts.history.slice(-24),
          customInstructions: this.opts.customInstructions || '',
          enableWebSearch: this.opts.enableWebSearch !== false,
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
      } else if (msg.type === 'searching' && typeof msg.query === 'string') {
        this.opts.onSearching?.(msg.query);
      } else if (msg.type === 'sources' && Array.isArray(msg.sources)) {
        this.opts.onSources?.(msg.sources);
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

      if (!this.inputCtx) return;
      const pcm16 = downsampleTo16k(channel, this.inputCtx.sampleRate);
      const base64 = int16ToBase64(pcm16);
      if (this.transport === 'direct') {
        this.ws.send(
          JSON.stringify({
            realtimeInput: {
              audio: {
                data: base64,
                mimeType: 'audio/pcm;rate=16000',
              },
            },
          })
        );
      } else {
        this.ws.send(JSON.stringify({ type: 'audio', data: base64 }));
      }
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
    if (muted) {
      this.lastInputLevel = 0;
    }
    if (this.mediaStream) {
      for (const track of this.mediaStream.getAudioTracks()) {
        track.enabled = !muted;
      }
    }
    if (!this.isSpeaking) {
      this.opts.onStatus(muted ? 'muted' : 'listening');
    }
  }

  public disconnect(): void {
    if (this.stopped) return;
    this.stopped = true;
    try {
      if (this.transport === 'proxy' && this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'stop' }));
      }
    } catch {
      // Ignore
    }
    this.cleanup();
  }

  private cleanup(): void {
    if (this.setupWatchdog !== null) {
      window.clearTimeout(this.setupWatchdog);
      this.setupWatchdog = null;
    }
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.decayTimer !== null) {
      window.clearInterval(this.decayTimer);
      this.decayTimer = null;
    }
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
