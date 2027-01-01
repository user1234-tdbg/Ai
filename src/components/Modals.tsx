import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  Blocks,
  Check,
  Database,
  Download,
  ExternalLink,
  FileText,
  Globe,
  Image as ImageIcon,
  LogOut,
  MessageSquare,
  Mic,
  Plus,
  Search,
  Settings,
  Shield,
  Sparkles,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { BILLING_WHATSAPP_NUMBER, COMPARISON_ROWS, PLANS, type PlanDefinition } from '../lib/constants.ts';
import type { GoogleAccountInfo } from '../lib/auth.ts';
import { formatBytes } from '../lib/files.ts';
import { resolveLang, UI_TEXT } from '../lib/i18n.ts';
import { downloadImageAsPng } from '../lib/imageGallery.ts';
import {
  getNotificationPermission,
  isNotificationsEnabled,
  isNotificationSupported,
  requestNotificationPermission,
  sendAppNotification,
  setNotificationsEnabled,
} from '../lib/notifications.ts';
import { syncDevicePushSubscription } from '../lib/pushClient.ts';
import {
  deleteSubscription,
  grantSubscription,
  isSubscriptionCurrentlyActive,
  setSubscriptionActive,
  subscribeAdminSubscriptions,
} from '../lib/firestore.ts';
import type {
  AccentColorId,
  Conversation,
  ModelEngineId,
  ResponseStyle,
  StoredFileRecord,
  SubscriptionPlanId,
  SubscriptionRecord,
  ThinkingLevel,
  UserProfile,
  VoiceId,
} from '../types/tdbg.ts';

function ModalBackdrop({
  onClose,
  children,
  maxWidth = 'max-w-xl',
}: {
  onClose: () => void;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className={`w-full ${maxWidth} overflow-hidden rounded-2xl border border-black/10 bg-white text-[#0D0D0D] shadow-2xl dark:border-white/10 dark:bg-[#2F2F2F] dark:text-[#ECECEC]`}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}

/* 1. ChatGPT Search Modal */
export function SearchModal({
  conversations,
  onClose,
  onSelectConversation,
}: {
  conversations: Conversation[];
  onClose: () => void;
  onSelectConversation: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const sorted = [...conversations].sort((a, b) => b.updatedAt - a.updatedAt);
    if (!q) return sorted.slice(0, 12);
    return sorted.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.messages.some((m) => m.content.toLowerCase().includes(q))
    );
  }, [conversations, query]);

  return (
    <ModalBackdrop onClose={onClose} maxWidth="max-w-lg">
      <div className="flex items-center gap-3 border-b border-black/8 px-4 py-3.5 dark:border-white/10">
        <Search className="h-4 w-4 shrink-0 text-[#8E8E8E]" />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Rechercher des chats…"
          className="flex-1 bg-transparent text-[15px] text-[#0D0D0D] placeholder:text-[#8E8E8E] focus:outline-none dark:text-[#ECECEC]"
        />
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1 text-[#8E8E8E] hover:bg-black/5 dark:hover:bg-white/10"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="max-h-[360px] overflow-y-auto p-2">
        {results.length === 0 ? (
          <p className="py-10 text-center text-sm text-[#8E8E8E]">Aucun résultat trouvé.</p>
        ) : (
          results.map((conv) => (
            <button
              key={conv.id}
              type="button"
              onClick={() => {
                onSelectConversation(conv.id);
                onClose();
              }}
              className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-black/5 dark:hover:bg-white/10"
            >
              <MessageSquare className="h-4 w-4 shrink-0 text-[#8E8E8E]" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{conv.title}</p>
                <p className="truncate text-xs text-[#8E8E8E]">
                  {new Date(conv.updatedAt).toLocaleDateString('fr-FR')} · {conv.messages.length} msg
                </p>
              </div>
            </button>
          ))
        )}
      </div>
    </ModalBackdrop>
  );
}

/* 2. ChatGPT Library Modal (Uploaded Files & Images) */
export function LibraryModal({
  storedFiles,
  onDeleteFile,
  onClose,
}: {
  storedFiles: StoredFileRecord[];
  onDeleteFile: (id: string) => void;
  onClose: () => void;
}) {
  const [filter, setFilter] = useState<'all' | 'generated' | 'uploaded'>('all');
  const [previewItem, setPreviewItem] = useState<StoredFileRecord | null>(null);

  const visibleFiles = useMemo(() => {
    if (filter === 'generated') {
      return storedFiles.filter((f) => f.source === 'generated');
    }
    if (filter === 'uploaded') {
      return storedFiles.filter((f) => f.source !== 'generated');
    }
    return storedFiles;
  }, [filter, storedFiles]);

  const generatedCount = useMemo(
    () => storedFiles.filter((f) => f.source === 'generated').length,
    [storedFiles]
  );

  return (
    <ModalBackdrop onClose={onClose} maxWidth="max-w-2xl">
      <div className="flex items-center justify-between border-b border-black/8 px-5 py-4 dark:border-white/10">
        <div>
          <h2 className="text-base font-semibold">Bibliothèque &amp; images générées</h2>
          <p className="text-xs text-[#8E8E8E]">
            {storedFiles.length} élément{storedFiles.length > 1 ? 's' : ''} enregistré{storedFiles.length > 1 ? 's' : ''}
            {generatedCount > 0 ? ` · ${generatedCount} image${generatedCount > 1 ? 's' : ''} générée${generatedCount > 1 ? 's' : ''}` : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1 text-[#8E8E8E] hover:bg-black/5 dark:hover:bg-white/10"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex gap-1.5 border-b border-black/8 px-5 py-2.5 dark:border-white/10">
        {(
          [
            { id: 'all', label: 'Tous' },
            { id: 'generated', label: 'Images générées' },
            { id: 'uploaded', label: 'Fichiers importés' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilter(tab.id)}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
              filter === tab.id
                ? 'bg-[#0D0D0D] text-white dark:bg-[#ECECEC] dark:text-[#212121]'
                : 'text-[#5D5D5D] hover:bg-black/5 dark:text-[#B4B4B4] dark:hover:bg-white/10'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="max-h-[440px] overflow-y-auto p-4">
        {visibleFiles.length === 0 ? (
          <div className="py-12 text-center text-sm text-[#8E8E8E]">
            <ImageIcon className="mx-auto mb-2.5 h-8 w-8 opacity-50" />
            <p>
              {filter === 'generated'
                ? 'Les images créées par TDBG AI apparaîtront ici automatiquement.'
                : 'Les PDF, images, Word, Excel et PowerPoint envoyés dans vos chats apparaîtront ici.'}
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-black/8 dark:divide-white/8">
            {visibleFiles.map((f) => (
              <li key={f.id} className="flex items-center justify-between gap-3 py-3">
                <div className="flex min-w-0 items-center gap-3">
                  {f.previewDataUrl ? (
                    <button
                      type="button"
                      onClick={() => setPreviewItem(f)}
                      className="h-12 w-12 shrink-0 overflow-hidden rounded-lg border border-black/10 bg-black/5 transition-opacity hover:opacity-85 dark:border-white/10 dark:bg-white/5"
                    >
                      <img
                        src={f.previewDataUrl}
                        alt={f.name}
                        className="h-full w-full object-cover"
                      />
                    </button>
                  ) : (
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-black/5 dark:bg-white/8">
                      {f.kind === 'image' ? (
                        <ImageIcon className="h-4 w-4 text-[#5D5D5D] dark:text-[#B4B4B4]" />
                      ) : (
                        <FileText className="h-4 w-4 text-[#5D5D5D] dark:text-[#B4B4B4]" />
                      )}
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{f.name}</p>
                    <p className="text-xs text-[#8E8E8E]">
                      {f.summary || formatBytes(f.size)} ·{' '}
                      {new Date(f.uploadedAt).toLocaleDateString('fr-FR')}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {f.previewDataUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        void downloadImageAsPng(f.previewDataUrl!, f.name.replace(/\.[^.]+$/, ''));
                      }}
                      aria-label="Télécharger l'image"
                      className="rounded-md p-1.5 text-[#8E8E8E] hover:bg-black/5 hover:text-[#0D0D0D] dark:hover:bg-white/10 dark:hover:text-white"
                    >
                      <Download className="h-4 w-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onDeleteFile(f.id)}
                    aria-label="Supprimer"
                    className="rounded-md p-1.5 text-[#8E8E8E] hover:text-red-500"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {previewItem?.previewDataUrl && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-4"
          onClick={() => setPreviewItem(null)}
        >
          <div
            className="relative max-h-[85vh] max-w-2xl overflow-hidden rounded-2xl bg-[#181818] p-3"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={previewItem.previewDataUrl}
              alt={previewItem.name}
              className="max-h-[72vh] w-auto rounded-xl object-contain"
            />
            <div className="mt-2.5 flex items-center justify-between gap-3 px-1">
              <p className="truncate text-xs text-white/85">{previewItem.name}</p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    void downloadImageAsPng(
                      previewItem.previewDataUrl!,
                      previewItem.name.replace(/\.[^.]+$/, '')
                    );
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#ECECEC] px-3 py-1.5 text-xs font-medium text-[#212121]"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Télécharger</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewItem(null)}
                  className="rounded-lg bg-white/10 p-1.5 text-white hover:bg-white/20"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </ModalBackdrop>
  );
}

/* 3. ChatGPT-Parity Settings Modal */
function ToggleSwitch({
  checked,
  disabled,
  onChange,
  label,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-45 ${
        checked
          ? 'bg-[var(--tdbg-accent)]'
          : 'bg-black/15 dark:bg-white/20'
      }`}
    >
      <span
        className={`inline-block h-4.5 w-4.5 transform rounded-full shadow transition-transform ${
          checked
            ? 'translate-x-5.5 bg-[var(--tdbg-accent-fg)]'
            : 'translate-x-1 bg-white'
        }`}
      />
    </button>
  );
}

const ACCENT_OPTIONS: Array<{ id: AccentColorId; label: string; dot: string }> = [
  { id: 'default', label: 'Par défaut', dot: 'bg-[#0D0D0D] dark:bg-[#ECECEC]' },
  { id: 'emerald', label: 'Émeraude', dot: 'bg-[#10A37F]' },
  { id: 'blue', label: 'Bleu', dot: 'bg-[#2563EB]' },
  { id: 'purple', label: 'Violet', dot: 'bg-[#7C3AED]' },
  { id: 'slate', label: 'Ardoise', dot: 'bg-[#64748B]' },
];

const VOICE_OPTIONS_SETTINGS: Array<{ id: VoiceId; label: string; desc: string }> = [
  { id: 'Charon', label: 'Charon', desc: 'Grave & posée' },
  { id: 'Zephyr', label: 'Zephyr', desc: 'Naturelle & chaleureuse' },
  { id: 'Kore', label: 'Kore', desc: 'Claire & posée' },
  { id: 'Puck', label: 'Puck', desc: 'Dynamique & vive' },
  { id: 'Aoede', label: 'Aoede', desc: 'Douce & fluide' },
  { id: 'Fenrir', label: 'Fenrir', desc: 'Assurée & expressive' },
];

const PERSONALITY_TRAITS = ['Direct', 'Pédagogue', 'Structuré', 'Créatif', 'Chaleureux', 'Analytique'];

export function SettingsModal({
  profile,
  conversations,
  storedFiles,
  googleUser,
  onSignOut,
  onOpenPricing,
  onUpdateProfile,
  onClearAllData,
  onClose,
}: {
  profile: UserProfile;
  conversations: Conversation[];
  storedFiles: StoredFileRecord[];
  googleUser?: GoogleAccountInfo | null;
  onSignOut?: () => void;
  onOpenPricing?: () => void;
  onUpdateProfile: (patch: Partial<UserProfile>) => void;
  onClearAllData: () => void;
  onClose: () => void;
}) {
  type TabId =
    | 'general'
    | 'notifications'
    | 'personalization'
    | 'voice'
    | 'data'
    | 'apps'
    | 'security'
    | 'account';

  const [tab, setTab] = useState<TabId>('general');
  const [nameDraft, setNameDraft] = useState(profile.name);
  const [instrDraft, setInstrDraft] = useState(profile.customInstructions);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);
  const [memDraft, setMemDraft] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [notifPerm, setNotifPerm] = useState(() => getNotificationPermission());
  const [notifEnabled, setNotifEnabled] = useState(() => isNotificationsEnabled());
  const [notifFeedback, setNotifFeedback] = useState<string | null>(null);

  const t = UI_TEXT[resolveLang(profile.language)];
  const ts = t.s;

  const flashSaved = (msg: string = ts.saved) => {
    setSavedBanner(msg);
    window.setTimeout(() => setSavedBanner(null), 1800);
  };

  const handleToggleNotifications = async () => {
    setNotifFeedback(null);
    if (!isNotificationSupported()) {
      setNotifFeedback(ts.notifUnsupported);
      return;
    }
    if (notifPerm === 'granted') {
      const next = !notifEnabled;
      setNotificationsEnabled(next);
      setNotifEnabled(next);
      onUpdateProfile({ notifyResponses: next });
      setNotifFeedback(next ? ts.notifActive : ts.notifPrompt);
      return;
    }
    const res = await requestNotificationPermission();
    setNotifPerm(res);
    setNotifEnabled(res === 'granted');
    if (res === 'granted') {
      onUpdateProfile({ notifyResponses: true });
      setNotifFeedback(ts.notifActive);
      if (googleUser?.uid) {
        void syncDevicePushSubscription(googleUser);
      }
      void sendAppNotification({
        title: 'TDBG AI',
        body: ts.notifActive,
        tag: 'tdbg-welcome',
        sound: Boolean(profile.notifySound),
      });
    } else if (res === 'denied') {
      setNotifFeedback(ts.notifDenied);
    }
  };

  const handleTestNotification = async () => {
    const ok = await sendAppNotification({
      title: 'TDBG AI — Test',
      body: ts.notifActive,
      tag: 'tdbg-test',
      sound: Boolean(profile.notifySound),
    });
    setNotifFeedback(ok ? ts.notifActive : ts.notifPrompt);
  };

  const exportJson = () => {
    const blob = new Blob(
      [JSON.stringify({ profile, conversations, storedFiles }, null, 2)],
      { type: 'application/json' }
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'tdbg-ai-export.json';
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const toggleTrait = (trait: string) => {
    const current = profile.personalityTraits || [];
    const next = current.includes(trait)
      ? current.filter((t) => t !== trait)
      : [...current, trait].slice(0, 4);
    onUpdateProfile({ personalityTraits: next });
  };

  const currentPlanDef = PLANS.find((p) => p.id === profile.plan) || PLANS[0];
  const isGoogleConnected = Boolean(googleUser && !googleUser.isAnonymous);

  const navItems: Array<{ id: TabId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'general', label: t.tabs.general, icon: Settings },
    { id: 'notifications', label: t.tabs.notifications, icon: Bell },
    { id: 'personalization', label: t.tabs.personalization, icon: Sparkles },
    { id: 'voice', label: t.tabs.voice, icon: Mic },
    { id: 'data', label: t.tabs.data, icon: Database },
    { id: 'apps', label: t.tabs.apps, icon: Blocks },
    { id: 'security', label: t.tabs.security, icon: Shield },
    { id: 'account', label: t.tabs.account, icon: User },
  ];

  const selectClass =
    'rounded-lg border border-black/10 bg-black/4 px-3 py-1.5 text-xs focus:outline-none dark:border-white/10 dark:bg-[#212121]';

  const rowClass =
    'flex items-center justify-between gap-4 border-b border-black/8 py-3 first:pt-0 last:border-b-0 dark:border-white/8';

  return (
    <ModalBackdrop onClose={onClose} maxWidth="max-w-3xl">
      <div className="flex items-center justify-between border-b border-black/8 px-5 py-4 dark:border-white/10">
        <div className="flex items-center gap-2.5">
          <h2 className="text-base font-semibold">{t.settings}</h2>
          {savedBanner && (
            <span className="rounded-full bg-[var(--tdbg-accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--tdbg-accent-link)]">
              {savedBanner}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1 text-[#8E8E8E] hover:bg-black/5 dark:hover:bg-white/10"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="grid max-h-[78vh] min-h-[420px] sm:grid-cols-[205px_1fr]">
        <div className="flex gap-1 overflow-x-auto border-b border-black/8 p-2 dark:border-white/10 sm:flex-col sm:overflow-x-visible sm:overflow-y-auto sm:border-b-0 sm:border-r">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`flex shrink-0 items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[13px] font-medium whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-black/8 text-[#0D0D0D] dark:bg-white/12 dark:text-white'
                    : 'text-[#5D5D5D] hover:bg-black/5 dark:text-[#B4B4B4] dark:hover:bg-white/8'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0 opacity-80" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        <div className="overflow-y-auto p-5 text-sm">
          {tab === 'general' && (
            <div>
              <div className={rowClass}>
                <div>
                  <p className="font-medium">{ts.appearance}</p>
                  <p className="text-[11px] text-[#8E8E8E]">{ts.appearanceDesc}</p>
                </div>
                <select
                  value={profile.themeMode || 'system'}
                  onChange={(e) => {
                    const next = e.target.value as 'system' | 'light' | 'dark';
                    const resolvedTheme: 'dark' | 'light' =
                      next === 'system'
                        ? window.matchMedia?.('(prefers-color-scheme: dark)').matches
                          ? 'dark'
                          : 'light'
                        : next;
                    onUpdateProfile({ themeMode: next, theme: resolvedTheme });
                    flashSaved();
                  }}
                  className={selectClass}
                >
                  <option value="system">{ts.themeSystem}</option>
                  <option value="light">{ts.themeLight}</option>
                  <option value="dark">{ts.themeDark}</option>
                </select>
              </div>

              <div className={rowClass}>
                <div>
                  <p className="font-medium">{ts.accent}</p>
                  <p className="text-[11px] text-[#8E8E8E]">
                    {ts.active} : {t.accents[profile.accentColor || 'blue']}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  {ACCENT_OPTIONS.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      title={t.accents[a.id]}
                      aria-label={`${ts.accent} : ${t.accents[a.id]}`}
                      aria-pressed={(profile.accentColor || 'blue') === a.id}
                      onClick={() => {
                        onUpdateProfile({ accentColor: a.id });
                        flashSaved();
                      }}
                      className={`flex h-7 w-7 items-center justify-center rounded-full border transition-all ${
                        (profile.accentColor || 'blue') === a.id
                          ? 'scale-105 border-[var(--tdbg-accent)] ring-2 ring-[var(--tdbg-accent-soft)]'
                          : 'border-black/10 hover:scale-105 dark:border-white/15'
                      }`}
                    >
                      <span className={`h-4 w-4 rounded-full ${a.dot}`} />
                    </button>
                  ))}
                </div>
              </div>

              <div className={rowClass}>
                <div>
                  <p className="font-medium">{ts.language}</p>
                  <p className="text-[11px] text-[#8E8E8E]">{ts.languageDesc}</p>
                </div>
                <select
                  value={profile.language}
                  onChange={(e) => {
                    onUpdateProfile({ language: e.target.value as UserProfile['language'] });
                    flashSaved();
                  }}
                  className={selectClass}
                >
                  <option value="fr">Français</option>
                  <option value="en">English</option>
                  <option value="es">Español</option>
                </select>
              </div>

              <div className={rowClass}>
                <div>
                  <p className="font-medium">{ts.spokenLanguage}</p>
                  <p className="text-[11px] text-[#8E8E8E]">{ts.spokenLanguageDesc}</p>
                </div>
                <select
                  value={profile.spokenLanguage || 'auto'}
                  onChange={(e) => {
                    onUpdateProfile({
                      spokenLanguage: e.target.value as NonNullable<UserProfile['spokenLanguage']>,
                    });
                    flashSaved();
                  }}
                  className={selectClass}
                >
                  <option value="auto">{ts.autoDetect}</option>
                  <option value="fr">Français</option>
                  <option value="en">English</option>
                  <option value="es">Español</option>
                </select>
              </div>

              <div className={rowClass}>
                <div>
                  <p className="font-medium">{ts.defaultMode}</p>
                  <p className="text-[11px] text-[#8E8E8E]">{ts.defaultModeDesc}</p>
                </div>
                <select
                  value={profile.defaultModel}
                  onChange={(e) => {
                    onUpdateProfile({ defaultModel: e.target.value as ModelEngineId });
                    flashSaved();
                  }}
                  className={selectClass}
                >
                  <option value="auto">TDBG AI (Auto)</option>
                  <option value="research">TDBG Research</option>
                  <option value="developer">TDBG Code</option>
                  <option value="document">TDBG Document</option>
                  <option value="creative">TDBG Creative</option>
                </select>
              </div>

              <div className={rowClass}>
                <div>
                  <p className="font-medium">{ts.responseStyle}</p>
                  <p className="text-[11px] text-[#8E8E8E]">{ts.responseStyleDesc}</p>
                </div>
                <select
                  value={profile.defaultStyle}
                  onChange={(e) => {
                    onUpdateProfile({ defaultStyle: e.target.value as ResponseStyle });
                    flashSaved();
                  }}
                  className={selectClass}
                >
                  <option value="concise">{ts.concise}</option>
                  <option value="balanced">{ts.balanced}</option>
                  <option value="detailed">{ts.detailed}</option>
                </select>
              </div>

              <div className={rowClass}>
                <div>
                  <p className="font-medium">{ts.thinkingLevel}</p>
                  <p className="text-[11px] text-[#8E8E8E]">{ts.thinkingLevelDesc}</p>
                </div>
                <select
                  value={profile.defaultThinkingLevel}
                  onChange={(e) => {
                    onUpdateProfile({ defaultThinkingLevel: e.target.value as ThinkingLevel });
                    flashSaved();
                  }}
                  className={selectClass}
                >
                  <option value="minimal">{ts.fast}</option>
                  <option value="low">{ts.standard}</option>
                  <option value="medium">{ts.medium}</option>
                  <option value="high">{ts.deep}</option>
                </select>
              </div>

              <div className={rowClass}>
                <div>
                  <p className="font-medium">{ts.followUpsTitle}</p>
                  <p className="text-[11px] text-[#8E8E8E]">{ts.followUpsDesc}</p>
                </div>
                <ToggleSwitch
                  checked={profile.showFollowUps !== false}
                  onChange={(next) => {
                    onUpdateProfile({ showFollowUps: next });
                    flashSaved();
                  }}
                  label={ts.followUpsTitle}
                />
              </div>

              <div className={rowClass}>
                <div>
                  <p className="font-medium">{ts.alwaysCodeTitle}</p>
                  <p className="text-[11px] text-[#8E8E8E]">{ts.alwaysCodeDesc}</p>
                </div>
                <ToggleSwitch
                  checked={Boolean(profile.alwaysShowCode)}
                  onChange={(next) => {
                    onUpdateProfile({ alwaysShowCode: next });
                    flashSaved();
                  }}
                  label={ts.alwaysCodeTitle}
                />
              </div>
            </div>
          )}

          {tab === 'notifications' && (
            <div>
              <div className={rowClass}>
                <div className="min-w-0">
                  <p className="font-medium">{ts.chatReplies}</p>
                  <p className="text-[11px] text-[#8E8E8E]">
                    {notifPerm === 'unsupported'
                      ? ts.notifUnsupported
                      : notifPerm === 'denied'
                      ? ts.notifDenied
                      : notifEnabled
                      ? ts.notifActive
                      : ts.notifPrompt}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {notifPerm === 'granted' && notifEnabled && (
                    <button
                      type="button"
                      onClick={handleTestNotification}
                      className="rounded-lg border border-black/15 px-2.5 py-1 text-[11px] font-medium hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10"
                    >
                      {ts.test}
                    </button>
                  )}
                  <ToggleSwitch
                    checked={notifEnabled && profile.notifyResponses !== false}
                    disabled={notifPerm === 'unsupported' || notifPerm === 'denied'}
                    onChange={() => void handleToggleNotifications()}
                    label={ts.chatReplies}
                  />
                </div>
              </div>

              <div className={rowClass}>
                <div>
                  <p className="font-medium">{ts.longTasks}</p>
                  <p className="text-[11px] text-[#8E8E8E]">{ts.longTasksDesc}</p>
                </div>
                <ToggleSwitch
                  checked={profile.notifyTasks !== false}
                  onChange={(next) => {
                    onUpdateProfile({ notifyTasks: next });
                    flashSaved();
                  }}
                  label={ts.longTasks}
                />
              </div>

              <div className={rowClass}>
                <div>
                  <p className="font-medium">{ts.subtleSound}</p>
                  <p className="text-[11px] text-[#8E8E8E]">{ts.subtleSoundDesc}</p>
                </div>
                <ToggleSwitch
                  checked={Boolean(profile.notifySound)}
                  onChange={(next) => {
                    onUpdateProfile({ notifySound: next });
                    flashSaved();
                  }}
                  label={ts.subtleSound}
                />
              </div>

              {notifFeedback && (
                <p className="mt-3 text-xs font-medium text-[var(--tdbg-accent-link)]">{notifFeedback}</p>
              )}
            </div>
          )}

          {tab === 'personalization' && (
            <div className="space-y-4">
              <div className={rowClass}>
                <div>
                  <p className="flex items-center gap-1.5 font-medium">
                    <Globe className="h-3.5 w-3.5 text-[var(--tdbg-accent-link)]" />
                    {ts.autoWebSearch}
                  </p>
                  <p className="text-[11px] text-[#8E8E8E]">{ts.autoWebSearchDesc}</p>
                </div>
                <ToggleSwitch
                  checked={profile.autoWebSearch !== false}
                  onChange={(next) => {
                    onUpdateProfile({ autoWebSearch: next });
                    flashSaved();
                  }}
                  label={ts.autoWebSearch}
                />
              </div>

              <div className="space-y-2 border-b border-black/8 pb-4 dark:border-white/8">
                <p className="text-xs font-medium">{ts.personalityTraits}</p>
                <div className="flex flex-wrap gap-1.5">
                  {PERSONALITY_TRAITS.map((trait) => {
                    const selected = (profile.personalityTraits || []).includes(trait);
                    return (
                      <button
                        key={trait}
                        type="button"
                        onClick={() => {
                          toggleTrait(trait);
                          flashSaved();
                        }}
                        className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                          selected
                            ? 'border-[var(--tdbg-accent)] bg-[var(--tdbg-accent)] text-[var(--tdbg-accent-fg)]'
                            : 'border-black/12 text-[#5D5D5D] hover:bg-black/5 dark:border-white/15 dark:text-[#B4B4B4] dark:hover:bg-white/10'
                        }`}
                      >
                        {trait}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5 border-b border-black/8 pb-4 dark:border-white/8">
                <label className="text-xs font-medium">{ts.customInstructions}</label>
                <textarea
                  value={instrDraft}
                  onChange={(e) => setInstrDraft(e.target.value)}
                  rows={3}
                  placeholder={ts.customInstructionsPlaceholder}
                  className="w-full resize-none rounded-xl border border-black/10 bg-black/4 p-3 text-xs focus:outline-none dark:border-white/10 dark:bg-[#212121]"
                />
                <button
                  type="button"
                  onClick={() => {
                    onUpdateProfile({ customInstructions: instrDraft });
                    flashSaved(ts.savedInstr);
                  }}
                  className="rounded-lg bg-[var(--tdbg-accent)] px-3.5 py-1.5 text-xs font-medium text-[var(--tdbg-accent-fg)] transition-opacity hover:opacity-90"
                >
                  {ts.save}
                </button>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-xs font-medium">{ts.memoryTitle}</p>
                    <p className="text-[11px] text-[#8E8E8E]">{ts.memoryDesc}</p>
                  </div>
                  <ToggleSwitch
                    checked={profile.memoryEnabled}
                    onChange={(next) => {
                      onUpdateProfile({ memoryEnabled: next });
                      flashSaved();
                    }}
                    label={ts.memoryTitle}
                  />
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={memDraft}
                    onChange={(e) => setMemDraft(e.target.value)}
                    placeholder={ts.memoryPlaceholder}
                    className="flex-1 rounded-lg border border-black/10 bg-black/4 px-3 py-1.5 text-xs focus:outline-none dark:border-white/10 dark:bg-[#212121]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!memDraft.trim()) return;
                      onUpdateProfile({
                        memoryFacts: [
                          ...profile.memoryFacts,
                          {
                            id: `m_${Date.now()}`,
                            content: memDraft.trim(),
                            createdAt: Date.now(),
                          },
                        ],
                      });
                      setMemDraft('');
                      flashSaved();
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-[var(--tdbg-accent)] px-2.5 py-1.5 text-xs text-[var(--tdbg-accent-fg)] transition-opacity hover:opacity-90"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
                <ul className="max-h-28 space-y-1.5 overflow-y-auto text-xs">
                  {profile.memoryFacts.map((m) => (
                    <li
                      key={m.id}
                      className="flex items-center justify-between gap-2 rounded-lg bg-black/4 px-2.5 py-1.5 dark:bg-white/5"
                    >
                      <span className="truncate text-[#3D3D3D] dark:text-[#DCDCDC]">{m.content}</span>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateProfile({
                            memoryFacts: profile.memoryFacts.filter((x) => x.id !== m.id),
                          })
                        }
                        className="text-[#8E8E8E] hover:text-red-500"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          {tab === 'voice' && (
            <div>
              <div className={rowClass}>
                <div>
                  <p className="font-medium">{ts.defaultVoice}</p>
                  <p className="text-[11px] text-[#8E8E8E]">{ts.defaultVoiceDesc}</p>
                </div>
                <select
                  value={profile.voiceName || 'Charon'}
                  onChange={(e) => {
                    onUpdateProfile({ voiceName: e.target.value as VoiceId });
                    flashSaved();
                  }}
                  className={selectClass}
                >
                  {VOICE_OPTIONS_SETTINGS.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label} — {v.desc}
                    </option>
                  ))}
                </select>
              </div>

              <div className={rowClass}>
                <div>
                  <p className="font-medium">{ts.voiceWebSearch}</p>
                  <p className="text-[11px] text-[#8E8E8E]">{ts.voiceWebSearchDesc}</p>
                </div>
                <ToggleSwitch
                  checked={profile.voiceWebSearch !== false}
                  onChange={(next) => {
                    onUpdateProfile({ voiceWebSearch: next });
                    flashSaved();
                  }}
                  label={ts.voiceWebSearch}
                />
              </div>

              <div className={rowClass}>
                <div>
                  <p className="font-medium">{ts.liveCaptions}</p>
                  <p className="text-[11px] text-[#8E8E8E]">{ts.liveCaptionsDesc}</p>
                </div>
                <ToggleSwitch
                  checked={profile.voiceCaptions === true}
                  onChange={(next) => {
                    onUpdateProfile({ voiceCaptions: next });
                    flashSaved();
                  }}
                  label={ts.liveCaptions}
                />
              </div>

              <div className={rowClass}>
                <div>
                  <p className="font-medium">{ts.dictationLang}</p>
                  <p className="text-[11px] text-[#8E8E8E]">{ts.dictationLangDesc}</p>
                </div>
                <select
                  value={profile.spokenLanguage || 'auto'}
                  onChange={(e) => {
                    onUpdateProfile({
                      spokenLanguage: e.target.value as NonNullable<UserProfile['spokenLanguage']>,
                    });
                    flashSaved();
                  }}
                  className={selectClass}
                >
                  <option value="auto">{ts.autoDetect}</option>
                  <option value="fr">Français</option>
                  <option value="en">English</option>
                  <option value="es">Español</option>
                </select>
              </div>
            </div>
          )}

          {tab === 'data' && (
            <div>
              <div className={rowClass}>
                <div>
                  <p className="font-medium">{ts.improveModel}</p>
                  <p className="text-[11px] text-[#8E8E8E]">{ts.improveModelDesc}</p>
                </div>
                <ToggleSwitch
                  checked={Boolean(profile.allowModelImprovement)}
                  onChange={(next) => {
                    onUpdateProfile({ allowModelImprovement: next });
                    flashSaved();
                  }}
                  label={ts.improveModel}
                />
              </div>

              <div className={rowClass}>
                <div>
                  <p className="font-medium">{ts.exportData}</p>
                  <p className="text-[11px] text-[#8E8E8E]">
                    {conversations.length} chat(s) · {storedFiles.length} file(s)
                  </p>
                </div>
                <button
                  type="button"
                  onClick={exportJson}
                  className="inline-flex items-center gap-1.5 rounded-full border border-black/15 px-3.5 py-1.5 text-xs font-medium hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10"
                >
                  <Download className="h-3.5 w-3.5" />
                  {ts.export}
                </button>
              </div>

              <div className={rowClass}>
                <div>
                  <p className="font-medium">{ts.deleteChats}</p>
                  <p className="text-[11px] text-[#8E8E8E]">{ts.deleteChatsDesc}</p>
                </div>
                {confirmDelete ? (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        onClearAllData();
                        setConfirmDelete(false);
                        onClose();
                      }}
                      className="rounded-full bg-red-600 px-3 py-1.5 text-xs font-medium text-white"
                    >
                      {ts.confirm}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="rounded-full border border-black/15 px-3 py-1.5 text-xs dark:border-white/15"
                    >
                      {ts.cancel}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="rounded-full border border-red-500/40 px-3.5 py-1.5 text-xs font-medium text-red-600 hover:bg-red-500/10 dark:text-red-400"
                  >
                    {ts.eraseAll}
                  </button>
                )}
              </div>
            </div>
          )}

          {tab === 'apps' && (
            <div>
              <div className={rowClass}>
                <div>
                  <p className="font-medium">{ts.googleAccount}</p>
                  <p className="text-[11px] text-[#8E8E8E]">
                    {isGoogleConnected ? googleUser?.email : ts.guestNoEmail}
                  </p>
                </div>
                <span
                  className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${
                    isGoogleConnected
                      ? 'bg-[var(--tdbg-accent-soft)] text-[var(--tdbg-accent-link)]'
                      : 'bg-black/8 text-[#5D5D5D] dark:bg-white/10 dark:text-[#B4B4B4]'
                  }`}
                >
                  {isGoogleConnected ? ts.connected : ts.guest}
                </span>
              </div>

              <div className={rowClass}>
                <div>
                  <p className="font-medium">{ts.liveSearchApp}</p>
                  <p className="text-[11px] text-[#8E8E8E]">{ts.liveSearchAppDesc}</p>
                </div>
                <span className="rounded-full bg-[var(--tdbg-accent-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--tdbg-accent-link)]">
                  {ts.activeBadge}
                </span>
              </div>

              <div className={rowClass}>
                <div>
                  <p className="font-medium">TDBG OMNI &amp; TDBG ASTRA.2.0</p>
                  <p className="text-[11px] text-[#8E8E8E]">{ts.omniAppDesc}</p>
                </div>
                <span className="rounded-full bg-[var(--tdbg-accent-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--tdbg-accent-link)]">
                  {ts.activeBadge}
                </span>
              </div>
            </div>
          )}

          {tab === 'security' && (
            <div>
              <div className={rowClass}>
                <div>
                  <p className="font-medium">{ts.sessionProt}</p>
                  <p className="text-[11px] text-[#8E8E8E]">{ts.sessionProtDesc}</p>
                </div>
                <span className="rounded-full bg-[var(--tdbg-accent-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--tdbg-accent-link)]">
                  {ts.secured}
                </span>
              </div>

              <div className={rowClass}>
                <div>
                  <p className="font-medium">{ts.signOutDevice}</p>
                  <p className="text-[11px] text-[#8E8E8E]">
                    {isGoogleConnected ? googleUser?.email : ts.noGoogleSession}
                  </p>
                </div>
                {isGoogleConnected && onSignOut ? (
                  <button
                    type="button"
                    onClick={() => {
                      onSignOut();
                      onClose();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full border border-red-500/40 px-3.5 py-1.5 text-xs font-medium text-red-600 hover:bg-red-500/10 dark:text-red-400"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    {ts.signOut}
                  </button>
                ) : (
                  <span className="text-xs text-[#8E8E8E]">{ts.guest}</span>
                )}
              </div>
            </div>
          )}

          {tab === 'account' && (
            <div className="space-y-4">
              <div className="space-y-1.5 border-b border-black/8 pb-4 dark:border-white/8">
                <label className="text-xs font-medium text-[#8E8E8E]">{ts.profileName}</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={nameDraft}
                    onChange={(e) => setNameDraft(e.target.value)}
                    className="flex-1 rounded-lg border border-black/10 bg-black/4 px-3 py-2 text-xs focus:outline-none dark:border-white/10 dark:bg-[#212121]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      onUpdateProfile({ name: nameDraft.trim() || 'Utilisateur' });
                      flashSaved(ts.savedProfile);
                    }}
                    className="rounded-lg bg-[var(--tdbg-accent)] px-3.5 py-2 text-xs font-medium text-[var(--tdbg-accent-fg)] transition-opacity hover:opacity-90"
                  >
                    {ts.save}
                  </button>
                </div>
              </div>

              <div className={rowClass}>
                <div>
                  <p className="font-medium">{ts.email}</p>
                  <p className="text-[11px] text-[#8E8E8E]">
                    {googleUser?.email || profile.email || ts.guestNoEmail}
                  </p>
                </div>
              </div>

              <div className={rowClass}>
                <div>
                  <p className="font-medium">{ts.subscription}</p>
                  <p className="text-[11px] text-[#8E8E8E]">
                    {currentPlanDef.name} · {currentPlanDef.priceFcfa} ({currentPlanDef.priceEur}) / mois
                  </p>
                </div>
                {onOpenPricing && (
                  <button
                    type="button"
                    onClick={onOpenPricing}
                    className="rounded-full bg-[var(--tdbg-accent)] px-4 py-1.5 text-xs font-medium text-[var(--tdbg-accent-fg)] transition-opacity hover:opacity-90"
                  >
                    {ts.managePlan}
                  </button>
                )}
              </div>

              <div className="pt-1 text-[11px] text-[#8E8E8E]">
                TDBG AI · Créé au Burkina Faso par TDBG FOUNDATION (WhatsApp : +226 05991488)
              </div>
            </div>
          )}
        </div>
      </div>
    </ModalBackdrop>
  );
}

/* 4. TDBG AI Pricing & Real Billing Order Modal (EUR & FCFA, progression ×3 from 10 000 FCFA) */
const PAYMENT_METHODS = [
  { id: 'Orange Money', label: 'Orange Money' },
  { id: 'Moov Money', label: 'Moov Money' },
  { id: 'Wave', label: 'Wave' },
  { id: 'Carte bancaire', label: 'Carte bancaire (EUR / Visa / Mastercard)' },
];

export function PricingModal({
  currentPlan,
  userEmail,
  isAdmin = false,
  adminUid,
  onSelectPlan,
  onClose,
}: {
  currentPlan: SubscriptionPlanId;
  userEmail?: string;
  isAdmin?: boolean;
  adminUid?: string;
  onSelectPlan: (plan: SubscriptionPlanId) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<'plans' | 'clients'>('plans');
  const [selectedPaidPlan, setSelectedPaidPlan] = useState<PlanDefinition | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<string>('Orange Money');

  // Admin customer subscription management state
  const [subs, setSubs] = useState<SubscriptionRecord[]>([]);
  const [clientEmail, setClientEmail] = useState('');
  const [clientPlan, setClientPlan] = useState<SubscriptionPlanId>('standard');
  const [clientMethod, setClientMethod] = useState('Orange Money');
  const [clientDuration, setClientDuration] = useState<number>(30);
  const [clientNote, setClientNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [busySubId, setBusySubId] = useState<string | null>(null);
  const [confirmDeleteSubId, setConfirmDeleteSubId] = useState<string | null>(null);
  const [adminFeedback, setAdminFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (!isAdmin) return;
    return subscribeAdminSubscriptions(
      (items) => setSubs(items),
      () => {
        setAdminFeedback({
          type: 'err',
          text: 'Impossible de charger les abonnements clients. Vérifiez votre session administrateur.',
        });
      }
    );
  }, [isAdmin]);

  const handlePlanClick = (plan: PlanDefinition) => {
    if (plan.id === currentPlan) return;
    if (plan.amountFcfa === 0 || isAdmin) {
      onSelectPlan(plan.id);
      return;
    }
    setSelectedPaidPlan(plan);
  };

  const handleGrantClient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !adminUid) return;
    setAdminFeedback(null);
    setSubmitting(true);
    try {
      await grantSubscription(adminUid, {
        email: clientEmail,
        plan: clientPlan,
        paymentMethod: clientMethod,
        note: clientNote,
        durationDays: clientDuration,
      });
      setClientEmail('');
      setClientNote('');
      setAdminFeedback({
        type: 'ok',
        text: `Forfait ${clientPlan.charAt(0).toUpperCase() + clientPlan.slice(1)} activé en direct sur le cloud.`,
      });
    } catch (err: any) {
      setAdminFeedback({
        type: 'err',
        text: err?.message?.includes('permission')
          ? 'Autorisation refusée. Connectez-vous avec votre compte administrateur vérifié.'
          : err?.message || "Impossible d'activer ce forfait.",
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleSub = async (sub: SubscriptionRecord) => {
    if (!isAdmin || !adminUid) return;
    setBusySubId(sub.id);
    setAdminFeedback(null);
    try {
      await setSubscriptionActive(sub.id, adminUid, !sub.active);
    } catch {
      setAdminFeedback({ type: 'err', text: 'Impossible de modifier cet abonnement.' });
    } finally {
      setBusySubId(null);
    }
  };

  const handleDeleteSub = async (subId: string) => {
    if (!isAdmin) return;
    setBusySubId(subId);
    setAdminFeedback(null);
    try {
      await deleteSubscription(subId);
      setConfirmDeleteSubId(null);
    } catch {
      setAdminFeedback({ type: 'err', text: 'Impossible de supprimer cet abonnement.' });
    } finally {
      setBusySubId(null);
    }
  };

  const buildOrderWhatsAppUrl = (plan: PlanDefinition) => {
    const accountInfo = userEmail ? `\nCompte : ${userEmail}` : '';
    const text = `Bonjour TDBG FOUNDATION,\nJe souhaite activer l’abonnement mensuel TDBG AI : *${plan.name}*\nTarif : *${plan.priceFcfa}* (${plan.priceEur}) / mois\nMoyen de paiement souhaité : *${paymentMethod}*${accountInfo}\nMerci de m’envoyer les instructions de paiement pour validation.`;
    return `https://wa.me/${BILLING_WHATSAPP_NUMBER}?text=${encodeURIComponent(text)}`;
  };

  return (
    <ModalBackdrop onClose={onClose} maxWidth="max-w-4xl">
      <div className="flex items-center justify-between border-b border-black/8 px-6 py-4 dark:border-white/10">
        <div>
          <h2 className="text-lg font-semibold">
            {tab === 'clients' && isAdmin
              ? 'Gestion des accès clients'
              : selectedPaidPlan
              ? `Finaliser l’offre ${selectedPaidPlan.name}`
              : 'Mettre à niveau votre offre TDBG AI'}
          </h2>
          <p className="text-xs text-[#8E8E8E]">
            {tab === 'clients' && isAdmin
              ? 'Activez ou suspendez un forfait payant par e-mail Google (synchronisé sur Vercel)'
              : isAdmin
              ? 'Accès administrateur : tous les forfaits sont débloqués pour votre compte'
              : 'Tarifs officiels en Franc CFA (FCFA) et en Euro (€)'}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1 text-[#8E8E8E] hover:bg-black/5 dark:hover:bg-white/10"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {isAdmin && (
        <div className="flex gap-1.5 border-b border-black/8 px-6 py-2.5 dark:border-white/10">
          <button
            type="button"
            onClick={() => {
              setTab('plans');
              setSelectedPaidPlan(null);
            }}
            className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors ${
              tab === 'plans'
                ? 'bg-[#0D0D0D] text-white dark:bg-[#ECECEC] dark:text-[#212121]'
                : 'text-[#5D5D5D] hover:bg-black/5 dark:text-[#B4B4B4] dark:hover:bg-white/10'
            }`}
          >
            Offres (Admin)
          </button>
          <button
            type="button"
            onClick={() => setTab('clients')}
            className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors ${
              tab === 'clients'
                ? 'bg-[#0D0D0D] text-white dark:bg-[#ECECEC] dark:text-[#212121]'
                : 'text-[#5D5D5D] hover:bg-black/5 dark:text-[#B4B4B4] dark:hover:bg-white/10'
            }`}
          >
            Clients payants ({subs.filter((s) => isSubscriptionCurrentlyActive(s)).length})
          </button>
        </div>
      )}

      <div className="max-h-[75vh] overflow-y-auto p-6">
        {tab === 'clients' && isAdmin ? (
          <div className="space-y-6">
            <form
              onSubmit={(e) => void handleGrantClient(e)}
              className="space-y-3.5 rounded-2xl border border-black/10 bg-black/[0.025] p-4 dark:border-white/12 dark:bg-white/[0.04]"
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium">E-mail Google du client</label>
                  <input
                    type="email"
                    required
                    value={clientEmail}
                    onChange={(e) => setClientEmail(e.target.value)}
                    placeholder="client@gmail.com"
                    className="w-full rounded-xl border border-black/12 bg-white px-3 py-2 text-xs outline-none focus:border-black/35 dark:border-white/15 dark:bg-[#212121] dark:focus:border-white/40"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">Forfait à activer</label>
                  <select
                    value={clientPlan}
                    onChange={(e) => setClientPlan(e.target.value as SubscriptionPlanId)}
                    className="w-full rounded-xl border border-black/12 bg-white px-3 py-2 text-xs outline-none dark:border-white/15 dark:bg-[#212121]"
                  >
                    <option value="standard">Standard (10 000 FCFA / mois)</option>
                    <option value="premium">Premium (30 000 FCFA / mois)</option>
                    <option value="ultimate">Ultimate (90 000 FCFA / mois)</option>
                  </select>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-medium">Paiement</label>
                  <select
                    value={clientMethod}
                    onChange={(e) => setClientMethod(e.target.value)}
                    className="w-full rounded-xl border border-black/12 bg-white px-3 py-2 text-xs outline-none dark:border-white/15 dark:bg-[#212121]"
                  >
                    <option value="Orange Money">Orange Money</option>
                    <option value="Moov Money">Moov Money</option>
                    <option value="Wave">Wave</option>
                    <option value="Carte bancaire">Carte bancaire</option>
                    <option value="Admin">Offert / Admin</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">Durée</label>
                  <select
                    value={clientDuration}
                    onChange={(e) => setClientDuration(Number(e.target.value))}
                    className="w-full rounded-xl border border-black/12 bg-white px-3 py-2 text-xs outline-none dark:border-white/15 dark:bg-[#212121]"
                  >
                    <option value={30}>30 jours (1 mois)</option>
                    <option value={90}>90 jours (3 mois)</option>
                    <option value={365}>365 jours (1 an)</option>
                    <option value={0}>Sans expiration</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">Référence / note (optionnel)</label>
                  <input
                    type="text"
                    maxLength={240}
                    value={clientNote}
                    onChange={(e) => setClientNote(e.target.value)}
                    placeholder="Ex. Reçu OM #1234"
                    className="w-full rounded-xl border border-black/12 bg-white px-3 py-2 text-xs outline-none focus:border-black/35 dark:border-white/15 dark:bg-[#212121] dark:focus:border-white/40"
                  />
                </div>
              </div>

              {adminFeedback && (
                <p
                  className={`rounded-xl px-3 py-2 text-xs font-medium ${
                    adminFeedback.type === 'ok'
                      ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                      : 'bg-red-500/12 text-red-700 dark:text-red-300'
                  }`}
                >
                  {adminFeedback.text}
                </p>
              )}

              <button
                type="submit"
                disabled={submitting || !clientEmail.trim()}
                className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#0D0D0D] px-4 py-2.5 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-[#ECECEC] dark:text-[#212121]"
              >
                {submitting ? 'Activation en cours…' : 'Activer le forfait client'}
              </button>
            </form>

            <div>
              <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wide text-[#8E8E8E]">
                Accès enregistrés ({subs.length})
              </h3>
              {subs.length === 0 ? (
                <p className="rounded-2xl border border-dashed border-black/12 py-8 text-center text-xs text-[#8E8E8E] dark:border-white/12">
                  Aucun client payant enregistré pour le moment. Votre compte administrateur a déjà accès à tous les forfaits.
                </p>
              ) : (
                <div className="space-y-2">
                  {subs.map((sub) => {
                    const isActive = isSubscriptionCurrentlyActive(sub);
                    const isExpired =
                      sub.active && typeof sub.expiresAtMs === 'number' && sub.expiresAtMs > 0 && Date.now() > sub.expiresAtMs;
                    const busy = busySubId === sub.id;
                    const expLabel =
                      typeof sub.expiresAtMs === 'number' && sub.expiresAtMs > 0
                        ? new Date(sub.expiresAtMs).toLocaleDateString('fr-FR')
                        : 'Illimité';
                    return (
                      <div
                        key={sub.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-black/10 p-3 dark:border-white/12"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="truncate text-xs font-semibold">{sub.email}</p>
                            <span className="rounded-md bg-black/6 px-2 py-0.5 text-[10.5px] font-semibold uppercase dark:bg-white/12">
                              {sub.plan}
                            </span>
                            <span
                              className={`rounded-md px-1.5 py-0.5 text-[10.5px] font-medium ${
                                isActive
                                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                  : isExpired
                                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                  : 'bg-black/8 text-[#666] dark:bg-white/10 dark:text-[#A8A8A8]'
                              }`}
                            >
                              {isActive ? 'Actif' : isExpired ? 'Expiré' : 'Suspendu'}
                            </span>
                          </div>
                          <p className="mt-1 text-[11px] text-[#8E8E8E]">
                            {sub.paymentMethod || 'Admin'} · Expire : {expLabel}
                            {sub.note ? ` · ${sub.note}` : ''}
                          </p>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleToggleSub(sub)}
                            className="rounded-full border border-black/12 px-3 py-1 text-[11px] font-medium hover:bg-black/5 disabled:opacity-50 dark:border-white/15 dark:hover:bg-white/10"
                          >
                            {sub.active ? 'Suspendre' : 'Réactiver'}
                          </button>
                          {confirmDeleteSubId === sub.id ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleDeleteSub(sub.id)}
                              className="rounded-full bg-red-600 px-3 py-1 text-[11px] font-medium text-white hover:bg-red-700"
                            >
                              Confirmer
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setConfirmDeleteSubId(sub.id)}
                              title="Supprimer cet accès"
                              className="rounded-full p-1.5 text-[#8E8E8E] hover:bg-red-500/12 hover:text-red-600 dark:hover:text-red-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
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
        ) : selectedPaidPlan ? (
          <div className="mx-auto max-w-lg space-y-5">
            <div className="rounded-2xl border border-black/12 bg-black/3 p-5 dark:border-white/12 dark:bg-white/5">
              <div className="flex items-baseline justify-between gap-2">
                <div>
                  <p className="text-xs text-[#8E8E8E]">Formule sélectionnée</p>
                  <h3 className="text-xl font-semibold">TDBG AI {selectedPaidPlan.name}</h3>
                </div>
                <div className="text-right tabular-nums">
                  <p className="text-xl font-semibold">{selectedPaidPlan.priceFcfa}</p>
                  <p className="text-xs text-[#8E8E8E]">soit {selectedPaidPlan.priceEur} / mois</p>
                </div>
              </div>
              <p className="mt-3 text-xs text-[#5D5D5D] dark:text-[#B4B4B4]">
                {selectedPaidPlan.dailyMessages} messages / jour · {selectedPaidPlan.dailyFusion} analyses ASTRA.2.0 · fichiers jusqu’à {selectedPaidPlan.maxFileSize}.
              </p>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-medium">Choisissez votre moyen de paiement</p>
              <div className="grid gap-2 sm:grid-cols-2">
                {PAYMENT_METHODS.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setPaymentMethod(m.id)}
                    className={`rounded-xl border px-3.5 py-2.5 text-left text-xs font-medium transition-colors ${
                      paymentMethod === m.id
                        ? 'border-[#0D0D0D] bg-black/5 text-[#0D0D0D] dark:border-[#ECECEC] dark:bg-white/10 dark:text-white'
                        : 'border-black/10 text-[#5D5D5D] hover:bg-black/3 dark:border-white/10 dark:text-[#B4B4B4] dark:hover:bg-white/5'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row">
              <button
                type="button"
                onClick={() => setSelectedPaidPlan(null)}
                className="rounded-full border border-black/15 px-5 py-2.5 text-xs font-medium hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10"
              >
                Retour aux offres
              </button>
              <a
                href={buildOrderWhatsAppUrl(selectedPaidPlan)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-full bg-[#10A37F] px-5 py-2.5 text-xs font-semibold text-white transition-opacity hover:opacity-90"
              >
                <span>Confirmer et payer ({selectedPaidPlan.priceFcfa} · {selectedPaidPlan.priceEur})</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>

            <p className="text-center text-[11px] leading-relaxed text-[#8E8E8E]">
              Aucun prélèvement automatique n’est lancé ici. Le bouton ci-dessus ouvre votre demande officielle auprès de TDBG FOUNDATION (+226 05991488) pour recevoir le lien/numéro de paiement sécurisé ({paymentMethod}) et activer votre compte dès réception.
            </p>
          </div>
        ) : (
          <>
            <div className="grid gap-3 md:grid-cols-4">
              {PLANS.map((plan) => {
                const active = plan.id === currentPlan;
                return (
                  <div
                    key={plan.id}
                    className={`flex flex-col justify-between rounded-2xl border p-4 ${
                      plan.highlighted
                        ? 'border-black/25 bg-black/3 dark:border-white/25 dark:bg-white/5'
                        : 'border-black/10 dark:border-white/10'
                    }`}
                  >
                    <div>
                      <h3 className="text-base font-semibold">{plan.name}</h3>
                      <p className="mt-1.5 text-xl font-semibold tabular-nums leading-tight">
                        {plan.priceFcfa}
                        <span className="text-xs font-normal text-[#8E8E8E]"> / mois</span>
                      </p>
                      <p className="mt-0.5 text-xs font-medium tabular-nums text-[#5D5D5D] dark:text-[#B4B4B4]">
                        ≈ {plan.priceEur} / mois
                      </p>
                      <p className="mt-2 text-xs text-[#8E8E8E]">{plan.dailyMessages} msg / jour</p>
                      <ul className="mt-4 space-y-2 text-xs text-[#3D3D3D] dark:text-[#ECECEC]/85">
                        {plan.features.map((f) => (
                          <li key={f} className="flex items-start gap-1.5">
                            <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0D0D0D] dark:text-[#ECECEC]" />
                            <span>{f}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <button
                      type="button"
                      onClick={() => handlePlanClick(plan)}
                      className={`mt-5 w-full rounded-full py-2 text-xs font-medium transition-colors ${
                        active
                          ? 'border border-black/15 text-[#8E8E8E] dark:border-white/15'
                          : 'bg-[#0D0D0D] text-white hover:opacity-90 dark:bg-[#ECECEC] dark:text-[#212121]'
                      }`}
                    >
                      {active
                        ? 'Plan actuel'
                        : isAdmin
                        ? 'Activer (Admin)'
                        : plan.amountFcfa === 0
                        ? 'Passer au Gratuit'
                        : `Souscrire · ${plan.priceFcfa}`}
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="mt-6 overflow-x-auto rounded-xl border border-black/8 dark:border-white/10">
              <table className="w-full text-left text-xs">
                <thead className="bg-black/3 text-[#8E8E8E] dark:bg-white/5">
                  <tr>
                    <th className="px-3 py-2.5 font-medium">Fonctionnalité</th>
                    {PLANS.map((p) => (
                      <th key={p.id} className="px-3 py-2.5 text-center font-medium">
                        {p.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/6 dark:divide-white/8">
                  {COMPARISON_ROWS.slice(0, 5).map((r) => (
                    <tr key={r.label}>
                      <td className="px-3 py-2.5">{r.label}</td>
                      {PLANS.map((p) => (
                        <td key={p.id} className="px-3 py-2.5 text-center font-mono tabular-nums text-[#8E8E8E]">
                          {r.values[p.id]}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-center text-[11px] text-[#8E8E8E]">
              Conversion officielle fixe : 1 € = 655,957 FCFA. Les abonnements payants sont validés auprès de TDBG FOUNDATION (Orange Money, Moov Money, Wave ou Carte bancaire).
            </p>
          </>
        )}
      </div>
    </ModalBackdrop>
  );
}

