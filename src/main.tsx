import React from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { SpeedInsights } from '@vercel/speed-insights/react';
import App from './App.tsx';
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

// Guarantee users always see the latest version immediately with zero stale Service Worker cache
if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  if (import.meta.env.DEV) {
    // In preview/dev, unregister any stale SW and clear leftover Workbox caches immediately
    void navigator.serviceWorker
      .getRegistrations()
      .then((regs) => Promise.all(regs.map((r) => r.unregister())))
      .catch(() => {});
    if ('caches' in window) {
      void caches
        .keys()
        .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
        .catch(() => {});
    }
  } else {
    const hadController = Boolean(navigator.serviceWorker.controller);
    let reloadedForUpdate = false;

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloadedForUpdate) return;
      reloadedForUpdate = true;
      window.location.reload();
    });

    const checkForUpdates = (registration?: ServiceWorkerRegistration) => {
      if (!registration || !navigator.onLine) return;
      void registration.update().catch(() => {});
    };

    registerSW({
      immediate: true,
      onRegisteredSW(_swUrl, registration) {
        if (!registration) return;
        checkForUpdates(registration);
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            checkForUpdates(registration);
          }
        });
        window.addEventListener('focus', () => checkForUpdates(registration));
        window.addEventListener('online', () => checkForUpdates(registration));
        window.setInterval(() => checkForUpdates(registration), 60 * 1000);
      },
    });
  }
}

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
