import React, { useEffect, useRef, useState } from 'react';
import { ASSETS } from '../lib/constants.ts';

interface StartupSplashProps {
  onDone?: () => void;
}

export function StartupSplash({ onDone }: StartupSplashProps) {
  const [phase, setPhase] = useState<'visible' | 'leaving' | 'gone'>('visible');
  const clickTimerRef = useRef<number | null>(null);
  const dismissedRef = useRef(false);

  useEffect(() => {
    const leaveTimer = window.setTimeout(() => {
      if (!dismissedRef.current) setPhase('leaving');
    }, 2600);
    const doneTimer = window.setTimeout(() => {
      if (!dismissedRef.current) {
        dismissedRef.current = true;
        setPhase('gone');
        onDone?.();
      }
    }, 3000);
    return () => {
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
        }, 300);
      }}
      className={`fixed inset-0 z-[100] flex flex-col items-center justify-center bg-[#030711] transition-all duration-400 ease-out ${
        phase === 'leaving' ? 'pointer-events-none scale-[1.03] opacity-0' : 'opacity-100'
      }`}
    >
      <div className="relative flex items-center justify-center">
        <div
          aria-hidden="true"
          className="absolute h-64 w-64 rounded-full bg-[#2563EB]/22 blur-3xl animate-pulse"
        />
        <div className="relative h-52 w-52 overflow-hidden rounded-[32px] bg-[#030711] shadow-[0_0_64px_rgba(37,99,235,0.34)] ring-1 ring-[#38BDF8]/30 sm:h-64 sm:w-64">
          <img
            src={ASSETS.emblem}
            alt="Logo TDBG AI"
            className="h-full w-full object-cover"
          />
        </div>
      </div>

      <div className="mt-7 h-1 w-32 overflow-hidden rounded-full bg-white/12">
        <div className="splash-progress-bar h-full rounded-full bg-gradient-to-r from-[#2563EB] via-[#38BDF8] to-white" />
      </div>
    </div>
  );
}
