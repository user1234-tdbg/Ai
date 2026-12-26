import React, { useEffect, useRef, useState } from 'react';
import { ASSETS } from '../lib/constants.ts';

interface StartupSplashProps {
  onDone?: () => void;
}

const SPLASH_PHRASES = [
  'TDBG AI · Bien plus qu’une IA',
  'Imaginer l’impossible',
  'Explorer le possible',
];

export function StartupSplash({ onDone }: StartupSplashProps) {
  const [phase, setPhase] = useState<'visible' | 'leaving' | 'gone'>('visible');
  const [phraseIndex, setPhraseIndex] = useState(0);
  const clickTimerRef = useRef<number | null>(null);
  const dismissedRef = useRef(false);

  useEffect(() => {
    const p1 = window.setTimeout(() => setPhraseIndex(1), 980);
    const p2 = window.setTimeout(() => setPhraseIndex(2), 1960);
    const leaveTimer = window.setTimeout(() => {
      if (!dismissedRef.current) setPhase('leaving');
    }, 2680);
    const doneTimer = window.setTimeout(() => {
      if (!dismissedRef.current) {
        dismissedRef.current = true;
        setPhase('gone');
        onDone?.();
      }
    }, 3050);
    return () => {
      window.clearTimeout(p1);
      window.clearTimeout(p2);
      window.clearTimeout(leaveTimer);
      window.clearTimeout(doneTimer);
      if (clickTimerRef.current !== null) window.clearTimeout(clickTimerRef.current);
    };
  }, [onDone]);

  if (phase === 'gone') return null;

  return (
    <div
      role="status"
      aria-label="Chargement de TDBG AI"
      onClick={() => {
        if (dismissedRef.current) return;
        dismissedRef.current = true;
        setPhase('leaving');
        clickTimerRef.current = window.setTimeout(() => {
          setPhase('gone');
          onDone?.();
        }, 280);
      }}
      className={`fixed inset-0 z-[100] h-dvh w-screen overflow-hidden bg-[#020806] transition-all duration-400 ease-out ${
        phase === 'leaving' ? 'pointer-events-none scale-[1.03] opacity-0' : 'opacity-100'
      }`}
    >
      {/* Full-bleed edge-to-edge startup artwork with smooth Ken Burns zoom */}
      <img
        src={ASSETS.emblem}
        alt="TDBG AI"
        className="splash-ken-burns absolute inset-0 h-full w-full object-cover object-center"
      />

      {/* Subtle cinematic vignette so illuminated catchphrases pop crisply */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#020806]/90 via-[#020806]/18 to-[#020806]/35"
      />

      {/* Illuminated animated catchphrases & slim progress bar */}
      <div className="absolute inset-x-0 bottom-10 flex flex-col items-center px-6 text-center sm:bottom-14">
        <p
          key={phraseIndex}
          className="splash-phrase min-h-[2.4rem] text-[20px] font-semibold tracking-tight text-white sm:text-[26px]"
        >
          {SPLASH_PHRASES[phraseIndex]}
        </p>

        <div className="mt-4 h-1 w-40 overflow-hidden rounded-full bg-white/18 backdrop-blur-xs sm:w-52">
          <div className="splash-progress-bar h-full rounded-full bg-gradient-to-r from-[#10B981] via-[#38BDF8] to-[#F59E0B]" />
        </div>

        <p className="mt-3 text-[12px] font-medium tracking-wide text-white/75">
          Fondé par TDBG FOUNDATION · PDG M. TIENDREBEOGO
        </p>
      </div>
    </div>
  );
}
