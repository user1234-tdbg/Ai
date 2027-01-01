import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  Bell,
  BellRing,
  Check,
  CheckCheck,
  ExternalLink,
  Eye,
  Info,
  Loader2,
  Send,
  Smartphone,
  Sparkles,
  RefreshCw,
  Trash2,
  Users,
  UserCheck,
  UserRound,
  X,
} from 'lucide-react';
import type { GoogleAccountInfo } from '../lib/auth.ts';
import {
  countAdminPushSubscriptions,
  createBroadcastNotification,
  deleteBroadcastNotification,
  setBroadcastNotificationActive,
} from '../lib/firestore.ts';
import {
  fetchPushServerConfig,
  sendAdminWebPushBroadcast,
  syncDevicePushSubscriptionDetailed,
} from '../lib/pushClient.ts';
import {
  getNotificationPermission,
  requestNotificationPermission,
  sendAppNotification,
} from '../lib/notifications.ts';
import type {
  BroadcastNotification,
  BroadcastNotificationKind,
  BroadcastNotificationTarget,
} from '../types/tdbg.ts';

function formatRelativeFr(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "À l'instant";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `il y a ${diffMin} min`;
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return `il y a ${diffH} h`;
  const diffD = Math.floor(diffH / 24);
  if (diffD === 1) return 'Hier';
  if (diffD < 7) return `il y a ${diffD} j`;
  try {
    return new Date(ts).toLocaleDateString('fr-FR', {
      day: 'numeric',
      month: 'short',
    });
  } catch {
    return '';
  }
}

const KIND_META: Record<
  BroadcastNotificationKind,
  { label: string; icon: typeof Info; accent: string; softBg: string }
> = {
  info: {
    label: 'Information',
    icon: Info,
    accent: 'text-sky-600 dark:text-sky-400',
    softBg: 'bg-sky-500/12',
  },
  feature: {
    label: 'Nouveauté',
    icon: Sparkles,
    accent: 'text-emerald-600 dark:text-emerald-400',
    softBg: 'bg-emerald-500/12',
  },
  update: {
    label: 'Mise à jour',
    icon: RefreshCw,
    accent: 'text-indigo-600 dark:text-indigo-400',
    softBg: 'bg-indigo-500/12',
  },
  alert: {
    label: 'Alerte',
    icon: AlertTriangle,
    accent: 'text-amber-600 dark:text-amber-400',
    softBg: 'bg-amber-500/12',
  },
};

const TARGET_META: Record<
  BroadcastNotificationTarget,
  { label: string; short: string; icon: typeof Users }
> = {
  all: { label: 'Tous (invités + comptes)', short: 'Tous', icon: Users },
  guests: { label: 'Invités uniquement', short: 'Invités', icon: UserRound },
  signed_in: { label: 'Comptes connectés', short: 'Connectés', icon: UserCheck },
};

interface NotificationBellButtonProps {
  unreadCount: number;
  onClick: () => void;
}

export function NotificationBellButton({
  unreadCount,
  onClick,
}: NotificationBellButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={
        unreadCount > 0
          ? `Notifications (${unreadCount} non lues)`
          : 'Notifications'
      }
      title="Notifications"
      className="relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-black/10 text-[#0D0D0D] transition-colors hover:bg-black/5 dark:border-white/12 dark:text-[#ECECEC] dark:hover:bg-[#2F2F2F]"
    >
      <Bell className="h-4 w-4" />
      {unreadCount > 0 && (
        <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-semibold leading-none text-white shadow-sm">
          {unreadCount > 9 ? '9+' : unreadCount}
        </span>
      )}
    </button>
  );
}

interface NotificationToastProps {
  notification: BroadcastNotification | null;
  onOpenInbox: () => void;
  onDismiss: (id: string) => void;
}

export function NotificationToast({
  notification,
  onOpenInbox,
  onDismiss,
}: NotificationToastProps) {
  if (!notification) return null;
  const meta = KIND_META[notification.kind] || KIND_META.info;
  const Icon = meta.icon;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed left-1/2 top-16 z-50 w-[calc(100vw-24px)] max-w-md -translate-x-1/2 rounded-2xl border border-black/12 bg-white/95 p-3.5 shadow-2xl backdrop-blur-md dark:border-white/15 dark:bg-[#262626]/95"
    >
      <div className="flex items-start gap-3">
        <div
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${meta.softBg} ${meta.accent}`}
        >
          <Icon className="h-4.5 w-4.5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <p className="truncate text-[13.5px] font-semibold text-[#0D0D0D] dark:text-[#ECECEC]">
              {notification.title}
            </p>
            <button
              type="button"
              onClick={() => onDismiss(notification.id)}
              aria-label="Fermer la notification"
              className="shrink-0 rounded-full p-1 text-[#8E8E8E] transition-colors hover:bg-black/8 hover:text-[#0D0D0D] dark:hover:bg-white/10 dark:hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <p className="mt-0.5 line-clamp-3 text-[12.5px] leading-relaxed text-[#4A4A4A] dark:text-[#C8C8C8]">
            {notification.body}
          </p>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            {notification.actionUrl && (
              <a
                href={notification.actionUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => onDismiss(notification.id)}
                className="inline-flex items-center gap-1 rounded-full bg-[#0D0D0D] px-3 py-1 text-[12px] font-medium text-white transition-opacity hover:opacity-90 dark:bg-[#ECECEC] dark:text-[#212121]"
              >
                <span>{notification.actionLabel || 'Ouvrir'}</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
            <button
              type="button"
              onClick={() => {
                onDismiss(notification.id);
                onOpenInbox();
              }}
              className="rounded-full border border-black/12 px-2.5 py-1 text-[12px] font-medium text-[#0D0D0D] transition-colors hover:bg-black/5 dark:border-white/15 dark:text-[#ECECEC] dark:hover:bg-white/10"
            >
              Voir tout
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

interface NotificationPermissionPromptProps {
  open: boolean;
  onAllow: () => void;
  onDecline: () => void;
}

export function NotificationPermissionPrompt({
  open,
  onAllow,
  onDecline,
}: NotificationPermissionPromptProps) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-live="polite"
      aria-label="Autorisation de notifications"
      className="fixed bottom-4 left-1/2 z-50 w-[calc(100vw-24px)] max-w-md -translate-x-1/2 rounded-2xl border border-black/12 bg-white/95 p-4 shadow-2xl backdrop-blur-md transition-all duration-200 motion-reduce:transition-none dark:border-white/15 dark:bg-[#262626]/95 sm:bottom-6"
    >
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0D0D0D]/8 text-[#0D0D0D] dark:bg-white/12 dark:text-[#ECECEC]">
          <BellRing className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-semibold leading-snug text-[#0D0D0D] dark:text-[#ECECEC]">
            Recevoir les nouvelles fonctionnalités de TDBG AI
          </p>
          <div className="mt-3 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onDecline}
              className="rounded-full border border-black/15 px-4 py-1.5 text-[13px] font-medium text-[#0D0D0D] transition-colors hover:bg-black/6 dark:border-white/18 dark:text-[#ECECEC] dark:hover:bg-white/10"
            >
              Refuser
            </button>
            <button
              type="button"
              onClick={onAllow}
              className="rounded-full bg-[#0D0D0D] px-4 py-1.5 text-[13px] font-medium text-white transition-opacity hover:opacity-90 dark:bg-[#ECECEC] dark:text-[#212121]"
            >
              Autoriser
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}


interface NotificationsModalProps {
  open: boolean;
  onClose: () => void;
  notifications: BroadcastNotification[];
  readIds: Set<string>;
  dismissedIds: Set<string>;
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
  onDismissNotif: (id: string) => void;
  onDismissAllNotifs: () => void;
  isAdmin: boolean;
  adminUid?: string;
  account?: GoogleAccountInfo | null;
}

export function NotificationsModal({
  open,
  onClose,
  notifications,
  readIds,
  dismissedIds,
  onMarkRead,
  onMarkAllRead,
  onDismissNotif,
  onDismissAllNotifs,
  isAdmin,
  adminUid,
  account,
}: NotificationsModalProps) {
  const [tab, setTab] = useState<'inbox' | 'admin'>('inbox');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [kind, setKind] = useState<BroadcastNotificationKind>('info');
  const [target, setTarget] = useState<BroadcastNotificationTarget>('all');
  const [actionLabel, setActionLabel] = useState('');
  const [actionUrl, setActionUrl] = useState('');
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [permState, setPermState] = useState<NotificationPermission | 'unsupported'>(() =>
    getNotificationPermission()
  );
  const [pushConfigured, setPushConfigured] = useState<boolean | null>(null);
  const [pushConfigError, setPushConfigError] = useState<string | null>(null);
  const [pushSubCount, setPushSubCount] = useState<number>(0);
  const [deviceSyncStatus, setDeviceSyncStatus] = useState<string | null>(null);
  const [syncingDevice, setSyncingDevice] = useState(false);
  const [testingPush, setTestingPush] = useState(false);

  const refreshAdminPushStatus = async (forceRefresh = false) => {
    const [cfg, count] = await Promise.all([
      fetchPushServerConfig(forceRefresh),
      countAdminPushSubscriptions(),
    ]);
    setPushConfigured(cfg.configured);
    setPushConfigError(cfg.error || null);
    setPushSubCount(count);
  };

  useEffect(() => {
    if (!open) return;
    setPermState(getNotificationPermission());
    setDeviceSyncStatus(null);
    if (!isAdmin) return;
    let cancelled = false;
    void Promise.all([fetchPushServerConfig(true), countAdminPushSubscriptions()]).then(
      ([cfg, count]) => {
        if (cancelled) return;
        setPushConfigured(cfg.configured);
        setPushConfigError(cfg.error || null);
        setPushSubCount(count);
      }
    );
    return () => {
      cancelled = true;
    };
  }, [open, isAdmin]);

  if (!open) return null;

  const visibleInbox = notifications.filter((n) => n.active && !dismissedIds.has(n.id));
  const unreadInInbox = visibleInbox.filter((n) => !readIds.has(n.id)).length;
  const totalViews = notifications.reduce((sum, n) => sum + (n.viewCount || 0), 0);
  const activeCount = notifications.filter((n) => n.active).length;

  const handleEnableDeviceAlerts = async () => {
    const res = await requestNotificationPermission();
    setPermState(res);
    if (res === 'granted' && account) {
      const syncRes = await syncDevicePushSubscriptionDetailed(account, true);
      if (syncRes.status === 'subscribed') {
        setDeviceSyncStatus('Appareil abonné aux alertes de la barre de notification.');
        if (isAdmin) void refreshAdminPushStatus(true);
      } else if (syncRes.error) {
        setDeviceSyncStatus(syncRes.error);
      }
    }
  };

  const handleSyncAdminDevice = async () => {
    if (!account) return;
    setSyncingDevice(true);
    setDeviceSyncStatus(null);
    setFeedback(null);
    try {
      let currentPerm = getNotificationPermission();
      if (currentPerm === 'default') {
        currentPerm = await requestNotificationPermission();
        setPermState(currentPerm);
      }
      if (currentPerm !== 'granted') {
        setDeviceSyncStatus(
          currentPerm === 'denied'
            ? 'Autorisation refusée dans les réglages du navigateur.'
            : 'Notifications non prises en charge sur ce navigateur.'
        );
        return;
      }
      const syncRes = await syncDevicePushSubscriptionDetailed(account, true);
      if (syncRes.status === 'subscribed') {
        setDeviceSyncStatus('Cet appareil est bien abonné et synchronisé.');
        await refreshAdminPushStatus(true);
      } else {
        setDeviceSyncStatus(syncRes.error || 'Synchronisation impossible sur cet appareil.');
      }
    } finally {
      setSyncingDevice(false);
    }
  };

  const handleTestOsNotification = async () => {
    setTestingPush(true);
    setFeedback(null);
    try {
      let currentPerm = getNotificationPermission();
      if (currentPerm === 'default') {
        currentPerm = await requestNotificationPermission();
        setPermState(currentPerm);
      }
      if (currentPerm !== 'granted') {
        setFeedback({
          type: 'err',
          text:
            currentPerm === 'denied'
              ? 'Autorisez les notifications TDBG AI dans les paramètres de votre navigateur/téléphone.'
              : 'Ce navigateur ne permet pas les notifications système.',
        });
        return;
      }

      const localShown = await sendAppNotification({
        title: 'Test · TDBG AI',
        body: 'Votre barre de notification fonctionne correctement !',
        tag: `tdbg-test-${Date.now()}`,
        sound: true,
        renotify: true,
      });

      if (localShown) {
        setFeedback({
          type: 'ok',
          text: 'Notification de test envoyée sur la barre système de cet appareil.',
        });
      } else {
        setFeedback({
          type: 'err',
          text: "Impossible d'afficher l'alerte système sur ce navigateur (vérifiez la version déployée sur https://tdbgai.vercel.app).",
        });
      }
    } finally {
      setTestingPush(false);
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !adminUid) return;
    setFeedback(null);

    const cleanTitle = title.trim();
    const cleanBody = body.trim();
    const cleanUrl = actionUrl.trim();
    const cleanLabel = actionLabel.trim();

    if (!cleanTitle || !cleanBody) {
      setFeedback({ type: 'err', text: 'Veuillez saisir un titre et un message.' });
      return;
    }
    if (cleanUrl && !/^https?:\/\/.+/i.test(cleanUrl)) {
      setFeedback({ type: 'err', text: 'Le lien doit commencer par https:// ou http://' });
      return;
    }

    setSending(true);
    try {
      const notifId = await createBroadcastNotification(adminUid, {
        title: cleanTitle,
        body: cleanBody,
        kind,
        target,
        actionLabel: cleanUrl ? cleanLabel || 'Ouvrir' : undefined,
        actionUrl: cleanUrl || undefined,
      });

      let feedbackType: 'ok' | 'err' = 'ok';
      let feedbackText = 'Notification envoyée en direct dans l’application.';
      try {
        const pushRes = await sendAdminWebPushBroadcast({
          title: cleanTitle,
          body: cleanBody,
          target,
          url: cleanUrl || '/',
          tag: `tdbg-broadcast-${notifId}`,
        });
        if (!pushRes.configured) {
          feedbackType = 'err';
          feedbackText = `Notification enregistrée dans l'app, mais Push système inactif : ${
            pushRes.error || 'Variables VAPID absentes sur Vercel.'
          }`;
        } else if (pushRes.total === 0) {
          feedbackText =
            "Notification envoyée dans l'app. Aucun appareil n'est encore abonné au Push système (cliquez sur « Activer cet appareil » ci-dessus sur https://tdbgai.vercel.app).";
        } else if (pushRes.sent > 0 && pushRes.failed === 0) {
          feedbackText = `Notification envoyée en direct (${pushRes.sent}/${pushRes.total} alerte${pushRes.sent > 1 ? 's' : ''} sur la barre système).`;
        } else if (pushRes.sent > 0 && pushRes.failed > 0) {
          feedbackText = `Notification envoyée (${pushRes.sent}/${pushRes.total} réussies, ${pushRes.failed} en échec${pushRes.error ? ` : ${pushRes.error}` : ''}).`;
        } else {
          feedbackType = 'err';
          feedbackText = `Notification enregistrée dans l'app, mais l'envoi vers la barre système a échoué (0/${pushRes.total})${pushRes.error ? ` : ${pushRes.error}` : '.'}`;
        }
      } catch (pushErr: any) {
        feedbackType = 'err';
        feedbackText = `Notification enregistrée dans l'app, mais erreur Push système : ${
          pushErr?.message || 'Erreur réseau.'
        }`;
      }

      if (getNotificationPermission() === 'granted') {
        void sendAppNotification({
          title: cleanTitle,
          body: cleanBody,
          tag: `tdbg-broadcast-${notifId}`,
          sound: true,
          url: cleanUrl || '/',
          renotify: true,
        });
      }

      setTitle('');
      setBody('');
      setActionLabel('');
      setActionUrl('');
      setKind('info');
      setTarget('all');
      setFeedback({
        type: feedbackType,
        text: feedbackText,
      });
      void refreshAdminPushStatus(false);
    } catch (err: any) {
      setFeedback({
        type: 'err',
        text: err?.message?.includes('permission')
          ? 'Autorisation refusée. Vérifiez que vous êtes connecté avec votre compte administrateur vérifié.'
          : err?.message || "Impossible d'envoyer la notification.",
      });
    } finally {
      setSending(false);
    }
  };

  const handleToggleArchive = async (notif: BroadcastNotification) => {
    setBusyId(notif.id);
    setFeedback(null);
    try {
      await setBroadcastNotificationActive(notif.id, !notif.active);
    } catch {
      setFeedback({ type: 'err', text: 'Impossible de modifier cette notification.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setBusyId(id);
    setFeedback(null);
    try {
      await deleteBroadcastNotification(id);
      setConfirmDeleteId(null);
    } catch {
      setFeedback({ type: 'err', text: 'Impossible de supprimer cette notification.' });
    } finally {
      setBusyId(null);
    }
  };

  const previewMeta = KIND_META[kind];
  const PreviewIcon = previewMeta.icon;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 backdrop-blur-[2px] sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Centre de notifications"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88dvh] w-full max-w-xl flex-col overflow-hidden rounded-3xl border border-black/10 bg-white text-[#0D0D0D] shadow-2xl dark:border-white/10 dark:bg-[#212121] dark:text-[#ECECEC]"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-black/8 px-5 py-4 dark:border-white/10">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-black/6 dark:bg-white/10">
              <BellRing className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2 className="text-[15px] font-semibold">Notifications</h2>
              <p className="text-[12px] text-[#8E8E8E]">
                {unreadInInbox > 0
                  ? `${unreadInInbox} non lue${unreadInInbox > 1 ? 's' : ''}`
                  : 'Tout est à jour'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {tab === 'inbox' && unreadInInbox > 0 && (
              <button
                type="button"
                onClick={onMarkAllRead}
                className="inline-flex items-center gap-1 rounded-full border border-black/10 px-2.5 py-1 text-[12px] font-medium text-[#5D5D5D] transition-colors hover:bg-black/5 hover:text-[#0D0D0D] dark:border-white/12 dark:text-[#B4B4B4] dark:hover:bg-white/10 dark:hover:text-white"
              >
                <CheckCheck className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Tout lire</span>
              </button>
            )}
            {tab === 'inbox' && visibleInbox.length > 0 && (
              <button
                type="button"
                onClick={onDismissAllNotifs}
                title="Supprimer toutes les notifications de la boîte de réception"
                className="inline-flex items-center gap-1 rounded-full border border-black/10 px-2.5 py-1 text-[12px] font-medium text-[#5D5D5D] transition-colors hover:border-red-500/30 hover:bg-red-500/10 hover:text-red-600 dark:border-white/12 dark:text-[#B4B4B4] dark:hover:text-red-400"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Tout supprimer</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Fermer"
              className="rounded-full p-2 text-[#8E8E8E] transition-colors hover:bg-black/8 hover:text-[#0D0D0D] dark:hover:bg-white/10 dark:hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Admin tabs */}
        {isAdmin && (
          <div className="flex shrink-0 gap-1 border-b border-black/8 px-5 py-2 dark:border-white/10">
            <button
              type="button"
              onClick={() => setTab('inbox')}
              className={`rounded-full px-3.5 py-1.5 text-[13px] font-medium transition-colors ${
                tab === 'inbox'
                  ? 'bg-[#0D0D0D] text-white dark:bg-[#ECECEC] dark:text-[#212121]'
                  : 'text-[#5D5D5D] hover:bg-black/5 dark:text-[#B4B4B4] dark:hover:bg-white/10'
              }`}
            >
              Boîte de réception
            </button>
            <button
              type="button"
              onClick={() => setTab('admin')}
              className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13px] font-medium transition-colors ${
                tab === 'admin'
                  ? 'bg-[#0D0D0D] text-white dark:bg-[#ECECEC] dark:text-[#212121]'
                  : 'text-[#5D5D5D] hover:bg-black/5 dark:text-[#B4B4B4] dark:hover:bg-white/10'
              }`}
            >
              <Send className="h-3.5 w-3.5" />
              <span>Envoyer (Admin)</span>
            </button>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {tab === 'inbox' ? (
            <div className="space-y-3">
              {visibleInbox.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-12 text-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-black/5 text-[#8E8E8E] dark:bg-white/8">
                    <Bell className="h-5 w-5" />
                  </div>
                  <p className="mt-3 text-[14px] font-medium">Aucune notification</p>
                  <p className="mt-1 max-w-xs text-[12.5px] text-[#8E8E8E]">
                    Les annonces et nouveautés de TDBG AI s&apos;afficheront ici en temps réel.
                  </p>
                </div>
              ) : (
                visibleInbox.map((n) => {
                  const meta = KIND_META[n.kind] || KIND_META.info;
                  const Icon = meta.icon;
                  const isUnread = !readIds.has(n.id);
                  return (
                    <div
                      key={n.id}
                      onClick={() => {
                        if (isUnread) onMarkRead(n.id);
                      }}
                      className={`group rounded-2xl border p-3.5 transition-colors ${
                        isUnread
                          ? 'cursor-pointer border-black/15 bg-black/[0.03] dark:border-white/20 dark:bg-white/[0.06]'
                          : 'border-black/8 bg-transparent dark:border-white/8'
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <div
                          className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${meta.softBg} ${meta.accent}`}
                        >
                          <Icon className="h-4 w-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-1.5">
                              {isUnread && (
                                <span
                                  aria-label="Non lue"
                                  className="h-2 w-2 shrink-0 rounded-full bg-red-500"
                                />
                              )}
                              <p className="truncate text-[13.5px] font-semibold">
                                {n.title}
                              </p>
                            </div>
                            <span className="shrink-0 text-[11px] text-[#8E8E8E]">
                              {formatRelativeFr(n.createdAt)}
                            </span>
                          </div>
                          <p className="mt-1 whitespace-pre-wrap text-[13px] leading-relaxed text-[#4A4A4A] dark:text-[#C8C8C8]">
                            {n.body}
                          </p>
                          <div className="mt-2.5 flex flex-wrap items-center gap-2">
                            {n.actionUrl && (
                              <a
                                href={n.actionUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onMarkRead(n.id);
                                }}
                                className="inline-flex items-center gap-1 rounded-full bg-[#0D0D0D] px-3 py-1 text-[12px] font-medium text-white transition-opacity hover:opacity-90 dark:bg-[#ECECEC] dark:text-[#212121]"
                              >
                                <span>{n.actionLabel || 'Ouvrir'}</span>
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            )}
                            {isUnread && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onMarkRead(n.id);
                                }}
                                className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[#8E8E8E] hover:text-[#0D0D0D] dark:hover:text-white"
                              >
                                <Check className="h-3 w-3" />
                                <span>Marquer comme lu</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onDismissNotif(n.id);
                              }}
                              title="Supprimer de la boîte de réception"
                              aria-label="Supprimer cette notification"
                              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-medium text-[#8E8E8E] transition-colors hover:bg-red-500/12 hover:text-red-600 dark:hover:text-red-400"
                            >
                              <Trash2 className="h-3 w-3" />
                              <span>Supprimer</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}

              {permState === 'default' && (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-black/10 bg-black/[0.025] p-3.5 dark:border-white/10 dark:bg-white/[0.04]">
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-medium">
                      Alertes sur cet appareil
                    </p>
                    <p className="text-[12px] text-[#8E8E8E]">
                      Recevez les annonces importantes même lorsque cet onglet est en arrière-plan.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleEnableDeviceAlerts()}
                    className="shrink-0 rounded-full bg-[#0D0D0D] px-3.5 py-1.5 text-[12px] font-medium text-white transition-opacity hover:opacity-90 dark:bg-[#ECECEC] dark:text-[#212121]"
                  >
                    Activer
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-5">
              <form onSubmit={(e) => void handleSend(e)} className="space-y-3.5">
                {/* Summary metrics for admin */}
                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-2xl border border-black/8 bg-black/[0.025] px-3 py-2.5 text-center dark:border-white/10 dark:bg-white/[0.04]">
                    <p className="text-[18px] font-semibold leading-tight tabular-nums">
                      {totalViews}
                    </p>
                    <p className="mt-0.5 text-[11px] text-[#8E8E8E]">
                      Vue{totalViews > 1 ? 's' : ''} unique{totalViews > 1 ? 's' : ''}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-black/8 bg-black/[0.025] px-3 py-2.5 text-center dark:border-white/10 dark:bg-white/[0.04]">
                    <p className="text-[18px] font-semibold leading-tight tabular-nums">
                      {activeCount}
                    </p>
                    <p className="mt-0.5 text-[11px] text-[#8E8E8E]">
                      Active{activeCount > 1 ? 's' : ''}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-black/8 bg-black/[0.025] px-3 py-2.5 text-center dark:border-white/10 dark:bg-white/[0.04]">
                    <p className="text-[18px] font-semibold leading-tight tabular-nums">
                      {notifications.length}
                    </p>
                    <p className="mt-0.5 text-[11px] text-[#8E8E8E]">
                      Envoyée{notifications.length > 1 ? 's' : ''}
                    </p>
                  </div>
                </div>

                <div className="space-y-2.5 rounded-2xl border border-black/10 bg-black/[0.025] px-3.5 py-3 text-[12px] leading-relaxed text-[#5D5D5D] dark:border-white/10 dark:bg-white/[0.04] dark:text-[#B4B4B4]">
                  <div className="flex items-start gap-2.5">
                    <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-[#0D0D0D] dark:text-[#ECECEC]" />
                    <div className="min-w-0 flex-1">
                      {pushConfigured === true ? (
                        <p>
                          <strong>Barre de notification active</strong> ·{' '}
                          {pushSubCount} appareil{pushSubCount > 1 ? 's' : ''} abonné{pushSubCount > 1 ? 's' : ''}{' '}
                          reçoivent vos alertes même lorsque l&apos;application est fermée.
                        </p>
                      ) : pushConfigured === false ? (
                        <p>
                          <strong>Push serveur inactif</strong> :{' '}
                          {pushConfigError ||
                            'Ajoutez VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY et VAPID_SUBJECT sur Vercel puis redéployez.'}
                        </p>
                      ) : (
                        <p>
                          Vérification de la configuration Push sur le serveur…
                        </p>
                      )}
                      {deviceSyncStatus && (
                        <p className="mt-1 font-medium text-[#0D0D0D] dark:text-[#ECECEC]">
                          {deviceSyncStatus}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <button
                      type="button"
                      disabled={syncingDevice}
                      onClick={() => void handleSyncAdminDevice()}
                      className="inline-flex items-center gap-1.5 rounded-full border border-black/15 bg-white px-3 py-1 text-[11.5px] font-medium text-[#0D0D0D] transition-colors hover:bg-black/5 disabled:opacity-50 dark:border-white/15 dark:bg-white/10 dark:text-[#ECECEC] dark:hover:bg-white/16"
                    >
                      {syncingDevice ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3 w-3" />
                      )}
                      <span>
                        {permState === 'granted'
                          ? 'Synchroniser cet appareil'
                          : 'Activer cet appareil'}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={testingPush}
                      onClick={() => void handleTestOsNotification()}
                      className="inline-flex items-center gap-1.5 rounded-full border border-black/15 bg-white px-3 py-1 text-[11.5px] font-medium text-[#0D0D0D] transition-colors hover:bg-black/5 disabled:opacity-50 dark:border-white/15 dark:bg-white/10 dark:text-[#ECECEC] dark:hover:bg-white/16"
                    >
                      {testingPush ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <BellRing className="h-3 w-3" />
                      )}
                      <span>Tester la barre</span>
                    </button>
                  </div>
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <label className="text-[12.5px] font-medium">Titre</label>
                    <span className="text-[11px] text-[#8E8E8E]">{title.length}/100</span>
                  </div>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value.slice(0, 100))}
                    placeholder="Ex. Nouvelle mise à jour TDBG AI"
                    className="w-full rounded-xl border border-black/12 bg-transparent px-3 py-2 text-[13.5px] outline-none transition-colors focus:border-black/35 dark:border-white/15 dark:focus:border-white/40"
                    required
                  />
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <label className="text-[12.5px] font-medium">Message</label>
                    <span className="text-[11px] text-[#8E8E8E]">{body.length}/600</span>
                  </div>
                  <textarea
                    rows={3}
                    value={body}
                    onChange={(e) => setBody(e.target.value.slice(0, 600))}
                    placeholder="Écrivez votre annonce claire et concise..."
                    className="w-full resize-none rounded-xl border border-black/12 bg-transparent px-3 py-2 text-[13.5px] outline-none transition-colors focus:border-black/35 dark:border-white/15 dark:focus:border-white/40"
                    required
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[12.5px] font-medium">Type</label>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(Object.keys(KIND_META) as BroadcastNotificationKind[]).map((k) => {
                        const km = KIND_META[k];
                        const KIcon = km.icon;
                        const active = kind === k;
                        return (
                          <button
                            key={k}
                            type="button"
                            onClick={() => setKind(k)}
                            className={`flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[12px] font-medium transition-colors ${
                              active
                                ? 'border-[#0D0D0D] bg-[#0D0D0D] text-white dark:border-[#ECECEC] dark:bg-[#ECECEC] dark:text-[#212121]'
                                : 'border-black/10 text-[#5D5D5D] hover:bg-black/5 dark:border-white/12 dark:text-[#B4B4B4] dark:hover:bg-white/10'
                            }`}
                          >
                            <KIcon className="h-3.5 w-3.5 shrink-0" />
                            <span className="truncate">{km.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-[12.5px] font-medium">Audience</label>
                    <div className="space-y-1.5">
                      {(Object.keys(TARGET_META) as BroadcastNotificationTarget[]).map((tg) => {
                        const tm = TARGET_META[tg];
                        const TIcon = tm.icon;
                        const active = target === tg;
                        return (
                          <button
                            key={tg}
                            type="button"
                            onClick={() => setTarget(tg)}
                            className={`flex w-full items-center gap-2 rounded-xl border px-2.5 py-1.5 text-[12px] font-medium transition-colors ${
                              active
                                ? 'border-[#0D0D0D] bg-[#0D0D0D] text-white dark:border-[#ECECEC] dark:bg-[#ECECEC] dark:text-[#212121]'
                                : 'border-black/10 text-[#5D5D5D] hover:bg-black/5 dark:border-white/12 dark:text-[#B4B4B4] dark:hover:bg-white/10'
                            }`}
                          >
                            <TIcon className="h-3.5 w-3.5 shrink-0" />
                            <span className="truncate">{tm.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[12px] font-medium text-[#5D5D5D] dark:text-[#B4B4B4]">
                      Bouton (optionnel)
                    </label>
                    <input
                      type="text"
                      value={actionLabel}
                      onChange={(e) => setActionLabel(e.target.value.slice(0, 40))}
                      placeholder="Ex. Découvrir"
                      className="w-full rounded-xl border border-black/12 bg-transparent px-3 py-1.5 text-[13px] outline-none focus:border-black/35 dark:border-white/15 dark:focus:border-white/40"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[12px] font-medium text-[#5D5D5D] dark:text-[#B4B4B4]">
                      Lien https:// (optionnel)
                    </label>
                    <input
                      type="url"
                      value={actionUrl}
                      onChange={(e) => setActionUrl(e.target.value.slice(0, 500))}
                      placeholder="https://tdbgai.vercel.app"
                      className="w-full rounded-xl border border-black/12 bg-transparent px-3 py-1.5 text-[13px] outline-none focus:border-black/35 dark:border-white/15 dark:focus:border-white/40"
                    />
                  </div>
                </div>

                {(title.trim() || body.trim()) && (
                  <div className="rounded-2xl border border-dashed border-black/15 p-3 dark:border-white/20">
                    <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-[#8E8E8E]">
                      Aperçu
                    </p>
                    <div className="flex items-start gap-2.5">
                      <div
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${previewMeta.softBg} ${previewMeta.accent}`}
                      >
                        <PreviewIcon className="h-4 w-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-[13px] font-semibold">
                          {title.trim() || 'Titre de la notification'}
                        </p>
                        <p className="mt-0.5 text-[12.5px] text-[#5D5D5D] dark:text-[#B4B4B4]">
                          {body.trim() || 'Votre message s’affichera ici.'}
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {feedback && (
                  <p
                    className={`rounded-xl px-3 py-2 text-[12.5px] font-medium ${
                      feedback.type === 'ok'
                        ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                        : 'bg-red-500/12 text-red-700 dark:text-red-300'
                    }`}
                  >
                    {feedback.text}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={sending || !title.trim() || !body.trim()}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#0D0D0D] px-4 py-2.5 text-[13.5px] font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-[#ECECEC] dark:text-[#212121]"
                >
                  {sending ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Envoi en cours…</span>
                    </>
                  ) : (
                    <>
                      <Send className="h-4 w-4" />
                      <span>Envoyer maintenant</span>
                    </>
                  )}
                </button>
              </form>

              {/* Sent history */}
              <div className="border-t border-black/8 pt-4 dark:border-white/10">
                <h3 className="mb-2.5 text-[13px] font-semibold">
                  Historique des envois ({notifications.length})
                </h3>
                {notifications.length === 0 ? (
                  <p className="text-[12.5px] text-[#8E8E8E]">
                    Aucune notification envoyée pour le moment.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {notifications.map((n) => {
                      const tm = TARGET_META[n.target] || TARGET_META.all;
                      const busy = busyId === n.id;
                      return (
                        <div
                          key={n.id}
                          className={`flex items-start justify-between gap-3 rounded-2xl border p-3 ${
                            n.active
                              ? 'border-black/10 dark:border-white/12'
                              : 'border-dashed border-black/10 opacity-65 dark:border-white/10'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <p className="truncate text-[13px] font-semibold">{n.title}</p>
                              <span className="rounded-md bg-black/6 px-1.5 py-0.5 text-[10.5px] font-medium text-[#5D5D5D] dark:bg-white/10 dark:text-[#B4B4B4]">
                                {tm.short}
                              </span>
                              {!n.active && (
                                <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10.5px] font-medium text-amber-700 dark:text-amber-300">
                                  Archivée
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 line-clamp-2 text-[12px] text-[#666] dark:text-[#A8A8A8]">
                              {n.body}
                            </p>
                            <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[11px] text-[#8E8E8E]">
                              <span>{formatRelativeFr(n.createdAt)}</span>
                              <span
                                className="inline-flex items-center gap-1 font-medium text-[#5D5D5D] dark:text-[#C8C8C8]"
                                title="Nombre d'utilisateurs et invités uniques ayant vu cette notification"
                              >
                                <Eye className="h-3.5 w-3.5" />
                                <span>
                                  {n.viewCount || 0} vue{(n.viewCount || 0) > 1 ? 's' : ''}
                                </span>
                              </span>
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleToggleArchive(n)}
                              title={n.active ? 'Archiver (masquer aux utilisateurs)' : 'Réactiver'}
                              aria-label={n.active ? 'Archiver' : 'Réactiver'}
                              className="rounded-lg p-1.5 text-[#5D5D5D] transition-colors hover:bg-black/8 dark:text-[#B4B4B4] dark:hover:bg-white/10"
                            >
                              {n.active ? (
                                <Archive className="h-4 w-4" />
                              ) : (
                                <ArchiveRestore className="h-4 w-4" />
                              )}
                            </button>

                            {confirmDeleteId === n.id ? (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleDelete(n.id)}
                                className="rounded-lg bg-red-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-red-700"
                              >
                                Supprimer
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => setConfirmDeleteId(n.id)}
                                title="Supprimer définitivement"
                                aria-label="Supprimer"
                                className="rounded-lg p-1.5 text-[#5D5D5D] transition-colors hover:bg-red-500/12 hover:text-red-600 dark:text-[#B4B4B4] dark:hover:text-red-400"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
