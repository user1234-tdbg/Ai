import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import { ASSETS } from '../lib/constants.ts';

interface AuthModalProps {
  mode: 'login' | 'signup';
  isLoading: boolean;
  error: string | null;
  onGoogleContinue: () => void;
  onSwitchMode: (mode: 'login' | 'signup') => void;
  onClose: () => void;
}

export function GoogleLogoSvg() {
  return (
    <svg
      version="1.1"
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 48 48"
      className="h-5 w-5 shrink-0"
      aria-hidden="true"
    >
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

export function AuthModal({
  mode,
  isLoading,
  error,
  onGoogleContinue,
  onSwitchMode,
  onClose,
}: AuthModalProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const isSignup = mode === 'signup';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-[400px] rounded-3xl border border-black/10 bg-white px-7 py-9 text-center text-[#0D0D0D] shadow-2xl dark:border-white/10 dark:bg-[#2F2F2F] dark:text-[#ECECEC]"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Fermer"
          className="absolute right-4 top-4 rounded-full p-1.5 text-[#8E8E8E] transition-colors hover:bg-black/5 hover:text-[#0D0D0D] dark:hover:bg-white/10 dark:hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="mx-auto mb-5 h-12 w-12 overflow-hidden rounded-full bg-black">
          <img
            src={ASSETS.emblem}
            alt="TDBG AI"
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover"
          />
        </div>

        <h2 className="text-[24px] font-semibold tracking-tight">
          {isSignup ? 'Créez votre compte' : 'Content de vous revoir'}
        </h2>
        <p className="mt-2 text-sm text-[#5D5D5D] dark:text-[#B4B4B4]">
          {isSignup
            ? 'Inscrivez-vous sur TDBG AI avec votre compte Google pour personnaliser votre expérience.'
            : 'Connectez-vous à TDBG AI avec votre compte Google pour retrouver votre profil.'}
        </p>

        {error && (
          <p className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-600 dark:text-red-300">
            {error}
          </p>
        )}

        <button
          type="button"
          disabled={isLoading}
          onClick={onGoogleContinue}
          className="mt-6 flex w-full items-center justify-center gap-3 rounded-full border border-black/15 bg-white px-5 py-3 text-[15px] font-medium text-[#1F1F1F] transition-colors hover:bg-[#F5F5F5] disabled:opacity-60 dark:border-white/20 dark:bg-white dark:text-[#1F1F1F] dark:hover:bg-[#ECECEC]"
        >
          <GoogleLogoSvg />
          <span>
            {isLoading ? 'Connexion en cours…' : 'Continuer avec Google'}
          </span>
        </button>

        <p className="mt-6 text-xs text-[#5D5D5D] dark:text-[#B4B4B4]">
          {isSignup ? 'Vous avez déjà un compte ? ' : 'Vous n’avez pas de compte ? '}
          <button
            type="button"
            onClick={() => onSwitchMode(isSignup ? 'login' : 'signup')}
            className="font-medium text-[#10A37F] hover:underline"
          >
            {isSignup ? 'Se connecter' : "S'inscrire"}
          </button>
        </p>

        <p className="mt-5 text-[11px] text-[#8E8E8E]">
          TDBG AI utilise uniquement votre nom, adresse e-mail et photo de profil Google avec votre autorisation.
        </p>
      </div>
    </div>
  );
}
