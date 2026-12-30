/**
 * Ultra-fast full-text Text-to-Speech player using Web Speech API.
 * - Pre-warms the speech engine on load and on first user interaction so audio starts instantly.
 * - Strictly prefers fast on-device local voices over remote network voices (saves 1-4s startup lag).
 * - Splits the very first chunk ultra-short (~40 chars) so playback begins in <100ms, then pipelines
 *   upcoming chunks smoothly with zero gaps between sentences.
 */

export interface SpeakCallbacks {
  rate?: number;
  onStart?: () => void;
  onEnd?: () => void;
  onError?: (message: string) => void;
}

let activeToken = 0;
let keepAliveTimer: number | null = null;
let startTimer: number | null = null;
let cachedVoices: SpeechSynthesisVoice[] = [];
const bestVoiceByLang = new Map<string, SpeechSynthesisVoice>();

function selectBestVoice(langCode: string, voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  if (!voices.length) return null;
  const exact = langCode.toLowerCase();
  const prefix = exact.slice(0, 2);

  // Strictly prefer fast on-device local voices over remote network voices (avoids 1-4s lag)
  const isRemoteLikely = (v: SpeechSynthesisVoice) =>
    !v.localService || /\b(google|online|cloud|network|natural)\b/i.test(v.name);

  const exactLocalFast = voices.find((v) => !isRemoteLikely(v) && v.lang.toLowerCase() === exact);
  if (exactLocalFast) return exactLocalFast;

  const prefixLocalFast = voices.find((v) => !isRemoteLikely(v) && v.lang.toLowerCase().startsWith(prefix));
  if (prefixLocalFast) return prefixLocalFast;

  const exactLocalAny = voices.find((v) => v.localService && v.lang.toLowerCase() === exact);
  if (exactLocalAny) return exactLocalAny;

  const prefixLocalAny = voices.find((v) => v.localService && v.lang.toLowerCase().startsWith(prefix));
  if (prefixLocalAny) return prefixLocalAny;

  return (
    voices.find((v) => v.lang.toLowerCase() === exact) ||
    voices.find((v) => v.lang.toLowerCase().startsWith(prefix)) ||
    null
  );
}

function refreshVoicesCache() {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    const list = window.speechSynthesis.getVoices();
    if (list && list.length > 0) {
      cachedVoices = list;
      bestVoiceByLang.clear();
      for (const code of ['fr-FR', 'en-US', 'es-ES']) {
        const picked = selectBestVoice(code, list);
        if (picked) bestVoiceByLang.set(code, picked);
      }
    }
  } catch {
    // Ignore
  }
}

if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  refreshVoicesCache();
  try {
    window.speechSynthesis.addEventListener?.('voiceschanged', refreshVoicesCache);
    window.addEventListener('pointerdown', refreshVoicesCache, { once: true, passive: true });
  } catch {
    // Ignore older browsers
  }
}

function clearTimers() {
  if (keepAliveTimer !== null) {
    window.clearInterval(keepAliveTimer);
    keepAliveTimer = null;
  }
  if (startTimer !== null) {
    window.clearTimeout(startTimer);
    startTimer = null;
  }
}

export function stopSpeaking(): void {
  activeToken += 1;
  clearTimers();
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      if (
        window.speechSynthesis.speaking ||
        window.speechSynthesis.pending ||
        window.speechSynthesis.paused
      ) {
        window.speechSynthesis.cancel();
      }
    } catch {
      // Ignore cancel errors
    }
  }
}

function cleanTextForSpeech(raw: string, lang: string): string {
  const codeLabel =
    lang === 'en'
      ? ' Code block omitted. '
      : lang === 'es'
      ? ' Bloque de código omitido. '
      : ' Bloc de code omis. ';
  const linkLabel = lang === 'en' ? ' link ' : lang === 'es' ? ' enlace ' : ' lien ';

  return (raw || '')
    .replace(/```[\s\S]*?```/g, codeLabel)
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1')
    .replace(/https?:\/\/\S+/g, linkLabel)
    .replace(/\\boxed\{([^}]*)\}/g, '$1')
    .replace(/\\frac\{([^}]*)\}\{([^}]*)\}/g, lang === 'en' ? '$1 over $2' : '$1 sur $2')
    .replace(/\\sqrt\{([^}]*)\}/g, lang === 'en' ? 'square root of $1' : 'racine carrée de $1')
    .replace(/\\mathrm\{([^}]*)\}/g, '$1')
    .replace(/\\vec\{([^}]*)\}/g, '$1')
    .replace(/\^2\b/g, lang === 'en' ? ' squared' : ' au carré')
    .replace(/\^3\b/g, lang === 'en' ? ' cubed' : ' au cube')
    .replace(/\\pm/g, lang === 'en' ? ' plus or minus ' : ' plus ou moins ')
    .replace(/\\times|\\cdot/g, lang === 'en' ? ' times ' : ' fois ')
    .replace(/\\longrightarrow|\\rightarrow/g, lang === 'en' ? ' gives ' : ' donne ')
    .replace(/\\[a-zA-Z]+/g, ' ')
    .replace(/\$\$?/g, ' ')
    .replace(/\|[-:\s]+\|/g, ' ')
    .replace(/\|/g, ', ')
    .replace(/[#*_`~>{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitFirstShortClause(text: string, maxLen: number): [string, string] {
  if (text.length <= maxLen) return [text, ''];
  const slice = text.slice(0, maxLen + 12);
  // Prefer natural break (sentence end, comma, semicolon, colon)
  const punctIdx = slice.search(/[.!?,;:]\s/);
  if (punctIdx >= 10 && punctIdx <= maxLen + 6) {
    return [text.slice(0, punctIdx + 1).trim(), text.slice(punctIdx + 1).trim()];
  }
  const spaceIdx = text.lastIndexOf(' ', maxLen);
  if (spaceIdx >= 12) {
    return [text.slice(0, spaceIdx).trim(), text.slice(spaceIdx + 1).trim()];
  }
  return [text.slice(0, maxLen).trim(), text.slice(maxLen).trim()];
}

function splitIntoChunks(text: string, firstMaxLen = 26, restMaxLen = 165): string[] {
  if (!text) return [];
  const [first, rest] = splitFirstShortClause(text, firstMaxLen);
  const chunks: string[] = [];
  if (first) chunks.push(first);
  if (!rest) return chunks;

  const sentences = rest.match(/[^.!?\n;]+[.!?\n;]*\s*/g) || [rest];
  let current = '';

  for (const part of sentences) {
    const trimmed = part.trim();
    if (!trimmed) continue;

    if ((current + ' ' + trimmed).trim().length <= restMaxLen) {
      current = (current + ' ' + trimmed).trim();
    } else {
      if (current) chunks.push(current);
      if (trimmed.length <= restMaxLen) {
        current = trimmed;
      } else {
        const words = trimmed.split(' ');
        let line = '';
        for (const w of words) {
          if ((line + ' ' + w).trim().length <= restMaxLen) {
            line = (line + ' ' + w).trim();
          } else {
            if (line) chunks.push(line);
            line = w;
          }
        }
        current = line;
      }
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

function getCachedVoice(langCode: string): SpeechSynthesisVoice | null {
  if (cachedVoices.length === 0) refreshVoicesCache();
  return bestVoiceByLang.get(langCode) || selectBestVoice(langCode, cachedVoices);
}

export function speakFullText(
  rawText: string,
  lang: string,
  callbacks: SpeakCallbacks = {}
): boolean {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    callbacks.onError?.('Lecture audio non prise en charge par ce navigateur.');
    return false;
  }

  const synth = window.speechSynthesis;
  const wasBusy = synth.speaking || synth.pending || synth.paused;

  activeToken += 1;
  clearTimers();
  const token = activeToken;

  if (wasBusy) {
    try {
      synth.cancel();
    } catch {
      // Ignore
    }
  }

  const cleaned = cleanTextForSpeech(rawText, lang);
  const chunks = splitIntoChunks(cleaned);
  if (chunks.length === 0) {
    callbacks.onEnd?.();
    return false;
  }

  const targetLang = lang === 'en' ? 'en-US' : lang === 'es' ? 'es-ES' : 'fr-FR';
  const chosenVoice = getCachedVoice(targetLang);

  let started = false;
  let queuedUpTo = 0;
  let finishedCount = 0;

  const markStarted = () => {
    if (activeToken !== token || started) return;
    started = true;
    callbacks.onStart?.();
  };

  // Fallback for Android WebViews that start audio without firing onstart
  startTimer = window.setTimeout(() => {
    if (activeToken === token && synth.speaking) {
      markStarted();
    }
  }, 60);

  // Keep long utterances alive in Chromium
  keepAliveTimer = window.setInterval(() => {
    if (activeToken !== token) {
      clearTimers();
      return;
    }
    try {
      if (synth.speaking && synth.paused) {
        synth.resume();
      }
    } catch {
      // Ignore
    }
  }, 4500);

  const enqueueChunk = (idx: number) => {
    if (activeToken !== token || idx >= chunks.length) return;
    const utterance = new SpeechSynthesisUtterance(chunks[idx]);
    utterance.lang = targetLang;
    const desiredRate = typeof callbacks.rate === 'number' && Number.isFinite(callbacks.rate)
      ? Math.max(0.75, Math.min(1.8, callbacks.rate))
      : 1.04;
    utterance.rate = desiredRate;
    utterance.pitch = 1.0;
    if (chosenVoice) utterance.voice = chosenVoice;

    utterance.onstart = () => {
      if (activeToken !== token) return;
      markStarted();
      // Pipeline next chunk immediately while current chunk is playing for zero inter-sentence pause
      if (queuedUpTo < chunks.length) {
        const nextIdx = queuedUpTo++;
        enqueueChunk(nextIdx);
      }
    };

    utterance.onend = () => {
      if (activeToken !== token) return;
      finishedCount += 1;
      if (finishedCount >= chunks.length) {
        clearTimers();
        callbacks.onEnd?.();
      } else if (queuedUpTo <= finishedCount && queuedUpTo < chunks.length) {
        const nextIdx = queuedUpTo++;
        enqueueChunk(nextIdx);
      }
    };

    utterance.onerror = (ev) => {
      if (activeToken !== token) return;
      if (ev.error === 'canceled' || ev.error === 'interrupted') {
        clearTimers();
        callbacks.onEnd?.();
        return;
      }
      finishedCount += 1;
      if (finishedCount >= chunks.length) {
        clearTimers();
        callbacks.onEnd?.();
      } else if (queuedUpTo <= finishedCount && queuedUpTo < chunks.length) {
        const nextIdx = queuedUpTo++;
        enqueueChunk(nextIdx);
      }
    };

    try {
      synth.speak(utterance);
      if (synth.paused) {
        synth.resume();
      }
    } catch {
      clearTimers();
      callbacks.onError?.('Impossible de démarrer la lecture audio.');
    }
  };

  // Always invoke speak() synchronously inside the user gesture so mobile/desktop browsers start immediately
  queuedUpTo = 1;
  enqueueChunk(0);

  return true;
}
