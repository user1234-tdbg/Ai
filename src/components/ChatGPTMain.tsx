import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  AudioLines,
  Check,
  ChevronDown,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Globe,
  Menu,
  Mic,
  MicOff,
  PanelLeft,
  Pencil,
  PenSquare,
  RotateCcw,
  Share2,
  Square,
  Telescope,
  TextSelect,
  ThumbsDown,
  ThumbsUp,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { formatResponseDateTime } from '../lib/date.ts';
import { processUploadedFile } from '../lib/files.ts';
import { copyPromptText, selectElementText, sharePromptText } from '../lib/promptActions.ts';
import { consumeSSE } from '../lib/sse.ts';
import type {
  Attachment,
  ChatMessage,
  CitationSource,
  Conversation,
  FusionColumnResult,
  ModelEngineId,
  StoredFileRecord,
  ThinkingLevel,
  UserProfile,
} from '../types/tdbg.ts';
import type { GoogleAccountInfo } from '../lib/auth.ts';
import type { ActiveChatMode } from './ChatGPTSidebar.tsx';
import { MarkdownRenderer } from './MarkdownRenderer.tsx';
import { LiveVoiceModal } from './LiveVoiceModal.tsx';
import { GauthFusionView } from './GauthFusionView.tsx';
import { ComposerPlusMenu } from './ComposerPlusMenu.tsx';
import { PWAInstallButton } from './PWAInstallButton.tsx';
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
  onRecordFile: (record: StoredFileRecord) => void;
  googleUser: GoogleAccountInfo | null;
  onOpenAuth: (mode: 'login' | 'signup') => void;
  profile: UserProfile;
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
    subtitle: 'Interface Gauth (photos, étapes, quiz)',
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
  { label: 'Expliquer simplement', prompt: 'Explique-moi le fonctionnement de l’IA générative en termes simples.' },
  { label: 'Résoudre un exercice', prompt: 'Aide-moi à résoudre étape par étape : 3x² - 12x + 9 = 0.' },
  { label: 'Écrire du code', prompt: 'Écris une fonction TypeScript propre pour trier un tableau d’objets par date.' },
  { label: 'Rédiger un texte', prompt: 'Rédige un e-mail professionnel court pour proposer un partenariat.' },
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

interface StreamState {
  content: string;
  sources: CitationSource[];
  fusionColumns?: FusionColumnResult[];
  statusLabel?: string;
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
}: ChatMessageListProps) {
  const userTextRefs = useRef<Record<string, HTMLParagraphElement | null>>({});

  return (
    <>
      {messages.map((msg, idx) => {
        const isUser = msg.role === 'user';
        return (
          <article key={msg.id} className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}>
            {isUser ? (
              <div className="group max-w-[82%] md:max-w-[72%]">
                {editingId === msg.id ? (
                  <div className="min-w-[280px] rounded-3xl bg-[#F4F4F4] p-3.5 dark:bg-[#303030]">
                    <textarea
                      value={editDraft}
                      onChange={(e) => onEditDraftChange(e.target.value)}
                      rows={3}
                      className="w-full resize-none bg-transparent text-[15.5px] focus:outline-none"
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
                    {msg.attachments && msg.attachments.length > 0 && (
                      <div className="mb-1.5 flex flex-wrap justify-end gap-1.5 text-xs text-[#8E8E8E]">
                        {msg.attachments.map((att) => (
                          <span
                            key={att.id}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-[#F4F4F4] px-2.5 py-1 dark:bg-[#303030]"
                          >
                            <FileText className="h-3.5 w-3.5 text-[#10A37F]" />
                            {att.name}
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="rounded-[24px] bg-[#F4F4F4] px-5 py-2.5 text-[16px] leading-relaxed text-[#0D0D0D] dark:bg-[#303030] dark:text-[#ECECEC]">
                      <p
                        ref={(el) => {
                          userTextRefs.current[msg.id] = el;
                        }}
                        className="select-text whitespace-pre-wrap break-words"
                      >
                        {msg.content}
                      </p>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center justify-end gap-0.5 opacity-100 transition-opacity md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100">
                      <button
                        type="button"
                        onClick={() => onCopy(msg.id, msg.content)}
                        title="Copier le prompt"
                        aria-label="Copier"
                        className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-[11.5px] text-[#8E8E8E] hover:bg-black/5 hover:text-[#0D0D0D] dark:hover:bg-white/10 dark:hover:text-white"
                      >
                        {copiedId === msg.id ? <Check className="h-3.5 w-3.5 text-[#10A37F]" /> : <Copy className="h-3.5 w-3.5" />}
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
                        {sharedId === msg.id ? <Check className="h-3.5 w-3.5 text-[#10A37F]" /> : <Share2 className="h-3.5 w-3.5" />}
                        <span className="hidden sm:inline">{sharedId === msg.id ? 'Partagé' : 'Partager'}</span>
                      </button>
                    </div>
                  </>
                )}
              </div>
            ) : (
              <div className="w-full text-[#0D0D0D] dark:text-[#ECECEC]">
                {msg.fusionColumns && msg.fusionColumns.length > 0 && (
                  <details className="mb-3 rounded-xl border border-black/10 p-3 text-xs dark:border-white/10">
                    <summary className="cursor-pointer font-medium text-[#8E8E8E]">
                      Voir les {msg.fusionColumns.length} analyses parallèles comparées
                    </summary>
                    <div className="mt-3 grid gap-3 md:grid-cols-3">
                      {msg.fusionColumns.map((col) => (
                        <div
                          key={col.id}
                          className="rounded-lg bg-black/3 p-3 dark:bg-[#171717]"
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
                  <div className="mb-3 overflow-hidden rounded-2xl border border-black/10 bg-[#F4F4F4] dark:border-white/10 dark:bg-[#171717]">
                    <img
                      src={msg.imageDataUrl}
                      alt={msg.content || 'Image générée par TDBG OMNI'}
                      loading="lazy"
                      className="max-h-[540px] w-full object-contain"
                    />
                    <div className="flex items-center justify-between gap-2 px-3.5 py-2 text-xs text-[#8E8E8E]">
                      <span>
                        {msg.imageDataUrl.startsWith('data:image/svg+xml')
                          ? 'TDBG OMNI · Illustration SVG'
                          : 'TDBG OMNI · Image'}
                      </span>
                      <a
                        href={msg.imageDataUrl}
                        download={`tdbg-omni-${msg.id}.${
                          msg.imageDataUrl.startsWith('data:image/svg+xml') ? 'svg' : 'png'
                        }`}
                        className="inline-flex items-center gap-1.5 rounded-full bg-[#0D0D0D] px-3 py-1 text-xs font-medium text-white hover:opacity-90 dark:bg-white dark:text-[#0D0D0D]"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Télécharger
                      </a>
                    </div>
                  </div>
                )}

                <div
                  className={
                    msg.isError
                      ? 'rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300'
                      : ''
                  }
                >
                  <MarkdownRenderer content={msg.content} />
                </div>

                {msg.sources && msg.sources.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-2 text-xs">
                    {msg.sources.map((src) => (
                      <a
                        key={src.url}
                        href={src.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex max-w-[240px] items-center gap-1 rounded-full border border-black/10 px-2.5 py-1 text-[#5D5D5D] hover:text-[#10A37F] dark:border-white/10 dark:text-[#B4B4B4]"
                      >
                        <ExternalLink className="h-3 w-3 shrink-0" />
                        <span className="truncate">
                          {src.title || src.url.replace(/^https?:\/\//, '')}
                        </span>
                      </a>
                    ))}
                  </div>
                )}

                <div className="mt-2 flex items-center gap-0.5 text-[#8E8E8E]">
                  <button
                    type="button"
                    onClick={() => onCopy(msg.id, msg.content)}
                    title="Copier"
                    className="rounded-lg p-1.5 hover:bg-black/5 hover:text-[#0D0D0D] dark:hover:bg-white/10 dark:hover:text-white"
                  >
                    {copiedId === msg.id ? <Check className="h-4 w-4 text-[#10A37F]" /> : <Copy className="h-4 w-4" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => onShareMessage(msg.id, msg.content)}
                    title="Partager"
                    aria-label="Partager la réponse"
                    className="rounded-lg p-1.5 hover:bg-black/5 hover:text-[#0D0D0D] dark:hover:bg-white/10 dark:hover:text-white"
                  >
                    {sharedId === msg.id ? <Check className="h-4 w-4 text-[#10A37F]" /> : <Share2 className="h-4 w-4" />}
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
                    className="rounded-lg p-1.5 hover:bg-black/5 hover:text-[#0D0D0D] dark:hover:bg-white/10 dark:hover:text-white"
                  >
                    {speakingId === msg.id ? (
                      <VolumeX className="h-4 w-4 text-[#10A37F]" />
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
  onRecordFile,
  googleUser,
  onOpenAuth,
  profile,
}: ChatGPTMainProps) {
  const [input, setInput] = useState('');
  const [webSearch, setWebSearch] = useState(false);
  const [deepAnalysis, setDeepAnalysis] = useState(false);
  const [aspectRatio, setAspectRatio] = useState<'1:1' | '16:9' | '9:16' | '4:3'>('1:1');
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
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [feedback, setFeedback] = useState<Record<string, 'up' | 'down'>>({});

  const abortRef = useRef<AbortController | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const photoRef = useRef<HTMLInputElement | null>(null);
  const cameraRef = useRef<HTMLInputElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const recRef = useRef<any>(null);
  const rafRef = useRef<number | null>(null);
  const scrollRafRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const shareTimerRef = useRef<number | null>(null);
  const lastFlushRef = useRef<number>(0);
  const flushTimerRef = useRef<number | null>(null);
  const bufRef = useRef<StreamState | null>(null);
  const stickBottomRef = useRef(true);
  const localMessagesRef = useRef<ChatMessage[]>(localMessages);
  const sendMessageRef = useRef<
    (textOverride?: string, historyOverride?: ChatMessage[]) => Promise<void>
  >(async () => {});

  localMessagesRef.current = localMessages;

  useEffect(() => {
    if (!streaming) {
      setLocalMessages(conversation?.messages || []);
      stickBottomRef.current = true;
    }
  }, [conversation?.id, conversation?.messages, streaming]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    if (!input) {
      el.style.height = '';
      return;
    }
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 190)}px`;
  }, [input]);

  const scrollBottomNow = useCallback(() => {
    if (!stickBottomRef.current || scrollRafRef.current !== null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const el = scrollRef.current;
      if (!el || !stickBottomRef.current) return;
      el.scrollTop = el.scrollHeight;
    });
  }, []);

  useEffect(() => {
    scrollBottomNow();
  }, [localMessages.length, liveStream?.content, liveStream?.fusionColumns, scrollBottomNow]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      window.speechSynthesis?.cancel();
      recRef.current?.stop?.();
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      if (scrollRafRef.current !== null) cancelAnimationFrame(scrollRafRef.current);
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
      if (bufRef.current) {
        setLiveStream({
          ...bufRef.current,
          fusionColumns: bufRef.current.fusionColumns
            ? bufRef.current.fusionColumns.map((c) => ({ ...c }))
            : undefined,
        });
      }
    });
  };

  const scheduleFlush = () => {
    const elapsed = performance.now() - lastFlushRef.current;
    if (elapsed >= 32) {
      commitFlush();
    } else if (flushTimerRef.current === null) {
      flushTimerRef.current = window.setTimeout(() => {
        flushTimerRef.current = null;
        commitFlush();
      }, 32 - elapsed);
    }
  };

  const currentModeObj =
    MODE_OPTIONS.find((m) => m.id === activeMode) || MODE_OPTIONS[0];

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setErrorMsg(null);
    setUploading(true);
    try {
      const next: Attachment[] = [];
      for (const file of Array.from(fileList).slice(0, 4)) {
        const att = await processUploadedFile(file);
        next.push(att);
        onRecordFile({
          id: att.id,
          name: att.name,
          mimeType: att.mimeType,
          size: att.size,
          kind: att.kind,
          summary: att.summary,
          uploadedAt: Date.now(),
        });
      }
      setAttachments((prev) => [...prev, ...next].slice(0, 5));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erreur de lecture du fichier.');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
      if (photoRef.current) photoRef.current.value = '';
      if (cameraRef.current) cameraRef.current.value = '';
    }
  };

  const sendMessage = async (
    textOverride?: string,
    historyOverride?: ChatMessage[]
  ) => {
    const promptText = (textOverride ?? input).trim();
    const filesToSend = textOverride !== undefined ? [] : attachments;
    if ((!promptText && filesToSend.length === 0) || streaming) return;

    const historyBase = historyOverride ?? localMessages;
    const convId =
      conversation?.id || `c_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const now = Date.now();
    const title =
      historyBase.length === 0
        ? (promptText || filesToSend[0]?.name || 'Nouveau chat').slice(0, 48)
        : conversation?.title || 'Chat';

    const userMsg: ChatMessage = {
      id: `u_${now}`,
      role: 'user',
      content: promptText || 'Analyse les fichiers joints.',
      createdAt: now,
      attachments: filesToSend.map(({ dataBase64: _d, previewUrl: _p, ...rest }) => rest),
    };

    const nextHistory = [...historyBase, userMsg];
    stickBottomRef.current = true;
    setLocalMessages(nextHistory);
    if (textOverride === undefined) {
      setInput('');
      setAttachments([]);
    }
    setErrorMsg(null);
    setStreaming(true);

    const startState: StreamState = {
      content: '',
      sources: [],
      statusLabel:
        activeMode === 'gauth'
          ? 'Création de l’illustration…'
          : activeMode === 'fusion'
          ? 'Analyse parallèle en cours…'
          : '',
    };
    bufRef.current = startState;
    setLiveStream(startState);

    const controller = new AbortController();
    abortRef.current = controller;
    let errResult: string | null = null;
    let generatedImageUrl: string | undefined;

    try {
      if (activeMode === 'gauth') {
        const refImg = filesToSend.find((f) => f.mimeType.startsWith('image/') && f.dataBase64);
        const resp = await fetch('/api/omni/image', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            prompt: promptText,
            aspectRatio,
            referenceImage: refImg
              ? { dataBase64: refImg.dataBase64, mimeType: refImg.mimeType }
              : undefined,
          }),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          throw new Error(data.error || `Erreur (${resp.status})`);
        }
        generatedImageUrl = data.imageDataUrl;
        if (bufRef.current) {
          bufRef.current.content = data.caption || `Image générée (${aspectRatio})`;
        }
      } else if (activeMode === 'fusion') {
        const resp = await fetch('/api/fusion', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            prompt: promptText,
            useWebSearch: webSearch,
            language: profile.language,
            customInstructions: profile.customInstructions,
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
          activeMode === 'reasoning' ? 'auto' : activeMode;
        const thinking: ThinkingLevel = deepAnalysis ? 'high' : currentModeObj.thinking;

        const resp = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            modelId: apiModelId,
            thinkingLevel: thinking,
            style: deepAnalysis ? 'detailed' : 'balanced',
            useWebSearch: deepAnalysis || webSearch || activeMode === 'research',
            autoFallback: true,
            language: profile.language,
            customInstructions: profile.customInstructions,
            memoryFacts: profile.memoryEnabled ? profile.memoryFacts.map((f) => f.content) : [],
            messages: nextHistory.map((m) => ({ role: m.role, content: m.content })),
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
          if (event === 'delta' && data.text) {
            buf.content += data.text;
            scheduleFlush();
          } else if (event === 'sources' && Array.isArray(data.sources)) {
            buf.sources = data.sources;
            scheduleFlush();
          } else if (event === 'error') {
            throw new Error(data.error || 'Erreur pendant la réponse.');
          }
        });
      }
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        errResult = err instanceof Error ? err.message : 'Erreur de connexion.';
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
      const assistantMsg: ChatMessage = {
        id: `a_${Date.now()}`,
        role: 'assistant',
        content: errResult || buf?.content || 'Génération arrêtée.',
        createdAt: Date.now(),
        resolvedModelName: currentModeObj.name,
        sources: buf?.sources.length ? buf.sources : undefined,
        fusionColumns: buf?.fusionColumns,
        imageDataUrl: generatedImageUrl,
        isError: Boolean(errResult),
      };

      const finalList = [...nextHistory, assistantMsg];
      setLocalMessages(finalList);
      setLiveStream(null);
      bufRef.current = null;
      setStreaming(false);
      abortRef.current = null;

      onSaveConversation({
        id: convId,
        title,
        createdAt: conversation?.createdAt || now,
        updatedAt: Date.now(),
        mode: activeMode === 'fusion' || activeMode === 'reasoning' ? 'auto' : activeMode,
        isFusion: activeMode === 'fusion',
        messages: finalList,
      });
    }
  };

  sendMessageRef.current = sendMessage;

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

  const handleShare = async () => {
    if (localMessages.length === 0) return;
    const md = localMessages
      .map((m) => `**${m.role === 'user' ? 'Vous' : 'TDBG AI'}**\n\n${m.content}`)
      .join('\n\n---\n\n');
    const res = await sharePromptText(md, conversation?.title || 'TDBG AI');
    if (res === 'failed') return;
    setShareCopied(true);
    if (shareTimerRef.current !== null) window.clearTimeout(shareTimerRef.current);
    shareTimerRef.current = window.setTimeout(() => setShareCopied(false), 1800);
  };

  const handleStartEdit = useCallback((id: string, content: string) => {
    setEditingId(id);
    setEditDraft(content);
  }, []);

  const handleCancelEdit = useCallback(() => {
    setEditingId(null);
  }, []);

  const handleEditSubmit = useCallback((idx: number, raw: string) => {
    const nextText = raw.trim();
    if (!nextText) return;
    setEditingId(null);
    void sendMessageRef.current(nextText, localMessagesRef.current.slice(0, idx));
  }, []);

  const handleToggleFeedback = useCallback((id: string, kind: 'up' | 'down') => {
    setFeedback((prev) => {
      if (prev[id] === kind) {
        const next = { ...prev };
        delete next[id];
        return next;
      }
      return { ...prev, [id]: kind };
    });
  }, []);

  const handleRegenerate = useCallback((idx: number) => {
    const prev = localMessagesRef.current.slice(0, idx);
    const lastU = [...prev].reverse().find((m) => m.role === 'user');
    if (!lastU) return;
    void sendMessageRef.current(lastU.content, prev.slice(0, prev.lastIndexOf(lastU)));
  }, []);

  const handleSpeak = useCallback((id: string, text: string) => {
    if (!('speechSynthesis' in window)) return;
    if (speakingId === id) {
      window.speechSynthesis.cancel();
      setSpeakingId(null);
      return;
    }
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text.replace(/[#*`>_]/g, '').slice(0, 3000));
    u.lang = profile.language === 'en' ? 'en-US' : profile.language === 'es' ? 'es-ES' : 'fr-FR';
    u.onend = () => setSpeakingId(null);
    setSpeakingId(id);
    window.speechSynthesis.speak(u);
  }, [profile.language, speakingId]);

  const toggleMic = () => {
    const Rec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!Rec) {
      setErrorMsg('Dictée vocale disponible sur Chrome, Edge ou Safari.');
      return;
    }
    if (listening && recRef.current) {
      recRef.current.stop();
      setListening(false);
      return;
    }
    try {
      const rec = new Rec();
      rec.lang = profile.language === 'en' ? 'en-US' : profile.language === 'es' ? 'es-ES' : 'fr-FR';
      rec.onresult = (e: any) => {
        const t = e.results?.[0]?.[0]?.transcript;
        if (t) setInput((p) => (p ? `${p} ${t}` : t));
      };
      rec.onend = () => setListening(false);
      rec.onerror = () => setListening(false);
      recRef.current = rec;
      rec.start();
      setListening(true);
    } catch {
      setListening(false);
    }
  };

  const handleCloseVoice = useCallback(
    (turns: LiveTranscriptTurn[]) => {
      setVoiceOpen(false);
      if (turns.length === 0) return;

      const now = Date.now();
      const convId =
        conversation?.id || `c_${now}_${Math.random().toString(36).slice(2, 6)}`;
      const voiceMessages: ChatMessage[] = turns.map((t, i) => ({
        id: `v_${now}_${i}`,
        role: t.role,
        content: t.text,
        createdAt: now + i,
        resolvedModelName: t.role === 'assistant' ? 'TDBG AI Live' : undefined,
      }));
      const merged = [...localMessages, ...voiceMessages];
      const title =
        localMessages.length === 0
          ? (turns.find((t) => t.role === 'user')?.text || 'Conversation vocale').slice(0, 48)
          : conversation?.title || 'Chat';

      setLocalMessages(merged);
      stickBottomRef.current = true;
      onSaveConversation({
        id: convId,
        title,
        createdAt: conversation?.createdAt || now,
        updatedAt: Date.now(),
        mode: activeMode === 'fusion' || activeMode === 'reasoning' ? 'auto' : activeMode,
        isFusion: activeMode === 'fusion',
        messages: merged,
      });
    },
    [activeMode, conversation?.createdAt, conversation?.id, conversation?.title, localMessages, onSaveConversation]
  );

  const voiceHistory = useMemo(
    () => localMessages.slice(-8).map((m) => ({ role: m.role, content: m.content })),
    [localMessages]
  );

  const isEmpty = localMessages.length === 0 && !liveStream;

  const renderComposer = () => (
    <div className="mx-auto w-full max-w-[768px]">
      {errorMsg && <p className="mb-2 px-3 text-xs text-red-500">{errorMsg}</p>}

      {attachments.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-2 px-1">
          {attachments.map((att) => (
            <div
              key={att.id}
              className="flex items-center gap-2 rounded-2xl border border-black/10 bg-[#F4F4F4] px-2.5 py-1.5 text-xs dark:border-white/10 dark:bg-[#303030]"
            >
              {att.previewUrl ? (
                <img src={att.previewUrl} alt={att.name} className="h-7 w-7 rounded-lg object-cover" />
              ) : (
                <FileText className="h-4 w-4 text-[#10A37F]" />
              )}
              <span className="max-w-[160px] truncate">{att.name}</span>
              <button
                type="button"
                onClick={() => setAttachments((p) => p.filter((x) => x.id !== att.id))}
                className="text-[#8E8E8E] hover:text-[#0D0D0D] dark:hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      <div
        className="rounded-[28px] border border-black/10 bg-[#F4F4F4] px-3 py-2.5 shadow-[0_2px_12px_rgba(0,0,0,0.06)] transition-colors focus-within:border-black/20 dark:border-white/8 dark:bg-[#303030] dark:shadow-none dark:focus-within:border-white/18"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          handleFiles(e.dataTransfer.files);
        }}
      >
        <textarea
          ref={textareaRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              sendMessage();
            }
          }}
          placeholder={
            uploading
              ? 'Lecture du fichier…'
              : activeMode === 'gauth'
              ? 'Décrivez l’illustration ou le visuel à générer…'
              : activeMode === 'developer'
              ? 'Décrivez le code HTML, React ou TypeScript à générer…'
              : 'Poser une question'
          }
          rows={1}
          className="w-full resize-none bg-transparent px-2.5 py-1 text-[16px] leading-relaxed text-[#0D0D0D] placeholder:text-[#8E8E8E] focus:outline-none dark:text-[#ECECEC] dark:placeholder:text-[#9B9B9B]"
        />

        {input.trim().length > 0 && (
          <div className="mt-0.5 flex items-center justify-end gap-0.5 px-1 text-[11.5px] text-[#8E8E8E]">
            <button
              type="button"
              onClick={() => handleCopy('draft_prompt', input)}
              title="Copier le brouillon"
              className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 hover:bg-black/6 hover:text-[#0D0D0D] dark:hover:bg-white/10 dark:hover:text-white"
            >
              {copiedId === 'draft_prompt' ? (
                <Check className="h-3 w-3 text-[#10A37F]" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
              <span>{copiedId === 'draft_prompt' ? 'Copié' : 'Copier'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const el = textareaRef.current;
                if (!el) return;
                el.focus();
                el.select();
              }}
              title="Tout sélectionner"
              className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 hover:bg-black/6 hover:text-[#0D0D0D] dark:hover:bg-white/10 dark:hover:text-white"
            >
              <TextSelect className="h-3 w-3" />
              <span>Sélectionner</span>
            </button>
            <button
              type="button"
              onClick={() => handleShareMessage('draft_prompt', input)}
              title="Partager le prompt"
              className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 hover:bg-black/6 hover:text-[#0D0D0D] dark:hover:bg-white/10 dark:hover:text-white"
            >
              {sharedId === 'draft_prompt' ? (
                <Check className="h-3 w-3 text-[#10A37F]" />
              ) : (
                <Share2 className="h-3 w-3" />
              )}
              <span>{sharedId === 'draft_prompt' ? 'Partagé' : 'Partager'}</span>
            </button>
          </div>
        )}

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
              accept=".pdf,.docx,.xlsx,.csv,.pptx,.txt,.md,.json,.js,.ts,.py,.html,.css,image/*"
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
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#38BDF8]/15 px-3 text-[13px] font-medium text-[#0284C7] transition-colors hover:bg-[#38BDF8]/25 dark:bg-[#38BDF8]/20 dark:text-[#7DD3FC] whitespace-nowrap"
              >
                <Telescope className="h-3.5 w-3.5" />
                <span>Analyse approfondie</span>
                <X className="h-3.5 w-3.5 opacity-80" />
              </button>
            )}

            {activeMode === 'gauth' ? (
              <div className="flex items-center gap-1 rounded-full bg-black/5 p-0.5 dark:bg-white/8">
                {ASPECT_RATIOS.map((ratio) => (
                  <button
                    key={ratio}
                    type="button"
                    onClick={() => setAspectRatio(ratio)}
                    className={`rounded-full px-2.5 py-1 text-[12px] font-medium transition-colors whitespace-nowrap ${
                      aspectRatio === ratio
                        ? 'bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D]'
                        : 'text-[#5D5D5D] hover:text-[#0D0D0D] dark:text-[#B4B4B4] dark:hover:text-white'
                    }`}
                  >
                    {ratio}
                  </button>
                ))}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setWebSearch((v) => !v)}
                className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium transition-colors whitespace-nowrap ${
                  webSearch
                    ? 'bg-[#10A37F]/18 text-[#10A37F]'
                    : 'text-[#5D5D5D] hover:bg-black/6 hover:text-[#0D0D0D] dark:text-[#B4B4B4] dark:hover:bg-white/10 dark:hover:text-white'
                }`}
              >
                <Globe className="h-4 w-4" />
                <span>Rechercher</span>
              </button>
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
                className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-[#0D0D0D] text-white transition-opacity hover:opacity-85 dark:bg-white dark:text-[#0D0D0D]"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
              </button>
            ) : input.trim() || attachments.length > 0 ? (
              <button
                type="button"
                onClick={() => sendMessage()}
                disabled={uploading}
                aria-label="Envoyer"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-[#0D0D0D] text-white transition-opacity hover:opacity-85 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-white dark:text-[#0D0D0D]"
              >
                <ArrowUp className="h-[19px] w-[19px]" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  window.speechSynthesis?.cancel();
                  recRef.current?.stop?.();
                  setListening(false);
                  setVoiceOpen(true);
                }}
                title="Mode vocal en temps réel"
                aria-label="Mode vocal en temps réel"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-[#0D0D0D] text-white transition-all hover:opacity-85 active:scale-95 dark:bg-white dark:text-[#0D0D0D]"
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
    <div className="flex h-full min-w-0 flex-1 flex-col bg-white dark:bg-[#212121]">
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
              className="flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[16px] font-semibold text-[#0D0D0D] transition-colors hover:bg-black/5 dark:text-[#ECECEC] dark:hover:bg-[#2F2F2F] whitespace-nowrap"
            >
              <span>{currentModeObj.name}</span>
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
        </div>

        {/* Right Header Actions (exact ChatGPT logged-out Se connecter / S'inscrire buttons) */}
        <div className="flex items-center gap-2">
          <PWAInstallButton />
          {localMessages.length > 0 && (
            <button
              type="button"
              onClick={handleShare}
              className="inline-flex items-center gap-1.5 rounded-full border border-black/10 px-3 py-1.5 text-[13px] font-medium text-[#0D0D0D] transition-colors hover:bg-black/5 dark:border-white/12 dark:text-[#ECECEC] dark:hover:bg-[#2F2F2F] whitespace-nowrap"
            >
              {shareCopied ? (
                <Check className="h-3.5 w-3.5 text-[#10A37F]" />
              ) : (
                <Share2 className="h-3.5 w-3.5" />
              )}
              <span className="hidden sm:inline">{shareCopied ? 'Copié' : 'Partager'}</span>
            </button>
          )}
          {!googleUser && (
            <>
              <button
                type="button"
                onClick={() => onOpenAuth('login')}
                className="rounded-full bg-[#0D0D0D] px-3.5 py-1.5 text-[13px] font-medium text-white transition-opacity hover:opacity-90 dark:bg-white dark:text-[#0D0D0D] whitespace-nowrap"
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
      {activeMode === 'fusion' ? (
        <GauthFusionView
          conversation={conversation}
          onSaveConversation={onSaveConversation}
          onRecordFile={onRecordFile}
          onChangeMode={onChangeMode}
          profile={profile}
        />
      ) : isEmpty ? (
        <div className="flex flex-1 flex-col items-center justify-center px-4 pb-20">
          <h1 className="mb-8 text-center text-[28px] font-semibold tracking-tight text-[#0D0D0D] dark:text-[#ECECEC] md:text-[32px]">
            {activeMode === 'gauth'
              ? 'TDBG OMNI · Créez une image'
              : activeMode === 'developer'
              ? 'TDBG Code · Que construisons-nous ?'
              : 'Comment puis-je vous aider ?'}
          </h1>

          {renderComposer()}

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
                className="rounded-full border border-black/10 px-4 py-2 text-[13px] text-[#3D3D3D] transition-colors hover:bg-black/5 dark:border-white/10 dark:text-[#B4B4B4] dark:hover:bg-[#2F2F2F] dark:hover:text-[#ECECEC] whitespace-nowrap"
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <>
          <div
            ref={scrollRef}
            onScroll={() => {
              const el = scrollRef.current;
              if (!el) return;
              stickBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 110;
            }}
            className="flex-1 overflow-y-auto px-4 pb-6 pt-2"
          >
            <div className="mx-auto max-w-[768px] space-y-7">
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
              />

              {/* Isolated Live Streaming Assistant Turn */}
              {liveStream && (
                <article className="w-full text-[#0D0D0D] dark:text-[#ECECEC]">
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

                  {liveStream.content ? (
                    <div>
                      <MarkdownRenderer content={liveStream.content} />
                      <span className="gpt-cursor" aria-hidden="true" />
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 py-2">
                      <span className="h-3 w-3 rounded-full bg-[#0D0D0D] dark:bg-[#ECECEC] animate-pulse" />
                      {liveStream.statusLabel && (
                        <span className="text-xs text-[#8E8E8E]">{liveStream.statusLabel}</span>
                      )}
                    </div>
                  )}
                </article>
              )}
            </div>
          </div>

          <div className="shrink-0 bg-white px-4 pb-3 pt-1 dark:bg-[#212121]">
            {renderComposer()}
            <p className="mt-2 text-center text-[11px] text-[#8E8E8E]">
              TDBG AI peut faire des erreurs. Envisagez de vérifier les informations importantes.
            </p>
          </div>
        </>
      )}

      <LiveVoiceModal
        open={voiceOpen}
        onClose={handleCloseVoice}
        language={profile.language}
        customInstructions={profile.customInstructions}
        history={voiceHistory}
      />
    </div>
  );
});
