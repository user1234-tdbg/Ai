import React from 'react';
import { createRoot } from 'react-dom/client';
import { SpeedInsights } from '@vercel/speed-insights/react';
import App from './App.tsx';
import { initAutoUpdate } from './lib/autoUpdate.ts';
import './index.css';

class RootErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-dvh flex-col items-center justify-center bg-[#212121] px-6 text-center text-[#ECECEC]">
          <p className="text-lg font-semibold">Un problème d’affichage est survenu.</p>
          <p className="mt-2 max-w-md text-sm text-[#B4B4B4]">
            Rechargez simplement la page pour reprendre votre conversation en toute sécurité.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-5 rounded-full bg-[#10A37F] px-5 py-2.5 text-sm font-medium text-white"
          >
            Recharger TDBG AI
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

// Guarantee users always open on and automatically switch to the latest deployed version
initAutoUpdate();

// Lock pinch/wheel/keyboard zoom on desktop and mobile like ChatGPT (normal scrolling stays untouched)
if (typeof window !== 'undefined') {
  window.addEventListener(
    'wheel',
    (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
      }
    },
    { passive: false }
  );

  window.addEventListener('keydown', (e: KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && ['+', '-', '=', '0'].includes(e.key)) {
      e.preventDefault();
    }
  });

  const preventGesture = (e: Event) => e.preventDefault();
  document.addEventListener('gesturestart', preventGesture, { passive: false });
  document.addEventListener('gesturechange', preventGesture, { passive: false });
  document.addEventListener('gestureend', preventGesture, { passive: false });
}

createRoot(document.getElementById('root')!).render(
  <RootErrorBoundary>
    <App />
    <SpeedInsights />
  </RootErrorBoundary>
);
