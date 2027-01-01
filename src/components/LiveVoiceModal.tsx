import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Captions,
  Check,
  Globe,
  Mic,
  MicOff,
  RotateCcw,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { TdbgAlphaVoiceAvatar } from './TdbgAlphaVoiceAvatar.tsx';
import {
  LiveVoiceController,
  type LiveSearchSource,
  type LiveTranscriptTurn,
  type LiveVoiceStatus,
} from '../lib/liveVoice.ts';

const VOICE_OPTIONS = [
  { id: 'Charon', label: 'Charon', desc: 'Grave & posée' },
  { id: 'Zephyr', label: 'Zephyr', desc: 'Naturelle & chaleureuse' },
  { id: 'Kore', label: 'Kore', desc: 'Claire & posée' },
  { id: 'Puck', label: 'Puck', desc: 'Dynamique & vive' },
  { id: 'Aoede', label: 'Aoede', desc: 'Douce & fluide' },
  { id: 'Fenrir', label: 'Fenrir', desc: 'Assurée & expressive' },
];

interface LiveVoiceModalProps {
  open: boolean;
  onClose: (transcript: LiveTranscriptTurn[]) => void;
  onSaveTurns?: (transcript: LiveTranscriptTurn[]) => void;
  language: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  customInstructions?: string;
  defaultVoice?: string;
  defaultCaptions?: boolean;
  enableWebSearch?: boolean;
  prewarmedStream?: MediaStream | null;
}

export function LiveVoiceModal({
  open,
  onClose,
  onSaveTurns,
  language,
  history,
  customInstructions,
  defaultVoice = 'Charon',
  defaultCaptions = false,
  enableWebSearch = true,
  prewarmedStream,
}: LiveVoiceModalProps) {
  const [status, setStatus] = useState<LiveVoiceStatus>('connecting');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [voiceName, setVoiceName] = useState(defaultVoice);
  const [voiceMenuOpen, setVoiceMenuOpen] = useState(false);
  const [showCaptions, setShowCaptions] = useState(defaultCaptions);
  const [captionText, setCaptionText] = useState('');
  const [captionRole, setCaptionRole] = useState<'user' | 'assistant'>('assistant');
  const [searchingQuery, setSearchingQuery] = useState<string | null>(null);
  const [liveSources, setLiveSources] = useState<LiveSearchSource[]>([]);

  const controllerRef = useRef<LiveVoiceController | null>(null);
  const levelsRef = useRef({ input: 0, output: 0, smooth: 0 });
  const turnsRef = useRef<LiveTranscriptTurn[]>([]);
  const pendingUserRef = useRef('');
  const pendingAssistantRef = useRef('');
  const pendingSourcesRef = useRef<LiveSearchSource[]>([]);
  const onSaveTurnsRef = useRef(onSaveTurns);
  const closedManuallyRef = useRef(false);
  const mutedRef = useRef(false);

  onSaveTurnsRef.current = onSaveTurns;
  mutedRef.current = muted;

  const emitTurns = useCallback(() => {
    if (turnsRef.current.length > 0) {
      onSaveTurnsRef.current?.([...turnsRef.current]);
    }
  }, []);

  const flushPending = useCallback(
    (role?: 'user' | 'assistant', shouldEmit = true) => {
      let changed = false;
      if ((!role || role === 'user') && pendingUserRef.current.trim()) {
        turnsRef.current.push({ role: 'user', text: pendingUserRef.current.trim() });
        pendingUserRef.current = '';
        changed = true;
      }
      if ((!role || role === 'assistant') && pendingAssistantRef.current.trim()) {
        const sources =
          pendingSourcesRef.current.length > 0 ? [...pendingSourcesRef.current] : undefined;
        turnsRef.current.push({
          role: 'assistant',
          text: pendingAssistantRef.current.trim(),
          sources,
        });
        pendingAssistantRef.current = '';
        pendingSourcesRef.current = [];
        changed = true;
      }
      if (changed && shouldEmit) {
        emitTurns();
      }
    },
    [emitTurns]
  );

  const startSession = useCallback(
    (selectedVoice: string, streamOverride?: MediaStream | null, keepMuted = false) => {
      controllerRef.current?.disconnect();
      levelsRef.current = { input: 0, output: 0, smooth: 0 };
      setErrorMsg(null);
      setStatus('connecting');
      setCaptionText('');
      pendingUserRef.current = '';
      pendingAssistantRef.current = '';
      pendingSourcesRef.current = [];

      const controller = new LiveVoiceController({
        voiceName: selectedVoice,
        language,
        history,
        customInstructions,
        enableWebSearch,
        prewarmedStream: streamOverride,
        onStatus: (nextStatus, err) => {
          setStatus(nextStatus);
          if (err) setErrorMsg(err);
        },
        onInputTranscript: (chunk) => {
          if (pendingAssistantRef.current.trim()) {
            flushPending('assistant');
          }
          pendingUserRef.current += chunk;
          setCaptionRole('user');
          setCaptionText(pendingUserRef.current.trim().slice(-220));
        },
        onOutputTranscript: (chunk) => {
          if (pendingUserRef.current.trim()) {
            flushPending('user');
          }
          setSearchingQuery(null);
          pendingAssistantRef.current += chunk;
          setCaptionRole('assistant');
          setCaptionText(pendingAssistantRef.current.trim().slice(-260));
        },
        onSearching: (q) => {
          setSearchingQuery(q || 'actualité en direct');
        },
        onSources: (sources) => {
          const limited = sources.slice(0, 4);
          pendingSourcesRef.current = limited;
          setLiveSources(limited);
        },
        onInterrupted: () => {
          setSearchingQuery(null);
          flushPending('assistant');
        },
        onTurnComplete: () => {
          setSearchingQuery(null);
          flushPending();
        },
        onLevels: (inputLvl, outputLvl) => {
          levelsRef.current.input = inputLvl;
          levelsRef.current.output = outputLvl;
        },
      });

      if (keepMuted && mutedRef.current) {
        controller.setMuted(true);
      }
      controllerRef.current = controller;
      void controller.connect();
    },
    [customInstructions, enableWebSearch, flushPending, history, language]
  );

  // Start / stop session with modal open state
  useEffect(() => {
    if (!open) return;
    turnsRef.current = [];
    pendingUserRef.current = '';
    pendingAssistantRef.current = '';
    pendingSourcesRef.current = [];
    closedManuallyRef.current = false;
    mutedRef.current = false;
    levelsRef.current = { input: 0, output: 0, smooth: 0 };
    setMuted(false);
    setErrorMsg(null);
    setCaptionText('');
    setVoiceMenuOpen(false);
    setSearchingQuery(null);
    setLiveSources([]);
    setVoiceName(defaultVoice);
    setShowCaptions(defaultCaptions);

    const handlePageHide = () => {
      flushPending(undefined, true);
    };
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handlePageHide);

    // Defer socket creation by one micro-tick so React StrictMode double-mount cancels before opening a throwaway WS
    const bootTimer = window.setTimeout(() => {
      startSession(defaultVoice, prewarmedStream);
    }, 30);

    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handlePageHide);
      window.clearTimeout(bootTimer);
      if (!closedManuallyRef.current) {
        flushPending(undefined, true);
      }
      controllerRef.current?.disconnect();
      controllerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const handleClose = () => {
    closedManuallyRef.current = true;
    flushPending(undefined, false);
    controllerRef.current?.disconnect();
    controllerRef.current = null;
    const saved = [...turnsRef.current];
    turnsRef.current = [];
    onClose(saved);
  };

  const handleToggleMute = () => {
    const next = !muted;
    mutedRef.current = next;
    setMuted(next);
    controllerRef.current?.setMuted(next);
  };

  const handleSelectVoice = (nextVoice: string) => {
    setVoiceName(nextVoice);
    setVoiceMenuOpen(false);
    flushPending();
    startSession(nextVoice, prewarmedStream, true);
  };

  const statusText =
    status === 'connecting'
      ? 'Connexion en cours…'
      : status === 'speaking'
      ? 'TDBG Alpha parle — interrompez à tout moment'
      : status === 'muted'
      ? 'Microphone coupé'
      : status === 'error'
      ? errorMsg || 'Erreur de connexion'
      : status === 'closed'
      ? 'Session terminée'
      : 'Je vous écoute…';

  const isLiveConnection = status === 'speaking' || status === 'listening';

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-[#FAFAFA] text-[#0D0D0D] dark:bg-[#191A1C] dark:text-[#ECECEC]"
      role="dialog"
      aria-modal="true"
      aria-label="Mode vocal en temps réel avec TDBG Alpha"
    >
      {/* Minimal top bar */}
      <div className="flex h-16 shrink-0 items-center justify-between px-5 md:px-7">
        <div className="flex items-center gap-2.5">
          {isLiveConnection && (
            <span
              className={`h-2 w-2 rounded-full ${
                status === 'speaking' ? 'bg-[#38BDF8]' : 'bg-[#10A37F]'
              }`}
              aria-hidden="true"
            />
          )}
          <span className="whitespace-nowrap shrink-0 text-[15px] font-semibold tracking-tight">
            TDBG Alpha
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowCaptions((v) => !v)}
            title={showCaptions ? 'Masquer les sous-titres' : 'Afficher les sous-titres'}
            aria-label="Sous-titres"
            className={`inline-flex h-10 w-10 items-center justify-center rounded-full transition-colors ${
              showCaptions
                ? 'bg-black/8 text-[#0D0D0D] dark:bg-white/14 dark:text-white'
                : 'text-[#8E8E8E] hover:bg-black/5 dark:hover:bg-white/10'
            }`}
          >
            <Captions className="h-5 w-5" />
          </button>

          <div className="relative">
            <button
              type="button"
              onClick={() => setVoiceMenuOpen((v) => !v)}
              title="Choisir la voix"
              aria-label="Choisir la voix"
              className="inline-flex h-10 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium text-[#5D5D5D] transition-colors hover:bg-black/5 hover:text-[#0D0D0D] dark:text-[#B4B4B4] dark:hover:bg-white/10 dark:hover:text-white"
            >
              <SlidersHorizontal className="h-4 w-4" />
              <span className="hidden sm:inline">{voiceName}</span>
            </button>

            {voiceMenuOpen && (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setVoiceMenuOpen(false)} />
                <div className="absolute right-0 top-full z-20 mt-2 w-56 rounded-2xl border border-black/10 bg-white p-1.5 shadow-2xl dark:border-white/10 dark:bg-[#2F2F2F]">
                  <p className="px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#8E8E8E]">
                    Voix TDBG AI
                  </p>
                  {VOICE_OPTIONS.map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => handleSelectVoice(v.id)}
                      className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left transition-colors hover:bg-black/5 dark:hover:bg-white/10"
                    >
                      <div>
                        <p className="text-[14px] font-medium">{v.label}</p>
                        <p className="text-[11px] text-[#8E8E8E]">{v.desc}</p>
                      </div>
                      {voiceName === v.id && (
                        <Check className="h-4 w-4 shrink-0 text-[#0D0D0D] dark:text-[#ECECEC]" />
                      )}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Centerpiece: Large real-time animated TDBG Alpha Avatar */}
      <div className="flex flex-1 flex-col items-center justify-center px-6">
        <TdbgAlphaVoiceAvatar status={status} levelsRef={levelsRef} />

        {/* Clean unboxed status typography */}
        <p
          className={`mt-6 text-center text-[15px] font-medium tracking-[-0.01em] ${
            status === 'error' ? 'max-w-md text-red-500' : 'text-[#4B5563] dark:text-[#C4C7CC]'
          }`}
        >
          {statusText}
        </p>

        {/* Live web search indicator */}
        {searchingQuery && status !== 'error' && (
          <div className="mt-3 inline-flex items-center gap-2 text-xs font-medium text-[#10A37F]">
            <Globe className="h-3.5 w-3.5 animate-spin" />
            <span className="max-w-[260px] truncate">Recherche en direct : {searchingQuery}</span>
          </div>
        )}

        {/* Live captions */}
        {showCaptions && captionText && status !== 'error' && (
          <div className="mt-4 max-w-xl rounded-2xl border border-black/8 bg-white/80 px-5 py-3 text-center text-[15px] leading-relaxed text-[#0D0D0D] backdrop-blur-sm dark:border-white/10 dark:bg-white/6 dark:text-[#ECECEC]">
            <span className="mr-2 text-[12px] font-semibold text-[#6B7280] dark:text-[#9CA3AF]">
              {captionRole === 'user' ? 'Vous' : 'TDBG Alpha'}
            </span>
            {captionText}
          </div>
        )}

        {/* Live web sources */}
        {liveSources.length > 0 && status !== 'error' && (
          <div className="mt-3 flex max-w-xl flex-wrap items-center justify-center gap-1.5">
            {liveSources.map((s) => (
              <a
                key={s.url}
                href={s.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex max-w-[200px] items-center gap-1 rounded-full border border-black/10 bg-black/4 px-2.5 py-1 text-[11px] text-[#5D5D5D] transition-colors hover:bg-black/8 dark:border-white/10 dark:bg-white/6 dark:text-[#B4B4B4] dark:hover:bg-white/12"
              >
                <Globe className="h-3 w-3 shrink-0" />
                <span className="truncate">{s.title || s.url.replace(/^https?:\/\//, '')}</span>
              </a>
            ))}
          </div>
        )}

        {status === 'error' && (
          <button
            type="button"
            onClick={() => startSession(voiceName)}
            className="mt-5 inline-flex items-center gap-2 rounded-full bg-[#0D0D0D] px-5 py-2.5 text-sm font-medium text-white transition-opacity hover:opacity-90 dark:bg-white dark:text-[#0D0D0D]"
          >
            <RotateCcw className="h-4 w-4" />
            Réessayer
          </button>
        )}
      </div>

      {/* Bottom ChatGPT-style circular controls */}
      <div className="flex shrink-0 flex-col items-center gap-4 pb-10 pt-4">
        <div className="flex items-center gap-6">
          <button
            type="button"
            onClick={handleToggleMute}
            aria-label={muted ? 'Réactiver le micro' : 'Couper le micro'}
            title={muted ? 'Réactiver le micro' : 'Couper le micro'}
            className={`flex h-16 w-16 touch-manipulation items-center justify-center rounded-full transition-all active:scale-95 ${
              muted
                ? 'bg-[#EF4444]/15 text-[#EF4444] hover:bg-[#EF4444]/25'
                : 'bg-black/6 text-[#0D0D0D] hover:bg-black/10 dark:bg-[#2C2D30] dark:text-white dark:hover:bg-[#3A3B3F]'
            }`}
          >
            {muted ? <MicOff className="h-6 w-6" /> : <Mic className="h-6 w-6" />}
          </button>

          <button
            type="button"
            onClick={handleClose}
            aria-label="Terminer la conversation vocale"
            title="Terminer"
            className="flex h-16 w-16 touch-manipulation items-center justify-center rounded-full bg-[#EF4444] text-white shadow-lg transition-all hover:bg-[#DC2626] active:scale-95"
          >
            <X className="h-7 w-7" />
          </button>
        </div>

        <p className="text-[12px] text-[#8E8E8E]">
          Conversation vocale en temps réel · TDBG FOUNDATION
        </p>
      </div>
    </div>
  );
}
