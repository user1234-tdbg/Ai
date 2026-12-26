import { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink, Lock, Mic, ShieldCheck, Smartphone, X } from 'lucide-react';

export type MicAction = 'dictation' | 'voice';

interface MicPermissionModalProps {
  open: boolean;
  action: MicAction;
  onGranted: (action: MicAction, stream: MediaStream) => void;
  onClose: () => void;
}

export const MIC_GRANTED_STORAGE_KEY = 'tdbg_mic_granted';

function isRunningInIframe(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function MicPermissionModal({
  open,
  action,
  onGranted,
  onClose,
}: MicPermissionModalProps) {
  const [busy, setBusy] = useState(false);
  const [permState, setPermState] = useState<'prompt' | 'denied' | 'unsupported'>('prompt');
  const [inlineNotice, setInlineNotice] = useState<string | null>(null);
  const [inIframe, setInIframe] = useState(false);
  const busyRef = useRef(false);

  const requestMic = useCallback(
    (isAutoCheck = false) => {
      if (busyRef.current) return;
      if (!navigator.mediaDevices?.getUserMedia) {
        setPermState('unsupported');
        return;
      }

      if (!isAutoCheck) {
        setInlineNotice(null);
      }
      busyRef.current = true;
      setBusy(true);

      // Invoked synchronously on button click so mobile Safari, Chrome, and Android WebView
      // preserve the user-gesture chain and reliably display the native system prompt.
      navigator.mediaDevices
        .getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            channelCount: 1,
          },
        })
        .then((stream) => {
          busyRef.current = false;
          setBusy(false);
          try {
            window.localStorage.setItem(MIC_GRANTED_STORAGE_KEY, '1');
          } catch {
            // Ignore storage errors
          }
          onGranted(action, stream);
        })
        .catch(async (err: any) => {
          busyRef.current = false;
          setBusy(false);
          const isDenied =
            err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError';
          if (isDenied) {
            let state: PermissionState = 'denied';
            try {
              const st = await navigator.permissions?.query({
                name: 'microphone' as PermissionName,
              });
              if (st?.state) state = st.state;
            } catch {
              // Permissions API unavailable
            }
            if (state === 'denied') {
              setPermState('denied');
            } else {
              setPermState('prompt');
              if (!isAutoCheck) {
                setInlineNotice(
                  'Appuyez sur « Autoriser » dans la fenêtre du navigateur pour activer le micro.'
                );
              }
            }
          } else if (!isAutoCheck) {
            setInlineNotice('Aucun microphone détecté ou disponible sur cet appareil.');
          }
        });
    },
    [action, onGranted]
  );

  // Check current permission status and auto-launch the instant the user enables the mic
  useEffect(() => {
    if (!open) return;
    setInIframe(isRunningInIframe());
    setInlineNotice(null);
    setBusy(false);
    busyRef.current = false;

    if (!navigator.mediaDevices?.getUserMedia) {
      setPermState('unsupported');
      return;
    }

    let statusRef: PermissionStatus | null = null;
    let active = true;

    const handlePermChange = () => {
      if (!active || !statusRef) return;
      if (statusRef.state === 'granted') {
        requestMic(true);
      } else if (statusRef.state === 'denied') {
        setPermState('denied');
      } else {
        setPermState('prompt');
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && navigator.permissions?.query) {
        void navigator.permissions
          .query({ name: 'microphone' as PermissionName })
          .then((st) => {
            if (active && st.state === 'granted') {
              requestMic(true);
            }
          })
          .catch(() => {});
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);

    if (navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'microphone' as PermissionName })
        .then((st) => {
          if (!active) return;
          statusRef = st;
          st.addEventListener?.('change', handlePermChange);
          if (st.state === 'granted') {
            requestMic(true);
          } else if (st.state === 'denied') {
            setPermState('denied');
          } else {
            setPermState('prompt');
          }
        })
        .catch(() => {
          if (active) setPermState('prompt');
        });
    } else {
      setPermState('prompt');
    }

    return () => {
      active = false;
      document.removeEventListener('visibilitychange', handleVisibility);
      statusRef?.removeEventListener?.('change', handlePermChange);
    };
  }, [open, requestMic]);

  if (!open) return null;

  const isDenied = permState === 'denied';
  const isUnsupported = permState === 'unsupported';
  const standaloneUrl = typeof window !== 'undefined' ? window.location.href : '#';

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tdbg-mic-modal-title"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-sm rounded-3xl border border-black/10 bg-white p-6 text-center shadow-2xl dark:border-white/10 dark:bg-[#2F2F2F]"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Fermer"
          className="absolute right-4 top-4 inline-flex h-8 w-8 items-center justify-center rounded-full text-[#8E8E8E] transition-colors hover:bg-black/5 hover:text-[#0D0D0D] dark:hover:bg-white/10 dark:hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>

        <div
          className={`mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full ${
            isDenied
              ? 'bg-amber-500/12 text-amber-600 dark:bg-amber-400/15 dark:text-amber-400'
              : 'bg-sky-500/12 text-sky-600 dark:bg-sky-400/15 dark:text-sky-400'
          }`}
        >
          <Mic className="h-7 w-7" />
        </div>

        <h2
          id="tdbg-mic-modal-title"
          className="text-[18px] font-semibold leading-snug text-[#0D0D0D] dark:text-white"
        >
          {isUnsupported
            ? 'Microphone indisponible'
            : isDenied
            ? 'Activez le micro pour continuer'
            : 'Autoriser TDBG AI à utiliser votre micro'}
        </h2>

        {isUnsupported ? (
          <p className="mt-2 text-[14px] leading-relaxed text-[#5D5D5D] dark:text-[#B4B4B4]">
            Ce navigateur ne prend pas en charge l’accès au micro. Essayez Chrome, Safari ou Edge.
          </p>
        ) : isDenied ? (
          <div className="mt-4 space-y-2.5 text-left">
            <p className="text-center text-[13px] leading-relaxed text-[#5D5D5D] dark:text-[#B4B4B4]">
              L’accès est actuellement désactivé dans votre navigateur ou téléphone. Dès que vous
              l’activez, le micro démarre automatiquement :
            </p>
            <div className="flex items-start gap-3 rounded-2xl bg-black/4 px-3.5 py-2.5 text-[12.5px] leading-snug text-[#0D0D0D] dark:bg-white/6 dark:text-[#ECECEC]">
              <Lock className="mt-0.5 h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" />
              <span>
                <strong>Navigateur :</strong> icône 🔒 ou réglages du site à gauche de l’adresse →{' '}
                <strong>Microphone</strong> → <strong>Autoriser</strong>
              </span>
            </div>
            <div className="flex items-start gap-3 rounded-2xl bg-black/4 px-3.5 py-2.5 text-[12.5px] leading-snug text-[#0D0D0D] dark:bg-white/6 dark:text-[#ECECEC]">
              <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" />
              <span>
                <strong>Android (APK) :</strong> Paramètres → Applications →{' '}
                <strong>TDBG AI</strong> → Autorisations → <strong>Micro</strong> →{' '}
                <strong>Autoriser</strong>
              </span>
            </div>
          </div>
        ) : (
          <p className="mt-2 text-[14px] leading-relaxed text-[#5D5D5D] dark:text-[#B4B4B4]">
            {action === 'voice'
              ? 'Nécessaire pour lancer la conversation vocale en temps réel.'
              : 'Nécessaire pour dicter vos messages à la voix.'}
          </p>
        )}

        {inlineNotice && (
          <p className="mt-3 text-[12.5px] leading-relaxed text-[#5D5D5D] dark:text-[#B4B4B4]">
            {inlineNotice}
          </p>
        )}

        <div className="mt-5 flex flex-col gap-2">
          {!isUnsupported && (
            <button
              type="button"
              onClick={() => requestMic(false)}
              disabled={busy}
              className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#0D0D0D] px-5 py-3 text-[14px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-60 dark:bg-white dark:text-[#0D0D0D]"
            >
              <ShieldCheck className="h-4 w-4" />
              {busy ? 'Activation en cours…' : isDenied ? 'Vérifier et activer' : 'Autoriser'}
            </button>
          )}

          {isDenied && inIframe && (
            <a
              href={standaloneUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex w-full items-center justify-center gap-2 rounded-full border border-black/10 px-5 py-2.5 text-[13.5px] font-medium text-[#0D0D0D] transition-colors hover:bg-black/5 dark:border-white/15 dark:text-white dark:hover:bg-white/10"
            >
              <ExternalLink className="h-4 w-4" />
              Ouvrir dans un onglet complet
            </a>
          )}

          <button
            type="button"
            onClick={onClose}
            className="w-full rounded-full px-5 py-2.5 text-[14px] font-medium text-[#5D5D5D] transition-colors hover:bg-black/5 dark:text-[#B4B4B4] dark:hover:bg-white/10"
          >
            Plus tard
          </button>
        </div>
      </div>
    </div>
  );
}
