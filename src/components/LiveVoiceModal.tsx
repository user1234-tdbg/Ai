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
import { TdbgCompanion } from './TdbgCompanion.tsx';
import {
  LiveVoiceController,
  type LiveSearchSource,
  type LiveTranscriptTurn,
  type LiveVoiceStatus,
} from '../lib/liveVoice.ts';

const VOICE_OPTIONS = [
  { id: 'Zephyr', label: 'Zephyr', desc: 'Naturelle & chaleureuse' },
  { id: 'Kore', label: 'Kore', desc: 'Claire & posée' },
  { id: 'Puck', label: 'Puck', desc: 'Dynamique & vive' },
  { id: 'Charon', label: 'Charon', desc: 'Grave & calme' },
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
  defaultVoice = 'Zephyr',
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
  const orbRef = useRef<HTMLDivElement | null>(null);
  const haloRef = useRef<HTMLDivElement | null>(null);
  const levelsRef = useRef({ input: 0, output: 0, smooth: 0 });
  const rafRef = useRef<number | null>(null);
  const turnsRef = useRef<LiveTranscriptTurn[]>([]);
  const pendingUserRef = useRef('');
  const pendingAssistantRef = useRef('');
  const pendingSourcesRef = useRef<LiveSearchSource[]>([]);
  const onSaveTurnsRef = useRef(onSaveTurns);
  const closedManuallyRef = useRef(false);

  onSaveTurnsRef.current = onSaveTurns;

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
    (selectedVoice: string, streamOverride?: MediaStream | null) => {
      controllerRef.current?.disconnect();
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
    setMuted(false);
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

    const animate = () => {
      const lv = levelsRef.current;
      const target = Math.max(lv.output * 1.15, lv.input * 0.9);
      lv.smooth += (target - lv.smooth) * 0.22;
      const scale = 1 + lv.smooth * 0.28;
      const haloScale = 1.06 + lv.smooth * 0.55;

      if (orbRef.current) {
        orbRef.current.style.transform = `scale(${scale.toFixed(3)})`;
      }
      if (haloRef.current) {
        haloRef.current.style.transform = `scale(${haloScale.toFixed(3)})`;
        haloRef.current.style.opacity = `${Math.min(0.85, 0.22 + lv.smooth * 0.65).toFixed(2)}`;
      }
      rafRef.current = requestAnimationFrame(animate);
    };
    rafRef.current = requestAnimationFrame(animate);

    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handlePageHide);
      window.clearTimeout(bootTimer);
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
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
    setMuted(next);
    controllerRef.current?.setMuted(next);
  };

  const handleSelectVoice = (nextVoice: string) => {
    setVoiceName(nextVoice);
    setVoiceMenuOpen(false);
    startSession(nextVoice, prewarmedStream);
  };

  const statusText =
    status === 'connecting'
      ? 'Connexion en cours…'
      : status === 'speaking'
      ? 'TDBG AI parle · interrompez à tout moment'
      : status === 'muted'
      ? 'Microphone coupé'
      : status === 'error'
      ? errorMsg || 'Erreur de connexion'
      : status === 'closed'
      ? 'Session terminée'
      : 'Je vous écoute…';

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-white text-[#0D0D0D] dark:bg-[#212121] dark:text-[#ECECEC]"
      role="dialog"
      aria-modal="true"
      aria-label="Mode vocal en temps réel"
    >
      {/* Minimal ChatGPT-style top bar */}
      <div className="flex h-16 shrink-0 items-center justify-between px-5 md:px-7">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-[#8E8E8E] animate-pulse" />
          <span className="text-[15px] font-semibold tracking-tight">TDBG AI Live</span>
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

      {/* Centerpiece: Fluid ChatGPT-inspired Voice Sphere */}
      <div className="flex flex-1 flex-col items-center justify-center px-6">
        <div className="relative flex h-64 w-64 items-center justify-center sm:h-72 sm:w-72">
          {/* Reactive outer ambient halo */}
          <div
            ref={haloRef}
            className="pointer-events-none absolute inset-0 rounded-full blur-3xl transition-colors duration-500"
            style={{
              background:
                status === 'error'
                  ? 'radial-gradient(circle, rgba(239,68,68,0.45) 0%, transparent 70%)'
                  : status === 'muted'
                  ? 'radial-gradient(circle, rgba(142,142,142,0.3) 0%, transparent 70%)'
                  : status === 'speaking'
                  ? 'radial-gradient(circle, rgba(56,189,248,0.55) 0%, rgba(14,165,233,0.22) 48%, transparent 72%)'
                  : 'radial-gradient(circle, rgba(16,163,127,0.4) 0%, rgba(56,189,248,0.22) 48%, transparent 72%)',
              opacity: 0.35,
            }}
          />

          {/* Main voice sphere */}
          <div
            ref={orbRef}
            className="relative h-48 w-48 overflow-hidden rounded-full shadow-[0_20px_70px_rgba(14,165,233,0.28)] sm:h-56 sm:w-56"
            style={{
              willChange: 'transform',
              background:
                status === 'error'
                  ? 'radial-gradient(circle at 32% 28%, #FCA5A5 0%, #EF4444 48%, #7F1D1D 100%)'
                  : status === 'muted'
                  ? 'radial-gradient(circle at 32% 28%, #E5E7EB 0%, #9CA3AF 45%, #374151 100%)'
                  : 'radial-gradient(circle at 30% 26%, #FFFFFF 0%, #BAE6FD 24%, #38BDF8 54%, #0284C7 82%, #0C4A6E 100%)',
            }}
          >
            {/* Swirling translucent clouds inside the sphere (ChatGPT aesthetic) */}
            <div
              className="voice-orb-swirl absolute -inset-6 opacity-80 mix-blend-screen"
              style={{
                background:
                  'conic-gradient(from 0deg, transparent 0%, rgba(255,255,255,0.68) 22%, transparent 45%, rgba(125,211,252,0.75) 68%, transparent 100%)',
              }}
            />
            <div
              className="voice-orb-swirl-reverse absolute -inset-4 opacity-55 mix-blend-overlay"
              style={{
                background:
                  'radial-gradient(ellipse at 65% 35%, rgba(255,255,255,0.92) 0%, transparent 55%), radial-gradient(ellipse at 30% 72%, rgba(16,163,127,0.7) 0%, transparent 58%)',
              }}
            />
            <div
              className="voice-orb-breathe absolute inset-4 rounded-full"
              style={{
                background:
                  'radial-gradient(circle at 38% 30%, rgba(255,255,255,0.65) 0%, transparent 62%)',
              }}
            />
          </div>
        </div>

        {/* Animated TDBG alpha mascot reacting to voice */}
        <div className="mt-4">
          <TdbgCompanion
            size="sm"
            active={status === 'speaking'}
            listening={status === 'listening'}
            labelText={
              status === 'speaking'
                ? 'TDBG alpha parle…'
                : status === 'listening'
                ? 'TDBG alpha vous écoute'
                : 'TDBG alpha'
            }
          />
        </div>

        {/* Status label */}
        <p
          className={`mt-3 text-center text-[15px] font-medium ${
            status === 'error' ? 'max-w-md text-red-500' : 'text-[#5D5D5D] dark:text-[#B4B4B4]'
          }`}
        >
          {statusText}
        </p>

        {/* Live web search indicator */}
        {searchingQuery && status !== 'error' && (
          <div className="mt-3 inline-flex items-center gap-2 rounded-full border border-[#10A37F]/30 bg-[#10A37F]/10 px-3.5 py-1.5 text-xs font-medium text-[#10A37F]">
            <Globe className="h-3.5 w-3.5 animate-spin" />
            <span className="max-w-[260px] truncate">Recherche en direct : {searchingQuery}</span>
          </div>
        )}

        {/* Live captions */}
        {showCaptions && captionText && status !== 'error' && (
          <div className="mt-4 max-w-xl rounded-2xl bg-black/4 px-5 py-3 text-center text-[15px] leading-relaxed text-[#0D0D0D] dark:bg-white/6 dark:text-[#ECECEC]">
            <span className="mr-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#8E8E8E]">
              {captionRole === 'user' ? 'Vous' : 'TDBG AI'}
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
            className={`flex h-16 w-16 items-center justify-center rounded-full transition-all active:scale-95 ${
              muted
                ? 'bg-[#EF4444]/15 text-[#EF4444] hover:bg-[#EF4444]/25'
                : 'bg-[#F4F4F4] text-[#0D0D0D] hover:bg-black/10 dark:bg-[#303030] dark:text-white dark:hover:bg-[#3F3F3F]'
            }`}
          >
            {muted ? <MicOff className="h-6 w-6" /> : <Mic className="h-6 w-6" />}
          </button>

          <button
            type="button"
            onClick={handleClose}
            aria-label="Terminer la conversation vocale"
            title="Terminer"
            className="flex h-16 w-16 items-center justify-center rounded-full bg-[#EF4444] text-white shadow-lg transition-all hover:bg-[#DC2626] active:scale-95"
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
