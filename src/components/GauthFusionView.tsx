import React, { memo, useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Camera,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  FileText,
  Globe,
  HelpCircle,
  Layers,
  Loader2,
  Pencil,
  RotateCcw,
  Send,
  Share2,
  Sparkles,
  Telescope,
  TextSelect,
  Volume2,
  VolumeX,
  X,
  XCircle,
} from 'lucide-react';
import { formatResponseDateTime } from '../lib/date.ts';
import { getUploadConcurrency, processUploadedFile } from '../lib/files.ts';
import { compressImageForStorage, imageUrlToPngBase64 } from '../lib/imageGallery.ts';
import { cleanImagePrompt, isImageGenerationPrompt } from '../lib/imageIntent.ts';
import { notifyIfBackground } from '../lib/notifications.ts';
import { copyPromptText, selectElementText, sharePromptText } from '../lib/promptActions.ts';
import { speakFullText, stopSpeaking } from '../lib/ttsPlayer.ts';
import { consumeSSE } from '../lib/sse.ts';
import type {
  Attachment,
  ChatMessage,
  Conversation,
  StoredFileRecord,
  UserProfile,
} from '../types/tdbg.ts';
import type { ActiveChatMode } from './ChatGPTSidebar.tsx';
import { ComposerPlusMenu } from './ComposerPlusMenu.tsx';
import { GeneratedImageCard, TdbgImageSkeleton } from './GeneratedImageCard.tsx';
import {
  AttachmentViewerModal,
  attachmentToViewerItem,
  type ViewerItem,
} from './AttachmentViewerModal.tsx';
import { FormulaText, MarkdownRenderer, MathText } from './MarkdownRenderer.tsx';
import { TdbgCompanion } from './TdbgCompanion.tsx';

interface GauthFusionViewProps {
  conversation: Conversation | null;
  onSaveConversation: (conv: Conversation) => void;
  onRecordFile: (record: StoredFileRecord) => void;
  onChangeMode: (mode: ActiveChatMode) => void;
  profile: UserProfile;
}

type GauthTab = 'solve' | 'quiz' | 'flashcards';

const SUBJECTS = [
  'Mathématiques',
  'Physique-Chimie',
  'SVT',
  'Français',
  'Littérature',
  'Philosophie',
  'Histoire-Géo',
  'Anglais',
  'Espagnol',
  'Allemand',
  'Économie',
  'Droit',
  'Informatique',
  'Arts',
];

const LEVELS = ['Collège', 'Lycée', 'Université'];

const QUICK_PROBLEMS = [
  { label: 'Équation 2nd degré', prompt: 'Résoudre : 2x² - 5x - 3 = 0' },
  { label: 'Dissertation philo', prompt: 'Propose un plan détaillé : La liberté consiste-t-elle à faire tout ce qui nous plaît ?' },
  { label: 'Analyse littéraire', prompt: 'Analyse la métaphore de la lumière et des ténèbres chez Victor Hugo.' },
  { label: 'Loi d’Ohm', prompt: 'Un circuit a U = 12 V et R = 4 Ω. Calcule l’intensité I et la puissance P.' },
];

interface QuizQuestion {
  id: string;
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  formulaHint?: string;
}

interface QuizData {
  title: string;
  subject: string;
  level: string;
  questions: QuizQuestion[];
}

interface Flashcard {
  front: string;
  back: string;
  keyFormula?: string;
  tip?: string;
}

interface FlashcardData {
  title: string;
  subject: string;
  cards: Flashcard[];
}

export const GauthFusionView = memo(function GauthFusionView({
  conversation,
  onSaveConversation,
  onRecordFile,
  onChangeMode,
  profile,
}: GauthFusionViewProps) {
  const [tab, setTab] = useState<GauthTab>('solve');
  const [subject, setSubject] = useState('Mathématiques');
  const [level, setLevel] = useState('Lycée');
  const [webSearch, setWebSearch] = useState(false);
  const [deepAnalysis, setDeepAnalysis] = useState(false);

  // Solver state
  const [prompt, setPrompt] = useState('');
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [solving, setSolving] = useState(false);
  const [solveError, setSolveError] = useState<string | null>(null);
  const [solution, setSolution] = useState('');
  const [followUpStream, setFollowUpStream] = useState<string | null>(null);
  const [solvedPrompt, setSolvedPrompt] = useState('');
  const [solvedAttachments, setSolvedAttachments] = useState<Omit<Attachment, 'dataBase64'>[]>([]);
  const [viewerState, setViewerState] = useState<{ items: ViewerItem[]; index: number } | null>(null);
  const [followUp, setFollowUp] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [convId, setConvId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [sharedKey, setSharedKey] = useState<string | null>(null);
  const [speakingKey, setSpeakingKey] = useState<string | null>(null);
  const [editingTarget, setEditingTarget] = useState<
    null | { kind: 'main' } | { kind: 'followup'; index: number }
  >(null);
  const [editDraft, setEditDraft] = useState('');

  // Quiz state
  const [quizTopic, setQuizTopic] = useState('Équations du second degré');
  const [quizLoading, setQuizLoading] = useState(false);
  const [quizError, setQuizError] = useState<string | null>(null);
  const [quizData, setQuizData] = useState<QuizData | null>(null);
  const [quizIndex, setQuizIndex] = useState(0);
  const [quizAnswers, setQuizAnswers] = useState<Record<string, number>>({});
  const [quizShowResult, setQuizShowResult] = useState(false);

  // Flashcards state
  const [cardsTopic, setCardsTopic] = useState('Lois de Newton');
  const [cardsLoading, setCardsLoading] = useState(false);
  const [cardsError, setCardsError] = useState<string | null>(null);
  const [cardsData, setCardsData] = useState<FlashcardData | null>(null);
  const [cardIndex, setCardIndex] = useState(0);
  const [cardFlipped, setCardFlipped] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const promptRef = useRef<HTMLTextAreaElement | null>(null);
  const mainPromptElRef = useRef<HTMLParagraphElement | null>(null);
  const followUpTextRefs = useRef<Record<string, HTMLParagraphElement | null>>({});
  const copyTimerRef = useRef<number | null>(null);
  const shareTimerRef = useRef<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const quizAbortRef = useRef<AbortController | null>(null);
  const cardsAbortRef = useRef<AbortController | null>(null);
  const lastConvIdRef = useRef<string | null>(null);
  const streamBufRef = useRef<{ text: string; isFollowUp: boolean } | null>(null);
  const rafRef = useRef<number | null>(null);
  const flushTimerRef = useRef<number | null>(null);
  const lastFlushRef = useRef<number>(0);

  const clearStreamTimers = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (flushTimerRef.current !== null) {
      window.clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
  };

  const commitStreamFlush = () => {
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      lastFlushRef.current = performance.now();
      const buf = streamBufRef.current;
      if (!buf) return;
      if (buf.isFollowUp) {
        setFollowUpStream(buf.text);
      } else {
        setSolution(buf.text);
      }
    });
  };

  const scheduleStreamFlush = () => {
    const now = performance.now();
    if (lastFlushRef.current === 0) {
      lastFlushRef.current = now;
      const buf = streamBufRef.current;
      if (buf) {
        if (buf.isFollowUp) setFollowUpStream(buf.text);
        else setSolution(buf.text);
      }
      return;
    }
    const elapsed = now - lastFlushRef.current;
    if (elapsed >= 24) {
      commitStreamFlush();
      return;
    }
    if (flushTimerRef.current === null) {
      flushTimerRef.current = window.setTimeout(() => {
        flushTimerRef.current = null;
        commitStreamFlush();
      }, Math.max(12, 24 - elapsed));
    }
  };

  // Restore saved TDBG ASTRA.2.0 conversation when clicked from sidebar
  useEffect(() => {
    if (solving) return;
    if (conversation?.isFusion && conversation.messages.length > 0) {
      const switched = lastConvIdRef.current !== conversation.id;
      lastConvIdRef.current = conversation.id;
      setConvId(conversation.id);
      setMessages(conversation.messages);
      const firstUser = conversation.messages.find((m) => m.role === 'user');
      const firstAst = conversation.messages.find((m) => m.role === 'assistant');
      setSolvedPrompt(firstUser?.content || '');
      setSolution(firstAst?.content || '');
      if (switched) {
        setSolvedAttachments(firstUser?.attachments || []);
        setFollowUpStream(null);
        setSolveError(null);
      }
    } else if (!conversation) {
      lastConvIdRef.current = null;
      setConvId(null);
      setMessages([]);
      setSolvedPrompt('');
      setSolution('');
      setFollowUpStream(null);
      setSolvedAttachments([]);
    }
  }, [conversation?.id, conversation?.isFusion, conversation?.messages, solving]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      quizAbortRef.current?.abort();
      cardsAbortRef.current?.abort();
      stopSpeaking();
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      if (shareTimerRef.current !== null) window.clearTimeout(shareTimerRef.current);
      clearStreamTimers();
    };
  }, []);

  const handleCopyPrompt = async (key: string, text: string) => {
    const ok = await copyPromptText(text);
    if (!ok) return;
    setCopiedKey(key);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopiedKey(null), 1500);
  };

  const handleSharePrompt = async (key: string, text: string) => {
    const res = await sharePromptText(text, 'TDBG ASTRA.2.0');
    if (res === 'failed') return;
    setSharedKey(key);
    if (shareTimerRef.current !== null) window.clearTimeout(shareTimerRef.current);
    shareTimerRef.current = window.setTimeout(() => setSharedKey(null), 1800);
  };

  const handleSpeakAnswer = (key: string, text: string) => {
    if (speakingKey === key) {
      stopSpeaking();
      setSpeakingKey(null);
      return;
    }
    setSpeakingKey(key);
    const ok = speakFullText(text, profile.language, {
      onEnd: () => setSpeakingKey((cur) => (cur === key ? null : cur)),
      onError: () => setSpeakingKey((cur) => (cur === key ? null : cur)),
    });
    if (!ok) {
      setSpeakingKey(null);
    }
  };

  const handleImageFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setSolveError(null);
    setUploading(true);
    try {
      const selected = Array.from(files);
      const remainingSlots = Math.max(0, 12 - attachments.length);
      if (remainingSlots === 0) {
        setSolveError('Maximum 12 photos ou fichiers par envoi.');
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
                conversationId: convId || conversation?.id,
                uploadedAt: Date.now(),
              });
            } catch (err) {
              failures.push(
                err instanceof Error ? err.message : `Impossible de charger "${file.name}".`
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
          `${selected.length - toProcess.length} fichier(s) ignoré(s) (limite : 12 par envoi).`
        );
      }
      if (failures.length > 0) {
        setSolveError(failures.join(' '));
      }
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (pdfInputRef.current) pdfInputRef.current.value = '';
      if (photoInputRef.current) photoInputRef.current.value = '';
      if (cameraInputRef.current) cameraInputRef.current.value = '';
    }
  };

  const runSolve = async (
    textOverride?: string,
    isFollowUp = false,
    historyOverride?: ChatMessage[],
    referenceImageOverride?: { dataBase64: string; mimeType: string },
    forceImageGen = false
  ) => {
    const question = (textOverride ?? prompt).trim();
    const attsToSend = attachments;
    if ((!question && attsToSend.length === 0) || solving) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const now = Date.now();
    const activeConvId =
      isFollowUp && convId
        ? convId
        : `c_${now}_${Math.random().toString(36).slice(2, 6)}`;
    const userContent = isFollowUp
      ? question || 'Analyse ces pièces jointes.'
      : question ||
        (attsToSend.length > 1
          ? `Résous intégralement tous les exercices sur ces ${attsToSend.length} photos/fichiers (${subject}, niveau ${level}).`
          : `Résous l’exercice sur la photo ou le fichier (${subject}, niveau ${level}).`);
    const wantsImage = forceImageGen || isImageGenerationPrompt(userContent);

    const displayPrompt = isFollowUp
      ? solvedPrompt
      : `[${subject} · ${level}] ${userContent}`;

    const userMsg: ChatMessage = {
      id: `u_${now}`,
      role: 'user',
      content: isFollowUp ? userContent : displayPrompt,
      createdAt: now,
      attachments:
        attsToSend.length > 0
          ? attsToSend.map(({ dataBase64: _d, ...rest }) => rest)
          : undefined,
    };

    const nextHistory = isFollowUp
      ? [...(historyOverride ?? messages), userMsg]
      : [userMsg];

    if (!isFollowUp) {
      setSolvedPrompt(userContent);
      setSolvedAttachments(attsToSend.map(({ dataBase64: _d, ...rest }) => rest));
      setSolution('');
      setFollowUpStream(null);
      setPrompt('');
    } else {
      setFollowUp('');
      setFollowUpStream('');
    }

    lastConvIdRef.current = activeConvId;
    setMessages(nextHistory);
    setConvId(activeConvId);
    setSolveError(null);
    setSolving(true);

    let fullText = '';
    let errText: string | null = null;
    let generatedImageUrl: string | undefined;
    lastFlushRef.current = 0;
    streamBufRef.current = { text: '', isFollowUp };

    try {
      if (wantsImage) {
        const firstImg = attsToSend.find((a) => a.mimeType.startsWith('image/') && a.dataBase64);
        const refImg =
          referenceImageOverride ||
          (firstImg && firstImg.dataBase64
            ? { dataBase64: firstImg.dataBase64, mimeType: firstImg.mimeType }
            : undefined);
        const resp = await fetch('/api/omni/image', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            prompt: cleanImagePrompt(userContent),
            aspectRatio: '1:1',
            referenceImage: refImg,
          }),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          throw new Error(data.error || `Erreur (${resp.status})`);
        }
        const rawDataUrl = typeof data.imageDataUrl === 'string' ? data.imageDataUrl.trim() : '';
        if (!/^data:image\/(svg\+xml|png|jpeg|jpg|webp);(?:charset=utf-8;)?base64,/i.test(rawDataUrl)) {
          throw new Error('L’illustration n’a pas pu être générée. Réessayez.');
        }
        generatedImageUrl = rawDataUrl;
        fullText = data.caption || 'Illustration TDBG OMNI';
      } else {
        const resp = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            modelId: 'gauth',
            thinkingLevel: deepAnalysis ? 'high' : 'minimal',
            style: 'detailed',
            useWebSearch: deepAnalysis || webSearch,
            autoFallback: true,
            language: profile.language,
            customInstructions: `Matière sélectionnée : ${subject}. Niveau scolaire : ${level}. Présente la résolution comme TDBG ASTRA.2.0 : claire, visuelle, structurée étape par étape, avec la réponse finale bien mise en évidence.`,
            messages: nextHistory
              .filter((m) => !m.isError && m.content.trim().length > 0)
              .map((m) => {
                const attNote =
                  m.role === 'user' && m.attachments && m.attachments.length > 0
                    ? `\n[Pièces jointes : ${m.attachments.map((a) => a.name).join(', ')}]`
                    : '';
                return { role: m.role, content: `${m.content}${attNote}` };
              }),
            attachments: attsToSend.map((f) => ({
              name: f.name,
              mimeType: f.mimeType,
              dataBase64: f.dataBase64,
              extractedText: f.extractedText,
            })),
          }),
        });

        if (!resp.ok) {
          if (resp.status === 413) {
            throw new Error(
              'Les fichiers joints sont trop volumineux au total. Envoyez-les en deux fois.'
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
          if (event === 'delta' && data.text) {
            fullText += data.text;
            if (streamBufRef.current) {
              streamBufRef.current.text = fullText;
            }
            scheduleStreamFlush();
          } else if (event === 'error') {
            throw new Error(data.error || 'Erreur pendant la résolution.');
          }
        });
      }
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        errText = err instanceof Error ? err.message : 'Erreur de connexion.';
        setSolveError(errText);
      }
    } finally {
      clearStreamTimers();
      streamBufRef.current = null;
      const astMsg: ChatMessage = {
        id: `a_${Date.now()}`,
        role: 'assistant',
        content: errText || fullText || 'Résolution interrompue.',
        createdAt: Date.now(),
        modelId: 'gauth',
        resolvedModelName: 'TDBG ASTRA.2.0',
        imageDataUrl: generatedImageUrl,
        isError: Boolean(errText),
      };
      const finalList = [...nextHistory, astMsg];
      setMessages(finalList);
      setFollowUpStream(null);
      if (!isFollowUp && !errText) {
        setSolution(astMsg.content);
      }
      if (!errText) {
        setAttachments([]);
      }
      setSolving(false);
      abortRef.current = null;

      onSaveConversation({
        id: activeConvId,
        title: `ASTRA 2.0 · ${userContent}`.slice(0, 48),
        createdAt: conversation?.id === activeConvId ? conversation.createdAt : now,
        updatedAt: Date.now(),
        mode: 'gauth',
        isFusion: true,
        messages: finalList,
      });

      if (!errText && (fullText.trim() || generatedImageUrl)) {
        notifyIfBackground({
          title: generatedImageUrl ? 'TDBG ASTRA.2.0 · Image prête' : 'TDBG ASTRA.2.0 · Résolution prête',
          body: (fullText || 'Votre résultat est prêt.').replace(/[#*`]/g, '').slice(0, 140),
          tag: `tdbg-astra-${activeConvId}`,
        });
      }

      if (generatedImageUrl) {
        const imgUrlCopy = generatedImageUrl;
        const imgId = `img_${astMsg.id}`;
        const approxBytes = Math.round((imgUrlCopy.length * 3) / 4);
        const imgLabel = (userContent || 'Schéma ASTRA 2.0').replace(/\s+/g, ' ').trim().slice(0, 60);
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
            summary: 'Image générée · TDBG ASTRA.2.0',
            conversationId: activeConvId,
            previewDataUrl: thumb,
            uploadedAt: Date.now(),
          });
        });
      }
    }
  };

  const resetSolver = () => {
    abortRef.current?.abort();
    clearStreamTimers();
    streamBufRef.current = null;
    lastConvIdRef.current = null;
    setSolving(false);
    setSolution('');
    setFollowUpStream(null);
    setSolvedPrompt('');
    setSolvedAttachments([]);
    setMessages([]);
    setConvId(null);
    setAttachments([]);
    setSolveError(null);
  };

  const fetchJsonWithRetry = async (
    url: string,
    body: Record<string, unknown>,
    signal: AbortSignal,
    fallbackMsg: string
  ): Promise<any> => {
    let lastErr: Error | null = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      try {
        const resp = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal,
          body: JSON.stringify(body),
        });
        const raw = await resp.text().catch(() => '');
        let data: any = null;
        if (raw) {
          try {
            data = JSON.parse(raw);
          } catch {
            data = null;
          }
        }
        if (!resp.ok) {
          const errMsg =
            (data && typeof data.error === 'string' && data.error.trim()) ||
            (resp.status >= 502 && resp.status <= 504
              ? 'Le serveur met trop de temps à répondre. Réessayez dans un instant.'
              : fallbackMsg);
          if (resp.status >= 400 && resp.status < 500 && resp.status !== 429) {
            throw new Error(errMsg);
          }
          lastErr = new Error(errMsg);
        } else if (data && typeof data === 'object') {
          return data;
        } else {
          lastErr = new Error('Réponse invalide reçue. Réessayez.');
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') throw err;
        lastErr = err instanceof Error ? err : new Error(fallbackMsg);
      }
      if (attempt === 0 && !signal.aborted) {
        await new Promise((r) => window.setTimeout(r, 350));
      }
    }
    throw lastErr || new Error(fallbackMsg);
  };

  const generateQuiz = async () => {
    if (!quizTopic.trim() || quizLoading) return;
    quizAbortRef.current?.abort();
    const controller = new AbortController();
    quizAbortRef.current = controller;
    setQuizLoading(true);
    setQuizError(null);
    setQuizData(null);
    setQuizIndex(0);
    setQuizAnswers({});
    setQuizShowResult(false);
    try {
      const data = await fetchJsonWithRetry(
        '/api/student/quiz',
        { subject, topic: quizTopic.trim(), level, count: 5 },
        controller.signal,
        'Impossible de générer le quiz. Réessayez dans un instant.'
      );
      if (!Array.isArray(data?.questions) || data.questions.length === 0) {
        throw new Error('Le quiz généré est incomplet. Réessayez.');
      }
      setQuizData(data);
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        setQuizError(err instanceof Error ? err.message : 'Erreur lors de la génération du quiz.');
      }
    } finally {
      if (quizAbortRef.current === controller) {
        quizAbortRef.current = null;
        setQuizLoading(false);
      }
    }
  };

  const generateFlashcards = async () => {
    if (!cardsTopic.trim() || cardsLoading) return;
    cardsAbortRef.current?.abort();
    const controller = new AbortController();
    cardsAbortRef.current = controller;
    setCardsLoading(true);
    setCardsError(null);
    setCardsData(null);
    setCardIndex(0);
    setCardFlipped(false);
    try {
      const data = await fetchJsonWithRetry(
        '/api/student/flashcards',
        { subject, topic: cardsTopic.trim(), level, count: 6 },
        controller.signal,
        'Impossible de générer les fiches. Réessayez dans un instant.'
      );
      if (!Array.isArray(data?.cards) || data.cards.length === 0) {
        throw new Error('Les fiches générées sont incomplètes. Réessayez.');
      }
      setCardsData(data);
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        setCardsError(
          err instanceof Error ? err.message : 'Erreur lors de la génération des fiches.'
        );
      }
    } finally {
      if (cardsAbortRef.current === controller) {
        cardsAbortRef.current = null;
        setCardsLoading(false);
      }
    }
  };

  const currentQuestion = quizData?.questions?.[quizIndex];
  const quizScore = quizData
    ? quizData.questions.reduce(
        (acc, q) => (quizAnswers[q.id] === q.correctIndex ? acc + 1 : acc),
        0
      )
    : 0;
  const quizComplete = Boolean(quizData && quizShowResult);

  const hasResult = Boolean(solution || messages.length > 0);

  return (
    <div className="tdbg-scroll-pane flex w-full max-w-full flex-1 flex-col overflow-x-hidden overflow-y-auto px-4 pb-8 pt-2">
      <div className="mx-auto w-full max-w-[820px]">
        {/* ASTRA.2.0 Header + Tab Switcher */}
        <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-[22px] font-semibold tracking-tight text-[#0D0D0D] dark:text-[#ECECEC]">
              TDBG ASTRA.2.0
            </h1>
            <p className="text-[13px] text-[#8E8E8E]">
              Résolution photo étape par étape, analyse, quiz et fiches toutes matières
            </p>
          </div>

          <div className="inline-flex self-start rounded-full border border-black/10 bg-[#F4F4F4] p-1 dark:border-white/10 dark:bg-[#2F2F2F]">
            {[
              { id: 'solve' as const, label: 'Résoudre', icon: Sparkles },
              { id: 'quiz' as const, label: 'Quiz', icon: HelpCircle },
              { id: 'flashcards' as const, label: 'Fiches', icon: Layers },
            ].map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13px] font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D]'
                      : 'text-[#5D5D5D] hover:text-[#0D0D0D] dark:text-[#B4B4B4] dark:hover:text-white'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Subject & Level Selectors */}
        <div className="mb-5 flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-1.5">
            {SUBJECTS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSubject(s)}
                className={`rounded-full px-3 py-1 text-[12.5px] font-medium transition-colors whitespace-nowrap ${
                  subject === s
                    ? 'bg-black/8 text-[#0D0D0D] ring-1 ring-black/15 dark:bg-white/12 dark:text-[#ECECEC] dark:ring-white/20'
                    : 'border border-black/10 text-[#5D5D5D] hover:bg-black/5 dark:border-white/10 dark:text-[#B4B4B4] dark:hover:bg-[#303030]'
                }`}
              >
                {s}
              </button>
            ))}
          </div>
          <div className="ml-auto flex gap-1">
            {LEVELS.map((l) => (
              <button
                key={l}
                type="button"
                onClick={() => setLevel(l)}
                className={`rounded-lg px-2.5 py-1 text-[12px] font-medium transition-colors ${
                  level === l
                    ? 'bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D]'
                    : 'text-[#8E8E8E] hover:bg-black/5 dark:hover:bg-[#303030]'
                }`}
              >
                {l}
              </button>
            ))}
          </div>
        </div>

        {/* TAB 1: ASTRA.2.0 PHOTO & TEXT SOLVER */}
        {tab === 'solve' && (
          <div className="space-y-5">
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(e) => handleImageFiles(e.target.files)}
              className="hidden"
            />
            <input
              ref={photoInputRef}
              type="file"
              multiple
              accept="image/*"
              onChange={(e) => handleImageFiles(e.target.files)}
              className="hidden"
            />
            <input
              ref={fileInputRef}
              type="file"
              multiple
              onChange={(e) => handleImageFiles(e.target.files)}
              className="hidden"
            />
            <input
              ref={pdfInputRef}
              type="file"
              multiple
              onChange={(e) => handleImageFiles(e.target.files)}
              className="hidden"
            />
            {!hasResult ? (
              <>
                <div className="mb-2 flex justify-center">
                  <TdbgCompanion active={solving} size="md" labelText="TDBG alpha · ASTRA.2.0" />
                </div>

                {/* Photo / Camera / Drag & Drop Zone */}
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragging(false);
                    handleImageFiles(e.dataTransfer.files);
                  }}
                  className={`rounded-3xl border-2 border-dashed p-6 text-center transition-colors ${
                    dragging
                      ? 'border-black/35 bg-black/5 dark:border-white/35 dark:bg-white/6'
                      : 'border-black/12 bg-[#F9F9F9] dark:border-white/12 dark:bg-[#262626]'
                  }`}
                >

                  {attachments.length > 0 ? (
                    <div className="space-y-3 text-left">
                      <div className="flex flex-wrap justify-center gap-2.5">
                        {attachments.map((att) =>
                          att.previewUrl ? (
                            <div
                              key={att.id}
                              className="relative h-20 w-20 overflow-hidden rounded-2xl border border-black/10 bg-white shadow-sm dark:border-white/15 dark:bg-[#303030]"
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
                                className="absolute right-1 top-1 inline-flex h-5 w-5 items-center justify-center rounded-full bg-black/75 text-white"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </div>
                          ) : (
                            <div
                              key={att.id}
                              className="flex max-w-[240px] items-center gap-1 rounded-2xl border border-black/10 bg-white py-1.5 pl-2 pr-1.5 transition-colors hover:border-black/25 dark:border-white/10 dark:bg-[#303030] dark:hover:border-white/25"
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  const fileOnly = attachments.filter((a) => !a.previewUrl);
                                  const fIdx = Math.max(0, fileOnly.findIndex((x) => x.id === att.id));
                                  setViewerState({
                                    items: fileOnly.map((a) => attachmentToViewerItem(a)),
                                    index: fIdx,
                                  });
                                }}
                                className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left"
                                aria-label={`Lire ${att.name}`}
                                title="Cliquer pour ouvrir et lire"
                              >
                                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-black/6 text-[#0D0D0D] dark:bg-white/10 dark:text-[#ECECEC]">
                                  <BookOpen className="h-4 w-4" />
                                </div>
                                <div className="min-w-0 flex-1">
                                  <p className="truncate text-xs font-medium text-[#0D0D0D] dark:text-white">
                                    {att.name}
                                  </p>
                                  {att.summary && (
                                    <p className="truncate text-[10.5px] text-[#8E8E8E]">{att.summary}</p>
                                  )}
                                </div>
                              </button>
                              <button
                                type="button"
                                onClick={() => setAttachments((p) => p.filter((x) => x.id !== att.id))}
                                aria-label={`Retirer ${att.name}`}
                                className="rounded-lg p-1 text-[#8E8E8E] hover:bg-black/5 hover:text-[#0D0D0D] dark:hover:bg-white/10 dark:hover:text-white"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          )
                        )}
                      </div>
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <span className="text-xs text-[#8E8E8E]">
                          {attachments.length} élément(s) prêt(s) pour une résolution complète
                        </span>
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="rounded-full border border-black/10 bg-white px-3 py-1 text-xs font-medium text-[#0D0D0D] hover:bg-black/5 dark:border-white/15 dark:bg-[#303030] dark:text-white"
                        >
                          + Ajouter
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-black/6 text-[#0D0D0D] dark:bg-white/10 dark:text-[#ECECEC]">
                        {uploading ? (
                          <Loader2 className="h-6 w-6 animate-spin" />
                        ) : (
                          <Camera className="h-6 w-6" />
                        )}
                      </div>
                      <p className="text-[15px] font-medium text-[#0D0D0D] dark:text-[#ECECEC]">
                        Scannez ou importez votre exercice
                      </p>
                      <p className="mt-1 text-[13px] text-[#8E8E8E]">
                        Glissez une photo, un PDF ou prenez un cliché de votre devoir
                      </p>
                      <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => cameraInputRef.current?.click()}
                          className="inline-flex items-center gap-2 rounded-full bg-[#0D0D0D] px-4 py-2 text-[13px] font-medium text-white transition-opacity hover:opacity-90 dark:bg-white dark:text-[#0D0D0D]"
                        >
                          <Camera className="h-4 w-4" />
                          Prendre une photo
                        </button>
                        <button
                          type="button"
                          onClick={() => pdfInputRef.current?.click()}
                          className="inline-flex items-center gap-2 rounded-full border border-black/15 px-4 py-2 text-[13px] font-medium text-[#0D0D0D] transition-colors hover:bg-black/5 dark:border-white/15 dark:text-[#ECECEC] dark:hover:bg-[#303030]"
                        >
                          <FileText className="h-4 w-4" />
                          Importer PDF
                        </button>
                      </div>
                    </>
                  )}
                </div>

                {/* Text Problem Input */}
                <div className="rounded-3xl border border-black/10 bg-[#F4F4F4] p-3 dark:border-white/10 dark:bg-[#303030]">
                  <textarea
                    ref={promptRef}
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        runSolve();
                      }
                    }}
                    rows={3}
                    placeholder={`Écrivez votre énoncé de ${subject} (${level})…`}
                    className="w-full resize-none bg-transparent px-2 py-1 text-[16px] leading-[1.5] text-[#0D0D0D] placeholder:text-[#8E8E8E] focus:outline-none dark:text-[#ECECEC] dark:placeholder:text-[#9B9B9B]"
                  />
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <ComposerPlusMenu
                        disabled={uploading}
                        onTriggerCamera={() => cameraInputRef.current?.click()}
                        onTriggerPhotos={() => photoInputRef.current?.click()}
                        onTriggerFiles={() => fileInputRef.current?.click()}
                        webSearch={webSearch}
                        onToggleWebSearch={() => setWebSearch((v) => !v)}
                        deepAnalysis={deepAnalysis}
                        onToggleDeepAnalysis={() => setDeepAnalysis((v) => !v)}
                        activeMode="fusion"
                        onChangeMode={onChangeMode}
                      />
                      {deepAnalysis && (
                        <button
                          type="button"
                          onClick={() => setDeepAnalysis(false)}
                          className="inline-flex h-8 items-center gap-1.5 rounded-full bg-black/8 px-3 text-[12.5px] font-medium text-[#0D0D0D] hover:bg-black/12 dark:bg-white/12 dark:text-[#ECECEC] dark:hover:bg-white/18 whitespace-nowrap"
                        >
                          <Telescope className="h-3.5 w-3.5" />
                          <span>Analyse approfondie</span>
                          <X className="h-3.5 w-3.5 opacity-80" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setWebSearch((v) => !v)}
                        className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[12.5px] font-medium transition-colors whitespace-nowrap ${
                          webSearch
                            ? 'bg-black/8 text-[#0D0D0D] dark:bg-white/14 dark:text-[#ECECEC]'
                            : 'text-[#5D5D5D] hover:bg-black/6 hover:text-[#0D0D0D] dark:text-[#B4B4B4] dark:hover:bg-white/10 dark:hover:text-white'
                        }`}
                      >
                        <Globe className="h-3.5 w-3.5" />
                        <span>Rechercher</span>
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => runSolve()}
                      disabled={solving || uploading || (!prompt.trim() && attachments.length === 0)}
                      className="inline-flex shrink-0 items-center gap-2 rounded-full bg-[#0D0D0D] px-5 py-2 text-[13.5px] font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-[#ECECEC] dark:text-[#212121]"
                    >
                      <Sparkles className="h-4 w-4" />
                      Résoudre
                    </button>
                  </div>
                </div>

                {solveError && <p className="text-sm text-red-500">{solveError}</p>}

                {/* Quick Example Chips */}
                <div className="flex flex-wrap gap-2">
                  {QUICK_PROBLEMS.map((ex) => (
                    <button
                      key={ex.label}
                      type="button"
                      onClick={() => runSolve(ex.prompt)}
                      className="rounded-full border border-black/10 px-3.5 py-1.5 text-[12.5px] text-[#5D5D5D] transition-colors hover:bg-black/5 dark:border-white/10 dark:text-[#B4B4B4] dark:hover:bg-[#303030] dark:hover:text-white"
                    >
                      {ex.label}
                    </button>
                  ))}
                </div>
              </>
            ) : (
              /* Structured ASTRA.2.0 Solution Card + Follow-up Thread */
              <div className="space-y-4">
                <div className="rounded-2xl border border-black/10 bg-[#F9F9F9] p-4 dark:border-white/10 dark:bg-[#262626]">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      {solvedAttachments.length > 0 && (() => {
                        const solvedImages = solvedAttachments.filter((a) => a.kind === 'image' && a.previewUrl);
                        const solvedFiles = solvedAttachments.filter((a) => !(a.kind === 'image' && a.previewUrl));
                        return (
                          <div className="flex shrink-0 flex-col gap-1.5">
                            {solvedImages.length > 0 && (
                              <div className={`flex flex-wrap gap-1.5 ${solvedImages.length > 4 ? 'max-w-[168px]' : 'max-w-[152px]'}`}>
                                {solvedImages.map((att, i) => (
                                  <button
                                    key={att.id || i}
                                    type="button"
                                    onClick={() =>
                                      setViewerState({
                                        items: solvedImages.map((a) => attachmentToViewerItem(a)),
                                        index: i,
                                      })
                                    }
                                    className={`${solvedImages.length > 4 ? 'h-12 w-12' : 'h-14 w-14'} cursor-zoom-in overflow-hidden rounded-xl border border-black/10 transition-transform hover:scale-[1.03] dark:border-white/10`}
                                    aria-label={`Ouvrir en plein écran et zoomer ${att.name}`}
                                    title="Cliquer pour ouvrir en plein écran et zoomer"
                                  >
                                    <img
                                      src={att.previewUrl}
                                      alt={att.name}
                                      className="h-full w-full object-cover"
                                    />
                                  </button>
                                ))}
                              </div>
                            )}
                            {solvedFiles.length > 0 && (
                              <div className="flex flex-wrap gap-1.5">
                                {solvedFiles.map((att, i) => (
                                  <button
                                    key={att.id || i}
                                    type="button"
                                    onClick={() =>
                                      setViewerState({
                                        items: solvedFiles.map((a) => attachmentToViewerItem(a)),
                                        index: i,
                                      })
                                    }
                                    className="inline-flex max-w-[150px] cursor-pointer items-center gap-1.5 rounded-xl border border-black/10 bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#0D0D0D] hover:border-black/25 dark:border-white/10 dark:bg-[#303030] dark:text-[#ECECEC] dark:hover:border-white/25"
                                    aria-label={`Lire ${att.name}`}
                                    title="Cliquer pour ouvrir et lire"
                                  >
                                    <FileText className="h-3.5 w-3.5 shrink-0" />
                                    <span className="truncate">{att.name}</span>
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })()}
                      <div className="min-w-0 flex-1">
                        <p className="text-[11.5px] font-medium uppercase tracking-wide text-[#8E8E8E]">
                          {subject} · {level}
                        </p>
                        {editingTarget?.kind === 'main' ? (
                          <div className="mt-2 rounded-2xl border border-black/10 bg-white p-2.5 dark:border-white/10 dark:bg-[#2A2A2A]">
                            <textarea
                              value={editDraft}
                              onChange={(e) => setEditDraft(e.target.value)}
                              rows={3}
                              className="w-full resize-none bg-transparent text-[14.5px] text-[#0D0D0D] focus:outline-none dark:text-[#ECECEC]"
                            />
                            <div className="mt-2 flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingTarget(null)}
                                className="rounded-full px-3 py-1 text-xs text-[#5D5D5D] hover:bg-black/5 dark:text-[#B4B4B4] dark:hover:bg-white/10"
                              >
                                Annuler
                              </button>
                              <button
                                type="button"
                                disabled={solving || !editDraft.trim()}
                                onClick={() => {
                                  const nextText = editDraft.trim();
                                  if (!nextText) return;
                                  setEditingTarget(null);
                                  void runSolve(nextText, false);
                                }}
                                className="rounded-full bg-[#0D0D0D] px-3.5 py-1 text-xs font-medium text-white disabled:opacity-40 dark:bg-[#ECECEC] dark:text-[#212121]"
                              >
                                Résoudre
                              </button>
                            </div>
                          </div>
                        ) : (
                          <p
                            ref={mainPromptElRef}
                            className="select-text mt-1 whitespace-pre-wrap break-words text-[15px] font-medium text-[#0D0D0D] dark:text-[#ECECEC]"
                          >
                            <MathText text={solvedPrompt} />
                          </p>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={resetSolver}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-black/10 px-3 py-1.5 text-xs font-medium text-[#5D5D5D] hover:bg-black/5 dark:border-white/15 dark:text-[#B4B4B4] dark:hover:bg-[#303030]"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">Nouvel exercice</span>
                    </button>
                  </div>
                  {editingTarget?.kind !== 'main' && solvedPrompt && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-1 border-t border-black/8 pt-2 text-[11.5px] text-[#8E8E8E] dark:border-white/10">
                      <button
                        type="button"
                        onClick={() => handleCopyPrompt('astra_main', solvedPrompt)}
                        className="inline-flex items-center gap-1 rounded-lg px-2 py-1 hover:bg-black/5 hover:text-[#0D0D0D] dark:hover:bg-white/10 dark:hover:text-white"
                      >
                        {copiedKey === 'astra_main' ? <Check className="h-3.5 w-3.5 text-[#0D0D0D] dark:text-[#ECECEC]" /> : <Copy className="h-3.5 w-3.5" />}
                        <span>{copiedKey === 'astra_main' ? 'Copié' : 'Copier'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingTarget({ kind: 'main' });
                          setEditDraft(solvedPrompt);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg px-2 py-1 hover:bg-black/5 hover:text-[#0D0D0D] dark:hover:bg-white/10 dark:hover:text-white"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        <span>Modifier</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => selectElementText(mainPromptElRef.current)}
                        className="inline-flex items-center gap-1 rounded-lg px-2 py-1 hover:bg-black/5 hover:text-[#0D0D0D] dark:hover:bg-white/10 dark:hover:text-white"
                      >
                        <TextSelect className="h-3.5 w-3.5" />
                        <span>Sélectionner</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSharePrompt('astra_main', solvedPrompt)}
                        className="inline-flex items-center gap-1 rounded-lg px-2 py-1 hover:bg-black/5 hover:text-[#0D0D0D] dark:hover:bg-white/10 dark:hover:text-white"
                      >
                        {sharedKey === 'astra_main' ? <Check className="h-3.5 w-3.5 text-[#0D0D0D] dark:text-[#ECECEC]" /> : <Share2 className="h-3.5 w-3.5" />}
                        <span>{sharedKey === 'astra_main' ? 'Partagé' : 'Partager'}</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Primary Step-by-Step Solution */}
                <div className="min-w-0 overflow-hidden rounded-3xl border border-black/10 bg-white p-5 dark:border-white/10 dark:bg-[#2A2A2A]">
                  {solution ? (
                    <div className="min-w-0 text-[#0D0D0D] dark:text-[#ECECEC]">
                      {messages[1]?.imageDataUrl && (
                        <GeneratedImageCard
                          imageDataUrl={messages[1].imageDataUrl}
                          alt={solvedPrompt || 'Image générée par TDBG ASTRA.2.0'}
                          fileBaseName={`tdbg-astra-${messages[1].id}`}
                          label="TDBG ASTRA.2.0 · HD PNG"
                          onRegenerate={() => void runSolve(solvedPrompt, false, undefined, undefined, true)}
                          onEditSubmit={async (editPrompt, currentUrl) => {
                            try {
                              const ref = await imageUrlToPngBase64(currentUrl);
                              void runSolve(editPrompt, true, messages, ref, true);
                            } catch {
                              void runSolve(editPrompt, true, messages, undefined, true);
                            }
                          }}
                          disabled={solving}
                        />
                      )}
                      {(!messages[1]?.imageDataUrl ||
                        messages[1]?.isError ||
                        (solution.trim().length > 0 &&
                          !/^(?:TDBG OMNI|Image générée|Illustration)/i.test(solution.trim()))) && (
                        <MarkdownRenderer content={solution} />
                      )}
                      {solving && <span className="gpt-cursor" aria-hidden="true" />}
                      {!solving && messages[1]?.createdAt && (
                        <div className="mt-3 flex items-center justify-between gap-2 border-t border-black/8 pt-2 text-[11.5px] tabular-nums text-[#8E8E8E] dark:border-white/10">
                          <time dateTime={new Date(messages[1].createdAt).toISOString()}>
                            {formatResponseDateTime(messages[1].createdAt, profile.language)}
                          </time>
                          <div className="flex items-center gap-0.5">
                            <button
                              type="button"
                              onClick={() => handleSpeakAnswer('astra_main_ans', solution)}
                              title={speakingKey === 'astra_main_ans' ? 'Arrêter la lecture' : 'Écouter toute la réponse'}
                              aria-label={speakingKey === 'astra_main_ans' ? 'Arrêter la lecture' : 'Écouter toute la réponse'}
                              className={`rounded-lg p-1 hover:bg-black/5 hover:text-[#0D0D0D] dark:hover:bg-white/10 dark:hover:text-white ${
                                speakingKey === 'astra_main_ans' ? 'text-[#0D0D0D] dark:text-[#ECECEC]' : ''
                              }`}
                            >
                              {speakingKey === 'astra_main_ans' ? (
                                <VolumeX className="h-3.5 w-3.5" />
                              ) : (
                                <Volume2 className="h-3.5 w-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleCopyPrompt('astra_main_ans', solution)}
                              title="Copier"
                              className="rounded-lg p-1 hover:bg-black/5 hover:text-[#0D0D0D] dark:hover:bg-white/10 dark:hover:text-white"
                            >
                              {copiedKey === 'astra_main_ans' ? <Check className="h-3.5 w-3.5 text-[#0D0D0D] dark:text-[#ECECEC]" /> : <Copy className="h-3.5 w-3.5" />}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="py-2">
                      <TdbgImageSkeleton label="TDBG alpha prépare votre réponse illustrée…" />
                    </div>
                  )}
                </div>

                {/* Follow-up Q&A */}
                {(messages.slice(2).length > 0 || followUpStream !== null) && (
                  <div className="space-y-3">
                    {messages.slice(2).map((m, relIdx) => {
                      const fullIdx = relIdx + 2;
                      const isEditingThis =
                        editingTarget?.kind === 'followup' && editingTarget.index === fullIdx;
                      return m.role === 'user' ? (
                        <div key={m.id} className="group ml-auto max-w-[82%]">
                          {isEditingThis ? (
                            <div className="min-w-[260px] rounded-2xl border border-black/10 bg-[#F4F4F4] p-3 dark:border-white/10 dark:bg-[#303030]">
                              <textarea
                                value={editDraft}
                                onChange={(e) => setEditDraft(e.target.value)}
                                rows={3}
                                className="w-full resize-none bg-transparent text-[14.5px] text-[#0D0D0D] focus:outline-none dark:text-[#ECECEC]"
                              />
                              <div className="mt-2 flex justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => setEditingTarget(null)}
                                  className="rounded-full px-3 py-1 text-xs hover:bg-black/5 dark:hover:bg-white/10"
                                >
                                  Annuler
                                </button>
                                <button
                                  type="button"
                                  disabled={solving || !editDraft.trim()}
                                  onClick={() => {
                                    const nextText = editDraft.trim();
                                    if (!nextText) return;
                                    setEditingTarget(null);
                                    void runSolve(nextText, true, messages.slice(0, fullIdx));
                                  }}
                                  className="rounded-full bg-[#0D0D0D] px-3.5 py-1 text-xs font-medium text-white disabled:opacity-40 dark:bg-[#ECECEC] dark:text-[#212121]"
                                >
                                  Envoyer
                                </button>
                              </div>
                            </div>
                          ) : (
                            <>
                              <div className="rounded-2xl bg-[#F4F4F4] p-4 text-[14.5px] text-[#0D0D0D] dark:bg-[#303030] dark:text-[#ECECEC]">
                                {m.attachments && m.attachments.length > 0 && (() => {
                                  const msgImages = m.attachments.filter((a) => a.previewUrl);
                                  const msgFiles = m.attachments.filter((a) => !a.previewUrl);
                                  return (
                                    <div className="mb-2.5 flex flex-wrap gap-2">
                                      {msgImages.map((att, imgIdx) => (
                                        <button
                                          key={att.id}
                                          type="button"
                                          onClick={() =>
                                            setViewerState({
                                              items: msgImages.map((a) => attachmentToViewerItem(a)),
                                              index: imgIdx,
                                            })
                                          }
                                          className="h-16 w-16 cursor-zoom-in overflow-hidden rounded-xl border border-black/10 transition-transform hover:scale-[1.03] dark:border-white/10"
                                          aria-label={`Ouvrir en plein écran et zoomer ${att.name}`}
                                          title="Cliquer pour ouvrir en plein écran et zoomer"
                                        >
                                          <img
                                            src={att.previewUrl}
                                            alt={att.name}
                                            className="h-full w-full object-cover"
                                          />
                                        </button>
                                      ))}
                                      {msgFiles.map((att, fileIdx) => (
                                        <button
                                          key={att.id}
                                          type="button"
                                          onClick={() =>
                                            setViewerState({
                                              items: msgFiles.map((a) => attachmentToViewerItem(a)),
                                              index: fileIdx,
                                            })
                                          }
                                          className="inline-flex max-w-[200px] cursor-pointer items-center gap-1.5 rounded-lg border border-black/10 bg-white/80 px-2.5 py-1 text-[12px] text-[#333] hover:border-black/25 hover:bg-white dark:border-white/10 dark:bg-[#222] dark:text-[#DDD] dark:hover:border-white/25 dark:hover:bg-[#2C2C2C]"
                                          aria-label={`Lire ${att.name}`}
                                          title="Cliquer pour ouvrir et lire"
                                        >
                                          <FileText className="h-3.5 w-3.5 shrink-0 text-[#0D0D0D] dark:text-[#ECECEC]" />
                                          <span className="truncate">{att.name}</span>
                                        </button>
                                      ))}
                                    </div>
                                  );
                                })()}
                                <p
                                  ref={(el) => {
                                    followUpTextRefs.current[m.id] = el;
                                  }}
                                  className="select-text whitespace-pre-wrap break-words"
                                >
                                  <MathText text={m.content} />
                                </p>
                              </div>
                              <div className="mt-1 flex flex-wrap items-center justify-end gap-0.5 text-[11.5px] text-[#8E8E8E] opacity-100 transition-opacity md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100">
                                <button
                                  type="button"
                                  onClick={() => handleCopyPrompt(m.id, m.content)}
                                  aria-label="Copier"
                                  className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 hover:bg-black/5 hover:text-[#0D0D0D] dark:hover:bg-white/10 dark:hover:text-white"
                                >
                                  {copiedKey === m.id ? <Check className="h-3.5 w-3.5 text-[#0D0D0D] dark:text-[#ECECEC]" /> : <Copy className="h-3.5 w-3.5" />}
                                  <span className="hidden sm:inline">{copiedKey === m.id ? 'Copié' : 'Copier'}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingTarget({ kind: 'followup', index: fullIdx });
                                    setEditDraft(m.content);
                                  }}
                                  aria-label="Modifier"
                                  className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 hover:bg-black/5 hover:text-[#0D0D0D] dark:hover:bg-white/10 dark:hover:text-white"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                  <span className="hidden sm:inline">Modifier</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => selectElementText(followUpTextRefs.current[m.id])}
                                  aria-label="Sélectionner"
                                  className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 hover:bg-black/5 hover:text-[#0D0D0D] dark:hover:bg-white/10 dark:hover:text-white"
                                >
                                  <TextSelect className="h-3.5 w-3.5" />
                                  <span className="hidden sm:inline">Sélectionner</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleSharePrompt(m.id, m.content)}
                                  aria-label="Partager"
                                  className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 hover:bg-black/5 hover:text-[#0D0D0D] dark:hover:bg-white/10 dark:hover:text-white"
                                >
                                  {sharedKey === m.id ? <Check className="h-3.5 w-3.5 text-[#0D0D0D] dark:text-[#ECECEC]" /> : <Share2 className="h-3.5 w-3.5" />}
                                  <span className="hidden sm:inline">{sharedKey === m.id ? 'Partagé' : 'Partager'}</span>
                                </button>
                              </div>
                            </>
                          )}
                        </div>
                      ) : (
                        <div
                          key={m.id}
                          className="min-w-0 overflow-hidden rounded-2xl border border-black/10 bg-white p-4 text-[14.5px] text-[#0D0D0D] dark:border-white/10 dark:bg-[#2A2A2A] dark:text-[#ECECEC]"
                        >
                          {m.imageDataUrl && (
                            <GeneratedImageCard
                              imageDataUrl={m.imageDataUrl}
                              alt={m.content || 'Image générée par TDBG ASTRA.2.0'}
                              fileBaseName={`tdbg-astra-${m.id}`}
                              label="TDBG ASTRA.2.0 · HD PNG"
                              onRegenerate={() => {
                                const prevPrompt = messages[fullIdx - 1]?.content || m.content;
                                void runSolve(prevPrompt, true, messages.slice(0, fullIdx - 1), undefined, true);
                              }}
                              onEditSubmit={async (editPrompt, currentUrl) => {
                                try {
                                  const ref = await imageUrlToPngBase64(currentUrl);
                                  void runSolve(editPrompt, true, messages, ref, true);
                                } catch {
                                  void runSolve(editPrompt, true, messages, undefined, true);
                                }
                              }}
                              disabled={solving}
                            />
                          )}
                          {(!m.imageDataUrl ||
                            m.isError ||
                            (m.content.trim().length > 0 &&
                              !/^(?:TDBG OMNI|Image générée|Illustration)/i.test(m.content.trim()))) && (
                            <MarkdownRenderer content={m.content} />
                          )}
                          <div className="mt-2 flex items-center justify-between gap-2 text-[11.5px] tabular-nums text-[#8E8E8E]">
                            <time dateTime={new Date(m.createdAt).toISOString()}>
                              {formatResponseDateTime(m.createdAt, profile.language)}
                            </time>
                            <div className="flex items-center gap-0.5">
                              <button
                                type="button"
                                onClick={() => handleSpeakAnswer(m.id, m.content)}
                                title={speakingKey === m.id ? 'Arrêter la lecture' : 'Écouter toute la réponse'}
                                aria-label={speakingKey === m.id ? 'Arrêter la lecture' : 'Écouter toute la réponse'}
                                className={`rounded-lg p-1 hover:bg-black/5 hover:text-[#0D0D0D] dark:hover:bg-white/10 dark:hover:text-white ${
                                  speakingKey === m.id ? 'text-[#0D0D0D] dark:text-[#ECECEC]' : ''
                                }`}
                              >
                                {speakingKey === m.id ? (
                                  <VolumeX className="h-3.5 w-3.5" />
                                ) : (
                                  <Volume2 className="h-3.5 w-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleCopyPrompt(m.id, m.content)}
                                title="Copier"
                                className="rounded-lg p-1 hover:bg-black/5 hover:text-[#0D0D0D] dark:hover:bg-white/10 dark:hover:text-white"
                              >
                                {copiedKey === m.id ? <Check className="h-3.5 w-3.5 text-[#0D0D0D] dark:text-[#ECECEC]" /> : <Copy className="h-3.5 w-3.5" />}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleSharePrompt(m.id, m.content)}
                                title="Partager"
                                className="rounded-lg p-1 hover:bg-black/5 hover:text-[#0D0D0D] dark:hover:bg-white/10 dark:hover:text-white"
                              >
                                {sharedKey === m.id ? <Check className="h-3.5 w-3.5 text-[#0D0D0D] dark:text-[#ECECEC]" /> : <Share2 className="h-3.5 w-3.5" />}
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                    {followUpStream !== null && (
                      <div className="rounded-2xl border border-black/10 bg-white p-4 text-[14.5px] text-[#0D0D0D] dark:border-white/10 dark:bg-[#2A2A2A] dark:text-[#ECECEC]">
                        {followUpStream ? (
                          <>
                            <MarkdownRenderer content={followUpStream} />
                            <span className="gpt-cursor" aria-hidden="true" />
                          </>
                        ) : (
                          <div className="flex items-center gap-2 text-sm text-[#8E8E8E]">
                            <Loader2 className="h-4 w-4 animate-spin text-[#5D5D5D] dark:text-[#B4B4B4]" />
                            Rédaction de la réponse…
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {solveError && <p className="text-sm text-red-500">{solveError}</p>}

                {/* Ask Follow-up Question with identical + menu */}
                <div className="space-y-2">
                  {(attachments.length > 0 || deepAnalysis || webSearch) && (
                    <div className="flex flex-wrap items-center gap-1.5 px-1">
                      {attachments.map((att) => (
                        <div
                          key={att.id}
                          className="inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-[#F4F4F4] px-3 py-1 text-xs dark:border-white/10 dark:bg-[#303030]"
                        >
                          <span className="max-w-[160px] truncate">{att.name}</span>
                          <button
                            type="button"
                            onClick={() => setAttachments((p) => p.filter((x) => x.id !== att.id))}
                            className="text-[#8E8E8E] hover:text-[#0D0D0D] dark:hover:text-white"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                      {deepAnalysis && (
                        <button
                          type="button"
                          onClick={() => setDeepAnalysis(false)}
                          className="inline-flex items-center gap-1 rounded-full bg-black/8 px-2.5 py-1 text-xs font-medium text-[#0D0D0D] dark:bg-white/12 dark:text-[#ECECEC]"
                        >
                          <Telescope className="h-3 w-3" />
                          Analyse approfondie
                          <X className="h-3 w-3" />
                        </button>
                      )}
                      {webSearch && (
                        <button
                          type="button"
                          onClick={() => setWebSearch(false)}
                          className="inline-flex items-center gap-1 rounded-full bg-black/8 px-2.5 py-1 text-xs font-medium text-[#0D0D0D] dark:bg-white/12 dark:text-[#ECECEC]"
                        >
                          <Globe className="h-3 w-3" />
                          Recherche web
                          <X className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  )}
                  <div className="flex items-center gap-1.5 rounded-full border border-black/10 bg-[#F4F4F4] py-1.5 pl-2 pr-2 dark:border-white/10 dark:bg-[#303030]">
                    <ComposerPlusMenu
                      buttonSize="sm"
                      disabled={uploading}
                      onTriggerCamera={() => cameraInputRef.current?.click()}
                      onTriggerPhotos={() => photoInputRef.current?.click()}
                      onTriggerFiles={() => fileInputRef.current?.click()}
                      webSearch={webSearch}
                      onToggleWebSearch={() => setWebSearch((v) => !v)}
                      deepAnalysis={deepAnalysis}
                      onToggleDeepAnalysis={() => setDeepAnalysis((v) => !v)}
                      activeMode="fusion"
                      onChangeMode={onChangeMode}
                    />
                    <input
                      type="text"
                      value={followUp}
                      onChange={(e) => setFollowUp(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && (followUp.trim() || attachments.length > 0) && !solving) {
                          runSolve(followUp || 'Analyse intégralement ces pièces jointes.', true);
                        }
                      }}
                      placeholder="Poser une question sur une étape…"
                      className="min-w-0 flex-1 bg-transparent text-[14px] text-[#0D0D0D] placeholder:text-[#8E8E8E] focus:outline-none dark:text-[#ECECEC]"
                    />
                    <button
                      type="button"
                      disabled={solving || uploading || (!followUp.trim() && attachments.length === 0)}
                      onClick={() => runSolve(followUp || 'Analyse intégralement ces pièces jointes.', true)}
                      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#0D0D0D] text-white disabled:opacity-40 dark:bg-[#ECECEC] dark:text-[#212121]"
                      aria-label="Envoyer la question"
                    >
                      <Send className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 2: INTERACTIVE QUIZ */}
        {tab === 'quiz' && (
          <div className="space-y-5">
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                value={quizTopic}
                onChange={(e) => setQuizTopic(e.target.value)}
                placeholder={`Chapitre ou thème en ${subject}…`}
                className="flex-1 rounded-full border border-black/10 bg-[#F4F4F4] px-4 py-2.5 text-[14.5px] text-[#0D0D0D] focus:outline-none dark:border-white/10 dark:bg-[#303030] dark:text-[#ECECEC]"
              />
              <button
                type="button"
                onClick={generateQuiz}
                disabled={quizLoading || !quizTopic.trim()}
                className="inline-flex items-center justify-center gap-2 rounded-full bg-[#0D0D0D] px-5 py-2.5 text-[14px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-40 dark:bg-[#ECECEC] dark:text-[#212121] whitespace-nowrap"
              >
                {quizLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                Générer un quiz
              </button>
            </div>

            {quizError && <p className="text-sm text-red-500">{quizError}</p>}

            {quizData && currentQuestion && !quizComplete && (
              <div className="rounded-3xl border border-black/10 bg-[#F9F9F9] p-5 dark:border-white/10 dark:bg-[#262626]">
                <div className="mb-3 flex items-center justify-between text-xs text-[#8E8E8E]">
                  <span>{quizData.title}</span>
                  <span>
                    Question {quizIndex + 1} / {quizData.questions.length}
                  </span>
                </div>
                <p className="mb-4 text-[16px] font-semibold text-[#0D0D0D] dark:text-[#ECECEC]">
                  <MathText text={currentQuestion.question} />
                </p>
                <div className="space-y-2">
                  {currentQuestion.options.map((opt, idx) => {
                    const picked = quizAnswers[currentQuestion.id];
                    const isAnswered = picked !== undefined;
                    const isCorrect = idx === currentQuestion.correctIndex;
                    const isPicked = idx === picked;
                    return (
                      <button
                        key={idx}
                        type="button"
                        disabled={isAnswered}
                        onClick={() =>
                          setQuizAnswers((prev) => ({ ...prev, [currentQuestion.id]: idx }))
                        }
                        className={`flex w-full items-center justify-between rounded-2xl border px-4 py-3 text-left text-[14px] transition-colors ${
                          !isAnswered
                            ? 'border-black/10 bg-white hover:border-black/30 dark:border-white/10 dark:bg-[#303030] dark:hover:border-white/30'
                            : isCorrect
                            ? 'border-[#2E7D6B]/60 bg-[#2E7D6B]/10 text-[#0D0D0D] dark:border-[#78B8A7]/50 dark:bg-[#78B8A7]/15 dark:text-[#ECECEC]'
                            : isPicked
                            ? 'border-red-500/60 bg-red-500/12 text-red-700 dark:text-red-300'
                            : 'border-black/8 opacity-60 dark:border-white/8'
                        }`}
                      >
                        <span><MathText text={opt} /></span>
                        {isAnswered && isCorrect && <CheckCircle2 className="h-4 w-4 text-[#2E7D6B] dark:text-[#78B8A7]" />}
                        {isAnswered && isPicked && !isCorrect && <XCircle className="h-4 w-4 text-red-500" />}
                      </button>
                    );
                  })}
                </div>

                {quizAnswers[currentQuestion.id] !== undefined && (
                  <div className="mt-4 rounded-2xl bg-white p-4 text-[13.5px] dark:bg-[#303030]">
                    <p className="font-medium text-[#2E7D6B] dark:text-[#78B8A7]">Explication</p>
                    <p className="mt-1 text-[#3D3D3D] dark:text-[#D4D4D4]">
                      <MathText text={currentQuestion.explanation} />
                    </p>
                    {currentQuestion.formulaHint && (
                      <p className="mt-2 text-xs text-[#8E8E8E]">
                        Astuce : <FormulaText formula={currentQuestion.formulaHint} />
                      </p>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        if (quizIndex >= quizData.questions.length - 1) {
                          setQuizShowResult(true);
                        } else {
                          setQuizIndex((i) => i + 1);
                        }
                      }}
                      className="mt-3 inline-flex items-center gap-1 rounded-full bg-[#0D0D0D] px-4 py-1.5 text-xs font-medium text-white dark:bg-white dark:text-[#0D0D0D]"
                    >
                      {quizIndex >= quizData.questions.length - 1
                        ? 'Voir le résultat'
                        : 'Question suivante'}
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
            )}

            {quizData && quizComplete && (
              <div className="rounded-3xl border border-black/10 bg-[#F9F9F9] p-6 text-center dark:border-white/10 dark:bg-[#262626]">
                <p className="text-sm text-[#8E8E8E]">{quizData.title}</p>
                <p className="mt-2 text-3xl font-bold text-[#0D0D0D] dark:text-[#ECECEC]">
                  {quizScore} / {quizData.questions.length}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setQuizAnswers({});
                    setQuizIndex(0);
                    setQuizShowResult(false);
                  }}
                  className="mt-4 rounded-full bg-[#0D0D0D] px-5 py-2 text-sm font-medium text-white dark:bg-white dark:text-[#0D0D0D]"
                >
                  Recommencer
                </button>
              </div>
            )}
          </div>
        )}

        {/* TAB 3: REVISION FLASHCARDS */}
        {tab === 'flashcards' && (
          <div className="space-y-5">
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                value={cardsTopic}
                onChange={(e) => setCardsTopic(e.target.value)}
                placeholder={`Sujet de fiches en ${subject}…`}
                className="flex-1 rounded-full border border-black/10 bg-[#F4F4F4] px-4 py-2.5 text-[14.5px] text-[#0D0D0D] focus:outline-none dark:border-white/10 dark:bg-[#303030] dark:text-[#ECECEC]"
              />
              <button
                type="button"
                onClick={generateFlashcards}
                disabled={cardsLoading || !cardsTopic.trim()}
                className="inline-flex items-center justify-center gap-2 rounded-full bg-[#0D0D0D] px-5 py-2.5 text-[14px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-40 dark:bg-[#ECECEC] dark:text-[#212121] whitespace-nowrap"
              >
                {cardsLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Layers className="h-4 w-4" />}
                Créer des fiches
              </button>
            </div>

            {cardsError && <p className="text-sm text-red-500">{cardsError}</p>}

            {cardsData && cardsData.cards?.length > 0 && (
              <div className="space-y-4">
                <button
                  type="button"
                  onClick={() => setCardFlipped((f) => !f)}
                  className="flex min-h-[220px] w-full flex-col items-center justify-center rounded-3xl border border-black/10 bg-[#F9F9F9] p-8 text-center transition-colors hover:bg-[#F2F2F2] dark:border-white/10 dark:bg-[#262626] dark:hover:bg-[#2E2E2E]"
                >
                  <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-[#8E8E8E]">
                    {cardFlipped ? 'Réponse' : 'Question'} · {cardIndex + 1}/{cardsData.cards.length}
                  </p>
                  <p className="max-w-lg text-[18px] font-medium leading-relaxed text-[#0D0D0D] dark:text-[#ECECEC]">
                    <MathText
                      text={
                        cardFlipped
                          ? cardsData.cards[cardIndex].back
                          : cardsData.cards[cardIndex].front
                      }
                    />
                  </p>
                  {cardFlipped && cardsData.cards[cardIndex].keyFormula && (
                    <p className="mt-3 rounded-xl bg-black/5 px-3 py-1.5 text-sm text-[#0D0D0D] dark:bg-white/8 dark:text-[#ECECEC]">
                      <FormulaText formula={cardsData.cards[cardIndex].keyFormula} />
                    </p>
                  )}
                  <p className="mt-4 text-xs text-[#8E8E8E]">Cliquez pour retourner la fiche</p>
                </button>

                <div className="flex items-center justify-center gap-3">
                  <button
                    type="button"
                    disabled={cardIndex === 0}
                    onClick={() => {
                      setCardFlipped(false);
                      setCardIndex((i) => Math.max(0, i - 1));
                    }}
                    className="rounded-full border border-black/10 px-4 py-1.5 text-sm disabled:opacity-40 dark:border-white/15"
                  >
                    Précédente
                  </button>
                  <button
                    type="button"
                    disabled={cardIndex >= cardsData.cards.length - 1}
                    onClick={() => {
                      setCardFlipped(false);
                      setCardIndex((i) => Math.min(cardsData.cards.length - 1, i + 1));
                    }}
                    className="rounded-full bg-[#0D0D0D] px-4 py-1.5 text-sm font-medium text-white disabled:opacity-40 dark:bg-white dark:text-[#0D0D0D]"
                  >
                    Suivante
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
      {viewerState && (
        <AttachmentViewerModal
          items={viewerState.items}
          initialIndex={viewerState.index}
          onClose={() => setViewerState(null)}
        />
      )}
    </div>
  );
});
