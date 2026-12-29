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

export async function sendAppNotification(opts: {
  title: string;
  body: string;
  tag?: string;
}): Promise<boolean> {
  if (!isNotificationSupported() || Notification.permission !== 'granted') {
    return false;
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
}): void {
  if (typeof document === 'undefined') return;
  if (!isNotificationsEnabled()) return;
  if (!document.hidden && document.hasFocus()) return;
  void sendAppNotification(opts);
}
