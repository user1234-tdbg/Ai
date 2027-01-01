import { auth, type GoogleAccountInfo } from './auth.ts';
import {
  deletePushSubscription,
  loadAdminPushSubscriptions,
  savePushSubscriptionToCloud,
} from './firestore.ts';
import { isNotificationSupported } from './notifications.ts';
import type { BroadcastNotificationTarget } from '../types/tdbg.ts';

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i++) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function arrayBufferToBase64Url(buf: ArrayBuffer | null): string {
  if (!buf) return '';
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return window
    .btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export interface PushServerConfig {
  configured: boolean;
  publicKey: string | null;
  error?: string | null;
}

let cachedConfig: { value: PushServerConfig; expiresAt: number } | null = null;

export async function fetchPushServerConfig(forceRefresh = false): Promise<PushServerConfig> {
  if (!forceRefresh && cachedConfig && cachedConfig.expiresAt > Date.now()) {
    return cachedConfig.value;
  }
  try {
    const resp = await fetch('/api/push/config', { cache: 'no-store' });
    if (!resp.ok) {
      return {
        configured: false,
        publicKey: null,
        error: `Serveur Push indisponible (code ${resp.status}).`,
      };
    }
    const data = (await resp.json()) as Partial<PushServerConfig>;
    const value: PushServerConfig = {
      configured: Boolean(data.configured && data.publicKey),
      publicKey: typeof data.publicKey === 'string' ? data.publicKey : null,
      error: typeof data.error === 'string' && data.error.trim() ? data.error.trim() : null,
    };
    if (value.configured) {
      cachedConfig = { value, expiresAt: Date.now() + 60 * 1000 };
    }
    return value;
  } catch {
    return {
      configured: false,
      publicKey: null,
      error: 'Impossible de contacter le serveur Push.',
    };
  }
}

export interface PushSyncResult {
  status: 'subscribed' | 'unconfigured' | 'unsupported' | 'denied' | 'error';
  error?: string;
}

function getActiveSwRegistration(): Promise<ServiceWorkerRegistration | undefined> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return Promise.resolve(undefined);
  }
  return Promise.race([
    navigator.serviceWorker.getRegistration().then(async (reg) => {
      if (reg?.active) return reg;
      return navigator.serviceWorker.ready;
    }),
    new Promise<undefined>((resolve) => window.setTimeout(() => resolve(undefined), 12000)),
  ]);
}

function keysMatch(existingKey: ArrayBuffer | null, expectedBase64Url: string): boolean {
  if (!existingKey) return false;
  const current = arrayBufferToBase64Url(existingKey);
  const expected = expectedBase64Url.trim().replace(/=+$/, '');
  return current.length > 0 && current === expected;
}

export async function syncDevicePushSubscriptionDetailed(
  account: GoogleAccountInfo | null | undefined,
  forceRefreshConfig = false
): Promise<PushSyncResult> {
  if (!account?.uid) {
    return { status: 'unsupported', error: 'Session utilisateur non prête.' };
  }
  if (
    !isNotificationSupported() ||
    typeof navigator === 'undefined' ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window)
  ) {
    return {
      status: 'unsupported',
      error: 'Ce navigateur ne prend pas en charge les notifications Push.',
    };
  }
  if (Notification.permission !== 'granted') {
    return {
      status: 'denied',
      error:
        Notification.permission === 'denied'
          ? 'Notifications bloquées dans les réglages du navigateur.'
          : 'Autorisez d’abord les notifications.',
    };
  }

  const cfg = await fetchPushServerConfig(forceRefreshConfig);
  if (!cfg.configured || !cfg.publicKey) {
    return {
      status: 'unconfigured',
      error: cfg.error || 'Clés VAPID non configurées sur le serveur.',
    };
  }

  try {
    const registration = await getActiveSwRegistration();
    if (!registration?.pushManager) {
      return {
        status: 'unsupported',
        error:
          'Service Worker non actif. Utilisez la version déployée sur https://tdbgai.vercel.app (pas l’aperçu).',
      };
    }

    let sub = await registration.pushManager.getSubscription();
    // Re-subscribe automatically if the device was subscribed with a different/rotated VAPID public key
    if (sub && !keysMatch(sub.options?.applicationServerKey ?? null, cfg.publicKey)) {
      try {
        await sub.unsubscribe();
      } catch {
        // Proceed to create a fresh subscription anyway
      }
      sub = null;
    }

    if (!sub) {
      sub = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(cfg.publicKey),
      });
    }

    const endpoint = sub.endpoint;
    const p256dh = arrayBufferToBase64Url(sub.getKey('p256dh'));
    const authSecret = arrayBufferToBase64Url(sub.getKey('auth'));
    if (!endpoint || !p256dh || !authSecret) {
      return {
        status: 'error',
        error: 'Impossible de lire les clés d’abonnement de cet appareil.',
      };
    }

    const savedId = await savePushSubscriptionToCloud(account, {
      endpoint,
      p256dh,
      auth: authSecret,
    });
    if (!savedId) {
      return {
        status: 'error',
        error: 'Impossible d’enregistrer cet appareil dans Firestore.',
      };
    }

    return { status: 'subscribed' };
  } catch (err: any) {
    const raw = String(err?.message || '').trim();
    return {
      status: 'error',
      error: raw
        ? `Échec d’abonnement Push : ${raw.slice(0, 140)}`
        : 'Échec d’abonnement Push sur cet appareil.',
    };
  }
}

export async function syncDevicePushSubscription(
  account: GoogleAccountInfo | null | undefined
): Promise<'subscribed' | 'unconfigured' | 'unsupported' | 'denied'> {
  const res = await syncDevicePushSubscriptionDetailed(account);
  return res.status === 'error' ? 'unsupported' : res.status;
}

export interface AdminPushBroadcastResult {
  configured: boolean;
  total: number;
  sent: number;
  failed: number;
  error?: string;
}

export async function sendAdminWebPushBroadcast(opts: {
  title: string;
  body: string;
  target: BroadcastNotificationTarget;
  url?: string;
  tag?: string;
}): Promise<AdminPushBroadcastResult> {
  const cfg = await fetchPushServerConfig(true);
  if (!cfg.configured) {
    return {
      configured: false,
      total: 0,
      sent: 0,
      failed: 0,
      error: cfg.error || 'Clés VAPID non configurées sur le serveur.',
    };
  }

  const user = auth.currentUser;
  if (!user) {
    return {
      configured: true,
      total: 0,
      sent: 0,
      failed: 0,
      error: 'Session administrateur requise.',
    };
  }

  const idToken = await user.getIdToken();
  const subs = await loadAdminPushSubscriptions(opts.target);
  if (subs.length === 0) {
    return { configured: true, total: 0, sent: 0, failed: 0 };
  }

  let sent = 0;
  let failed = 0;
  let lastError: string | undefined;
  const expiredIds: string[] = [];

  // Send in bounded batches of 400 matching the server route cap
  for (let i = 0; i < subs.length; i += 400) {
    const batch = subs.slice(i, i + 400);
    const resp = await fetch('/api/push/send', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        title: opts.title,
        body: opts.body,
        url: opts.url || '/',
        tag: opts.tag || 'tdbg-ai-push',
        subscriptions: batch.map((s) => ({
          id: s.id,
          endpoint: s.endpoint,
          p256dh: s.p256dh,
          auth: s.auth,
        })),
      }),
    });

    if (!resp.ok) {
      const errData = (await resp.json().catch(() => ({}))) as { error?: string };
      failed += batch.length;
      if (!lastError) {
        lastError =
          (typeof errData?.error === 'string' && errData.error.trim()) ||
          `Erreur serveur Push (code ${resp.status}).`;
      }
      continue;
    }

    const result = (await resp.json()) as {
      sent?: number;
      failed?: number;
      expiredIds?: string[];
      lastError?: string | null;
    };
    sent += Number(result.sent || 0);
    failed += Number(result.failed || 0);
    if (!lastError && typeof result.lastError === 'string' && result.lastError.trim()) {
      lastError = result.lastError.trim();
    }
    if (Array.isArray(result.expiredIds)) {
      expiredIds.push(...result.expiredIds);
    }
  }

  // Clean up expired subscriptions (404/410) in background
  for (const expId of expiredIds.slice(0, 50)) {
    void deletePushSubscription(expId);
  }

  return {
    configured: true,
    total: subs.length,
    sent,
    failed,
    error: lastError,
  };
}
