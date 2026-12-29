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
}): Promise<boolean> {
  if (!isNotificationSupported() || Notification.permission !== 'granted') {
    return false;
  }

  if (opts.sound) {
    playSubtleNotificationChime();
  }

  const title = (opts.title || 'TDBG AI').slice(0, 80);
  const body = (opts.body || '').replace(/\s+/g, ' ').trim().slice(0, 180);

  // Prefer Service Worker notification when available (works cleanly on installed PWAs & Android Chrome)
  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg?.showNotification) {
        await reg.showNotification(title, {
          body,
          icon: ICON_URL,
          badge: ICON_URL,
          tag: opts.tag || 'tdbg-ai',
        });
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
