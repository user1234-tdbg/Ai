import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileText,
  Headphones,
  Loader2,
  Printer,
  Redo2,
  Save,
  Sparkles,
  Undo2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { MarkdownRenderer } from './MarkdownRenderer.tsx';
import {
  exportContentToPdf,
  exportMarkdownToDocx,
  exportMarkdownToFile,
} from '../lib/documentExport.ts';
import { speakFullText, stopSpeaking } from '../lib/ttsPlayer.ts';
import type { CitationSource } from '../types/tdbg.ts';

interface CanvasEditorModalProps {
  title: string;
  initialContent: string;
  language: string;
  sources?: CitationSource[];
  onSaveToMessage: (updatedContent: string) => void;
  onClose: () => void;
}

const QUICK_TRANSFORMS = [
  {
    id: 'shorten',
    label: 'Plus court',
    instruction: 'Rends ce texte plus concis et percutant tout en gardant toutes les idées essentielles et les formules LaTeX exactes.',
  },
  {
    id: 'expand',
    label: 'Développer',
    instruction: 'Développe et enrichis ce contenu avec des explications détaillées, des exemples concrets et une structure Markdown claire.',
  },
  {
    id: 'fix',
    label: 'Corriger',
    instruction: 'Corrige l’orthographe, la grammaire, le style et la clarté sans modifier le sens ni les formules mathématiques.',
  },
  {
    id: 'study',
    label: 'Fiche révision',
    instruction: 'Transforme ce contenu en fiche de révision structurée (Essentiel, Formules clés, À retenir, 3 questions rapides d’auto-évaluation).',
  },
];

const AUDIO_SPEEDS = [0.85, 1, 1.25, 1.5];

export function CanvasEditorModal({
  title,
  initialContent,
  language,
  sources,
  onSaveToMessage,
  onClose,
}: CanvasEditorModalProps) {
  const [docTitle, setDocTitle] = useState(title || 'Document TDBG AI');
  const [content, setContent] = useState(initialContent);
  const [history, setHistory] = useState<string[]>([initialContent]);
  const [histIdx, setHistIdx] = useState(0);
  const [mobileTab, setMobileTab] = useState<'preview' | 'edit'>('preview');
  const [copied, setCopied] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [exportingWord, setExportingWord] = useState(false);
  const [transformingId, setTransformingId] = useState<string | null>(null);
  const [transformError, setTransformError] = useState<string | null>(null);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [speechRate, setSpeechRate] = useState(1);
  const previewRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    return () => stopSpeaking();
  }, []);

  const pushChange = (next: string) => {
    setContent(next);
    setHistory((prev) => [...prev.slice(0, histIdx + 1), next].slice(-30));
    setHistIdx((prev) => Math.min(prev + 1, 29));
  };

  const handleUndo = () => {
    if (histIdx <= 0) return;
    const nextIdx = histIdx - 1;
    setHistIdx(nextIdx);
    setContent(history[nextIdx]);
  };

  const handleRedo = () => {
    if (histIdx >= history.length - 1) return;
    const nextIdx = histIdx + 1;
    setHistIdx(nextIdx);
    setContent(history[nextIdx]);
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleSave = () => {
    onSaveToMessage(content);
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 1800);
  };

  const handleExportWord = async () => {
    setExportingWord(true);
    try {
      await exportMarkdownToDocx(docTitle, content);
    } finally {
      setExportingWord(false);
    }
  };

  const handleExportPdf = () => {
    exportContentToPdf(docTitle, content, previewRef.current);
  };

  const handleToggleAudio = (rateOverride?: number) => {
    const rate = rateOverride ?? speechRate;
    if (isSpeaking && rateOverride === undefined) {
      stopSpeaking();
      setIsSpeaking(false);
      return;
    }
    setIsSpeaking(true);
    speakFullText(content, language, {
      rate,
      onEnd: () => setIsSpeaking(false),
      onError: () => setIsSpeaking(false),
    });
  };

  const handleTransform = async (id: string, instruction: string) => {
    setTransformingId(id);
    setTransformError(null);
    try {
      const resp = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          modelId: 'auto',
          thinkingLevel: 'minimal',
          style: 'detailed',
          useWebSearch: false,
          autoWebSearch: false,
          language,
          messages: [
            {
              role: 'user',
              content: `${instruction}\n\nRenvoie uniquement le document final mis à jour en Markdown propre (sans commentaire d’introduction).\n\n---\n\n${content}`,
            },
          ],
        }),
      });
      if (!resp.ok || !resp.body) {
        const errData = await resp.json().catch(() => ({}));
        throw new Error(errData.error || `Erreur (${resp.status})`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let assembled = '';
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split('\n\n');
        buffer = events.pop() || '';
        for (const chunk of events) {
          const line = chunk.split('\n').find((l) => l.startsWith('data:'));
          if (!line) continue;
          try {
            const payload = JSON.parse(line.slice(5).trim());
            if (typeof payload.text === 'string') {
              assembled += payload.text;
              setContent(assembled);
            }
          } catch {
            // Skip malformed SSE line
          }
        }
      }
      if (assembled.trim()) {
        pushChange(assembled.trim());
      }
    } catch (err) {
      setTransformError(err instanceof Error ? err.message : 'Transformation impossible.');
    } finally {
      setTransformingId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-white text-[#0D0D0D] dark:bg-[#1E1E1E] dark:text-[#ECECEC]">
      {/* Top Toolbar */}
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-black/10 px-3 py-2.5 dark:border-white/10 sm:px-4">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <button
            type="button"
            onClick={() => {
              stopSpeaking();
              onClose();
            }}
            aria-label="Fermer Canvas"
            className="rounded-lg p-1.5 text-[#5D5D5D] hover:bg-black/5 dark:text-[#B4B4B4] dark:hover:bg-white/10"
          >
            <X className="h-5 w-5" />
          </button>
          <input
            type="text"
            value={docTitle}
            onChange={(e) => setDocTitle(e.target.value)}
            aria-label="Titre du document"
            className="min-w-0 flex-1 truncate rounded-lg bg-transparent px-2 py-1 text-[14.5px] font-semibold focus:bg-black/4 focus:outline-none dark:focus:bg-white/6"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={handleUndo}
            disabled={histIdx <= 0}
            title="Annuler"
            className="rounded-lg p-1.5 text-[#5D5D5D] hover:bg-black/5 disabled:opacity-35 dark:text-[#B4B4B4] dark:hover:bg-white/10"
          >
            <Undo2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={histIdx >= history.length - 1}
            title="Rétablir"
            className="rounded-lg p-1.5 text-[#5D5D5D] hover:bg-black/5 disabled:opacity-35 dark:text-[#B4B4B4] dark:hover:bg-white/10"
          >
            <Redo2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 rounded-lg border border-black/10 px-2.5 py-1.5 text-xs font-medium hover:bg-black/5 dark:border-white/12 dark:hover:bg-white/10"
          >
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">{copied ? 'Copié' : 'Copier'}</span>
          </button>
          <button
            type="button"
            onClick={handleExportPdf}
            title="Exporter en PDF propre (A4)"
            className="inline-flex items-center gap-1 rounded-lg border border-black/10 px-2.5 py-1.5 text-xs font-medium hover:bg-black/5 dark:border-white/12 dark:hover:bg-white/10"
          >
            <Printer className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">PDF</span>
          </button>
          <button
            type="button"
            onClick={() => void handleExportWord()}
            disabled={exportingWord}
            title="Télécharger en Word (.docx)"
            className="inline-flex items-center gap-1 rounded-lg border border-black/10 px-2.5 py-1.5 text-xs font-medium hover:bg-black/5 disabled:opacity-50 dark:border-white/12 dark:hover:bg-white/10"
          >
            {exportingWord ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">Word</span>
          </button>
          <button
            type="button"
            onClick={() => exportMarkdownToFile(docTitle, content)}
            title="Télécharger Markdown (.md)"
            className="hidden sm:inline-flex items-center gap-1 rounded-lg border border-black/10 px-2.5 py-1.5 text-xs font-medium hover:bg-black/5 dark:border-white/12 dark:hover:bg-white/10"
          >
            <Download className="h-3.5 w-3.5" />
            <span>.md</span>
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="inline-flex items-center gap-1 rounded-lg bg-[var(--tdbg-accent)] px-3 py-1.5 text-xs font-medium text-[var(--tdbg-accent-fg)] hover:opacity-90"
          >
            {savedNotice ? <Check className="h-3.5 w-3.5" /> : <Save className="h-3.5 w-3.5" />}
            <span>{savedNotice ? 'Enregistré' : 'Enregistrer'}</span>
          </button>
        </div>
      </header>

      {/* Quick AI Transform + Audio Study Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/8 bg-[#F8F8F8] px-3 py-2 dark:border-white/8 dark:bg-[#171717] sm:px-4">
        <div className="flex flex-wrap items-center gap-1.5">
          <Sparkles className="h-3.5 w-3.5 text-[var(--tdbg-accent)]" />
          {QUICK_TRANSFORMS.map((tr) => (
            <button
              key={tr.id}
              type="button"
              disabled={Boolean(transformingId)}
              onClick={() => void handleTransform(tr.id, tr.instruction)}
              className="inline-flex items-center gap-1 rounded-full border border-black/10 bg-white px-2.5 py-1 text-[11.5px] font-medium hover:border-[var(--tdbg-accent)] hover:text-[var(--tdbg-accent-link)] disabled:opacity-50 dark:border-white/12 dark:bg-[#242424]"
            >
              {transformingId === tr.id && <Loader2 className="h-3 w-3 animate-spin" />}
              {tr.label}
            </button>
          ))}
        </div>

        {/* Audio / Podcast Revision Control */}
        <div className="flex items-center gap-1.5 rounded-full border border-black/10 bg-white px-2 py-1 dark:border-white/12 dark:bg-[#242424]">
          <Headphones className="h-3.5 w-3.5 text-[var(--tdbg-accent)]" />
          <button
            type="button"
            onClick={() => handleToggleAudio()}
            className="inline-flex items-center gap-1 text-[11.5px] font-medium"
          >
            {isSpeaking ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
            <span>{isSpeaking ? 'Arrêter' : 'Écouter'}</span>
          </button>
          <div className="mx-1 h-3.5 w-px bg-black/10 dark:bg-white/15" />
          {AUDIO_SPEEDS.map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => {
                setSpeechRate(r);
                if (isSpeaking) handleToggleAudio(r);
              }}
              className={`rounded px-1.5 py-0.5 text-[10.5px] font-medium ${
                speechRate === r
                  ? 'bg-[var(--tdbg-accent-soft)] text-[var(--tdbg-accent-link)]'
                  : 'text-[#8E8E8E] hover:text-[#0D0D0D] dark:hover:text-white'
              }`}
            >
              {r}×
            </button>
          ))}
        </div>
      </div>

      {transformError && (
        <div className="border-b border-red-500/20 bg-red-500/10 px-4 py-1.5 text-xs text-red-600 dark:text-red-300">
          {transformError}
        </div>
      )}

      {/* Mobile Tab Switcher */}
      <div className="flex border-b border-black/8 px-3 pt-2 dark:border-white/8 lg:hidden">
        <button
          type="button"
          onClick={() => setMobileTab('preview')}
          className={`flex-1 border-b-2 pb-2 text-xs font-semibold ${
            mobileTab === 'preview'
              ? 'border-[var(--tdbg-accent)] text-[var(--tdbg-accent-link)]'
              : 'border-transparent text-[#8E8E8E]'
          }`}
        >
          Aperçu
        </button>
        <button
          type="button"
          onClick={() => setMobileTab('edit')}
          className={`flex-1 border-b-2 pb-2 text-xs font-semibold ${
            mobileTab === 'edit'
              ? 'border-[var(--tdbg-accent)] text-[var(--tdbg-accent-link)]'
              : 'border-transparent text-[#8E8E8E]'
          }`}
        >
          Éditer
        </button>
      </div>

      {/* Side-by-side Split Workspace */}
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-2">
        <div
          className={`flex min-h-0 flex-col border-r border-black/8 dark:border-white/10 ${
            mobileTab === 'edit' ? 'flex' : 'hidden lg:flex'
          }`}
        >
          <textarea
            value={content}
            onChange={(e) => pushChange(e.target.value)}
            spellCheck
            placeholder="Modifiez le texte, le code ou les formules LaTeX ici..."
            className="min-h-0 w-full flex-1 resize-none bg-transparent p-4 font-mono text-[13.5px] leading-relaxed focus:outline-none sm:p-5"
          />
        </div>
        <div
          ref={previewRef}
          className={`tdbg-scroll-pane min-h-0 overflow-y-auto p-4 sm:p-6 ${
            mobileTab === 'preview' ? 'block' : 'hidden lg:block'
          }`}
        >
          <div className="mx-auto w-full min-w-0 max-w-[720px]">
            <MarkdownRenderer content={content} sources={sources} />
          </div>
        </div>
      </div>
    </div>
  );
}
