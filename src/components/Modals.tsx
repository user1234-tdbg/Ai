import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Download,
  FileText,
  Image as ImageIcon,
  MessageSquare,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { COMPARISON_ROWS, PLANS } from '../lib/constants.ts';
import { formatBytes } from '../lib/files.ts';
import { downloadImageAsPng } from '../lib/imageGallery.ts';
import type {
  Conversation,
  StoredFileRecord,
  SubscriptionPlanId,
  UserProfile,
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

/* 3. ChatGPT Settings Modal */
export function SettingsModal({
  profile,
  conversations,
  storedFiles,
  onUpdateProfile,
  onClearAllData,
  onClose,
}: {
  profile: UserProfile;
  conversations: Conversation[];
  storedFiles: StoredFileRecord[];
  onUpdateProfile: (patch: Partial<UserProfile>) => void;
  onClearAllData: () => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<'general' | 'personalization' | 'data'>('general');
  const [nameDraft, setNameDraft] = useState(profile.name);
  const [instrDraft, setInstrDraft] = useState(profile.customInstructions);
  const [memDraft, setMemDraft] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);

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

  return (
    <ModalBackdrop onClose={onClose} maxWidth="max-w-2xl">
      <div className="flex items-center justify-between border-b border-black/8 px-5 py-4 dark:border-white/10">
        <h2 className="text-base font-semibold">Paramètres</h2>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1 text-[#8E8E8E] hover:bg-black/5 dark:hover:bg-white/10"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="grid min-h-[340px] sm:grid-cols-[170px_1fr]">
        <div className="flex gap-1 border-b border-black/8 p-2 dark:border-white/10 sm:flex-col sm:border-b-0 sm:border-r">
          {(
            [
              { id: 'general', label: 'Général' },
              { id: 'personalization', label: 'Personnalisation' },
              { id: 'data', label: 'Contrôle des données' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`rounded-lg px-3 py-2 text-left text-xs font-medium whitespace-nowrap ${
                tab === t.id
                  ? 'bg-black/8 text-[#0D0D0D] dark:bg-white/12 dark:text-white'
                  : 'text-[#5D5D5D] hover:bg-black/5 dark:text-[#B4B4B4] dark:hover:bg-white/8'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="space-y-4 p-5 text-sm">
          {tab === 'general' && (
            <>
              <div className="flex items-center justify-between border-b border-black/8 pb-3 dark:border-white/8">
                <span>Thème</span>
                <select
                  value={profile.theme}
                  onChange={(e) =>
                    onUpdateProfile({ theme: e.target.value as 'dark' | 'light' })
                  }
                  className="rounded-lg bg-black/5 px-3 py-1.5 text-xs dark:bg-[#212121]"
                >
                  <option value="dark">Sombre</option>
                  <option value="light">Clair</option>
                </select>
              </div>

              <div className="flex items-center justify-between border-b border-black/8 pb-3 dark:border-white/8">
                <span>Langue</span>
                <select
                  value={profile.language}
                  onChange={(e) =>
                    onUpdateProfile({ language: e.target.value as UserProfile['language'] })
                  }
                  className="rounded-lg bg-black/5 px-3 py-1.5 text-xs dark:bg-[#212121]"
                >
                  <option value="fr">Français</option>
                  <option value="en">English</option>
                  <option value="es">Español</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs text-[#8E8E8E]">Nom du profil local</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={nameDraft}
                    onChange={(e) => setNameDraft(e.target.value)}
                    className="flex-1 rounded-lg bg-black/5 px-3 py-2 text-xs focus:outline-none dark:bg-[#212121]"
                  />
                  <button
                    type="button"
                    onClick={() => onUpdateProfile({ name: nameDraft.trim() || 'Utilisateur' })}
                    className="rounded-lg bg-[#0D0D0D] px-3 py-2 text-xs font-medium text-white dark:bg-white dark:text-[#0D0D0D]"
                  >
                    Enregistrer
                  </button>
                </div>
              </div>
            </>
          )}

          {tab === 'personalization' && (
            <>
              <div className="space-y-1.5">
                <label className="text-xs text-[#8E8E8E]">Instructions personnalisées</label>
                <textarea
                  value={instrDraft}
                  onChange={(e) => setInstrDraft(e.target.value)}
                  rows={3}
                  placeholder="Ex : Réponds toujours de manière concise avec des exemples pratiques."
                  className="w-full resize-none rounded-lg bg-black/5 p-3 text-xs focus:outline-none dark:bg-[#212121]"
                />
                <button
                  type="button"
                  onClick={() => onUpdateProfile({ customInstructions: instrDraft })}
                  className="rounded-lg bg-[#0D0D0D] px-3 py-1.5 text-xs font-medium text-white dark:bg-white dark:text-[#0D0D0D]"
                >
                  Sauvegarder
                </button>
              </div>

              <div className="space-y-2 border-t border-black/8 pt-3 dark:border-white/8">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium">Mémoire</span>
                  <input
                    type="checkbox"
                    checked={profile.memoryEnabled}
                    onChange={(e) => onUpdateProfile({ memoryEnabled: e.target.checked })}
                    className="h-4 w-4 accent-[#0D0D0D] dark:accent-[#ECECEC]"
                  />
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={memDraft}
                    onChange={(e) => setMemDraft(e.target.value)}
                    placeholder="Ajouter une préférence mémorisée…"
                    className="flex-1 rounded-lg bg-black/5 px-3 py-1.5 text-xs focus:outline-none dark:bg-[#212121]"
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
                <ul className="max-h-28 space-y-1 overflow-y-auto text-xs">
                  {profile.memoryFacts.map((m) => (
                    <li key={m.id} className="flex items-center justify-between gap-2">
                      <span className="truncate text-[#5D5D5D] dark:text-[#B4B4B4]">{m.content}</span>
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
            </>
          )}

          {tab === 'data' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between border-b border-black/8 pb-3 dark:border-white/8">
                <div>
                  <p className="text-sm font-medium">Exporter mes données</p>
                  <p className="text-xs text-[#8E8E8E]">
                    {conversations.length} chat(s) enregistrés localement
                  </p>
                </div>
                <button
                  type="button"
                  onClick={exportJson}
                  className="inline-flex items-center gap-1.5 rounded-full border border-black/15 px-3 py-1.5 text-xs font-medium dark:border-white/15"
                >
                  <Download className="h-3.5 w-3.5" />
                  Exporter
                </button>
              </div>

              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium">Supprimer tous les chats</p>
                  <p className="text-xs text-[#8E8E8E]">Action irréversible sur cet appareil</p>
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
                    className="rounded-full border border-red-500/40 px-3 py-1.5 text-xs font-medium text-red-600 dark:text-red-400"
                  >
                    Tout effacer
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </ModalBackdrop>
  );
}

/* 4. ChatGPT Plus / Pricing Modal */
export function PricingModal({
  currentPlan,
  onSelectPlan,
  onClose,
}: {
  currentPlan: SubscriptionPlanId;
  onSelectPlan: (plan: SubscriptionPlanId) => void;
  onClose: () => void;
}) {
  return (
    <ModalBackdrop onClose={onClose} maxWidth="max-w-4xl">
      <div className="flex items-center justify-between border-b border-black/8 px-6 py-4 dark:border-white/10">
        <h2 className="text-lg font-semibold">Mettre à niveau votre offre TDBG AI</h2>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1 text-[#8E8E8E] hover:bg-black/5 dark:hover:bg-white/10"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="max-h-[75vh] overflow-y-auto p-6">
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
                  <p className="mt-1 text-2xl font-semibold tabular-nums">
                    {plan.priceMonthly}
                    <span className="text-xs font-normal text-[#8E8E8E]"> / mois</span>
                  </p>
                  <p className="mt-1 text-xs text-[#8E8E8E]">{plan.dailyMessages} msg / jour</p>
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
                  onClick={() => onSelectPlan(plan.id)}
                  className={`mt-5 w-full rounded-full py-2 text-xs font-medium transition-colors ${
                    active
                      ? 'border border-black/15 text-[#8E8E8E] dark:border-white/15'
                      : plan.highlighted
                      ? 'bg-[#0D0D0D] text-white hover:opacity-90 dark:bg-[#ECECEC] dark:text-[#212121]'
                      : 'bg-[#0D0D0D] text-white dark:bg-[#ECECEC] dark:text-[#212121]'
                  }`}
                >
                  {active ? 'Plan actuel' : `Choisir ${plan.name}`}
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
          Mode aperçu local : aucune facturation réelle n’est effectuée.
        </p>
      </div>
    </ModalBackdrop>
  );
}
