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
import { downloadImageAsPng } from '../lib/imageGallery.ts';
import {
  getNotificationPermission,
  isNotificationsEnabled,
  isNotificationSupported,
  requestNotificationPermission,
  sendAppNotification,
  setNotificationsEnabled,
} from '../lib/notifications.ts';
import type {
  AccentColorId,
  Conversation,
  ModelEngineId,
  ResponseStyle,
  StoredFileRecord,
  SubscriptionPlanId,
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
          ? 'bg-[#10A37F]'
          : 'bg-black/15 dark:bg-white/20'
      }`}
    >
      <span
        className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform ${
          checked ? 'translate-x-5.5' : 'translate-x-1'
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
  { id: 'Zephyr', label: 'Zephyr', desc: 'Naturelle & chaleureuse' },
  { id: 'Kore', label: 'Kore', desc: 'Claire & posée' },
  { id: 'Puck', label: 'Puck', desc: 'Dynamique & vive' },
  { id: 'Charon', label: 'Charon', desc: 'Grave & calme' },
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

  const flashSaved = (msg = 'Enregistré') => {
    setSavedBanner(msg);
    window.setTimeout(() => setSavedBanner(null), 1800);
  };

  const handleToggleNotifications = async () => {
    setNotifFeedback(null);
    if (!isNotificationSupported()) {
      setNotifFeedback('Non pris en charge sur ce navigateur.');
      return;
    }
    if (notifPerm === 'granted') {
      const next = !notifEnabled;
      setNotificationsEnabled(next);
      setNotifEnabled(next);
      onUpdateProfile({ notifyResponses: next });
      setNotifFeedback(next ? 'Notifications activées.' : 'Notifications mises en pause.');
      return;
    }
    const res = await requestNotificationPermission();
    setNotifPerm(res);
    setNotifEnabled(res === 'granted');
    if (res === 'granted') {
      onUpdateProfile({ notifyResponses: true });
      setNotifFeedback('Notifications activées avec succès.');
      void sendAppNotification({
        title: 'TDBG AI',
        body: 'Les notifications sont maintenant actives.',
        tag: 'tdbg-welcome',
      });
    } else if (res === 'denied') {
      setNotifFeedback('Autorisation bloquée. Activez-les dans les réglages du navigateur.');
    }
  };

  const handleTestNotification = async () => {
    const ok = await sendAppNotification({
      title: 'TDBG AI — Test',
      body: 'Vos notifications fonctionnent correctement !',
      tag: 'tdbg-test',
    });
    setNotifFeedback(
      ok
        ? 'Notification envoyée.'
        : 'Autorisez d’abord les notifications dans votre navigateur.'
    );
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
    { id: 'general', label: 'Général', icon: Settings },
    { id: 'notifications', label: 'Notifications', icon: Bell },
    { id: 'personalization', label: 'Personnalisation', icon: Sparkles },
    { id: 'voice', label: 'Voix & Audio', icon: Mic },
    { id: 'data', label: 'Contrôle des données', icon: Database },
    { id: 'apps', label: 'Applications', icon: Blocks },
    { id: 'security', label: 'Sécurité', icon: Shield },
    { id: 'account', label: 'Compte', icon: User },
  ];

  const selectClass =
    'rounded-lg border border-black/10 bg-black/4 px-3 py-1.5 text-xs focus:outline-none dark:border-white/10 dark:bg-[#212121]';

  const rowClass =
    'flex items-center justify-between gap-4 border-b border-black/8 py-3 first:pt-0 last:border-b-0 dark:border-white/8';

  return (
    <ModalBackdrop onClose={onClose} maxWidth="max-w-3xl">
      <div className="flex items-center justify-between border-b border-black/8 px-5 py-4 dark:border-white/10">
        <div className="flex items-center gap-2.5">
          <h2 className="text-base font-semibold">Paramètres</h2>
          {savedBanner && (
            <span className="rounded-full bg-[#10A37F]/12 px-2 py-0.5 text-[11px] font-medium text-[#10A37F]">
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
                  <p className="font-medium">Apparence</p>
                  <p className="text-[11px] text-[#8E8E8E]">Thème clair, sombre ou système</p>
                </div>
                <select
                  value={profile.themeMode || profile.theme}
                  onChange={(e) => {
                    const next = e.target.value as 'system' | 'dark' | 'light';
                    const resolvedTheme: 'dark' | 'light' =
                      next === 'system'
                        ? window.matchMedia?.('(prefers-color-scheme: dark)').matches
                          ? 'dark'
                          : 'light'
                        : next;
                    onUpdateProfile({ themeMode: next, theme: resolvedTheme });
                  }}
                  className={selectClass}
                >
                  <option value="system">Système</option>
                  <option value="dark">Sombre</option>
                  <option value="light">Clair</option>
                </select>
              </div>

              <div className={rowClass}>
                <div>
                  <p className="font-medium">Couleur d’accentuation</p>
                  <p className="text-[11px] text-[#8E8E8E]">Préférence d’interface</p>
                </div>
                <div className="flex items-center gap-1.5">
                  {ACCENT_OPTIONS.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      title={a.label}
                      onClick={() => onUpdateProfile({ accentColor: a.id })}
                      className={`flex h-7 w-7 items-center justify-center rounded-full border transition-all ${
                        (profile.accentColor || 'default') === a.id
                          ? 'border-[#0D0D0D] ring-2 ring-black/10 dark:border-white dark:ring-white/20'
                          : 'border-black/10 dark:border-white/15'
                      }`}
                    >
                      <span className={`h-4 w-4 rounded-full ${a.dot}`} />
                    </button>
                  ))}
                </div>
              </div>

              <div className={rowClass}>
                <div>
                  <p className="font-medium">Langue</p>
                  <p className="text-[11px] text-[#8E8E8E]">Langue de l’interface et des réponses</p>
                </div>
                <select
                  value={profile.language}
                  onChange={(e) =>
                    onUpdateProfile({ language: e.target.value as UserProfile['language'] })
                  }
                  className={selectClass}
                >
                  <option value="fr">Français</option>
                  <option value="en">English</option>
                  <option value="es">Español</option>
                </select>
              </div>

              <div className={rowClass}>
                <div>
                  <p className="font-medium">Langue parlée</p>
                  <p className="text-[11px] text-[#8E8E8E]">Dictée et mode vocal</p>
                </div>
                <select
                  value={profile.spokenLanguage || 'auto'}
                  onChange={(e) =>
                    onUpdateProfile({
                      spokenLanguage: e.target.value as NonNullable<UserProfile['spokenLanguage']>,
                    })
                  }
                  className={selectClass}
                >
                  <option value="auto">Détection auto</option>
                  <option value="fr">Français</option>
                  <option value="en">English</option>
                  <option value="es">Español</option>
                </select>
              </div>

              <div className={rowClass}>
                <div>
                  <p className="font-medium">Mode par défaut</p>
                  <p className="text-[11px] text-[#8E8E8E]">Sélectionné à l’ouverture</p>
                </div>
                <select
                  value={profile.defaultModel}
                  onChange={(e) =>
                    onUpdateProfile({ defaultModel: e.target.value as ModelEngineId })
                  }
                  className={selectClass}
                >
                  <option value="auto">TDBG AI (Auto)</option>
                  <option value="research">Mode Recherche</option>
                  <option value="developer">TDBG Code</option>
                  <option value="document">Mode Document</option>
                  <option value="creative">Mode Créatif</option>
                </select>
              </div>

              <div className={rowClass}>
                <div>
                  <p className="font-medium">Style de réponse</p>
                  <p className="text-[11px] text-[#8E8E8E]">Niveau de détail par défaut</p>
                </div>
                <select
                  value={profile.defaultStyle}
                  onChange={(e) =>
                    onUpdateProfile({ defaultStyle: e.target.value as ResponseStyle })
                  }
                  className={selectClass}
                >
                  <option value="concise">Concis</option>
                  <option value="balanced">Équilibré</option>
                  <option value="detailed">Détaillé</option>
                </select>
              </div>

              <div className={rowClass}>
                <div>
                  <p className="font-medium">Niveau de réflexion</p>
                  <p className="text-[11px] text-[#8E8E8E]">Vitesse vs profondeur</p>
                </div>
                <select
                  value={profile.defaultThinkingLevel}
                  onChange={(e) =>
                    onUpdateProfile({ defaultThinkingLevel: e.target.value as ThinkingLevel })
                  }
                  className={selectClass}
                >
                  <option value="minimal">Rapide</option>
                  <option value="low">Standard</option>
                  <option value="medium">Moyen</option>
                  <option value="high">Approfondi</option>
                </select>
              </div>

              <div className={rowClass}>
                <div>
                  <p className="font-medium">Afficher des suggestions de suivi</p>
                  <p className="text-[11px] text-[#8E8E8E]">Idées rapides après une réponse</p>
                </div>
                <ToggleSwitch
                  checked={profile.showFollowUps !== false}
                  onChange={(next) => onUpdateProfile({ showFollowUps: next })}
                  label="Suggestions de suivi"
                />
              </div>

              <div className={rowClass}>
                <div>
                  <p className="font-medium">Toujours afficher le code</p>
                  <p className="text-[11px] text-[#8E8E8E]">Développe les blocs de code dans l’analyse</p>
                </div>
                <ToggleSwitch
                  checked={Boolean(profile.alwaysShowCode)}
                  onChange={(next) => onUpdateProfile({ alwaysShowCode: next })}
                  label="Toujours afficher le code"
                />
              </div>
            </div>
          )}

          {tab === 'notifications' && (
            <div>
              <div className={rowClass}>
                <div className="min-w-0">
                  <p className="font-medium">Réponses du chat</p>
                  <p className="text-[11px] text-[#8E8E8E]">
                    {notifPerm === 'unsupported'
                      ? 'Non prises en charge par ce navigateur'
                      : notifPerm === 'denied'
                      ? 'Bloquées dans les réglages du navigateur'
                      : notifEnabled
                      ? 'Alertes actives quand l’onglet est en arrière-plan'
                      : 'Recevez une alerte dès qu’une réponse est prête'}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {notifPerm === 'granted' && notifEnabled && (
                    <button
                      type="button"
                      onClick={handleTestNotification}
                      className="rounded-lg border border-black/15 px-2.5 py-1 text-[11px] font-medium hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10"
                    >
                      Tester
                    </button>
                  )}
                  <ToggleSwitch
                    checked={notifEnabled && profile.notifyResponses !== false}
                    disabled={notifPerm === 'unsupported' || notifPerm === 'denied'}
                    onChange={() => void handleToggleNotifications()}
                    label="Notifications des réponses"
                  />
                </div>
              </div>

              <div className={rowClass}>
                <div>
                  <p className="font-medium">Analyses longues &amp; images</p>
                  <p className="text-[11px] text-[#8E8E8E]">Alerte à la fin d’une tâche TDBG ASTRA.2.0 ou OMNI</p>
                </div>
                <ToggleSwitch
                  checked={profile.notifyTasks !== false}
                  onChange={(next) => onUpdateProfile({ notifyTasks: next })}
                  label="Notifications des tâches"
                />
              </div>

              <div className={rowClass}>
                <div>
                  <p className="font-medium">Son discret</p>
                  <p className="text-[11px] text-[#8E8E8E]">Jouer un bip léger en arrière-plan</p>
                </div>
                <ToggleSwitch
                  checked={Boolean(profile.notifySound)}
                  onChange={(next) => onUpdateProfile({ notifySound: next })}
                  label="Son de notification"
                />
              </div>

              {notifFeedback && (
                <p className="mt-3 text-xs font-medium text-[#10A37F]">{notifFeedback}</p>
              )}
            </div>
          )}

          {tab === 'personalization' && (
            <div className="space-y-4">
              <div className={rowClass}>
                <div>
                  <p className="flex items-center gap-1.5 font-medium">
                    <Globe className="h-3.5 w-3.5 text-[#10A37F]" />
                    Recherche web automatique
                  </p>
                  <p className="text-[11px] text-[#8E8E8E]">
                    Vérifie automatiquement l’actualité, les prix, la météo et les scores en direct
                  </p>
                </div>
                <ToggleSwitch
                  checked={profile.autoWebSearch !== false}
                  onChange={(next) => onUpdateProfile({ autoWebSearch: next })}
                  label="Recherche web automatique"
                />
              </div>

              <div className="space-y-2 border-b border-black/8 pb-4 dark:border-white/8">
                <p className="text-xs font-medium">Traits de personnalité</p>
                <div className="flex flex-wrap gap-1.5">
                  {PERSONALITY_TRAITS.map((trait) => {
                    const selected = (profile.personalityTraits || []).includes(trait);
                    return (
                      <button
                        key={trait}
                        type="button"
                        onClick={() => toggleTrait(trait)}
                        className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                          selected
                            ? 'border-[#0D0D0D] bg-[#0D0D0D] text-white dark:border-[#ECECEC] dark:bg-[#ECECEC] dark:text-[#212121]'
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
                <label className="text-xs font-medium">Instructions personnalisées</label>
                <textarea
                  value={instrDraft}
                  onChange={(e) => setInstrDraft(e.target.value)}
                  rows={3}
                  placeholder="Ex : Je suis étudiant au Burkina Faso. Réponds de manière claire avec des exemples concrets."
                  className="w-full resize-none rounded-xl border border-black/10 bg-black/4 p-3 text-xs focus:outline-none dark:border-white/10 dark:bg-[#212121]"
                />
                <button
                  type="button"
                  onClick={() => {
                    onUpdateProfile({ customInstructions: instrDraft });
                    flashSaved('Instructions enregistrées');
                  }}
                  className="rounded-lg bg-[#0D0D0D] px-3.5 py-1.5 text-xs font-medium text-white dark:bg-white dark:text-[#0D0D0D]"
                >
                  Sauvegarder
                </button>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-xs font-medium">Référencer les mémoires enregistrées</p>
                    <p className="text-[11px] text-[#8E8E8E]">TDBG AI mémorise vos préférences clés</p>
                  </div>
                  <ToggleSwitch
                    checked={profile.memoryEnabled}
                    onChange={(next) => onUpdateProfile({ memoryEnabled: next })}
                    label="Activer la mémoire"
                  />
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={memDraft}
                    onChange={(e) => setMemDraft(e.target.value)}
                    placeholder="Ajouter une préférence mémorisée…"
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
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#0D0D0D] px-2.5 py-1.5 text-xs text-white dark:bg-[#ECECEC] dark:text-[#212121]"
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
                  <p className="font-medium">Voix par défaut</p>
                  <p className="text-[11px] text-[#8E8E8E]">Utilisée dans le mode vocal en temps réel</p>
                </div>
                <select
                  value={profile.voiceName || 'Zephyr'}
                  onChange={(e) => onUpdateProfile({ voiceName: e.target.value as VoiceId })}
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
                  <p className="font-medium">Recherche web en temps réel (Vocal)</p>
                  <p className="text-[11px] text-[#8E8E8E]">
                    Permet à la voix de vérifier l’actualité, la météo et les faits du jour en direct
                  </p>
                </div>
                <ToggleSwitch
                  checked={profile.voiceWebSearch !== false}
                  onChange={(next) => onUpdateProfile({ voiceWebSearch: next })}
                  label="Recherche web en mode vocal"
                />
              </div>

              <div className={rowClass}>
                <div>
                  <p className="font-medium">Sous-titres en direct</p>
                  <p className="text-[11px] text-[#8E8E8E]">Affiche la transcription pendant l’appel vocal</p>
                </div>
                <ToggleSwitch
                  checked={profile.voiceCaptions !== false}
                  onChange={(next) => onUpdateProfile({ voiceCaptions: next })}
                  label="Sous-titres en direct"
                />
              </div>

              <div className={rowClass}>
                <div>
                  <p className="font-medium">Langue de dictée</p>
                  <p className="text-[11px] text-[#8E8E8E]">Reconnaissance vocale du micro</p>
                </div>
                <select
                  value={profile.spokenLanguage || 'auto'}
                  onChange={(e) =>
                    onUpdateProfile({
                      spokenLanguage: e.target.value as NonNullable<UserProfile['spokenLanguage']>,
                    })
                  }
                  className={selectClass}
                >
                  <option value="auto">Détection auto</option>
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
                  <p className="font-medium">Améliorer TDBG AI pour tous</p>
                  <p className="text-[11px] text-[#8E8E8E]">
                    Préférence de confidentialité sur vos conversations locales
                  </p>
                </div>
                <ToggleSwitch
                  checked={Boolean(profile.allowModelImprovement)}
                  onChange={(next) => onUpdateProfile({ allowModelImprovement: next })}
                  label="Améliorer le modèle"
                />
              </div>

              <div className={rowClass}>
                <div>
                  <p className="font-medium">Exporter mes données</p>
                  <p className="text-[11px] text-[#8E8E8E]">
                    {conversations.length} chat(s) · {storedFiles.length} fichier(s)
                  </p>
                </div>
                <button
                  type="button"
                  onClick={exportJson}
                  className="inline-flex items-center gap-1.5 rounded-full border border-black/15 px-3.5 py-1.5 text-xs font-medium hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10"
                >
                  <Download className="h-3.5 w-3.5" />
                  Exporter
                </button>
              </div>

              <div className={rowClass}>
                <div>
                  <p className="font-medium">Supprimer tous les chats</p>
                  <p className="text-[11px] text-[#8E8E8E]">Action irréversible sur cet appareil</p>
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
                      Confirmer
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="rounded-full border border-black/15 px-3 py-1.5 text-xs dark:border-white/15"
                    >
                      Annuler
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="rounded-full border border-red-500/40 px-3.5 py-1.5 text-xs font-medium text-red-600 hover:bg-red-500/10 dark:text-red-400"
                  >
                    Tout effacer
                  </button>
                )}
              </div>
            </div>
          )}

          {tab === 'apps' && (
            <div>
              <div className={rowClass}>
                <div>
                  <p className="font-medium">Compte Google</p>
                  <p className="text-[11px] text-[#8E8E8E]">
                    {isGoogleConnected
                      ? `Synchronisé avec ${googleUser?.email}`
                      : 'Session locale invité — connectez Google pour synchroniser'}
                  </p>
                </div>
                <span
                  className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${
                    isGoogleConnected
                      ? 'bg-[#10A37F]/12 text-[#10A37F]'
                      : 'bg-black/8 text-[#5D5D5D] dark:bg-white/10 dark:text-[#B4B4B4]'
                  }`}
                >
                  {isGoogleConnected ? 'Connecté' : 'Invité'}
                </span>
              </div>

              <div className={rowClass}>
                <div>
                  <p className="font-medium">Recherche Web en direct</p>
                  <p className="text-[11px] text-[#8E8E8E]">Actualités, météo, sports et sources vérifiées</p>
                </div>
                <span className="rounded-full bg-[#10A37F]/12 px-2.5 py-1 text-[11px] font-medium text-[#10A37F]">
                  Actif
                </span>
              </div>

              <div className={rowClass}>
                <div>
                  <p className="font-medium">TDBG OMNI &amp; TDBG ASTRA.2.0</p>
                  <p className="text-[11px] text-[#8E8E8E]">Génération visuelle et analyses multi-angles</p>
                </div>
                <span className="rounded-full bg-[#10A37F]/12 px-2.5 py-1 text-[11px] font-medium text-[#10A37F]">
                  Actif
                </span>
              </div>
            </div>
          )}

          {tab === 'security' && (
            <div>
              <div className={rowClass}>
                <div>
                  <p className="font-medium">Protection de session</p>
                  <p className="text-[11px] text-[#8E8E8E]">
                    Connexion chiffrée HTTPS · en-têtes de sécurité et protection anti-abus actifs
                  </p>
                </div>
                <span className="rounded-full bg-[#10A37F]/12 px-2.5 py-1 text-[11px] font-medium text-[#10A37F]">
                  Sécurisé
                </span>
              </div>

              <div className={rowClass}>
                <div>
                  <p className="font-medium">Se déconnecter de cet appareil</p>
                  <p className="text-[11px] text-[#8E8E8E]">
                    {isGoogleConnected ? `Session active : ${googleUser?.email}` : 'Aucune session Google connectée'}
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
                    Déconnecter
                  </button>
                ) : (
                  <span className="text-xs text-[#8E8E8E]">Invité</span>
                )}
              </div>
            </div>
          )}

          {tab === 'account' && (
            <div className="space-y-4">
              <div className="space-y-1.5 border-b border-black/8 pb-4 dark:border-white/8">
                <label className="text-xs font-medium text-[#8E8E8E]">Nom du profil</label>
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
                      flashSaved('Profil mis à jour');
                    }}
                    className="rounded-lg bg-[#0D0D0D] px-3.5 py-2 text-xs font-medium text-white dark:bg-white dark:text-[#0D0D0D]"
                  >
                    Enregistrer
                  </button>
                </div>
              </div>

              <div className={rowClass}>
                <div>
                  <p className="font-medium">Adresse e-mail</p>
                  <p className="text-[11px] text-[#8E8E8E]">
                    {googleUser?.email || profile.email || 'Session invité sans e-mail'}
                  </p>
                </div>
              </div>

              <div className={rowClass}>
                <div>
                  <p className="font-medium">Abonnement TDBG AI</p>
                  <p className="text-[11px] text-[#8E8E8E]">
                    {currentPlanDef.name} · {currentPlanDef.priceFcfa} ({currentPlanDef.priceEur}) / mois
                  </p>
                </div>
                {onOpenPricing && (
                  <button
                    type="button"
                    onClick={onOpenPricing}
                    className="rounded-full bg-[#0D0D0D] px-4 py-1.5 text-xs font-medium text-white hover:opacity-90 dark:bg-[#ECECEC] dark:text-[#212121]"
                  >
                    Gérer l’offre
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
  onSelectPlan,
  onClose,
}: {
  currentPlan: SubscriptionPlanId;
  userEmail?: string;
  onSelectPlan: (plan: SubscriptionPlanId) => void;
  onClose: () => void;
}) {
  const [selectedPaidPlan, setSelectedPaidPlan] = useState<PlanDefinition | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<string>('Orange Money');

  const handlePlanClick = (plan: PlanDefinition) => {
    if (plan.id === currentPlan) return;
    if (plan.amountFcfa === 0) {
      onSelectPlan('free');
      return;
    }
    setSelectedPaidPlan(plan);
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
            {selectedPaidPlan
              ? `Finaliser l’offre ${selectedPaidPlan.name}`
              : 'Mettre à niveau votre offre TDBG AI'}
          </h2>
          <p className="text-xs text-[#8E8E8E]">
            Tarifs officiels en Franc CFA (FCFA) et en Euro (€)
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

      <div className="max-h-[75vh] overflow-y-auto p-6">
        {selectedPaidPlan ? (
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
