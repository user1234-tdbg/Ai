const PREF_KEY = 'tdbg_notifications_enabled';
const ICON_URL = '/pwa-192x192.png';

export function isNotificationSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getNotificationPermission(): NotificationPermission | 'unsupported' {
  if (!isNotificationSupported()) return 'unsupported';
  return Notification.permission;
}

export function isNotificationsEnabled(): boolean {
  if (!isNotificationSupported()) return false;
  if (Notification.permission !== 'granted') return false;
  try {
    return window.localStorage.getItem(PREF_KEY) !== '0';
  } catch {
    return true;
  }
}

export function setNotificationsEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(PREF_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export async function requestNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (!isNotificationSupported()) return 'unsupported';
  try {
    const result = await Notification.requestPermission();
    setNotificationsEnabled(result === 'granted');
    return result;
  } catch {
    return Notification.permission;
  }
}

export function playSubtleNotificationChime(): void {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(587.33, ctx.currentTime); // D5
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.12); // A5
    gain.gain.setValueAtTime(0.001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.06, ctx.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.28);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.3);
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 400);
  } catch {
    // Ignore autoplay / audio context errors
  }
}

export async function sendAppNotification(opts: {
  title: string;
  body: string;
  tag?: string;
  sound?: boolean;
  url?: string;
  renotify?: boolean;
  silent?: boolean;
}): Promise<boolean> {
  if (!isNotificationSupported() || Notification.permission !== 'granted') {
    return false;
  }

  if (opts.sound) {
    playSubtleNotificationChime();
  }

  const title = (opts.title || 'TDBG AI').slice(0, 80);
  const body = (opts.body || '').replace(/\s+/g, ' ').trim().slice(0, 180);
  const targetUrl =
    typeof opts.url === 'string' && (/^https?:\/\//i.test(opts.url) || (opts.url.startsWith('/') && !opts.url.startsWith('//')))
      ? opts.url
      : '/';

  // Prefer active Service Worker notification (required on Android Chrome & installed PWAs for OS notification bar)
  try {
    if ('serviceWorker' in navigator) {
      let reg = await navigator.serviceWorker.getRegistration();
      if (!reg?.active) {
        reg = await Promise.race([
          navigator.serviceWorker.ready,
          new Promise<undefined>((resolve) => window.setTimeout(() => resolve(undefined), 2500)),
        ]);
      }
      if (reg?.showNotification) {
        const swOptions: NotificationOptions & {
          renotify?: boolean;
          vibrate?: number[];
          timestamp?: number;
        } = {
          body,
          icon: ICON_URL,
          badge: ICON_URL,
          tag: opts.tag || 'tdbg-ai',
          renotify: opts.renotify !== false,
          silent: Boolean(opts.silent),
          requireInteraction: false,
          vibrate: opts.silent ? undefined : [200, 100, 200],
          timestamp: Date.now(),
          data: { url: targetUrl },
        };
        await reg.showNotification(title, swOptions);
        return true;
      }
    }
  } catch {
    // Fallback to standard window Notification
  }

  try {
    const notif = new Notification(title, {
      body,
      icon: ICON_URL,
      tag: opts.tag || 'tdbg-ai',
      silent: Boolean(opts.silent),
    });
    notif.onclick = () => {
      try {
        window.focus();
        notif.close();
      } catch {
        // Ignore
      }
    };
    return true;
  } catch {
    return false;
  }
}

export function notifyIfBackground(opts: {
  title: string;
  body: string;
  tag?: string;
  sound?: boolean;
}): void {
  if (typeof document === 'undefined') return;
  if (!isNotificationsEnabled()) return;
  if (!document.hidden && document.hasFocus()) return;
  void sendAppNotification(opts);
}

const READ_NOTIFS_KEY = 'tdbg_read_notifs_v1';
const DISMISSED_NOTIFS_KEY = 'tdbg_dismissed_notifs_v1';
const TOASTED_NOTIFS_KEY = 'tdbg_toasted_notifs_v1';
const MAX_TRACKED_NOTIFS = 120;

function readIdList(key: string): string[] {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function writeIdList(key: string, ids: string[]): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(ids.slice(-MAX_TRACKED_NOTIFS)));
  } catch {
    // Ignore quota / privacy mode errors
  }
}

export function loadReadNotificationIds(): Set<string> {
  return new Set(readIdList(READ_NOTIFS_KEY));
}

export function markNotificationRead(id: string): Set<string> {
  const list = readIdList(READ_NOTIFS_KEY);
  if (!list.includes(id)) {
    list.push(id);
    writeIdList(READ_NOTIFS_KEY, list);
  }
  return new Set(list);
}

export function markAllNotificationsRead(ids: string[]): Set<string> {
  const merged = Array.from(new Set([...readIdList(READ_NOTIFS_KEY), ...ids]));
  writeIdList(READ_NOTIFS_KEY, merged);
  return new Set(merged);
}

export function loadDismissedNotificationIds(): Set<string> {
  return new Set(readIdList(DISMISSED_NOTIFS_KEY));
}

export function dismissNotification(id: string): Set<string> {
  const list = readIdList(DISMISSED_NOTIFS_KEY);
  if (!list.includes(id)) {
    list.push(id);
    writeIdList(DISMISSED_NOTIFS_KEY, list);
  }
  return new Set(list);
}

export function dismissAllNotifications(ids: string[]): Set<string> {
  const merged = Array.from(new Set([...readIdList(DISMISSED_NOTIFS_KEY), ...ids]));
  writeIdList(DISMISSED_NOTIFS_KEY, merged);
  return new Set(merged);
}

export function loadToastedNotificationIds(): Set<string> {
  return new Set(readIdList(TOASTED_NOTIFS_KEY));
}

export function markNotificationToasted(id: string): void {
  const list = readIdList(TOASTED_NOTIFS_KEY);
  if (!list.includes(id)) {
    list.push(id);
    writeIdList(TOASTED_NOTIFS_KEY, list);
  }
}

const VIEWED_NOTIFS_KEY = 'tdbg_viewed_notifs_v1';
const AUTO_PROMPT_KEY = 'tdbg_notif_autoprompt_ts_v1';
const NEXT_PROMPT_AT_KEY = 'tdbg_notif_next_prompt_at_v1';
const AUTO_PROMPT_COOLDOWN_MS = 24 * 60 * 60 * 1000; // 24h cooldown after allow/dismiss without denial
const DECLINE_PROMPT_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000; // 7-day cooldown when user explicitly declines

export function loadViewedNotificationIds(): Set<string> {
  return new Set(readIdList(VIEWED_NOTIFS_KEY));
}

export function markNotificationViewedLocally(id: string): void {
  const list = readIdList(VIEWED_NOTIFS_KEY);
  if (!list.includes(id)) {
    list.push(id);
    writeIdList(VIEWED_NOTIFS_KEY, list);
  }
}

export function shouldAutoPromptNotifications(): boolean {
  if (!isNotificationSupported() || Notification.permission !== 'default') {
    return false;
  }
  try {
    const nextAtRaw = window.localStorage.getItem(NEXT_PROMPT_AT_KEY);
    if (nextAtRaw) {
      const nextAt = Number(nextAtRaw);
      if (Number.isFinite(nextAt)) {
        return Date.now() >= nextAt;
      }
    }
    const raw = window.localStorage.getItem(AUTO_PROMPT_KEY);
    if (!raw) return true;
    const last = Number(raw);
    return !Number.isFinite(last) || Date.now() - last > AUTO_PROMPT_COOLDOWN_MS;
  } catch {
    return true;
  }
}

export function markAutoPromptNotificationsAttempted(): void {
  try {
    const now = Date.now();
    window.localStorage.setItem(AUTO_PROMPT_KEY, String(now));
    window.localStorage.setItem(NEXT_PROMPT_AT_KEY, String(now + AUTO_PROMPT_COOLDOWN_MS));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function markNotificationsPromptDeclined(): void {
  try {
    const now = Date.now();
    window.localStorage.setItem(AUTO_PROMPT_KEY, String(now));
    window.localStorage.setItem(NEXT_PROMPT_AT_KEY, String(now + DECLINE_PROMPT_COOLDOWN_MS));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

