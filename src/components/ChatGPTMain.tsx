import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  AudioLines,
  Check,
  ChevronDown,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileDown,
  FileText,
  Folder,
  Globe,
  ImagePlus,
  LayoutPanelLeft,
  LineChart,
  Lock,
  Menu,
  Mic,
  MicOff,
  PanelLeft,
  Pencil,
  PenSquare,
  Printer,
  RotateCcw,
  Share2,
  Sparkles,
  Square,
  Telescope,
  TextSelect,
  ThumbsDown,
  ThumbsUp,
  Video,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { formatResponseDateTime } from '../lib/date.ts';
import { getUploadConcurrency, processUploadedFile } from '../lib/files.ts';
import { resolveLang, UI_TEXT } from '../lib/i18n.ts';
import { imageUrlToPngBase64 } from '../lib/imageGallery.ts';
import {
  cleanImagePrompt,
  isIllustratedExplanationPrompt,
  isImageGenerationPrompt,
} from '../lib/imageIntent.ts';
import { createSharedChatLink, logAnalyticsEvent } from '../lib/firestore.ts';
import { notifyIfBackground } from '../lib/notifications.ts';
import { copyPromptText, selectElementText, sharePromptText } from '../lib/promptActions.ts';
import { speakFullText, stopSpeaking } from '../lib/ttsPlayer.ts';
import { consumeSSE } from '../lib/sse.ts';
import { loadConversations } from '../lib/storage.ts';
import {
  enqueueOfflineMessage,
  isLikelyNetworkError,
  loadOfflineQueue,
  removeOfflineMessage,
  type OfflineQueuedMessage,
} from '../lib/offlineQueue.ts';
import type {
  Attachment,
  ChatMessage,
  CitationSource,
  Conversation,
  FusionColumnResult,
  ModelEngineId,
  ProjectFolder,
  StoredFileRecord,
  SupportingImage,
  ThinkingLevel,
  UserProfile,
} from '../types/tdbg.ts';
import type { GoogleAccountInfo } from '../lib/auth.ts';
import type { ActiveChatMode } from './ChatGPTSidebar.tsx';
import { MarkdownRenderer, MathText } from './MarkdownRenderer.tsx';
import { GeneratedImageCard, TdbgImageSkeleton } from './GeneratedImageCard.tsx';
import { SupportingImagesStrip } from './SupportingImagesStrip.tsx';
import {
  AttachmentViewerModal,
  attachmentToViewerItem,
  type ViewerItem,
} from './AttachmentViewerModal.tsx';
import { ShareChatModal } from './ShareChatModal.tsx';
import { LiveVoiceModal } from './LiveVoiceModal.tsx';
import {
  MIC_GRANTED_STORAGE_KEY,
  MicPermissionModal,
  type MicAction,
} from './MicPermissionModal.tsx';
import { GauthFusionView } from './GauthFusionView.tsx';
import { AboutTdbgGroupView } from './AboutTdbgGroupView.tsx';
import { TdbgCompanion } from './TdbgCompanion.tsx';
import { ComposerPlusMenu } from './ComposerPlusMenu.tsx';
import { PWAInstallButton } from './PWAInstallButton.tsx';
import { CanvasEditorModal } from './CanvasEditorModal.tsx';
import { FunctionPlotter } from './FunctionPlotter.tsx';
import { HeaderToolsMenu } from './HeaderToolsMenu.tsx';
import { NotificationBellButton } from './NotificationsCenter.tsx';
import { exportContentToPdf, exportMarkdownToDocx } from '../lib/documentExport.ts';
import { compressImageForStorage } from '../lib/imageGallery.ts';
import type { LiveTranscriptTurn } from '../lib/liveVoice.ts';

interface ChatGPTMainProps {
  conversation: Conversation | null;
  activeMode: ActiveChatMode;
  onChangeMode: (mode: ActiveChatMode) => void;
  sidebarCollapsed: boolean;
  onExpandSidebar: () => void;
  onOpenMobileSidebar: () => void;
  onNewChat: () => void;
  onSaveConversation: (conv: Conversation) => void;
  onSaveFeedback?: (convId: string, msgId: string, feedback: 'up' | 'down' | null) => void;
  onUpdateMessageContent?: (convId: string, msgId: string, updatedContent: string) => void;
  onRecordFile: (record: StoredFileRecord) => void;
  googleUser: GoogleAccountInfo | null;
  onOpenAuth: (mode: 'login' | 'signup') => void;
  profile: UserProfile;
  activeProject?: ProjectFolder | null;
  onEditProject?: (project: ProjectFolder) => void;
  unreadNotifCount?: number;
  onOpenNotifications?: () => void;
}

const MODE_OPTIONS: Array<{
  id: ActiveChatMode;
  name: string;
  subtitle: string;
  thinking: ThinkingLevel;
}> = [
  {
    id: 'auto',
    name: 'TDBG AI',
    subtitle: 'Réponses normales et ultra-rapides',
    thinking: 'minimal',
  },
  {
    id: 'fusion',
    name: 'TDBG ASTRA.2.0',
    subtitle: 'Résolution étape par étape (photos, quiz, fiches)',
    thinking: 'minimal',
  },
  {
    id: 'gauth',
    name: 'TDBG OMNI',
    subtitle: 'Illustrations vectorielles et visuels rapides',
    thinking: 'minimal',
  },
  {
    id: 'developer',
    name: 'TDBG Code',
    subtitle: 'Code HTML, React, TS avec aperçu',
    thinking: 'low',
  },
  {
    id: 'reasoning',
    name: 'TDBG Raisonnement',
    subtitle: 'Analyse approfondie étape par étape',
    thinking: 'medium',
  },
  {
    id: 'research',
    name: 'TDBG Recherche',
    subtitle: 'Recherche web en direct avec sources',
    thinking: 'minimal',
  },
];

const QUICK_SUGGESTIONS = [
  { label: 'Créer une image', prompt: 'Génère une image lumineuse d’une ville africaine futuriste écologique au coucher du soleil.' },
  { label: 'Expliquer + schéma', prompt: 'Explique-moi le fonctionnement de la photosynthèse avec un schéma clair et illustré.' },
  { label: 'Rédiger un texte pro', prompt: 'Rédige un article court et percutant sur les avantages de l’énergie solaire pour l’éducation.' },
  { label: 'Résoudre un exercice', prompt: 'Aide-moi à résoudre étape par étape : 3x² - 12x + 9 = 0.' },
];

const OMNI_SUGGESTIONS = [
  { label: 'Ville futuriste', prompt: 'Illustration lumineuse d’une ville futuriste africaine écologique au coucher du soleil, style cinéma.' },
  { label: 'Poster scientifique', prompt: 'Illustration pédagogique colorée du système solaire avec textures réalistes et fond spatial épuré.' },
  { label: 'Logo moderne', prompt: 'Logo vectoriel minimaliste pour une startup tech appelée Nova, formes géométriques vert émeraude et noir.' },
  { label: 'Scène nature', prompt: 'Aquarelle poétique d’une bibliothèque chaleureuse donnant sur un jardin tropical après la pluie.' },
];

const CODE_SUGGESTIONS = [
  { label: 'Page d’accueil HTML', prompt: 'Crée une page HTML complète et responsive pour une startup fintech moderne avec animations douces.' },
  { label: 'Composant React', prompt: 'Crée un composant React TypeScript de tableau de bord analytique avec filtres et recherche.' },
  { label: 'Calculatrice interactive', prompt: 'Développe une calculatrice moderne complète en HTML, CSS et JS prêt pour l’aperçu en direct.' },
  { label: 'API Express', prompt: 'Écris une route Express TypeScript sécurisée avec validation pour gérer des tâches.' },
];

const ASPECT_RATIOS: Array<'1:1' | '16:9' | '9:16' | '4:3'> = ['1:1', '16:9', '9:16', '4:3'];
const MAX_CHAT_MESSAGES = 200;
const MAX_CHAT_CHARS = 400_000;

function extractFirstName(
  googleDisplayName?: string | null,
  googleEmail?: string | null
): string | null {
  const isGeneric = (val: string) =>
    /^(utilisateur(\s+tdbg)?|invit[ée]|guest|user|tdbg|tdbg\s*ai|inconnu)$/i.test(val.trim());

  let raw = (googleDisplayName || '').trim();
  if (!raw || isGeneric(raw)) {
    const emailLocal = (googleEmail || '').split('@')[0]?.replace(/[._-]+/g, ' ').trim() || '';
    if (emailLocal && !isGeneric(emailLocal)) {
      raw = emailLocal;
    }
  }
  if (!raw || isGeneric(raw)) return null;

  const tokens = raw
    .split(/\s+/)
    .map((t) => t.replace(/[^A-Za-zÀ-ÖØ-öø-ÿ'-]/g, ''))
    .filter((t) => t.length >= 2 && !/^(m|mr|mrs|mme|mlle|dr|pr)$/i.test(t));

  const picked = tokens[0] || raw.replace(/[^A-Za-zÀ-ÖØ-öø-ÿ'-]/g, '');
  if (picked.length < 2 || isGeneric(picked)) return null;
  return picked.charAt(0).toUpperCase() + picked.slice(1).toLowerCase();
}

function isConversationFull(msgs: ChatMessage[]): boolean {
  if (msgs.length >= MAX_CHAT_MESSAGES) return true;
  let total = 0;
  for (const m of msgs) total += m.content.length;
  return total >= MAX_CHAT_CHARS;
}

function buildConversationSummary(title: string | undefined, msgs: ChatMessage[]): string {
  const userTopics = msgs
    .filter((m) => m.role === 'user')
    .map((m) => m.content.replace(/\s+/g, ' ').trim().slice(0, 120))
    .filter(Boolean);
  const lastAssistant = [...msgs]
    .reverse()
    .find((m) => m.role === 'assistant' && !m.isError)?.content
    ?.replace(/[#*`>_]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 400);

  const lines: string[] = [
    `### Résumé du chat précédent${title ? ` : *${title}*` : ''}`,
    '',
  ];
  if (userTopics.length > 0) {
    lines.push('**Points abordés :**');
    for (const topic of userTopics.slice(-10)) {
      lines.push(`- ${topic}${topic.length >= 120 ? '…' : ''}`);
    }
    lines.push('');
  }
  if (lastAssistant) {
    lines.push(`**Dernier point retenu :** ${lastAssistant}${lastAssistant.length >= 400 ? '…' : ''}`);
  }
  return lines.join('\n').trim();
}

interface StreamState {
  content: string;
  sources: CitationSource[];
  images: SupportingImage[];
  fusionColumns?: FusionColumnResult[];
  statusLabel?: string;
  isCreatingImage?: boolean;
  imageAspectRatio?: string;
  resolvedModelName?: string;
}

interface ChatMessageListProps {
  messages: ChatMessage[];
  editingId: string | null;
  editDraft: string;
  copiedId: string | null;
  sharedId: string | null;
  speakingId: string | null;
  feedback: Record<string, 'up' | 'down'>;
  language: string;
  onStartEdit: (id: string, content: string) => void;
  onCancelEdit: () => void;
  onEditDraftChange: (value: string) => void;
  onEditSubmit: (idx: number, text: string) => void;
  onCopy: (id: string, text: string) => void;
  onShareMessage: (id: string, text: string) => void;
  onToggleFeedback: (id: string, kind: 'up' | 'down') => void;
  onSpeak: (id: string, text: string) => void;
  onRegenerate: (idx: number) => void;
  onEditImage: (editPrompt: string, currentImageUrl: string) => void;
  onOpenAttachments: (items: ViewerItem[], index: number) => void;
  onCancelOffline?: (msgId: string) => void;
  onRetryOffline?: (msgId: string) => void;
  exportingWordId?: string | null;
  onOpenCanvas?: (msg: ChatMessage) => void;
  onExportPdf?: (msg: ChatMessage, bodyEl: HTMLElement | null) => void;
  onExportWord?: (msg: ChatMessage) => void;
  disabled?: boolean;
}

const ChatMessageList = memo(function ChatMessageList({
  messages,
  editingId,
  editDraft,
  copiedId,
  sharedId,
  speakingId,
  feedback,
  language,
  onStartEdit,
  onCancelEdit,
  onEditDraftChange,
  onEditSubmit,
  onCopy,
  onShareMessage,
  onToggleFeedback,
  onSpeak,
  onRegenerate,
  onEditImage,
  onOpenAttachments,
  onCancelOffline,
  onRetryOffline,
  exportingWordId,
  onOpenCanvas,
  onExportPdf,
  onExportWord,
  disabled = false,
}: ChatMessageListProps) {
  const userTextRefs = useRef<Record<string, HTMLParagraphElement | null>>({});
  const assistantBodyRefs = useRef<Record<string, HTMLDivElement | null>>({});

  return (
    <>
      {messages.map((msg, idx) => {
        const isUser = msg.role === 'user';
        return (
          <article
            key={msg.id}
            data-tdbg-msg-id={msg.id}
            className={`tdbg-msg-article flex w-full min-w-0 max-w-full flex-col ${isUser ? 'items-end' : 'items-start'}`}
          >
            {isUser ? (
              <div className="group min-w-0 max-w-[85%] md:max-w-[70%]">
                {editingId === msg.id ? (
                  <div className="w-full max-w-full min-w-0 rounded-3xl bg-[#F4F4F4] p-3.5 dark:bg-[#303030] sm:min-w-[280px]">
                    <textarea
                      value={editDraft}
                      onChange={(e) => onEditDraftChange(e.target.value)}
                      rows={3}
                      className="w-full resize-none bg-transparent text-[16px] leading-[1.5] focus:outline-none"
                    />
                    <div className="mt-2 flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={onCancelEdit}
                        className="rounded-full px-3 py-1.5 text-xs hover:bg-black/5 dark:hover:bg-white/10"
                      >
                        Annuler
                      </button>
                      <button
                        type="button"
                        onClick={() => onEditSubmit(idx, editDraft)}
                        className="rounded-full bg-[#0D0D0D] px-4 py-1.5 text-xs font-medium text-white dark:bg-white dark:text-[#0D0D0D]"
                      >
                        Envoyer
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    {msg.attachments && msg.attachments.length > 0 && (() => {
                      const allAtts = msg.attachments;
                      const imageEntries = allAtts
                        .map((att, idx) => ({ att, idx }))
                        .filter(({ att }) => att.kind === 'image' && att.previewUrl);
                      const imageViewerItems = imageEntries.map(({ att }) => attachmentToViewerItem(att));
                      const fileAtts = allAtts.filter((att) => !(att.kind === 'image' && att.previewUrl));
                      const fileViewerItems = fileAtts.map((a) => attachmentToViewerItem(a));
                      return (
                        <div className="mb-2 flex flex-col items-end gap-2">
                          {imageEntries.length > 0 && (
                            <div
                              className={`grid gap-2 ${
                                imageEntries.length === 1
                                  ? 'grid-cols-1 max-w-[280px]'
                                  : 'grid-cols-2 max-w-[360px]'
                              }`}
                            >
                              {imageEntries.map(({ att }, imgIdx) => (
                                <button
                                  key={att.id}
                                  type="button"
                                  onClick={() => onOpenAttachments(imageViewerItems, imgIdx)}
                                  className="group/img relative cursor-zoom-in overflow-hidden rounded-2xl border border-black/10 bg-black/5 shadow-sm transition-transform hover:scale-[1.01] dark:border-white/10"
                                  aria-label={`Ouvrir en plein écran et zoomer ${att.name}`}
                                  title="Cliquer pour ouvrir en plein écran et zoomer"
                                >
                                  <img
                                    src={att.previewUrl}
                                    alt={att.name}
                                    className={`w-full object-cover ${
                                      imageEntries.length === 1 ? 'max-h-[280px] min-h-[120px]' : 'aspect-square'
                                    }`}
                                  />
                                </button>
                              ))}
                            </div>
                          )}
                          {fileAtts.length > 0 && (
                            <div className="flex flex-wrap justify-end gap-1.5">
                              {fileAtts.map((att, fileIdx) => (
                                <button
                                  key={att.id}
                                  type="button"
                                  onClick={() => onOpenAttachments(fileViewerItems, fileIdx)}
                                  className="flex cursor-pointer items-center gap-2 rounded-2xl border border-black/10 bg-[#F4F4F4] px-3 py-2 text-left text-xs text-[#0D0D0D] transition-colors hover:border-black/25 hover:bg-[#EAEAEA] dark:border-white/10 dark:bg-[#2F2F2F] dark:text-[#ECECEC] dark:hover:border-white/25 dark:hover:bg-[#3A3A3A]"
                                  aria-label={`Lire ${att.name}`}
                                  title="Cliquer pour ouvrir et lire"
                                >
                                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-black/6 text-[#0D0D0D] dark:bg-white/10 dark:text-[#ECECEC]">
                                    <FileText className="h-4 w-4" />
                                  </div>
                                  <div className="min-w-0">
                                    <p className="max-w-[170px] truncate font-medium">{att.name}</p>
                                    {att.summary && (
                                      <p className="text-[10.5px] text-[#8E8E8E]">{att.summary}</p>
                                    )}
                                  </div>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })()}
                    <div className="min-w-0 max-w-full overflow-hidden rounded-[24px] bg-[#F4F4F4] px-5 py-2.5 text-[16px] leading-[1.5] text-[#0D0D0D] dark:bg-[#303030] dark:text-[#ECECEC]">
                      <p
                        ref={(el) => {
                          userTextRefs.current[msg.id] = el;
                        }}
                        className="select-text whitespace-pre-wrap break-words [overflow-wrap:anywhere]"
                      >
                        <MathText text={msg.content} />
                      </p>
                    </div>
                    {msg.pendingOffline ? (
                      <div className="mt-1 flex items-center justify-end gap-2 text-[11.5px] text-amber-600 dark:text-amber-400">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3 w-3" />
                          En attente de connexion…
                        </span>
                        {onRetryOffline && (
                          <button
                            type="button"
                            onClick={() => onRetryOffline(msg.id)}
                            className="font-medium underline decoration-amber-500/60 hover:text-amber-700 dark:hover:text-amber-300"
                          >
                            Réessayer
                          </button>
                        )}
                        {onCancelOffline && (
                          <button
                            type="button"
                            onClick={() => onCancelOffline(msg.id)}
                            className="underline decoration-amber-500/50 hover:text-amber-700 dark:hover:text-amber-300"
                          >
                            Annuler
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="mt-1 flex flex-wrap items-center justify-end gap-0.5 opacity-100 transition-opacity md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100">
                      <button
                        type="button"
                        onClick={() => onCopy(msg.id, msg.content)}
                        title="Copier le prompt"
                        aria-label="Copier"
                        className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-[11.5px] text-[#8E8E8E] hover:bg-black/5 hover:text-[#0D0D0D] dark:hover:bg-white/10 dark:hover:text-white"
                      >
                        {copiedId === msg.id ? <Check className="h-3.5 w-3.5 text-[#0D0D0D] dark:text-[#ECECEC]" /> : <Copy className="h-3.5 w-3.5" />}
                        <span className="hidden sm:inline">{copiedId === msg.id ? 'Copié' : 'Copier'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onStartEdit(msg.id, msg.content)}
                        title="Modifier le prompt"
                        aria-label="Modifier"
                        className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-[11.5px] text-[#8E8E8E] hover:bg-black/5 hover:text-[#0D0D0D] dark:hover:bg-white/10 dark:hover:text-white"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        <span className="hidden sm:inline">Modifier</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => selectElementText(userTextRefs.current[msg.id])}
                        title="Sélectionner le texte"
                        aria-label="Sélectionner"
                        className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-[11.5px] text-[#8E8E8E] hover:bg-black/5 hover:text-[#0D0D0D] dark:hover:bg-white/10 dark:hover:text-white"
                      >
                        <TextSelect className="h-3.5 w-3.5" />
                        <span className="hidden sm:inline">Sélectionner</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onShareMessage(msg.id, msg.content)}
                        title="Partager le prompt"
                        aria-label="Partager"
                        className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-[11.5px] text-[#8E8E8E] hover:bg-black/5 hover:text-[#0D0D0D] dark:hover:bg-white/10 dark:hover:text-white"
                      >
                        {sharedId === msg.id ? <Check className="h-3.5 w-3.5 text-[#0D0D0D] dark:text-[#ECECEC]" /> : <Share2 className="h-3.5 w-3.5" />}
                        <span className="hidden sm:inline">{sharedId === msg.id ? 'Partagé' : 'Partager'}</span>
                      </button>
                    </div>
                    )}
                  </>
                )}
              </div>
            ) : (
              <div className="min-w-0 w-full text-[#0D0D0D] dark:text-[#ECECEC]">
                {msg.fusionColumns && msg.fusionColumns.length > 0 && (
                  <details className="mb-3 rounded-xl border border-black/10 p-3 text-xs dark:border-white/10">
                    <summary className="cursor-pointer font-medium text-[#8E8E8E]">
                      Voir les {msg.fusionColumns.length} analyses parallèles comparées
                    </summary>
                    <div className="mt-3 grid gap-3 md:grid-cols-3">
                      {msg.fusionColumns.map((col) => (
                        <div
                          key={col.id}
                          className="min-w-0 rounded-lg bg-black/3 p-3 dark:bg-[#171717]"
                        >
                          <p className="font-semibold">{col.engineName}</p>
                          <p className="mb-2 text-[11px] text-[#8E8E8E]">{col.angle}</p>
                          <div className="max-h-48 overflow-y-auto text-xs">
                            <MarkdownRenderer content={col.content || col.error || ''} />
                          </div>
                        </div>
                      ))}
                    </div>
                  </details>
                )}

                {msg.imageDataUrl && (
                  <GeneratedImageCard
                    imageDataUrl={msg.imageDataUrl}
                    alt={msg.content || 'Image générée par TDBG AI'}
                    fileBaseName={`tdbg-ai-${msg.id}`}
                    label={msg.resolvedModelName ? `${msg.resolvedModelName} · HD PNG` : 'TDBG OMNI · HD PNG'}
                    feedback={feedback[msg.id]}
                    onToggleFeedback={(kind) => onToggleFeedback(msg.id, kind)}
                    onRegenerate={() => onRegenerate(idx)}
                    onEditSubmit={onEditImage}
                    disabled={disabled}
                  />
                )}

                {!msg.imageDataUrl && msg.images && msg.images.length > 0 && (
                  <SupportingImagesStrip
                    images={msg.images}
                    onOpenAttachments={onOpenAttachments}
                  />
                )}

                {(!msg.imageDataUrl ||
                  msg.isError ||
                  (msg.content.trim().length > 0 &&
                    !/^(?:TDBG OMNI|Image générée|Illustration)/i.test(msg.content.trim()))) && (
                  !msg.imageDataUrl &&
                  !msg.isError &&
                  /^(?:TDBG OMNI|Image générée)\s*(?:[·(]\s*\d+[:.]\d+\s*\)?)?$/i.test(
                    msg.content.trim()
                  ) ? (
                    <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-[#0D0D0D] dark:text-[#ECECEC]">
                      <span>L’illustration n’a pas pu être affichée.</span>
                      <button
                        type="button"
                        onClick={() => onRegenerate(idx)}
                        disabled={disabled}
                        className="inline-flex items-center gap-1.5 rounded-full bg-[#0D0D0D] px-3 py-1 text-xs font-medium text-white hover:opacity-90 disabled:opacity-50 dark:bg-white dark:text-[#0D0D0D]"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Régénérer
                      </button>
                    </div>
                  ) : (
                    <div
                      ref={(el) => {
                        assistantBodyRefs.current[msg.id] = el;
                      }}
                      className={
                        msg.isError
                          ? 'rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300'
                          : ''
                      }
                    >
                      <MarkdownRenderer content={msg.content} sources={msg.sources} />
                    </div>
                  )
                )}

                {msg.sources && msg.sources.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-2 text-xs">
                    {msg.sources
                      .filter((src) => typeof src?.url === 'string' && /^https?:\/\//i.test(src.url.trim()))
                      .map((src) => {
                        const safeUrl = src.url.trim();
                        return (
                          <a
                            key={safeUrl}
                            href={safeUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex max-w-[240px] items-center gap-1 rounded-full border border-black/10 px-2.5 py-1 text-[#5D5D5D] transition-colors hover:bg-black/5 hover:text-[#0D0D0D] dark:border-white/10 dark:text-[#B4B4B4] dark:hover:bg-white/8 dark:hover:text-[#ECECEC]"
                          >
                            <ExternalLink className="h-3 w-3 shrink-0" />
                            <span className="truncate">
                              {src.title || safeUrl.replace(/^https?:\/\//, '')}
                            </span>
                          </a>
                        );
                      })}
                  </div>
                )}

                <div className="mt-2 -ml-1.5 flex flex-wrap items-center gap-0.5 text-[#8E8E8E]">
                  <button
                    type="button"
                    onClick={() => onCopy(msg.id, msg.content)}
                    title="Copier"
                    className="rounded-lg p-1.5 hover:bg-black/5 hover:text-[#0D0D0D] dark:hover:bg-white/10 dark:hover:text-white"
                  >
                    {copiedId === msg.id ? <Check className="h-4 w-4 text-[#0D0D0D] dark:text-[#ECECEC]" /> : <Copy className="h-4 w-4" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => onShareMessage(msg.id, msg.content)}
                    title="Partager"
                    aria-label="Partager la réponse"
                    className="rounded-lg p-1.5 hover:bg-black/5 hover:text-[#0D0D0D] dark:hover:bg-white/10 dark:hover:text-white"
                  >
                    {sharedId === msg.id ? <Check className="h-4 w-4 text-[#0D0D0D] dark:text-[#ECECEC]" /> : <Share2 className="h-4 w-4" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleFeedback(msg.id, 'up')}
                    title="Bonne réponse"
                    className={`rounded-lg p-1.5 hover:bg-black/5 dark:hover:bg-white/10 ${
                      feedback[msg.id] === 'up' ? 'text-[#0D0D0D] dark:text-white' : ''
                    }`}
                  >
                    <ThumbsUp className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleFeedback(msg.id, 'down')}
                    title="Mauvaise réponse"
                    className={`rounded-lg p-1.5 hover:bg-black/5 dark:hover:bg-white/10 ${
                      feedback[msg.id] === 'down' ? 'text-[#0D0D0D] dark:text-white' : ''
                    }`}
                  >
                    <ThumbsDown className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onSpeak(msg.id, msg.content)}
                    title="Lire à voix haute"
                    className="touch-manipulation rounded-lg p-1.5 hover:bg-black/5 hover:text-[#0D0D0D] dark:hover:bg-white/10 dark:hover:text-white"
                  >
                    {speakingId === msg.id ? (
                      <VolumeX className="h-4 w-4 text-[#0D0D0D] dark:text-[#ECECEC]" />
                    ) : (
                      <Volume2 className="h-4 w-4" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => onRegenerate(idx)}
                    title="Régénérer"
                    className="rounded-lg p-1.5 hover:bg-black/5 hover:text-[#0D0D0D] dark:hover:bg-white/10 dark:hover:text-white"
                  >
                    <RotateCcw className="h-4 w-4" />
                  </button>
                  {!msg.isError && msg.content.trim().length > 0 && (
                    <>
                      <span className="mx-0.5 h-3.5 w-px bg-black/10 dark:bg-white/10" aria-hidden="true" />
                      {onOpenCanvas && (
                        <button
                          type="button"
                          onClick={() => onOpenCanvas(msg)}
                          title="Ouvrir dans l’éditeur côte à côte (Canvas)"
                          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] font-medium hover:bg-black/5 hover:text-[#0D0D0D] dark:hover:bg-white/10 dark:hover:text-white"
                        >
                          <LayoutPanelLeft className="h-3.5 w-3.5" />
                          <span className="hidden sm:inline">Canvas</span>
                        </button>
                      )}
                      {onExportPdf && (
                        <button
                          type="button"
                          onClick={() => onExportPdf(msg, assistantBodyRefs.current[msg.id] || null)}
                          title="Exporter en PDF A4"
                          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] font-medium hover:bg-black/5 hover:text-[#0D0D0D] dark:hover:bg-white/10 dark:hover:text-white"
                        >
                          <Printer className="h-3.5 w-3.5" />
                          <span className="hidden sm:inline">PDF</span>
                        </button>
                      )}
                      {onExportWord && (
                        <button
                          type="button"
                          onClick={() => onExportWord(msg)}
                          disabled={exportingWordId === msg.id}
                          title="Exporter en Word (.docx)"
                          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] font-medium hover:bg-black/5 hover:text-[#0D0D0D] disabled:opacity-50 dark:hover:bg-white/10 dark:hover:text-white"
                        >
                          <FileDown className="h-3.5 w-3.5" />
                          <span className="hidden sm:inline">
                            {exportingWordId === msg.id ? 'Export…' : 'Word'}
                          </span>
                        </button>
                      )}
                    </>
                  )}
                  <time
                    dateTime={new Date(msg.createdAt).toISOString()}
                    className="ml-2 text-[11.5px] tabular-nums text-[#8E8E8E]"
                  >
                    {formatResponseDateTime(msg.createdAt, language)}
                  </time>
                </div>
              </div>
            )}
          </article>
        );
      })}
    </>
  );
});

export const ChatGPTMain = memo(function ChatGPTMain({
  conversation,
  activeMode,
  onChangeMode,
  sidebarCollapsed,
  onExpandSidebar,
  onOpenMobileSidebar,
  onNewChat,
  onSaveConversation,
  onSaveFeedback,
  onUpdateMessageContent,
  onRecordFile,
  googleUser,
  onOpenAuth,
  profile,
  activeProject,
  onEditProject,
  unreadNotifCount = 0,
  onOpenNotifications,
}: ChatGPTMainProps) {
  const [input, setInput] = useState('');
  const [webSearch, setWebSearch] = useState(false);
  const [imageMode, setImageMode] = useState(false);
  const [deepAnalysis, setDeepAnalysis] = useState(false);
  const [aspectRatio, setAspectRatio] = useState<'1:1' | '16:9' | '9:16' | '4:3'>('1:1');
  const [imageQuality, setImageQuality] = useState<'normal' | 'hyper_realistic'>('normal');
  const [videoMode, setVideoMode] = useState(false);
  const [hyperRealisticAvailable, setHyperRealisticAvailable] = useState<boolean | null>(null);
  const [videoAvailable, setVideoAvailable] = useState<boolean | null>(null);
  const hasPaidPlan = profile.plan !== 'free';
  const hyperRealisticLocked = !hasPaidPlan;
  const videoLocked = !hasPaidPlan;
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [modelOpen, setModelOpen] = useState(false);
  const [localMessages, setLocalMessages] = useState<ChatMessage[]>(conversation?.messages || []);
  const [streaming, setStreaming] = useState(false);
  const [liveStream, setLiveStream] = useState<StreamState | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [sharedId, setSharedId] = useState<string | null>(null);
  const [shareCopied, setShareCopied] = useState(false);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [shareLinkUrl, setShareLinkUrl] = useState<string | null>(null);
  const [shareLinkLoading, setShareLinkLoading] = useState(false);
  const [shareLinkError, setShareLinkError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [voiceStream, setVoiceStream] = useState<MediaStream | null>(null);
  const [micModalAction, setMicModalAction] = useState<MicAction | null>(null);
  const [feedback, setFeedback] = useState<Record<string, 'up' | 'down'>>({});
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [viewerState, setViewerState] = useState<{ items: ViewerItem[]; index: number } | null>(null);
  const [canvasTarget, setCanvasTarget] = useState<{
    msgId: string;
    title: string;
    content: string;
    sources?: CitationSource[];
  } | null>(null);
  const [plotterOpen, setPlotterOpen] = useState(false);
  const [plotterTab, setPlotterTab] = useState<'plot' | 'calc'>('plot');
  const [exportingWordId, setExportingWordId] = useState<string | null>(null);
  const [greetingVariant] = useState<number>(() => Math.floor(Math.random() * 4));

  const abortRef = useRef<AbortController | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const photoRef = useRef<HTMLInputElement | null>(null);
  const cameraRef = useRef<HTMLInputElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const recRef = useRef<any>(null);
  const rafRef = useRef<number | null>(null);
  const scrollRafRef = useRef<number | null>(null);
  const onScrollRafRef = useRef<number | null>(null);
  const textareaRafRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const shareTimerRef = useRef<number | null>(null);
  const lastFlushRef = useRef<number>(0);
  const flushTimerRef = useRef<number | null>(null);
  const bufRef = useRef<StreamState | null>(null);
  const stickBottomRef = useRef(true);
  const lastConvIdRef = useRef<string | undefined>(conversation?.id);
  const pendingAnchorMsgIdRef = useRef<string | null>(null);
  const showScrollBottomRef = useRef(false);
  const localMessagesRef = useRef<ChatMessage[]>(localMessages);
  const conversationRef = useRef<Conversation | null>(conversation);
  const streamingRef = useRef(streaming);
  const feedbackRef = useRef<Record<string, 'up' | 'down'>>(feedback);
  const activeProjectRef = useRef<ProjectFolder | null | undefined>(activeProject);
  const drainingQueueRef = useRef(false);
  const voiceSessionRef = useRef<{
    convId: string;
    startedAt: number;
    createdAt: number;
    baseMessages: ChatMessage[];
    title?: string;
    mode: ModelEngineId;
    isFusion: boolean;
  } | null>(null);
  const sendMessageRef = useRef<
    (
      textOverride?: string,
      historyOverride?: ChatMessage[],
      referenceImageOverride?: { dataBase64: string; mimeType: string },
      forceImageGen?: boolean
    ) => Promise<void>
  >(async () => {});
  const drainOfflineQueueRef = useRef<() => Promise<void>>(async () => {});

  localMessagesRef.current = localMessages;
  conversationRef.current = conversation;
  streamingRef.current = streaming;
  feedbackRef.current = feedback;
  activeProjectRef.current = activeProject;

  const withProjectContext = useCallback((baseInstructions: string) => {
    const proj = activeProjectRef.current;
    if (!proj) return baseInstructions.trim();
    const parts: string[] = [];
    if (baseInstructions.trim()) parts.push(baseInstructions.trim());
    parts.push(`\n[Contexte du projet / dossier « ${proj.name} »]`);
    if (proj.instructions?.trim()) {
      parts.push(`Consignes permanentes du dossier : ${proj.instructions.trim()}`);
    }
    if (proj.referenceNotes?.trim()) {
      parts.push(`Documents / notes de référence du dossier :\n${proj.referenceNotes.trim().slice(0, 10000)}`);
    }
    return parts.join('\n').trim();
  }, []);

  useEffect(() => {
    if (!streaming) {
      const nextMsgs = conversation?.messages || [];
      const convChanged = lastConvIdRef.current !== conversation?.id;
      lastConvIdRef.current = conversation?.id;
      setLocalMessages(nextMsgs);
      const hydratedFeedback: Record<string, 'up' | 'down'> = {};
      for (const m of nextMsgs) {
        if (m.feedback === 'up' || m.feedback === 'down') {
          hydratedFeedback[m.id] = m.feedback;
        }
      }
      setFeedback(hydratedFeedback);
      if (convChanged) {
        pendingAnchorMsgIdRef.current = null;
        stickBottomRef.current = true;
        setShowScrollBottom(false);
      }
    }
  }, [conversation?.id, conversation?.messages, streaming]);

  useEffect(() => {
    let active = true;
    fetch('/api/omni/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!active || !d) return;
        setHyperRealisticAvailable(Boolean(d.hyperRealisticAvailable));
        setVideoAvailable(Boolean(d.videoAvailable));
      })
      .catch(() => {
        // Silent fail — buttons remain clickable with honest fallback error if unavailable
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!hasPaidPlan) {
      setImageQuality('normal');
      setVideoMode(false);
    }
  }, [hasPaidPlan]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    if (!input) {
      if (el.style.height !== '') el.style.height = '';
      return;
    }
    if (textareaRafRef.current !== null) cancelAnimationFrame(textareaRafRef.current);
    textareaRafRef.current = requestAnimationFrame(() => {
      textareaRafRef.current = null;
      const node = textareaRef.current;
      if (!node) return;
      node.style.height = 'auto';
      node.style.height = `${Math.min(node.scrollHeight, 190)}px`;
    });
  }, [input]);

  const updateScrollBottomState = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const shouldShow = distanceFromBottom > 60;
    if (showScrollBottomRef.current !== shouldShow) {
      showScrollBottomRef.current = shouldShow;
      setShowScrollBottom(shouldShow);
    }
  }, []);

  const scrollBottomNow = useCallback(() => {
    if (!stickBottomRef.current || scrollRafRef.current !== null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const el = scrollRef.current;
      if (!el || !stickBottomRef.current) return;
      el.scrollTop = el.scrollHeight;
      stickBottomRef.current = false;
      updateScrollBottomState();
    });
  }, [updateScrollBottomState]);

  // ChatGPT-style scroll behavior:
  // 1. When a new user message is sent, gently anchor it near the top so the START of the answer stays visible.
  // 2. When opening another conversation, scroll to the latest history message once.
  // 3. During streaming, NEVER pull the user down to the last word — only reveal the floating "↓" button if content overflows.
  useEffect(() => {
    const anchorId = pendingAnchorMsgIdRef.current;
    if (anchorId) {
      if (scrollRafRef.current !== null) cancelAnimationFrame(scrollRafRef.current);
      scrollRafRef.current = requestAnimationFrame(() => {
        scrollRafRef.current = null;
        const el = scrollRef.current;
        if (!el) return;
        const selector = `[data-tdbg-msg-id="${anchorId.replace(/"/g, '\\"')}"]`;
        const msgEl = el.querySelector(selector) as HTMLElement | null;
        if (msgEl) {
          pendingAnchorMsgIdRef.current = null;
          const containerRect = el.getBoundingClientRect();
          const msgRect = msgEl.getBoundingClientRect();
          const targetTop = Math.max(0, el.scrollTop + (msgRect.top - containerRect.top) - 16);
          el.scrollTo({ top: targetTop, behavior: 'smooth' });
        }
        updateScrollBottomState();
      });
      return;
    }

    if (stickBottomRef.current) {
      scrollBottomNow();
    }
  }, [conversation?.id, localMessages.length, scrollBottomNow, updateScrollBottomState]);

  // While streaming, keep reading position completely stable and only refresh the "↓" button visibility.
  useEffect(() => {
    if (!liveStream) return;
    if (onScrollRafRef.current !== null) return;
    onScrollRafRef.current = requestAnimationFrame(() => {
      onScrollRafRef.current = null;
      updateScrollBottomState();
    });
  }, [liveStream?.content, liveStream?.images, liveStream?.fusionColumns, updateScrollBottomState]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      stopSpeaking();
      recRef.current?.stop?.();
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      if (scrollRafRef.current !== null) cancelAnimationFrame(scrollRafRef.current);
      if (onScrollRafRef.current !== null) cancelAnimationFrame(onScrollRafRef.current);
      if (textareaRafRef.current !== null) cancelAnimationFrame(textareaRafRef.current);
      if (flushTimerRef.current !== null) window.clearTimeout(flushTimerRef.current);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      if (shareTimerRef.current !== null) window.clearTimeout(shareTimerRef.current);
    };
  }, []);

  const commitFlush = () => {
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      lastFlushRef.current = performance.now();
      const buf = bufRef.current;
      if (buf) {
        setLiveStream(
          buf.fusionColumns
            ? { ...buf, fusionColumns: buf.fusionColumns.map((c) => ({ ...c })) }
            : { ...buf }
        );
      }
    });
  };

  const scheduleFlush = () => {
    const now = performance.now();
    if (lastFlushRef.current === 0) {
      lastFlushRef.current = now;
      const buf = bufRef.current;
      if (buf) {
        setLiveStream(
          buf.fusionColumns
            ? { ...buf, fusionColumns: buf.fusionColumns.map((c) => ({ ...c })) }
            : { ...buf }
        );
      }
      return;
    }
    const elapsed = now - lastFlushRef.current;
    if (elapsed >= 12) {
      commitFlush();
      return;
    }
    if (flushTimerRef.current === null) {
      flushTimerRef.current = window.setTimeout(() => {
        flushTimerRef.current = null;
        commitFlush();
      }, Math.max(4, 12 - elapsed));
    }
  };

  const currentModeObj =
    MODE_OPTIONS.find((m) => m.id === activeMode) || MODE_OPTIONS[0];

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setErrorMsg(null);
    setUploading(true);
    try {
      const selected = Array.from(fileList);
      const remainingSlots = Math.max(0, 12 - attachments.length);
      if (remainingSlots === 0) {
        setErrorMsg('Maximum 12 fichiers ou photos par message. Envoyez d’abord ce message.');
        return;
      }
      const toProcess = selected.slice(0, Math.min(10, remainingSlots));
      const failures: string[] = [];
      const CONCURRENCY = getUploadConcurrency();
      for (let i = 0; i < toProcess.length; i += CONCURRENCY) {
        const chunk = toProcess.slice(i, i + CONCURRENCY);
        await Promise.all(
          chunk.map(async (file) => {
            try {
              const att = await processUploadedFile(file);
              setAttachments((prev) => [...prev, att].slice(0, 12));
              onRecordFile({
                id: att.id,
                name: att.name,
                mimeType: att.mimeType,
                size: att.size,
                kind: att.kind,
                summary: att.summary,
                extractedPreview: att.extractedText?.slice(0, 1000),
                conversationId: conversationRef.current?.id,
                uploadedAt: Date.now(),
              });
            } catch (err) {
              failures.push(
                err instanceof Error ? err.message : `Erreur lors de la lecture de "${file.name}".`
              );
            }
          })
        );
        if (i + CONCURRENCY < toProcess.length) {
          await new Promise((resolve) => window.setTimeout(resolve, 16));
        }
      }
      if (selected.length > toProcess.length) {
        failures.push(
          `${selected.length - toProcess.length} fichier(s) supplémentaire(s) ignoré(s) (limite : 12 par message).`
        );
      }
      if (failures.length > 0) {
        setErrorMsg(failures.join(' '));
      }
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
      if (photoRef.current) photoRef.current.value = '';
      if (cameraRef.current) cameraRef.current.value = '';
    }
  };

  const buildSmallAttachments = (atts: Attachment[]): OfflineQueuedMessage['smallAttachments'] => {
    const totalB64 = atts.reduce((acc, a) => acc + (a.dataBase64?.length || 0), 0);
    if (totalB64 > 1_000_000) return undefined;
    return atts.map(({ previewUrl: _p, ...rest }) => rest);
  };

  const sendMessage = async (
    textOverride?: string,
    historyOverride?: ChatMessage[],
    referenceImageOverride?: { dataBase64: string; mimeType: string },
    forceImageGen = false,
    queuedResume?: OfflineQueuedMessage,
    qualityOverride?: 'normal' | 'hyper_realistic',
    videoOverride?: boolean
  ) => {
    const promptText = (queuedResume?.promptText ?? textOverride ?? input).trim();
    const filesToSend: Attachment[] = queuedResume
      ? (queuedResume.smallAttachments || []).map((a) => ({ ...a }))
      : textOverride !== undefined
      ? []
      : attachments;
    if ((!promptText && filesToSend.length === 0) || (streaming && !queuedResume)) return;

    const effectiveMode = queuedResume?.activeMode ?? activeMode;
    const effectiveWebSearch = queuedResume?.webSearch ?? webSearch;
    const effectiveDeepAnalysis = queuedResume?.deepAnalysis ?? deepAnalysis;
    const effectiveImageMode = queuedResume?.imageMode ?? imageMode;
    const effectiveAspectRatio = queuedResume?.aspectRatio ?? aspectRatio;
    const requestedImageQuality: 'normal' | 'hyper_realistic' =
      qualityOverride ?? queuedResume?.imageQuality ?? imageQuality;
    const effectiveImageQuality: 'normal' | 'hyper_realistic' =
      !hasPaidPlan && requestedImageQuality === 'hyper_realistic'
        ? 'normal'
        : requestedImageQuality;
    const effectiveVideoMode = Boolean(
      videoOverride ?? (effectiveMode === 'gauth' || effectiveImageMode ? videoMode : false)
    );
    if (effectiveVideoMode && !hasPaidPlan) {
      setVideoMode(false);
      setErrorMsg('Cette fonctionnalité n’est pas prise en charge dans votre forfait.');
      return;
    }
    const effectiveForceImage = queuedResume?.forceImageGen ?? forceImageGen;
    const effectiveModeObj =
      MODE_OPTIONS.find((m) => m.id === effectiveMode) || currentModeObj;

    const wantsIllustratedExplanation =
      !effectiveVideoMode &&
      effectiveMode !== 'gauth' &&
      effectiveMode !== 'fusion' &&
      !effectiveForceImage &&
      !effectiveImageMode &&
      isIllustratedExplanationPrompt(promptText);
    const wantsPureImage =
      !effectiveVideoMode &&
      (effectiveMode === 'gauth' ||
        effectiveForceImage ||
        effectiveImageMode ||
        (effectiveMode !== 'fusion' &&
          filesToSend.length === 0 &&
          !wantsIllustratedExplanation &&
          isImageGenerationPrompt(promptText)));

    let historyBase = historyOverride ?? localMessagesRef.current;
    let rolledOverToNew = false;
    if (!queuedResume && !historyOverride && historyBase.length > 0 && isConversationFull(historyBase)) {
      const summaryText = buildConversationSummary(conversationRef.current?.title, historyBase);
      const summaryMsg: ChatMessage = {
        id: `sum_${Date.now()}`,
        role: 'assistant',
        content: summaryText,
        createdAt: Date.now(),
        resolvedModelName: 'Résumé précédent',
      };
      historyBase = [summaryMsg];
      rolledOverToNew = true;
    }

    const convId =
      queuedResume?.convId ||
      (rolledOverToNew || !conversationRef.current?.id
        ? `c_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
        : conversationRef.current.id);
    const now = queuedResume?.createdAt ?? Date.now();
    const convCreatedAt =
      queuedResume?.convCreatedAt ??
      (rolledOverToNew ? now : conversationRef.current?.createdAt || now);
    const title =
      queuedResume?.convTitle ||
      (historyBase.length === 0
        ? (promptText || filesToSend[0]?.name || 'Nouveau chat').slice(0, 48)
        : conversationRef.current?.title || 'Chat');

    const userMsg: ChatMessage = queuedResume
      ? historyBase.find((m) => m.id === queuedResume.msgId) || {
          id: queuedResume.msgId,
          role: 'user',
          content: promptText || 'Analyse les fichiers joints.',
          createdAt: now,
          pendingOffline: false,
        }
      : {
          id: `u_${now}_${Math.random().toString(36).slice(2, 5)}`,
          role: 'user',
          content: promptText || 'Analyse les fichiers joints.',
          createdAt: now,
          attachments: filesToSend.map(({ dataBase64: _d, ...rest }) => rest),
          pendingOffline: false,
        };

    const nextHistory = queuedResume
      ? historyBase.map((m) =>
          m.id === queuedResume.msgId ? { ...m, pendingOffline: false } : m
        )
      : [...historyBase, userMsg];

    const persistConv = (msgs: ChatMessage[]) => {
      onSaveConversation({
        id: convId,
        title,
        createdAt: convCreatedAt,
        updatedAt: Date.now(),
        mode:
          effectiveMode === 'fusion' || effectiveMode === 'reasoning' || effectiveMode === 'about'
            ? 'auto'
            : effectiveMode,
        isFusion: effectiveMode === 'fusion',
        projectId: conversationRef.current?.projectId || activeProjectRef.current?.id,
        messages: msgs,
      });
    };

    const queueCurrentUserMessage = (msgs: ChatMessage[]) => {
      const queuedMsgs = msgs.map((m) =>
        m.id === userMsg.id ? { ...m, pendingOffline: true } : m
      );
      const apiModelId: ModelEngineId =
        effectiveMode === 'fusion' || effectiveMode === 'reasoning' || effectiveMode === 'about'
          ? 'auto'
          : effectiveMode;
      const thinking: ThinkingLevel = effectiveDeepAnalysis ? 'high' : effectiveModeObj.thinking;
      enqueueOfflineMessage({
        id: `q_${userMsg.id}`,
        msgId: userMsg.id,
        convId,
        convTitle: title,
        convCreatedAt,
        promptText,
        activeMode: effectiveMode,
        apiModelId,
        thinking,
        webSearch: effectiveWebSearch,
        deepAnalysis: effectiveDeepAnalysis,
        imageMode: effectiveImageMode,
        aspectRatio: effectiveAspectRatio,
        imageQuality: effectiveImageQuality,
        forceImageGen: effectiveForceImage,
        createdAt: now,
        smallAttachments: buildSmallAttachments(filesToSend),
      });
      setLocalMessages(queuedMsgs);
      persistConv(queuedMsgs);
    };

    // Anchor newly sent user message at the top and stop auto-scrolling to the bottom during streaming (ChatGPT behavior).
    pendingAnchorMsgIdRef.current = userMsg.id;
    stickBottomRef.current = false;
    lastConvIdRef.current = convId;
    if (!queuedResume && textOverride === undefined) {
      setInput('');
      setAttachments([]);
    }
    setErrorMsg(null);

    // Always attempt the live request first (navigator.onLine can report false-negatives on mobile/WebViews).
    // Only queue as pendingOffline if fetch actually fails with a network error.

    setLocalMessages(nextHistory);
    setStreaming(true);
    lastFlushRef.current = 0;

    const startState: StreamState = {
      content: '',
      sources: [],
      images: [],
      isCreatingImage: effectiveVideoMode || wantsPureImage || wantsIllustratedExplanation,
      imageAspectRatio: effectiveAspectRatio,
      statusLabel:
        effectiveVideoMode
          ? 'TDBG OMNI prépare votre vidéo…'
          : wantsPureImage
          ? 'TDBG alpha crée votre image…'
          : wantsIllustratedExplanation
          ? 'Explication et illustration en cours…'
          : activeMode === 'fusion'
          ? 'Analyse parallèle en cours…'
          : '',
    };
    lastFlushRef.current = 0;
    bufRef.current = startState;
    setLiveStream(startState);

    const controller = new AbortController();
    abortRef.current = controller;
    let errResult: string | null = null;
    let generatedImageUrl: string | undefined;

    let queuedForRetry = false;

    try {
      if (effectiveVideoMode) {
        const resp = await fetch('/api/omni/video', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            prompt: cleanImagePrompt(promptText),
            aspectRatio: effectiveAspectRatio,
          }),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          throw new Error(
            data.error ||
              'La génération de vidéos n’est pas encore activée sur ce serveur.'
          );
        }
        throw new Error(
          'La génération de vidéos n’est pas encore disponible sur ce serveur.'
        );
      } else if (wantsPureImage) {
        const refImg =
          referenceImageOverride ||
          filesToSend.find((f) => f.mimeType.startsWith('image/') && f.dataBase64);
        const resp = await fetch('/api/omni/image', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            prompt: cleanImagePrompt(promptText),
            aspectRatio: effectiveAspectRatio,
            quality: effectiveImageQuality,
            referenceImage: refImg
              ? { dataBase64: refImg.dataBase64, mimeType: refImg.mimeType }
              : undefined,
          }),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          throw new Error(
            data.error ||
              'Cette image dépasse la portée directe de TDBG AI. Essayez de passer sur **TDBG OMNI**.'
          );
        }
        const rawDataUrl = typeof data.imageDataUrl === 'string' ? data.imageDataUrl.trim() : '';
        if (!/^data:image\/(svg\+xml|png|jpeg|jpg|webp);(?:charset=utf-8;)?base64,/i.test(rawDataUrl)) {
          throw new Error(
            'Cette image dépasse la portée directe de TDBG AI pour le moment. Essayez plutôt **TDBG OMNI** pour la créer.'
          );
        }
        generatedImageUrl = rawDataUrl;
        if (bufRef.current) {
          bufRef.current.content =
            data.caption ||
            (effectiveImageQuality === 'hyper_realistic'
              ? 'Image Hyper réaliste · TDBG OMNI'
              : 'Illustration Normal · TDBG OMNI');
          if (typeof data.model === 'string' && data.model.trim()) {
            bufRef.current.resolvedModelName = data.model;
          }
        }
      } else if (effectiveMode === 'fusion') {
        const resp = await fetch('/api/fusion', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            prompt: promptText,
            useWebSearch: effectiveWebSearch,
            language: profile.language,
            customInstructions: withProjectContext(profile.customInstructions || ''),
            attachments: filesToSend.map((f) => ({
              name: f.name,
              mimeType: f.mimeType,
              dataBase64: f.dataBase64,
              extractedText: f.extractedText,
            })),
          }),
        });
        if (!resp.ok) {
          const e = await resp.json().catch(() => ({}));
          throw new Error(e.error || `Erreur (${resp.status})`);
        }

        await consumeSSE(resp, (event, data) => {
          const buf = bufRef.current;
          if (!buf) return;
          if (event === 'init' && Array.isArray(data.columns)) {
            buf.fusionColumns = data.columns.map((c: any) => ({
              id: c.id,
              engineName: c.engineName,
              providerLabel: c.providerLabel,
              angle: c.angle,
              content: '',
              status: 'loading',
            }));
            scheduleFlush();
          } else if (event === 'column_done' && buf.fusionColumns) {
            const col = buf.fusionColumns.find((c) => c.id === data.id);
            if (col) {
              col.content = data.content;
              col.status = 'done';
              col.durationMs = data.durationMs;
            }
            scheduleFlush();
          } else if (event === 'column_error' && buf.fusionColumns) {
            const col = buf.fusionColumns.find((c) => c.id === data.id);
            if (col) {
              col.error = data.error;
              col.status = 'error';
            }
            scheduleFlush();
          } else if (event === 'sources' && Array.isArray(data.sources)) {
            buf.sources = data.sources;
            scheduleFlush();
          } else if (event === 'synthesis_start') {
            buf.statusLabel = 'Synthèse finale…';
            scheduleFlush();
          } else if (event === 'synthesis_delta' && data.text) {
            buf.content += data.text;
            scheduleFlush();
          } else if (event === 'error') {
            throw new Error(data.error || 'Erreur Fusion.');
          }
        });
      } else {
        const apiModelId: ModelEngineId =
          effectiveMode === 'reasoning' || effectiveMode === 'about' ? 'auto' : effectiveMode;
        const thinking: ThinkingLevel = effectiveDeepAnalysis
          ? 'high'
          : profile.defaultThinkingLevel || effectiveModeObj.thinking;

        // Generate an accompanying HD illustration in parallel when user asks for an illustrated explanation/diagram
        const companionImagePromise = wantsIllustratedExplanation
          ? fetch('/api/omni/image', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              signal: controller.signal,
              body: JSON.stringify({
                prompt: `Clear educational visual diagram and rich editorial illustration explaining: ${cleanImagePrompt(promptText)}`,
                aspectRatio: effectiveAspectRatio || '16:9',
              }),
            })
              .then((r) => (r.ok ? r.json() : null))
              .then((d) => (typeof d?.imageDataUrl === 'string' ? d.imageDataUrl : undefined))
              .catch(() => undefined)
          : Promise.resolve(undefined);

        const cleanApiMessages = nextHistory
          .filter((m) => !m.isError && !m.pendingOffline && m.content.trim().length > 0)
          .map((m) => {
            const attNote =
              m.role === 'user' && m.attachments && m.attachments.length > 0
                ? `\n[Pièces jointes : ${m.attachments.map((a) => a.name).join(', ')}]`
                : '';
            const imgNote = m.imageDataUrl ? '\n[Une illustration a été générée dans cette réponse]' : '';
            return { role: m.role, content: `${m.content}${attNote}${imgNote}` };
          });
        const traitNote =
          profile.personalityTraits && profile.personalityTraits.length > 0
            ? `\nStyle / traits souhaités : ${profile.personalityTraits.join(', ')}.`
            : '';
        const payloadBody = JSON.stringify({
          modelId: apiModelId,
          thinkingLevel: thinking,
          style: effectiveDeepAnalysis ? 'detailed' : profile.defaultStyle || 'detailed',
          useWebSearch: effectiveDeepAnalysis || effectiveWebSearch || effectiveMode === 'research',
          autoWebSearch: profile.autoWebSearch !== false,
          autoFallback: profile.autoFallback,
          language: profile.language,
          customInstructions: withProjectContext(`${profile.customInstructions || ''}${traitNote}`),
          memoryFacts: profile.memoryEnabled ? profile.memoryFacts.map((f) => f.content) : [],
          messages: cleanApiMessages.length > 0 ? cleanApiMessages : [{ role: 'user', content: promptText }],
          attachments: filesToSend.map((f) => ({
            name: f.name,
            mimeType: f.mimeType,
            dataBase64: f.dataBase64,
            extractedText: f.extractedText,
          })),
        });

        let timedOut = false;
        const runChatRequest = async () => {
          const attemptController = new AbortController();
          const onOuterAbort = () => attemptController.abort();
          if (controller.signal.aborted) {
            attemptController.abort();
          } else {
            controller.signal.addEventListener('abort', onOuterAbort, { once: true });
          }

          let stallTimer: number | null = null;
          let attemptTimedOut = false;
          const watchdogMs = filesToSend.length > 0 ? 75000 : 45000;
          const resetWatchdog = () => {
            if (stallTimer !== null) window.clearTimeout(stallTimer);
            stallTimer = window.setTimeout(() => {
              attemptTimedOut = true;
              timedOut = true;
              attemptController.abort();
            }, watchdogMs);
          };
          resetWatchdog();
          try {
            const resp = await fetch('/api/chat', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              signal: attemptController.signal,
              body: payloadBody,
            });
            resetWatchdog();
            if (!resp.ok) {
              if (resp.status === 413) {
                throw new Error(
                  'Les fichiers joints sont trop volumineux au total. Envoyez-les en deux messages.'
                );
              }
              const e = await resp.json().catch(() => ({}));
              throw new Error(e.error || `Erreur (${resp.status})`);
            }
            const contentType = resp.headers.get('content-type') || '';
            if (!contentType.includes('text/event-stream')) {
              throw new Error(
                'Le service TDBG AI est temporairement indisponible. Réessayez dans un instant.'
              );
            }
            await consumeSSE(resp, (event, data) => {
              resetWatchdog();
              const buf = bufRef.current;
              if (!buf) return;
              if (event === 'delta' && data.text) {
                buf.content += data.text;
                scheduleFlush();
              } else if (event === 'sources' && Array.isArray(data.sources)) {
                buf.sources = data.sources;
                scheduleFlush();
              } else if (event === 'images' && Array.isArray(data.images)) {
                buf.images = data.images;
                scheduleFlush();
              } else if (event === 'error') {
                throw new Error(data.error || 'Erreur pendant la réponse.');
              }
            });
            if (!attemptTimedOut) timedOut = false;
          } finally {
            if (stallTimer !== null) window.clearTimeout(stallTimer);
            controller.signal.removeEventListener('abort', onOuterAbort);
          }
        };

        const [, companionUrl] = await Promise.all([
          (async () => {
            try {
              await runChatRequest();
            } catch (firstErr) {
              if (controller.signal.aborted) throw firstErr;
              if (bufRef.current && bufRef.current.content.trim().length > 0) throw firstErr;
              timedOut = false;
              await new Promise((r) => window.setTimeout(r, isLikelyNetworkError(firstErr) ? 350 : 120));
              if (controller.signal.aborted) throw firstErr;
              await runChatRequest();
            }
            if (
              !controller.signal.aborted &&
              (!bufRef.current || !bufRef.current.content.trim())
            ) {
              await new Promise((r) => window.setTimeout(r, 120));
              if (!controller.signal.aborted) {
                await runChatRequest();
              }
            }
          })(),
          companionImagePromise,
        ]);

        if (companionUrl) {
          generatedImageUrl = companionUrl;
        }
        if (timedOut) {
          throw new Error('La connexion a expiré. Vérifiez votre réseau et réessayez.');
        }
      }
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        const hasPartial = Boolean(bufRef.current?.content && bufRef.current.content.trim().length > 0);
        if (!hasPartial && isLikelyNetworkError(err)) {
          // Keep message cleanly queued offline instead of showing a red network error
          queuedForRetry = true;
          queueCurrentUserMessage(nextHistory);
        } else {
          errResult = err instanceof Error ? err.message : 'Erreur de connexion.';
        }
      }
    } finally {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (flushTimerRef.current !== null) {
        window.clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }

      const buf = bufRef.current;
      setLiveStream(null);
      bufRef.current = null;
      setStreaming(false);
      abortRef.current = null;

      if (queuedForRetry) {
        return;
      }

      if (queuedResume) {
        removeOfflineMessage(queuedResume.msgId);
      }

      const hadError = Boolean(errResult);
      const userAborted = !errResult && controller.signal.aborted;
      const assistantContent =
        errResult ||
        (buf?.content && buf.content.trim().length > 0 ? buf.content : '') ||
        (userAborted
          ? 'Réponse interrompue. Cliquez sur Régénérer pour relancer.'
          : 'Aucune réponse reçue pour le moment. Vérifiez le fichier ou réessayez.');

      const savedModelId =
        effectiveModeObj.id === 'fusion' ||
        effectiveModeObj.id === 'reasoning' ||
        effectiveModeObj.id === 'about'
          ? 'auto'
          : effectiveModeObj.id;
      const savedThinkingLevel: ThinkingLevel = effectiveDeepAnalysis
        ? 'high'
        : effectiveModeObj.thinking;

      const assistantMsg: ChatMessage = {
        id: `a_${Date.now()}`,
        role: 'assistant',
        content: assistantContent,
        createdAt: Date.now(),
        modelId: savedModelId,
        resolvedModelName: buf?.resolvedModelName || effectiveModeObj.name,
        thinkingLevel: savedThinkingLevel,
        sources: buf?.sources.length ? buf.sources : undefined,
        images: buf?.images.length ? buf.images : undefined,
        fusionColumns: buf?.fusionColumns,
        imageDataUrl: generatedImageUrl,
        isError: hadError || (!userAborted && !buf?.content?.trim()),
      };

      const finalList = [...nextHistory, assistantMsg];
      setLocalMessages(finalList);
      persistConv(finalList);

      const shouldNotify = generatedImageUrl
        ? profile.notifyTasks !== false
        : profile.notifyResponses !== false;
      if (!hadError && !userAborted && shouldNotify) {
        notifyIfBackground({
          title: generatedImageUrl ? 'TDBG AI · Image prête' : 'TDBG AI · Réponse prête',
          body: assistantContent.replace(/[#*`>$]/g, '').slice(0, 140),
          tag: 'tdbg-reply',
          sound: Boolean(profile.notifySound),
        });
      }

      if (generatedImageUrl) {
        const imgUrlCopy = generatedImageUrl;
        const imgId = `img_${assistantMsg.id}`;
        const approxBytes = Math.round((imgUrlCopy.length * 3) / 4);
        const imgLabel = (promptText || assistantContent || 'Image TDBG OMNI')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 60);
        void compressImageForStorage(imgUrlCopy, 260000, 560).then((thumb) => {
          onRecordFile({
            id: imgId,
            name: `${imgLabel || 'Image générée'}.jpg`.slice(0, 120),
            mimeType: imgUrlCopy.startsWith('data:image/svg')
              ? 'image/svg+xml'
              : imgUrlCopy.startsWith('data:image/png')
              ? 'image/png'
              : 'image/jpeg',
            size: approxBytes,
            kind: 'image',
            source: 'generated',
            summary: `Image générée · ${effectiveModeObj.name}`.slice(0, 120),
            conversationId: convId,
            previewDataUrl: thumb,
            uploadedAt: Date.now(),
          });
        });
      }

      if (!errResult) {
        void logAnalyticsEvent(googleUser?.uid, 'chat_message', effectiveModeObj.id);
        if (generatedImageUrl) {
          void logAnalyticsEvent(googleUser?.uid, 'image_generated', effectiveModeObj.id);
        }
        if (effectiveWebSearch || effectiveMode === 'research' || effectiveDeepAnalysis) {
          void logAnalyticsEvent(googleUser?.uid, 'web_search', effectiveModeObj.id);
        }
      }
    }
  };

  sendMessageRef.current = sendMessage;

  const handleCancelOfflineMessage = useCallback(
    (msgId: string) => {
      removeOfflineMessage(msgId);
      setLocalMessages((prev) => {
        const next = prev.filter((m) => m.id !== msgId);
        if (conversationRef.current) {
          onSaveConversation({
            ...conversationRef.current,
            updatedAt: Date.now(),
            messages: next,
          });
        }
        return next;
      });
    },
    [onSaveConversation]
  );

  const handleRetryOfflineMessage = useCallback(
    (msgId: string) => {
      const queue = loadOfflineQueue();
      const item = queue.find((q) => q.msgId === msgId);
      if (item) {
        void drainOfflineQueueRef.current();
        return;
      }
      const historyForItem = localMessagesRef.current;
      const idx = historyForItem.findIndex((m) => m.id === msgId);
      if (idx >= 0) {
        const target = historyForItem[idx];
        const prior = historyForItem.slice(0, idx);
        void sendMessageRef.current(target.content, prior);
      }
    },
    []
  );

  // Auto-send queued offline messages sequentially when connectivity returns (probing /api/health so flaky navigator.onLine never blocks forever)
  drainOfflineQueueRef.current = async () => {
    if (drainingQueueRef.current || streamingRef.current) return;
    const queue = loadOfflineQueue();
    if (queue.length === 0) return;

    drainingQueueRef.current = true;
    try {
      for (const item of queue) {
        const activeConvId = conversationRef.current?.id;
        // Only auto-stream directly into the active thread if it matches; otherwise send headlessly
        if (activeConvId === item.convId || !activeConvId) {
          const historyForItem = localMessagesRef.current;
          const idx = historyForItem.findIndex((m) => m.id === item.msgId);
          const slice = idx >= 0 ? historyForItem.slice(0, idx + 1) : historyForItem;
          await sendMessage(undefined, slice, undefined, item.forceImageGen, item);
        } else {
          // Headless send for a message queued inside another conversation, preserving its full history
          const existingConv = loadConversations().find((c) => c.id === item.convId);
          const baseMsgs = existingConv?.messages || [];
          const cleanBase = baseMsgs
            .filter((m) => !m.isError && (!m.pendingOffline || m.id === item.msgId) && m.content.trim().length > 0)
            .map((m) => ({ role: m.role, content: m.content }));
          const apiMessages = cleanBase.some((m) => m.content === item.promptText)
            ? cleanBase
            : [...cleanBase, { role: 'user' as const, content: item.promptText }];
          try {
            const resp = await fetch('/api/chat', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                modelId: item.apiModelId,
                thinkingLevel: item.thinking,
                style: item.deepAnalysis ? 'detailed' : profile.defaultStyle || 'detailed',
                useWebSearch: item.deepAnalysis || item.webSearch,
                autoWebSearch: profile.autoWebSearch !== false,
                autoFallback: profile.autoFallback,
                language: profile.language,
                customInstructions: withProjectContext(profile.customInstructions || ''),
                memoryFacts: profile.memoryEnabled ? profile.memoryFacts.map((f) => f.content) : [],
                messages: apiMessages,
                attachments: (item.smallAttachments || []).map((f) => ({
                  name: f.name,
                  mimeType: f.mimeType,
                  dataBase64: f.dataBase64,
                  extractedText: f.extractedText,
                })),
              }),
            });
            if (!resp.ok) {
              removeOfflineMessage(item.msgId);
              continue;
            }
            let replyText = '';
            let replySources: CitationSource[] = [];
            let replyImages: SupportingImage[] = [];
            await consumeSSE(resp, (event, data) => {
              if (event === 'delta' && data.text) replyText += data.text;
              else if (event === 'sources' && Array.isArray(data.sources)) replySources = data.sources;
              else if (event === 'images' && Array.isArray(data.images)) replyImages = data.images;
            });
            removeOfflineMessage(item.msgId);
            if (replyText.trim()) {
              const clearedBase: ChatMessage[] = baseMsgs.some((m) => m.id === item.msgId)
                ? baseMsgs.map((m) =>
                    m.id === item.msgId ? { ...m, pendingOffline: false } : m
                  )
                : [
                    ...baseMsgs,
                    {
                      id: item.msgId,
                      role: 'user',
                      content: item.promptText,
                      createdAt: item.createdAt,
                      pendingOffline: false,
                    },
                  ];
              onSaveConversation({
                id: item.convId,
                title: existingConv?.title || item.convTitle,
                createdAt: existingConv?.createdAt || item.convCreatedAt,
                updatedAt: Date.now(),
                mode: existingConv?.mode || item.apiModelId,
                pinned: existingConv?.pinned,
                isFusion: existingConv?.isFusion,
                messages: [
                  ...clearedBase,
                  {
                    id: `a_${Date.now()}`,
                    role: 'assistant',
                    content: replyText,
                    createdAt: Date.now(),
                    resolvedModelName: 'TDBG AI',
                    sources: replySources.length ? replySources : undefined,
                    images: replyImages.length ? replyImages : undefined,
                  },
                ],
              });
            }
          } catch (err) {
            if (isLikelyNetworkError(err)) break;
            removeOfflineMessage(item.msgId);
          }
        }
        // Refresh queue check in case user canceled or went offline
        if (!navigator.onLine) break;
      }
    } finally {
      drainingQueueRef.current = false;
    }
  };

  useEffect(() => {
    const kickDrain = () => {
      window.setTimeout(() => {
        void drainOfflineQueueRef.current();
      }, 250);
    };
    const probeAndDrain = async () => {
      if (drainingQueueRef.current || streamingRef.current) return;
      if (loadOfflineQueue().length === 0) return;
      try {
        const resp = await fetch('/api/health', { cache: 'no-store' });
        if (resp.ok) {
          void drainOfflineQueueRef.current();
        }
      } catch {
        // Still offline — wait for next tick
      }
    };
    window.addEventListener('online', kickDrain);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void probeAndDrain();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    if (loadOfflineQueue().length > 0) {
      void probeAndDrain();
    }
    const intervalId = window.setInterval(() => {
      void probeAndDrain();
    }, 8000);
    return () => {
      window.removeEventListener('online', kickDrain);
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(intervalId);
    };
  }, []);

  const handleCopy = useCallback(async (id: string, text: string) => {
    const ok = await copyPromptText(text);
    if (!ok) return;
    setCopiedId(id);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopiedId(null), 1500);
  }, []);

  const handleShareMessage = useCallback(async (id: string, text: string) => {
    const res = await sharePromptText(text, 'TDBG AI');
    if (res === 'failed') return;
    setSharedId(id);
    if (shareTimerRef.current !== null) window.clearTimeout(shareTimerRef.current);
    shareTimerRef.current = window.setTimeout(() => setSharedId(null), 1800);
  }, []);

  const shareMessages =
    localMessages.length > 0 ? localMessages : conversation?.messages || [];

  const handleCreateShareLink = async (messagesOverride?: ChatMessage[]) => {
    const msgsToShare = messagesOverride ?? shareMessages;
    if (!googleUser?.uid || googleUser.isAnonymous || msgsToShare.length === 0 || shareLinkLoading) return;
    setShareLinkLoading(true);
    setShareLinkError(null);
    try {
      const convSnapshot: Conversation = {
        id: conversation?.id || `c_${Date.now()}`,
        title:
          conversation?.title ||
          msgsToShare[0]?.content?.slice(0, 48) ||
          'Conversation TDBG AI',
        createdAt: conversation?.createdAt || Date.now(),
        updatedAt: Date.now(),
        mode:
          activeMode === 'fusion' || activeMode === 'reasoning' || activeMode === 'about'
            ? 'auto'
            : activeMode,
        isFusion: activeMode === 'fusion' || Boolean(conversation?.isFusion),
        messages: msgsToShare,
      };
      const { url } = await createSharedChatLink(googleUser.uid, convSnapshot);
      setShareLinkUrl(url);
      const copiedOk = await copyPromptText(url);
      if (copiedOk) {
        setShareCopied(true);
        if (shareTimerRef.current !== null) window.clearTimeout(shareTimerRef.current);
        shareTimerRef.current = window.setTimeout(() => setShareCopied(false), 1800);
      }
    } catch (err) {
      const detail = err instanceof Error && err.message ? err.message : '';
      setShareLinkError(
        detail.includes('Aucun message')
          ? 'Aucun message à partager.'
          : 'Impossible de créer le lien de partage. Vérifiez votre connexion puis réessayez.'
      );
    } finally {
      setShareLinkLoading(false);
    }
  };

  const handleShare = () => {
    if (shareMessages.length === 0) return;
    setShareLinkUrl(null);
    setShareLinkError(null);
    setShareModalOpen(true);
    if (googleUser?.uid) {
      void handleCreateShareLink(shareMessages);
    }
  };

  const handleCopyConversationFallback = async () => {
    const md = shareMessages
      .map((m) => `**${m.role === 'user' ? 'Vous' : 'TDBG AI'}**\n\n${m.content}`)
      .join('\n\n---\n\n');
    await copyPromptText(md);
  };

  const handleStartEdit = useCallback((id: string, content: string) => {
    setEditingId(id);
    setEditDraft(content);
  }, []);

  const handleCancelEdit = useCallback(() => {
    setEditingId(null);
  }, []);

  const handleEditImage = useCallback(async (editPrompt: string, currentImageUrl: string) => {
    try {
      const ref = await imageUrlToPngBase64(currentImageUrl);
      void sendMessageRef.current(editPrompt, localMessagesRef.current, ref, true);
    } catch {
      void sendMessageRef.current(editPrompt, localMessagesRef.current, undefined, true);
    }
  }, []);

  const handleOpenAttachments = useCallback((items: ViewerItem[], index: number) => {
    setViewerState({ items, index });
  }, []);

  const handleOpenCanvas = useCallback((msg: ChatMessage) => {
    const docTitle =
      conversationRef.current?.title ||
      msg.content.slice(0, 48).replace(/[#*`]/g, '').trim() ||
      'Document TDBG AI';
    setCanvasTarget({
      msgId: msg.id,
      title: docTitle,
      content: msg.content,
      sources: msg.sources,
    });
  }, []);

  const handleExportPdf = useCallback((msg: ChatMessage, bodyEl: HTMLElement | null) => {
    const docTitle =
      conversationRef.current?.title ||
      msg.content.slice(0, 48).replace(/[#*`]/g, '').trim() ||
      'Document TDBG AI';
    exportContentToPdf(docTitle, msg.content, bodyEl);
  }, []);

  const handleExportWord = useCallback((msg: ChatMessage) => {
    const docTitle =
      conversationRef.current?.title ||
      msg.content.slice(0, 48).replace(/[#*`]/g, '').trim() ||
      'Document TDBG AI';
    setExportingWordId(msg.id);
    void exportMarkdownToDocx(docTitle, msg.content).finally(() => {
      setExportingWordId((cur) => (cur === msg.id ? null : cur));
    });
  }, []);

  const handleScrollPane = useCallback(() => {
    if (onScrollRafRef.current !== null) return;
    onScrollRafRef.current = requestAnimationFrame(() => {
      onScrollRafRef.current = null;
      const el = scrollRef.current;
      if (!el) return;
      const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
      stickBottomRef.current = false;
      const shouldShow = distanceFromBottom > 60;
      if (showScrollBottomRef.current !== shouldShow) {
        showScrollBottomRef.current = shouldShow;
        setShowScrollBottom(shouldShow);
      }
    });
  }, []);

  const handleEditSubmit = useCallback((idx: number, raw: string) => {
    const nextText = raw.trim();
    if (!nextText) return;
    setEditingId(null);
    void sendMessageRef.current(nextText, localMessagesRef.current.slice(0, idx));
  }, []);

  const handleToggleFeedback = useCallback(
    (id: string, kind: 'up' | 'down') => {
      const convId = conversationRef.current?.id;
      const nextVal: 'up' | 'down' | null = feedbackRef.current[id] === kind ? null : kind;
      setFeedback((prev) => {
        if (nextVal === null) {
          const next = { ...prev };
          delete next[id];
          return next;
        }
        return { ...prev, [id]: nextVal };
      });
      if (convId && onSaveFeedback) {
        onSaveFeedback(convId, id, nextVal);
      }
    },
    [onSaveFeedback]
  );

  const handleRegenerate = useCallback((idx: number) => {
    const prev = localMessagesRef.current.slice(0, idx);
    const lastU = [...prev].reverse().find((m) => m.role === 'user');
    if (!lastU) return;
    void sendMessageRef.current(lastU.content, prev.slice(0, prev.lastIndexOf(lastU)));
  }, []);

  const handleSpeak = useCallback(
    (id: string, text: string) => {
      if (speakingId === id) {
        stopSpeaking();
        setSpeakingId(null);
        return;
      }
      setSpeakingId(id);
      const ok = speakFullText(text, profile.language, {
        onEnd: () => setSpeakingId((cur) => (cur === id ? null : cur)),
        onError: (msg) => {
          setSpeakingId(null);
          setErrorMsg(msg);
        },
      });
      if (!ok) setSpeakingId(null);
    },
    [profile.language, speakingId]
  );

  const startDictation = useCallback(() => {
    const Rec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!Rec) {
      setErrorMsg('Dictée vocale disponible sur Chrome, Edge ou Safari.');
      return;
    }
    try {
      const rec = new Rec();
      const dictLang =
        profile.spokenLanguage && profile.spokenLanguage !== 'auto'
          ? profile.spokenLanguage
          : profile.language;
      rec.lang = dictLang === 'en' ? 'en-US' : dictLang === 'es' ? 'es-ES' : 'fr-FR';
      rec.onresult = (e: any) => {
        const t = e.results?.[0]?.[0]?.transcript;
        if (t) setInput((p) => (p ? `${p} ${t}` : t));
      };
      rec.onend = () => setListening(false);
      rec.onerror = (e: any) => {
        setListening(false);
        if (e?.error === 'not-allowed' || e?.error === 'service-not-allowed') {
          setErrorMsg('Accès au micro refusé. Autorisez le microphone pour utiliser la dictée.');
        }
      };
      recRef.current = rec;
      setErrorMsg(null);
      rec.start();
      setListening(true);
    } catch {
      setListening(false);
    }
  }, [profile.language, profile.spokenLanguage]);

  const shouldShowMicModal = async (): Promise<boolean> => {
    try {
      const saved = window.localStorage.getItem(MIC_GRANTED_STORAGE_KEY) === '1';
      if (navigator.permissions?.query) {
        const st = await navigator.permissions.query({
          name: 'microphone' as PermissionName,
        });
        if (st.state === 'granted') return false;
        if (st.state === 'denied') return true;
      }
      return !saved;
    } catch {
      return true;
    }
  };

  const toggleMic = async () => {
    if (listening && recRef.current) {
      recRef.current.stop();
      setListening(false);
      return;
    }
    if (await shouldShowMicModal()) {
      setMicModalAction('dictation');
      return;
    }
    startDictation();
  };

  const openLiveVoice = async () => {
    window.speechSynthesis?.cancel();
    recRef.current?.stop?.();
    setListening(false);
    setErrorMsg(null);

    if (await shouldShowMicModal()) {
      setMicModalAction('voice');
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setVoiceStream(null);
      setVoiceOpen(true);
      return;
    }

    navigator.mediaDevices
      .getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      })
      .then((stream) => {
        setVoiceStream(stream);
        setVoiceOpen(true);
      })
      .catch(() => {
        setMicModalAction('voice');
      });
  };

  const handleMicGranted = useCallback(
    (action: MicAction, stream: MediaStream) => {
      setMicModalAction(null);
      setErrorMsg(null);
      if (action === 'voice') {
        void logAnalyticsEvent(googleUser?.uid, 'voice_session', activeMode);
        setVoiceStream(stream);
        setVoiceOpen(true);
      } else {
        // Release the probe stream so SpeechRecognition can bind the mic cleanly
        stream.getTracks().forEach((t) => t.stop());
        startDictation();
      }
    },
    [startDictation, googleUser?.uid, activeMode]
  );

  const ensureVoiceSession = useCallback(() => {
    if (voiceSessionRef.current) return voiceSessionRef.current;
    const now = Date.now();
    const conv = conversationRef.current;
    const baseMessages = [...localMessagesRef.current];
    const mode: ModelEngineId =
      activeMode === 'fusion' || activeMode === 'reasoning' || activeMode === 'about'
        ? 'auto'
        : activeMode;
    const session = {
      convId: conv?.id || `c_${now}_${Math.random().toString(36).slice(2, 6)}`,
      startedAt: now,
      createdAt: conv?.createdAt || now,
      baseMessages,
      title: baseMessages.length > 0 ? conv?.title : undefined,
      mode,
      isFusion: activeMode === 'fusion',
    };
    voiceSessionRef.current = session;
    return session;
  }, [activeMode]);

  const persistVoiceTurns = useCallback(
    (turns: LiveTranscriptTurn[], finalize: boolean) => {
      if (turns.length === 0) return;
      const session = ensureVoiceSession();
      const voiceMessages: ChatMessage[] = turns.map((t, i) => ({
        id: `v_${session.startedAt}_${i}`,
        role: t.role,
        content: t.text,
        createdAt: session.startedAt + i,
        resolvedModelName: t.role === 'assistant' ? 'TDBG AI Live' : undefined,
        sources:
          t.role === 'assistant' && t.sources && t.sources.length > 0
            ? t.sources.map((s) => ({
                title: s.title || s.url.replace(/^https?:\/\//, ''),
                url: s.url,
              }))
            : undefined,
      }));
      const merged = [...session.baseMessages, ...voiceMessages];
      const title =
        session.title ||
        (turns.find((t) => t.role === 'user')?.text || 'Conversation vocale').slice(0, 48);

      setLocalMessages(merged);
      if (finalize) {
        stickBottomRef.current = true;
      }
      onSaveConversation({
        id: session.convId,
        title,
        createdAt: session.createdAt,
        updatedAt: Date.now(),
        mode: session.mode,
        isFusion: session.isFusion,
        messages: merged,
      });
    },
    [ensureVoiceSession, onSaveConversation]
  );

  const handleSaveVoiceTurns = useCallback(
    (turns: LiveTranscriptTurn[]) => {
      persistVoiceTurns(turns, false);
    },
    [persistVoiceTurns]
  );

  const handleCloseVoice = useCallback(
    (turns: LiveTranscriptTurn[]) => {
      setVoiceOpen(false);
      setVoiceStream((prev) => {
        prev?.getTracks().forEach((t) => t.stop());
        return null;
      });
      if (turns.length > 0) {
        persistVoiceTurns(turns, true);
        if (turns.some((t) => t.role === 'assistant')) {
          void logAnalyticsEvent(
            googleUser?.uid,
            'chat_message',
            activeMode === 'fusion' || activeMode === 'reasoning' || activeMode === 'about'
              ? 'auto'
              : activeMode
          );
        }
      }
      voiceSessionRef.current = null;
    },
    [activeMode, googleUser?.uid, persistVoiceTurns]
  );

  const voiceHistory = useMemo(
    () => localMessages.slice(-40).map((m) => ({ role: m.role, content: m.content })),
    [localMessages]
  );

  const isEmpty = localMessages.length === 0 && !liveStream;

  const renderComposer = (
    showCompanion = false,
    companionSize: 'sm' | 'md' | 'lg' = 'sm',
    translucentCompanion = false
  ) => (
    <div className="mx-auto w-full max-w-[768px]">
      {showCompanion && (
        <div className="pointer-events-none mb-1 flex flex-col items-center justify-center bg-transparent">
          {!isEmpty && showScrollBottom && (
            <button
              type="button"
              onClick={() => {
                const el = scrollRef.current;
                if (el) {
                  stickBottomRef.current = false;
                  showScrollBottomRef.current = false;
                  setShowScrollBottom(false);
                  el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
                } else {
                  textareaRef.current?.focus();
                }
              }}
              aria-label="Descendre en bas"
              title="Descendre en bas"
              className="pointer-events-auto mb-1 inline-flex h-8 w-8 touch-manipulation items-center justify-center rounded-full border border-black/10 bg-white/92 text-[#0D0D0D] shadow-sm transition-colors hover:bg-[#F4F4F4] dark:border-white/12 dark:bg-[#2F2F2F]/92 dark:text-[#ECECEC] dark:hover:bg-[#3A3A3A]"
            >
              <ArrowDown className="h-4 w-4" strokeWidth={2.75} />
            </button>
          )}
          <TdbgCompanion
            active={streaming}
            listening={listening}
            size={companionSize}
            className={
              translucentCompanion
                ? `transition-opacity duration-300 ${
                    streaming || listening ? 'opacity-55' : 'opacity-25'
                  }`
                : ''
            }
          />
        </div>
      )}
      {errorMsg && <p className="pointer-events-auto mb-2 px-3 text-xs text-red-500">{errorMsg}</p>}

      {attachments.length > 0 && (() => {
        const fileOnlyAtts = attachments.filter((a) => !(a.kind === 'image' && a.previewUrl));
        return (
          <div className="pointer-events-auto mb-2.5 flex flex-wrap items-center gap-2.5 px-1">
            {attachments.map((att) =>
              att.kind === 'image' && att.previewUrl ? (
                <div
                  key={att.id}
                  className="group/att relative h-[72px] w-[72px] shrink-0 overflow-hidden rounded-2xl border border-black/10 bg-black/5 shadow-sm dark:border-white/15"
                >
                  <img
                    src={att.previewUrl}
                    alt={att.name}
                    className="h-full w-full object-cover"
                  />
                  <button
                    type="button"
                    onClick={() => setAttachments((p) => p.filter((x) => x.id !== att.id))}
                    aria-label={`Retirer ${att.name}`}
                    className="absolute right-1 top-1 inline-flex h-5 w-5 items-center justify-center rounded-full bg-black/75 text-white shadow-sm transition-transform hover:scale-110"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ) : (
                <div
                  key={att.id}
                  className="flex items-center gap-1 rounded-2xl border border-black/10 bg-[#F4F4F4] py-1.5 pl-2 pr-1.5 text-xs shadow-xs transition-colors hover:border-black/25 hover:bg-[#ECECEC] dark:border-white/12 dark:bg-[#303030] dark:hover:border-white/25 dark:hover:bg-[#3A3A3A]"
                >
                  <button
                    type="button"
                    onClick={() => {
                      const fIdx = Math.max(0, fileOnlyAtts.findIndex((x) => x.id === att.id));
                      setViewerState({
                        items: fileOnlyAtts.map((a) => attachmentToViewerItem(a)),
                        index: fIdx,
                      });
                    }}
                    className="flex min-w-0 cursor-pointer items-center gap-2.5 text-left"
                    aria-label={`Lire ${att.name}`}
                    title="Cliquer pour ouvrir et lire"
                  >
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-black/6 text-[#0D0D0D] dark:bg-white/10 dark:text-[#ECECEC]">
                      <FileText className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="max-w-[150px] truncate font-medium text-[#0D0D0D] dark:text-[#ECECEC]">
                        {att.name}
                      </p>
                      {att.summary && (
                        <p className="text-[10.5px] text-[#8E8E8E]">{att.summary}</p>
                      )}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setAttachments((p) => p.filter((x) => x.id !== att.id))}
                    aria-label={`Retirer ${att.name}`}
                    className="ml-0.5 rounded-full p-1 text-[#8E8E8E] hover:bg-black/8 hover:text-[#0D0D0D] dark:hover:bg-white/10 dark:hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )
            )}
          </div>
        );
      })()}

      <div
        className={`pointer-events-auto rounded-[28px] border border-black/10 px-3 py-2.5 shadow-[0_2px_12px_rgba(0,0,0,0.06)] transition-colors focus-within:border-black/20 dark:border-white/8 dark:shadow-none dark:focus-within:border-white/18 ${
          translucentCompanion
            ? 'bg-[#F4F4F4]/92 dark:bg-[#303030]/90'
            : 'bg-[#F4F4F4] dark:bg-[#303030]'
        }`}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          handleFiles(e.dataTransfer.files);
        }}
      >
        <textarea
          ref={textareaRef}
          value={input}
          enterKeyHint="send"
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              sendMessage();
            }
          }}
          placeholder={
            uploading
              ? UI_TEXT[resolveLang(profile.language)].readingFile
              : activeMode === 'gauth'
              ? UI_TEXT[resolveLang(profile.language)].omniPlaceholder
              : activeMode === 'developer'
              ? UI_TEXT[resolveLang(profile.language)].codePlaceholder
              : UI_TEXT[resolveLang(profile.language)].askPlaceholder
          }
          rows={1}
          className="w-full resize-none bg-transparent px-2.5 py-1 text-[16px] leading-[1.5] text-[#0D0D0D] placeholder:text-[#8E8E8E] focus:outline-none dark:text-[#ECECEC] dark:placeholder:text-[#9B9B9B]"
        />

        <div className="mt-1.5 flex items-center justify-between gap-2 px-0.5">
          <div className="flex flex-wrap items-center gap-1">
            {/* Hidden native pickers for Appareil photo, Photos, and Fichiers */}
            <input
              ref={cameraRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(e) => handleFiles(e.target.files)}
              className="hidden"
            />
            <input
              ref={photoRef}
              type="file"
              multiple
              accept="image/*"
              onChange={(e) => handleFiles(e.target.files)}
              className="hidden"
            />
            <input
              ref={fileRef}
              type="file"
              multiple
              onChange={(e) => handleFiles(e.target.files)}
              className="hidden"
            />

            <ComposerPlusMenu
              disabled={uploading}
              onTriggerCamera={() => cameraRef.current?.click()}
              onTriggerPhotos={() => photoRef.current?.click()}
              onTriggerFiles={() => fileRef.current?.click()}
              webSearch={webSearch}
              onToggleWebSearch={() => setWebSearch((v) => !v)}
              deepAnalysis={deepAnalysis}
              onToggleDeepAnalysis={() => setDeepAnalysis((v) => !v)}
              activeMode={activeMode}
              onChangeMode={onChangeMode}
            />

            {deepAnalysis && (
              <button
                type="button"
                onClick={() => setDeepAnalysis(false)}
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-black/8 px-3 text-[13px] font-medium text-[#0D0D0D] transition-colors hover:bg-black/12 dark:bg-white/12 dark:text-[#ECECEC] dark:hover:bg-white/18 whitespace-nowrap"
              >
                <Telescope className="h-3.5 w-3.5" />
                <span>Analyse approfondie</span>
                <X className="h-3.5 w-3.5 opacity-80" />
              </button>
            )}

            {activeMode === 'gauth' || imageMode ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="flex flex-wrap items-center gap-0.5 rounded-full bg-black/5 p-0.5 dark:bg-white/8">
                  <button
                    type="button"
                    onClick={() => {
                      setVideoMode(false);
                      setErrorMsg(null);
                      setImageQuality('normal');
                    }}
                    className={`rounded-full px-2.5 py-1 text-[12px] font-medium transition-colors whitespace-nowrap ${
                      !videoMode && imageQuality === 'normal'
                        ? 'bg-[var(--tdbg-accent)] text-[var(--tdbg-accent-fg)]'
                        : 'text-[#5D5D5D] hover:text-[#0D0D0D] dark:text-[#B4B4B4] dark:hover:text-white'
                    }`}
                  >
                    Normal
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (hyperRealisticLocked) {
                        setImageQuality('normal');
                        setVideoMode(false);
                        setErrorMsg('Cette fonctionnalité n’est pas prise en charge dans votre forfait.');
                        return;
                      }
                      setErrorMsg(null);
                      setVideoMode(false);
                      setImageQuality('hyper_realistic');
                    }}
                    title={
                      hyperRealisticLocked
                        ? 'Cette fonctionnalité n’est pas prise en charge dans votre forfait.'
                        : hyperRealisticAvailable === false
                        ? 'Rendu photoréaliste HD (à activer sur le serveur Vercel)'
                        : 'Rendu photoréaliste haute définition'
                    }
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-medium transition-colors whitespace-nowrap ${
                      hyperRealisticLocked
                        ? 'cursor-not-allowed text-[#8E8E8E] opacity-75 hover:opacity-100'
                        : !videoMode && imageQuality === 'hyper_realistic'
                        ? 'bg-[#10A37F] text-white'
                        : 'text-[#5D5D5D] hover:text-[#0D0D0D] dark:text-[#B4B4B4] dark:hover:text-white'
                    }`}
                  >
                    {hyperRealisticLocked && <Lock className="h-3 w-3 shrink-0" />}
                    <span>Hyper réaliste</span>
                    {!hyperRealisticLocked && hyperRealisticAvailable === false && (
                      <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (videoLocked) {
                        setVideoMode(false);
                        setErrorMsg('Cette fonctionnalité n’est pas prise en charge dans votre forfait.');
                        return;
                      }
                      setErrorMsg(null);
                      setVideoMode((v) => !v);
                    }}
                    title={
                      videoLocked
                        ? 'Cette fonctionnalité n’est pas prise en charge dans votre forfait.'
                        : videoAvailable === false
                        ? 'Déverrouillé sur votre forfait (clé vidéo à configurer sur le serveur)'
                        : 'Générer une vidéo avec TDBG OMNI'
                    }
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-medium transition-colors whitespace-nowrap ${
                      videoLocked
                        ? 'cursor-not-allowed text-[#8E8E8E] opacity-75 hover:opacity-100'
                        : videoMode
                        ? 'bg-[#2563EB] text-white'
                        : 'text-[#5D5D5D] hover:text-[#0D0D0D] dark:text-[#B4B4B4] dark:hover:text-white'
                    }`}
                  >
                    {videoLocked ? (
                      <Lock className="h-3 w-3 shrink-0" />
                    ) : (
                      <Video className="h-3 w-3 shrink-0" />
                    )}
                    <span>Générer des vidéos</span>
                    {!videoLocked && videoAvailable === false && (
                      <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
                    )}
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-1 rounded-full bg-black/5 p-0.5 dark:bg-white/8">
                  {imageMode && activeMode !== 'gauth' && (
                    <button
                      type="button"
                      onClick={() => {
                        setImageMode(false);
                        setVideoMode(false);
                      }}
                      className="inline-flex h-7 items-center gap-1 rounded-full bg-black/8 px-2.5 text-[12px] font-medium text-[#0D0D0D] dark:bg-white/12 dark:text-[#ECECEC]"
                      title="Désactiver le mode image"
                    >
                      <ImagePlus className="h-3.5 w-3.5" />
                      <span>Image</span>
                      <X className="h-3 w-3" />
                    </button>
                  )}
                  {ASPECT_RATIOS.map((ratio) => (
                    <button
                      key={ratio}
                      type="button"
                      onClick={() => setAspectRatio(ratio)}
                      className={`rounded-full px-2.5 py-1 text-[12px] font-medium transition-colors whitespace-nowrap ${
                        aspectRatio === ratio
                          ? 'bg-[var(--tdbg-accent)] text-[var(--tdbg-accent-fg)]'
                          : 'text-[#5D5D5D] hover:text-[#0D0D0D] dark:text-[#B4B4B4] dark:hover:text-white'
                      }`}
                    >
                      {ratio}
                    </button>
                  ))}
                </div>
              </div>
            ) : input.trim().length >= 3 && !streaming && isImageGenerationPrompt(input) ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void sendMessage(undefined, undefined, undefined, true, undefined, 'normal', false)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full border border-black/15 bg-black/5 px-3 text-[12px] font-medium text-[#0D0D0D] transition-colors hover:bg-black/10 dark:border-white/15 dark:bg-white/10 dark:text-white dark:hover:bg-white/16 whitespace-nowrap"
                >
                  <ImagePlus className="h-3.5 w-3.5" />
                  <span>Générer · Normal</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (hyperRealisticLocked) {
                      setErrorMsg('Cette fonctionnalité n’est pas prise en charge dans votre forfait.');
                      return;
                    }
                    setErrorMsg(null);
                    void sendMessage(undefined, undefined, undefined, true, undefined, 'hyper_realistic', false);
                  }}
                  title={
                    hyperRealisticLocked
                      ? 'Cette fonctionnalité n’est pas prise en charge dans votre forfait.'
                      : 'Rendu photoréaliste haute définition'
                  }
                  className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[12px] font-medium transition-opacity whitespace-nowrap ${
                    hyperRealisticLocked
                      ? 'cursor-not-allowed border border-black/15 bg-black/5 text-[#7A7A7A] dark:border-white/15 dark:bg-white/8 dark:text-[#9A9A9A]'
                      : 'bg-[#10A37F] text-white hover:opacity-90'
                  }`}
                >
                  {hyperRealisticLocked ? (
                    <Lock className="h-3.5 w-3.5" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  <span>Générer · Hyper réaliste</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (videoLocked) {
                      setErrorMsg('Cette fonctionnalité n’est pas prise en charge dans votre forfait.');
                      return;
                    }
                    setErrorMsg(null);
                    void sendMessage(undefined, undefined, undefined, true, undefined, undefined, true);
                  }}
                  title={
                    videoLocked
                      ? 'Cette fonctionnalité n’est pas prise en charge dans votre forfait.'
                      : videoAvailable === false
                      ? 'Déverrouillé sur votre forfait (clé vidéo à configurer sur le serveur)'
                      : 'Générer une vidéo avec TDBG OMNI'
                  }
                  className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[12px] font-medium transition-opacity whitespace-nowrap ${
                    videoLocked
                      ? 'cursor-not-allowed border border-black/15 bg-black/5 text-[#7A7A7A] dark:border-white/15 dark:bg-white/8 dark:text-[#9A9A9A]'
                      : 'bg-[#2563EB] text-white hover:opacity-90'
                  }`}
                >
                  {videoLocked ? (
                    <Lock className="h-3.5 w-3.5" />
                  ) : (
                    <Video className="h-3.5 w-3.5" />
                  )}
                  <span>Générer des vidéos</span>
                  {!videoLocked && videoAvailable === false && (
                    <span className="h-1.5 w-1.5 rounded-full bg-amber-300" />
                  )}
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setWebSearch((v) => !v)}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium transition-colors whitespace-nowrap ${
                    webSearch
                      ? 'bg-[var(--tdbg-accent-soft)] text-[var(--tdbg-accent-link)]'
                      : 'text-[#5D5D5D] hover:bg-black/6 hover:text-[#0D0D0D] dark:text-[#B4B4B4] dark:hover:bg-white/10 dark:hover:text-white'
                  }`}
                >
                  <Globe className="h-4 w-4" />
                  <span>{UI_TEXT[resolveLang(profile.language)].searchBtn}</span>
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={toggleMic}
              title={listening ? 'Arrêter la dictée' : 'Dictée vocale'}
              aria-label="Dictée vocale"
              className={`inline-flex h-9 w-9 items-center justify-center rounded-full transition-colors ${
                listening
                  ? 'bg-red-500/20 text-red-500'
                  : 'text-[#3D3D3D] hover:bg-black/8 dark:text-[#ECECEC] dark:hover:bg-white/10'
              }`}
            >
              {listening ? <MicOff className="h-[18px] w-[18px]" /> : <Mic className="h-[18px] w-[18px]" />}
            </button>

            {streaming ? (
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                aria-label="Arrêter"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-[var(--tdbg-accent)] text-[var(--tdbg-accent-fg)] transition-opacity hover:opacity-85"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
              </button>
            ) : input.trim() || attachments.length > 0 ? (
              <button
                type="button"
                onClick={() => sendMessage()}
                disabled={uploading}
                aria-label="Envoyer"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-[var(--tdbg-accent)] text-[var(--tdbg-accent-fg)] transition-opacity hover:opacity-85 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ArrowUp className="h-[19px] w-[19px]" />
              </button>
            ) : (
              <button
                type="button"
                onClick={openLiveVoice}
                title="Mode vocal en temps réel"
                aria-label="Mode vocal en temps réel"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-[var(--tdbg-accent)] text-[var(--tdbg-accent-fg)] transition-all hover:opacity-85 active:scale-95"
              >
                <AudioLines className="h-[19px] w-[19px]" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex h-full w-full min-w-0 max-w-full flex-1 flex-col overflow-x-hidden bg-white dark:bg-[#212121]">
      {/* Exact ChatGPT Minimal Header */}
      <header className="flex h-14 shrink-0 items-center justify-between px-3 md:px-4">
        <div className="flex items-center gap-1">
          {/* Mobile menu */}
          <button
            type="button"
            onClick={onOpenMobileSidebar}
            aria-label="Ouvrir le menu"
            className="rounded-lg p-2 text-[#5D5D5D] hover:bg-black/6 dark:text-[#B4B4B4] dark:hover:bg-[#2F2F2F] lg:hidden"
          >
            <Menu className="h-5 w-5" />
          </button>

          {/* Desktop collapsed controls */}
          {sidebarCollapsed && (
            <div className="hidden items-center gap-0.5 lg:flex">
              <button
                type="button"
                onClick={onExpandSidebar}
                title="Ouvrir la barre latérale"
                aria-label="Ouvrir la barre latérale"
                className="rounded-lg p-2 text-[#5D5D5D] hover:bg-black/6 hover:text-[#0D0D0D] dark:text-[#B4B4B4] dark:hover:bg-[#2F2F2F] dark:hover:text-white"
              >
                <PanelLeft className="h-[18px] w-[18px]" />
              </button>
              <button
                type="button"
                onClick={onNewChat}
                title="Nouveau chat"
                aria-label="Nouveau chat"
                className="rounded-lg p-2 text-[#5D5D5D] hover:bg-black/6 hover:text-[#0D0D0D] dark:text-[#B4B4B4] dark:hover:bg-[#2F2F2F] dark:hover:text-white"
              >
                <PenSquare className="h-[18px] w-[18px]" />
              </button>
            </div>
          )}

          {/* Model Dropdown */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setModelOpen((o) => !o)}
              className="flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[18px] font-semibold text-[#0D0D0D] transition-colors hover:bg-black/5 dark:text-[#ECECEC] dark:hover:bg-[#2F2F2F] whitespace-nowrap"
            >
              <span>{activeMode === 'about' ? 'TDBG GROUP' : currentModeObj.name}</span>
              <ChevronDown className="h-4 w-4 text-[#8E8E8E]" />
            </button>

            {modelOpen && (
              <>
                <div className="fixed inset-0 z-30" onClick={() => setModelOpen(false)} />
                <div className="absolute left-0 top-full z-40 mt-1.5 w-72 rounded-2xl border border-black/10 bg-white p-1.5 shadow-2xl dark:border-white/10 dark:bg-[#2F2F2F]">
                  {MODE_OPTIONS.map((opt) => {
                    const selected = opt.id === activeMode;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          onChangeMode(opt.id);
                          setModelOpen(false);
                        }}
                        className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-black/5 dark:hover:bg-white/10"
                      >
                        <div>
                          <p className="text-[14px] font-medium text-[#0D0D0D] dark:text-[#ECECEC]">
                            {opt.name}
                          </p>
                          <p className="text-[12px] text-[#8E8E8E]">{opt.subtitle}</p>
                        </div>
                        {selected && <Check className="h-4 w-4 shrink-0 text-[#0D0D0D] dark:text-white" />}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>

          {activeProject && (
            <button
              type="button"
              onClick={() => onEditProject?.(activeProject)}
              title={`Dossier actif : ${activeProject.name} (cliquer pour modifier les consignes et références)`}
              className="ml-1 hidden max-w-[160px] items-center gap-1.5 rounded-full border border-black/10 px-2.5 py-1 text-[12px] font-medium text-[#4D4D4D] transition-colors hover:bg-black/5 dark:border-white/12 dark:text-[#C4C4C4] dark:hover:bg-[#2F2F2F] sm:inline-flex"
            >
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: activeProject.color || '#2563EB' }}
              />
              <Folder className="h-3.5 w-3.5 shrink-0 opacity-70" />
              <span className="truncate">{activeProject.name}</span>
            </button>
          )}
        </div>

        {/* Right Header Actions (exact ChatGPT logged-out Se connecter / S'inscrire buttons) */}
        <div className="flex items-center gap-2">
          <HeaderToolsMenu
            onOpenPlotter={(tab) => {
              if (document.activeElement instanceof HTMLElement) {
                document.activeElement.blur();
              }
              setPlotterTab(tab);
              setPlotterOpen(true);
            }}
            webSearch={webSearch}
            onToggleWebSearch={() => setWebSearch((v) => !v)}
            deepAnalysis={deepAnalysis}
            onToggleDeepAnalysis={() => setDeepAnalysis((v) => !v)}
            imageMode={imageMode}
            onToggleImageMode={() => setImageMode((v) => !v)}
            onOpenVoice={() => void openLiveVoice()}
            onNewChat={onNewChat}
            hasAssistantReply={localMessages.some((m) => m.role === 'assistant' && m.content.trim().length > 0)}
            onOpenCanvas={() => {
              const lastReply = [...localMessages]
                .reverse()
                .find((m) => m.role === 'assistant' && m.content.trim().length > 0);
              if (lastReply) handleOpenCanvas(lastReply);
            }}
            onExportPdf={() => {
              const lastReply = [...localMessages]
                .reverse()
                .find((m) => m.role === 'assistant' && m.content.trim().length > 0);
              if (lastReply) handleExportPdf(lastReply, null);
            }}
            onExportWord={() => {
              const lastReply = [...localMessages]
                .reverse()
                .find((m) => m.role === 'assistant' && m.content.trim().length > 0);
              if (lastReply) handleExportWord(lastReply);
            }}
          />
          {onOpenNotifications && (
            <NotificationBellButton
              unreadCount={unreadNotifCount}
              onClick={onOpenNotifications}
            />
          )}
          <PWAInstallButton />
          {activeMode !== 'about' && shareMessages.length > 0 && (
            <button
              type="button"
              onClick={handleShare}
              title="Partager un lien vers cette conversation"
              className="inline-flex items-center gap-1.5 rounded-full border border-black/10 px-3 py-1.5 text-[13px] font-medium text-[#0D0D0D] transition-colors hover:bg-black/5 dark:border-white/12 dark:text-[#ECECEC] dark:hover:bg-[#2F2F2F] whitespace-nowrap"
            >
              {shareCopied ? (
                <Check className="h-3.5 w-3.5 text-[#0D0D0D] dark:text-[#ECECEC]" />
              ) : (
                <Share2 className="h-3.5 w-3.5" />
              )}
              <span className="hidden sm:inline">{shareCopied ? 'Copié' : 'Partager'}</span>
            </button>
          )}
          {(!googleUser || googleUser.isAnonymous) && (
            <>
              <button
                type="button"
                onClick={() => onOpenAuth('login')}
                className="rounded-full bg-[#0D0D0D] px-3.5 py-1.5 text-[13px] font-medium text-white transition-opacity hover:opacity-90 dark:bg-[#ECECEC] dark:text-[#212121] whitespace-nowrap"
              >
                Se connecter
              </button>
              <button
                type="button"
                onClick={() => onOpenAuth('signup')}
                className="hidden sm:inline-flex rounded-full border border-black/15 px-3.5 py-1.5 text-[13px] font-medium text-[#0D0D0D] transition-colors hover:bg-black/5 dark:border-white/20 dark:text-[#ECECEC] dark:hover:bg-[#2F2F2F] whitespace-nowrap"
              >
                S&apos;inscrire
              </button>
            </>
          )}
        </div>
      </header>

      {/* Content Viewport */}
      {activeMode === 'about' ? (
        <AboutTdbgGroupView onStartChat={onNewChat} />
      ) : activeMode === 'fusion' ? (
        <GauthFusionView
          conversation={conversation}
          onSaveConversation={onSaveConversation}
          onRecordFile={onRecordFile}
          onChangeMode={onChangeMode}
          profile={profile}
        />
      ) : isEmpty ? (
        <div className="relative flex flex-1 flex-col items-center justify-center overflow-hidden px-4 pb-16">
          <div className="relative z-10 flex w-full max-w-[768px] flex-col items-center">
            <h1 className="text-center text-[26px] font-medium leading-[1.25] tracking-[-0.02em] text-[#0D0D0D] dark:text-[#ECECEC] md:text-[32px]">
              {activeMode === 'gauth'
                ? UI_TEXT[resolveLang(profile.language)].omniTitle
                : activeMode === 'developer'
                ? UI_TEXT[resolveLang(profile.language)].codeTitle
                : (() => {
                    const t = UI_TEXT[resolveLang(profile.language)];
                    const firstName =
                      googleUser && !googleUser.isAnonymous
                        ? extractFirstName(googleUser.displayName, googleUser.email)
                        : null;
                    const list = firstName ? t.greetingsName(firstName) : t.greetingsAnon;
                    return list[greetingVariant % list.length];
                  })()}
            </h1>
            <p className="mb-3 mt-1.5 text-center text-[13.5px] text-[#8E8E8E]">
              {activeMode === 'gauth'
                ? UI_TEXT[resolveLang(profile.language)].omniSub
                : activeMode === 'developer'
                ? UI_TEXT[resolveLang(profile.language)].codeSub
                : UI_TEXT[resolveLang(profile.language)].defaultSub}
            </p>

            {renderComposer(true, 'lg')}

          <div className="mt-6 flex max-w-[740px] flex-wrap items-center justify-center gap-2">
            {(activeMode === 'gauth'
              ? OMNI_SUGGESTIONS
              : activeMode === 'developer'
              ? CODE_SUGGESTIONS
              : QUICK_SUGGESTIONS
            ).map((s) => (
              <button
                key={s.label}
                type="button"
                onClick={() => sendMessage(s.prompt, [])}
                className="rounded-full border border-black/10 px-4 py-2 text-[14px] leading-5 text-[#3D3D3D] transition-colors hover:bg-black/5 dark:border-white/10 dark:text-[#B4B4B4] dark:hover:bg-[#2F2F2F] dark:hover:text-[#ECECEC] whitespace-nowrap"
              >
                {s.label}
              </button>
            ))}
          </div>
          </div>
        </div>
      ) : (
        <>
          <div className="relative flex min-h-0 w-full min-w-0 max-w-full flex-1 flex-col overflow-x-hidden">
            <div
              ref={scrollRef}
              onScroll={handleScrollPane}
              className="tdbg-scroll-pane w-full max-w-full flex-1 overflow-x-hidden overflow-y-auto px-4 pb-[215px] pt-4 sm:px-6"
            >
              <div className="mx-auto w-full min-w-0 max-w-[768px] space-y-6">
                <ChatMessageList
                  messages={localMessages}
                  editingId={editingId}
                  editDraft={editDraft}
                  copiedId={copiedId}
                  sharedId={sharedId}
                  speakingId={speakingId}
                  feedback={feedback}
                  language={profile.language}
                  onStartEdit={handleStartEdit}
                  onCancelEdit={handleCancelEdit}
                  onEditDraftChange={setEditDraft}
                  onEditSubmit={handleEditSubmit}
                  onCopy={handleCopy}
                  onShareMessage={handleShareMessage}
                  onToggleFeedback={handleToggleFeedback}
                  onSpeak={handleSpeak}
                  onRegenerate={handleRegenerate}
                  onEditImage={handleEditImage}
                  onOpenAttachments={handleOpenAttachments}
                  onCancelOffline={handleCancelOfflineMessage}
                  onRetryOffline={handleRetryOfflineMessage}
                  exportingWordId={exportingWordId}
                  onOpenCanvas={handleOpenCanvas}
                  onExportPdf={handleExportPdf}
                  onExportWord={handleExportWord}
                  disabled={streaming}
                />

                {!streaming &&
                  profile.showFollowUps !== false &&
                  localMessages.length > 0 &&
                  localMessages[localMessages.length - 1]?.role === 'assistant' &&
                  !localMessages[localMessages.length - 1]?.isError &&
                  !localMessages[localMessages.length - 1]?.imageDataUrl && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {UI_TEXT[resolveLang(profile.language)].followUps.map((f) => (
                        <button
                          key={f.label}
                          type="button"
                          onClick={() => void sendMessage(f.prompt)}
                          className="rounded-full border border-black/10 bg-black/3 px-3 py-1.5 text-xs font-medium text-[#4D4D4D] transition-colors hover:border-[var(--tdbg-accent)] hover:bg-[var(--tdbg-accent-soft)] hover:text-[var(--tdbg-accent-link)] dark:border-white/12 dark:bg-white/5 dark:text-[#C4C4C4]"
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                  )}

                {/* Isolated Live Streaming Assistant Turn */}
                {liveStream && (
                  <article className="w-full min-w-0 max-w-full text-[#0D0D0D] dark:text-[#ECECEC]">
                    {liveStream.fusionColumns && liveStream.fusionColumns.length > 0 && (
                      <div className="mb-3 grid gap-2.5 md:grid-cols-3">
                        {liveStream.fusionColumns.map((c) => (
                          <div
                            key={c.id}
                            className="rounded-xl border border-black/10 p-3 text-xs dark:border-white/10"
                          >
                            <p className="font-semibold">{c.engineName}</p>
                            <p className="mt-0.5 text-[11px] text-[#8E8E8E]">
                              {c.status === 'loading' ? 'En cours…' : c.status === 'done' ? 'Terminé' : 'Erreur'}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}

                    {liveStream.isCreatingImage && (
                      <div className="mb-3">
                        <TdbgImageSkeleton
                          aspectRatio={liveStream.imageAspectRatio || '1:1'}
                          label={liveStream.statusLabel || 'TDBG alpha crée votre image…'}
                        />
                      </div>
                    )}

                    {!liveStream.isCreatingImage && liveStream.images.length > 0 && (
                      <SupportingImagesStrip
                        images={liveStream.images}
                        onOpenAttachments={handleOpenAttachments}
                      />
                    )}

                    {liveStream.content ? (
                      <div>
                        <MarkdownRenderer content={liveStream.content} sources={liveStream.sources} />
                        <span className="gpt-cursor" aria-hidden="true" />
                      </div>
                    ) : !liveStream.isCreatingImage ? (
                      <div className="flex items-center gap-2 py-2">
                        <span className="h-2.5 w-2.5 rounded-full bg-[#5D5D5D] dark:bg-[#B4B4B4] animate-pulse" />
                        {liveStream.statusLabel && (
                          <span className="text-xs text-[#8E8E8E]">{liveStream.statusLabel}</span>
                        )}
                      </div>
                    ) : null}

                    {liveStream.sources.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-2 text-xs">
                        {liveStream.sources
                          .filter((src) => typeof src?.url === 'string' && /^https?:\/\//i.test(src.url.trim()))
                          .map((src) => {
                            const safeUrl = src.url.trim();
                            return (
                              <a
                                key={safeUrl}
                                href={safeUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex max-w-[260px] items-center gap-1 rounded-full border border-black/10 px-2.5 py-1 text-[#5D5D5D] transition-colors hover:bg-black/5 hover:text-[#0D0D0D] dark:border-white/10 dark:text-[#B4B4B4] dark:hover:bg-white/8 dark:hover:text-[#ECECEC]"
                              >
                                <ExternalLink className="h-3 w-3 shrink-0" />
                                <span className="truncate">
                                  {src.title || safeUrl.replace(/^https?:\/\//, '')}
                                </span>
                              </a>
                            );
                          })}
                      </div>
                    )}
                  </article>
                )}
              </div>
            </div>

            <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-transparent px-4 pb-3 pt-1 sm:px-6">
              {renderComposer(true, 'sm', true)}
              <p className="pointer-events-none mt-1.5 text-center text-[11.5px] text-[#8E8E8E]">
                TDBG AI peut faire des erreurs. Envisagez de vérifier les informations importantes.
              </p>
            </div>
          </div>
        </>
      )}

      <LiveVoiceModal
        open={voiceOpen}
        onClose={handleCloseVoice}
        onSaveTurns={handleSaveVoiceTurns}
        language={profile.spokenLanguage && profile.spokenLanguage !== 'auto' ? profile.spokenLanguage : profile.language}
        customInstructions={`${profile.customInstructions || ''}${
          profile.personalityTraits && profile.personalityTraits.length > 0
            ? `\nStyle / traits souhaités : ${profile.personalityTraits.join(', ')}.`
            : ''
        }`.trim()}
        defaultVoice={profile.voiceName || 'Charon'}
        defaultCaptions={profile.voiceCaptions === true}
        enableWebSearch={profile.voiceWebSearch !== false}
        history={voiceHistory}
        prewarmedStream={voiceStream}
      />

      <MicPermissionModal
        open={micModalAction !== null}
        action={micModalAction || 'voice'}
        onGranted={handleMicGranted}
        onClose={() => setMicModalAction(null)}
      />

      <ShareChatModal
        open={shareModalOpen}
        title={conversation?.title || shareMessages[0]?.content?.slice(0, 48) || 'Conversation TDBG AI'}
        messageCount={shareMessages.length}
        signedIn={Boolean(googleUser && !googleUser.isAnonymous)}
        shareUrl={shareLinkUrl}
        loading={shareLinkLoading}
        error={shareLinkError}
        onCreateLink={() => void handleCreateShareLink(shareMessages)}
        onOpenAuth={() => {
          setShareModalOpen(false);
          onOpenAuth('login');
        }}
        onCopyTextFallback={handleCopyConversationFallback}
        onClose={() => setShareModalOpen(false)}
      />

      {viewerState && (
        <AttachmentViewerModal
          items={viewerState.items}
          initialIndex={viewerState.index}
          onClose={() => setViewerState(null)}
        />
      )}

      {canvasTarget && (
        <CanvasEditorModal
          title={canvasTarget.title}
          initialContent={canvasTarget.content}
          language={profile.language}
          sources={canvasTarget.sources}
          onSaveToMessage={(updatedContent) => {
            setLocalMessages((prev) =>
              prev.map((m) => (m.id === canvasTarget.msgId ? { ...m, content: updatedContent } : m))
            );
            const convId = conversationRef.current?.id;
            if (convId && onUpdateMessageContent) {
              onUpdateMessageContent(convId, canvasTarget.msgId, updatedContent);
            }
            setCanvasTarget((cur) => (cur ? { ...cur, content: updatedContent } : null));
          }}
          onClose={() => setCanvasTarget(null)}
        />
      )}

      {plotterOpen && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/55 p-3 backdrop-blur-[2px] sm:p-6"
          onClick={() => setPlotterOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Traceur de courbes mathématiques interactif"
        >
          <div className="w-full max-w-4xl" onClick={(e) => e.stopPropagation()}>
            <FunctionPlotter
              key={plotterTab}
              initialTab={plotterTab}
              onClose={() => setPlotterOpen(false)}
            />
          </div>
        </div>
      )}
    </div>
  );
});
