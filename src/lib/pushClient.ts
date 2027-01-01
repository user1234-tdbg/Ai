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
}

let cachedConfig: { value: PushServerConfig; expiresAt: number } | null = null;

export async function fetchPushServerConfig(forceRefresh = false): Promise<PushServerConfig> {
  if (!forceRefresh && cachedConfig && cachedConfig.expiresAt > Date.now()) {
    return cachedConfig.value;
  }
  try {
    const resp = await fetch('/api/push/config', { cache: 'no-store' });
    if (!resp.ok) {
      return { configured: false, publicKey: null };
    }
    const data = (await resp.json()) as Partial<PushServerConfig>;
    const value: PushServerConfig = {
      configured: Boolean(data.configured && data.publicKey),
      publicKey: typeof data.publicKey === 'string' ? data.publicKey : null,
    };
    cachedConfig = { value, expiresAt: Date.now() + 5 * 60 * 1000 };
    return value;
  } catch {
    return { configured: false, publicKey: null };
  }
}

export async function syncDevicePushSubscription(
  account: GoogleAccountInfo | null | undefined
): Promise<'subscribed' | 'unconfigured' | 'unsupported' | 'denied'> {
  if (!account?.uid) return 'unsupported';
  if (
    !isNotificationSupported() ||
    typeof navigator === 'undefined' ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window)
  ) {
    return 'unsupported';
  }
  if (Notification.permission !== 'granted') {
    return 'denied';
  }

  const cfg = await fetchPushServerConfig();
  if (!cfg.configured || !cfg.publicKey) {
    return 'unconfigured';
  }

  try {
    let registration = await navigator.serviceWorker.getRegistration();
    if (!registration) {
      registration = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<undefined>((resolve) => window.setTimeout(() => resolve(undefined), 4000)),
      ]);
    }
    if (!registration?.pushManager) return 'unsupported';

    let sub = await registration.pushManager.getSubscription();
    if (!sub) {
      sub = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(cfg.publicKey),
      });
    }

    const endpoint = sub.endpoint;
    const p256dh = arrayBufferToBase64Url(sub.getKey('p256dh'));
    const authSecret = arrayBufferToBase64Url(sub.getKey('auth'));
    if (!endpoint || !p256dh || !authSecret) return 'unsupported';

    await savePushSubscriptionToCloud(account, {
      endpoint,
      p256dh,
      auth: authSecret,
    });
    return 'subscribed';
  } catch {
    return 'unsupported';
  }
}

export interface AdminPushBroadcastResult {
  configured: boolean;
  total: number;
  sent: number;
  failed: number;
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
    return { configured: false, total: 0, sent: 0, failed: 0 };
  }

  const user = auth.currentUser;
  if (!user) {
    return { configured: true, total: 0, sent: 0, failed: 0 };
  }

  const idToken = await user.getIdToken();
  const subs = await loadAdminPushSubscriptions(opts.target);
  if (subs.length === 0) {
    return { configured: true, total: 0, sent: 0, failed: 0 };
  }

  let sent = 0;
  let failed = 0;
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
      failed += batch.length;
      continue;
    }

    const result = (await resp.json()) as {
      sent?: number;
      failed?: number;
      expiredIds?: string[];
    };
    sent += Number(result.sent || 0);
    failed += Number(result.failed || 0);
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
  };
}
