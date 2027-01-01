import { registerSW } from 'virtual:pwa-register';

declare const __APP_VERSION__: string;

const CURRENT_VERSION =
  typeof __APP_VERSION__ !== 'undefined' && __APP_VERSION__ ? __APP_VERSION__ : 'dev';

const RELOAD_GUARD_KEY = 'tdbg_auto_update_guard_v1';
const CACHE_BUST_PARAM = '_u';
const POLL_INTERVAL_MS = 20_000;

interface UpdateGuardState {
  version: string;
  at: number;
}

function readGuard(): UpdateGuardState | null {
  try {
    const raw = sessionStorage.getItem(RELOAD_GUARD_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<UpdateGuardState>;
    if (typeof parsed.version === 'string' && typeof parsed.at === 'number') {
      return { version: parsed.version, at: parsed.at };
    }
    return null;
  } catch {
    return null;
  }
}

function writeGuard(version: string): void {
  try {
    const state: UpdateGuardState = { version, at: Date.now() };
    sessionStorage.setItem(RELOAD_GUARD_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage errors
  }
}

function clearGuard(): void {
  try {
    sessionStorage.removeItem(RELOAD_GUARD_KEY);
  } catch {
    // Ignore storage errors
  }
}

function stripCacheBustParam(): void {
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has(CACHE_BUST_PARAM)) return;
    url.searchParams.delete(CACHE_BUST_PARAM);
    const clean = `${url.pathname}${url.search}${url.hash}`;
    window.history.replaceState(null, '', clean || '/');
  } catch {
    // Ignore URL errors
  }
}

function buildFreshReloadUrl(): string {
  try {
    const url = new URL(window.location.href);
    url.searchParams.set(CACHE_BUST_PARAM, String(Date.now()));
    return url.toString();
  } catch {
    return `/?${CACHE_BUST_PARAM}=${Date.now()}`;
  }
}

async function clearHtmlCaches(): Promise<void> {
  if (typeof caches === 'undefined') return;
  try {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((k) => k === 'pages-cache' || k.includes('html') || k.includes('precache'))
        .map((k) => caches.delete(k))
    );
  } catch {
    // Ignore cache clear failures
  }
}

const BG_UPDATE_SYNC_TAG = 'tdbg-bg-update-sync';
const PERIODIC_SYNC_MIN_INTERVAL_MS = 12 * 60 * 60 * 1000; // 12 hours

interface SyncCapableRegistration extends ServiceWorkerRegistration {
  periodicSync?: {
    register: (tag: string, options?: { minInterval: number }) => Promise<void>;
  };
  sync?: {
    register: (tag: string) => Promise<void>;
  };
}

async function registerBackgroundUpdateSync(registration: ServiceWorkerRegistration): Promise<void> {
  const syncReg = registration as SyncCapableRegistration;

  // 1. Periodic Background Sync (wakes SW silently in the background even when app is closed)
  if (syncReg.periodicSync && typeof syncReg.periodicSync.register === 'function') {
    try {
      let allowed = true;
      if (navigator.permissions && typeof navigator.permissions.query === 'function') {
        try {
          const status = await navigator.permissions.query({
            name: 'periodic-background-sync' as PermissionName,
          });
          allowed = status.state === 'granted';
        } catch {
          // Some Chromium versions allow direct register() without permissions.query support
        }
      }
      if (allowed) {
        await syncReg.periodicSync.register(BG_UPDATE_SYNC_TAG, {
          minInterval: PERIODIC_SYNC_MIN_INTERVAL_MS,
        });
      }
    } catch {
      // Unsupported browser or not installed as PWA — silent fallback
    }
  }

  // 2. One-off Background Sync (triggers SW update on next network availability even if app is closed)
  if (syncReg.sync && typeof syncReg.sync.register === 'function') {
    try {
      await syncReg.sync.register(BG_UPDATE_SYNC_TAG);
    } catch {
      // Unsupported browser — silent fallback
    }
  }
}

/**
 * Guarantees users always open directly on the latest deployed version and
 * automatically refreshes an open session as soon as a new build is live.
 */
export function initAutoUpdate(): void {
  if (typeof window === 'undefined') return;

  // Clean up any one-shot cache-bust parameter left by a previous auto-update reload
  stripCacheBustParam();

  if (import.meta.env.DEV) {
    // In preview/dev, unregister any stale SW and clear leftover Workbox caches immediately
    if ('serviceWorker' in navigator) {
      void navigator.serviceWorker
        .getRegistrations()
        .then((regs) => Promise.all(regs.map((r) => r.unregister())))
        .catch(() => {});
    }
    if ('caches' in window) {
      void caches
        .keys()
        .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
        .catch(() => {});
    }
    return;
  }

  let isReloading = false;
  let swRegistration: ServiceWorkerRegistration | undefined;

  const applyUpdateNow = async (targetVersion?: string) => {
    if (isReloading) return;

    const versionTag = targetVersion || 'sw-update';
    const guard = readGuard();
    // Prevent infinite reload loops if a CDN node briefly lags behind version.json
    if (guard && guard.version === versionTag && Date.now() - guard.at < 30_000) {
      return;
    }

    isReloading = true;
    writeGuard(versionTag);

    try {
      swRegistration?.waiting?.postMessage({ type: 'SKIP_WAITING' });
    } catch {
      // Ignore postMessage failures
    }

    await clearHtmlCaches();
    window.location.replace(buildFreshReloadUrl());
  };

  const checkVersionFromServer = async () => {
    if (isReloading || !navigator.onLine) return;
    try {
      const resp = await fetch(`/version.json?t=${Date.now()}`, {
        cache: 'no-store',
        headers: { 'Cache-Control': 'no-cache' },
      });
      if (!resp.ok) return;
      const contentType = resp.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) return;
      const data = (await resp.json()) as { version?: unknown };
      const remoteVersion = typeof data.version === 'string' ? data.version.trim() : '';
      if (!remoteVersion) return;

      if (remoteVersion === CURRENT_VERSION) {
        clearGuard();
        return;
      }

      // Remote build is newer (or different) -> update immediately
      await applyUpdateNow(remoteVersion);
    } catch {
      // Silent on offline / transient network errors
    }
  };

  const checkAll = () => {
    if (isReloading || !navigator.onLine) return;
    if (swRegistration) {
      void swRegistration.update().catch(() => {});
      void registerBackgroundUpdateSync(swRegistration);
    }
    void checkVersionFromServer();
  };

  // Recover immediately if a lazy-loaded JS chunk 404s right after a new deploy
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    void applyUpdateNow(`preload-${Date.now()}`);
  });

  // Check immediately on app launch
  void checkVersionFromServer();

  // Check on return to app, focus, bfcache restore, or reconnect
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      checkAll();
    }
  });
  window.addEventListener('focus', checkAll);
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) checkAll();
  });
  window.addEventListener('online', checkAll);

  // Poll actively while the app is open and visible so live updates apply right away
  window.setInterval(() => {
    if (document.visibilityState === 'visible') {
      checkAll();
    }
  }, POLL_INTERVAL_MS);

  if ('serviceWorker' in navigator) {
    const hadController = Boolean(navigator.serviceWorker.controller);

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (isReloading) return;
      if (hadController) {
        void applyUpdateNow('sw-controllerchange');
      } else {
        // First controller attached: double-check server version right away
        void checkVersionFromServer();
      }
    });

    registerSW({
      immediate: true,
      onRegisteredSW(_swUrl, registration) {
        swRegistration = registration;
        if (registration) {
          registration.addEventListener('updatefound', () => {
            const installing = registration.installing;
            if (!installing) return;
            installing.addEventListener('statechange', () => {
              if (installing.state === 'installed' && navigator.serviceWorker.controller) {
                void applyUpdateNow(`sw-installed-${Date.now()}`);
              }
            });
          });
          void registerBackgroundUpdateSync(registration);
        }
        checkAll();
      },
    });
  }
}
