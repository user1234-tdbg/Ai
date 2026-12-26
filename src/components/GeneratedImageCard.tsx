import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ImageDown,
  Maximize2,
  Pencil,
  RotateCcw,
  Send,
  Share2,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  X,
} from 'lucide-react';
import {
  copyImageToClipboard,
  downloadImageAsPng,
  saveImageToGallery,
  shareImageFile,
} from '../lib/imageGallery.ts';
import { TdbgCompanion } from './TdbgCompanion.tsx';

function repairClientSvg(rawSvg: string): string {
  let svg = rawSvg
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/\son\w+\s*=\s*(?:"[^"]*"|'[^']*')/gi, '')
    .replace(/(?:xlink:)?href\s*=\s*["'](?:javascript:|https?:|data:(?!image\/png|image\/jpeg))[^"']*["']/gi, '')
    .replace(/&nbsp;/gi, '&#160;')
    .replace(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g, '&amp;');

  const openTagMatch = svg.match(/<svg\b[^>]*>/i);
  if (openTagMatch) {
    let openTag = openTagMatch[0];
    if (!/\bxmlns\s*=/i.test(openTag)) {
      openTag = openTag.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
    }
    if (!/\bviewBox\s*=/i.test(openTag)) {
      openTag = openTag.replace(/^<svg/i, '<svg viewBox="0 0 960 960"');
    }
    if (!/\bwidth\s*=/i.test(openTag)) {
      openTag = openTag.replace(/^<svg/i, '<svg width="960"');
    }
    if (!/\bheight\s*=/i.test(openTag)) {
      openTag = openTag.replace(/^<svg/i, '<svg height="960"');
    }
    svg = openTag + svg.slice(openTagMatch[0].length);
  }
  return svg.trim();
}

function encodeUtf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function buildRenderableSrc(imageDataUrl: string): string {
  if (!/^data:image\/svg\+xml;(?:charset=utf-8;)?base64,/i.test(imageDataUrl)) {
    return imageDataUrl;
  }
  try {
    const b64 = imageDataUrl.split(',')[1] || '';
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const decoded = new TextDecoder('utf-8').decode(bytes);
    const repaired = repairClientSvg(decoded);
    if (!/<svg\b[\s\S]*<\/svg>/i.test(repaired)) {
      return imageDataUrl;
    }
    return `data:image/svg+xml;base64,${encodeUtf8ToBase64(repaired)}`;
  } catch {
    return imageDataUrl;
  }
}

export const TdbgImageSkeleton = memo(function TdbgImageSkeleton({
  aspectRatio = '1:1',
  label = 'TDBG alpha crée votre image…',
}: {
  aspectRatio?: string;
  label?: string;
}) {
  const ratioClass =
    aspectRatio === '16:9'
      ? 'aspect-video'
      : aspectRatio === '9:16'
      ? 'aspect-[9/16] max-h-[460px]'
      : aspectRatio === '4:3'
      ? 'aspect-[4/3]'
      : aspectRatio === '3:4'
      ? 'aspect-[3/4] max-h-[460px]'
      : 'aspect-square max-h-[400px]';

  return (
    <div
      className={`tdbg-image-skeleton relative flex w-full max-w-[460px] flex-col items-center justify-center overflow-hidden rounded-3xl border border-black/8 px-6 text-center shadow-sm dark:border-white/10 ${ratioClass}`}
      role="status"
      aria-live="polite"
    >
      <div className="pointer-events-none absolute -left-10 -top-10 h-32 w-32 rounded-full bg-emerald-400/25 blur-2xl" />
      <div className="pointer-events-none absolute -bottom-10 -right-10 h-36 w-36 rounded-full bg-sky-400/25 blur-2xl" />
      <TdbgCompanion active size="md" showLabel={false} />
      <div className="mt-2 inline-flex items-center gap-2 rounded-full bg-white/80 px-4 py-1.5 text-[13px] font-medium text-[#0D0D0D] shadow-xs backdrop-blur-md dark:bg-[#171717]/80 dark:text-[#ECECEC]">
        <Sparkles className="h-3.5 w-3.5 text-emerald-500 animate-pulse" />
        <span>{label}</span>
      </div>
    </div>
  );
});

interface GeneratedImageCardProps {
  imageDataUrl: string;
  alt: string;
  fileBaseName: string;
  label?: string;
  feedback?: 'up' | 'down';
  onToggleFeedback?: (kind: 'up' | 'down') => void;
  onRegenerate?: () => void;
  onEditSubmit?: (editPrompt: string, currentImageUrl: string) => void;
  disabled?: boolean;
}

export const GeneratedImageCard = memo(function GeneratedImageCard({
  imageDataUrl,
  alt,
  fileBaseName,
  label = 'TDBG OMNI · TDBG alpha',
  feedback,
  onToggleFeedback,
  onRegenerate,
  onEditSubmit,
  disabled = false,
}: GeneratedImageCardProps) {
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [doneAction, setDoneAction] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editPrompt, setEditPrompt] = useState('');
  const timerRef = useRef<number | null>(null);
  const editInputRef = useRef<HTMLInputElement | null>(null);

  const renderableSrc = useMemo(() => buildRenderableSrc(imageDataUrl), [imageDataUrl]);

  useEffect(() => {
    setImgFailed(false);
  }, [renderableSrc]);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  useEffect(() => {
    if (editing) {
      editInputRef.current?.focus();
    }
  }, [editing]);

  const flashDone = (msg: string) => {
    setErrorText(null);
    setDoneAction(msg);
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setDoneAction(null), 2200);
  };

  const flashError = (msg: string) => {
    setDoneAction(null);
    setErrorText(msg);
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setErrorText(null), 2800);
  };

  const handleDownload = async () => {
    if (busyAction) return;
    setBusyAction('download');
    try {
      await downloadImageAsPng(imageDataUrl, fileBaseName);
      flashDone('downloaded');
    } catch {
      flashError('Téléchargement impossible. Réessayez.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveGallery = async () => {
    if (busyAction) return;
    setBusyAction('gallery');
    try {
      const mode = await saveImageToGallery(imageDataUrl, fileBaseName);
      flashDone(mode === 'shared' ? 'saved' : 'downloaded');
    } catch {
      flashError('Enregistrement impossible. Réessayez.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopy = async () => {
    if (busyAction) return;
    setBusyAction('copy');
    try {
      const ok = await copyImageToClipboard(imageDataUrl);
      if (ok) {
        flashDone('copied');
      } else {
        await downloadImageAsPng(imageDataUrl, fileBaseName);
        flashDone('downloaded');
      }
    } catch {
      flashError('Copie indisponible sur ce navigateur.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleShare = async () => {
    if (busyAction) return;
    setBusyAction('share');
    try {
      const mode = await shareImageFile(imageDataUrl, fileBaseName, alt);
      flashDone(mode === 'shared' ? 'shared' : 'downloaded');
    } catch {
      flashError('Partage impossible. Réessayez.');
    } finally {
      setBusyAction(null);
    }
  };

  const submitEdit = () => {
    const clean = editPrompt.trim();
    if (!clean || !onEditSubmit || disabled) return;
    setEditing(false);
    setEditPrompt('');
    onEditSubmit(clean, imageDataUrl);
  };

  return (
    <>
      <div className="tdbg-image-reveal mb-3 w-full max-w-[540px] overflow-hidden rounded-3xl border border-black/8 bg-[#F8F9FA] shadow-[0_6px_28px_rgba(0,0,0,0.06)] dark:border-white/10 dark:bg-[#1A1A1D] dark:shadow-[0_10px_32px_rgba(0,0,0,0.35)]">
        {/* Clean editorial image showcase */}
        <div className="group relative min-h-[220px]">
          {imgFailed ? (
            <div className="flex min-h-[240px] flex-col items-center justify-center gap-3 p-6 text-center">
              <TdbgCompanion size="sm" showLabel={false} />
              <p className="text-[13.5px] text-[#5D5D5D] dark:text-[#B4B4B4]">
                L’aperçu n’a pas pu s’afficher correctement.
              </p>
              {onRegenerate && (
                <button
                  type="button"
                  onClick={onRegenerate}
                  disabled={disabled}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#0D0D0D] px-4 py-2 text-[12.5px] font-medium text-white hover:opacity-90 disabled:opacity-50 dark:bg-white dark:text-[#0D0D0D]"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Régénérer l’image
                </button>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setLightboxOpen(true)}
              className="block w-full cursor-zoom-in focus:outline-none"
              aria-label="Ouvrir l’image en plein écran"
            >
              <img
                src={renderableSrc}
                alt={alt}
                onError={() => setImgFailed(true)}
                className="block max-h-[540px] min-h-[220px] w-full object-contain"
              />
            </button>
          )}

          {/* Minimalist top-right floating controls */}
          {!imgFailed && (
            <div className="absolute right-3 top-3 flex items-center gap-1.5 opacity-95 sm:opacity-0 sm:transition-opacity sm:group-hover:opacity-100">
              <button
                type="button"
                onClick={handleShare}
                disabled={busyAction !== null}
                title="Partager l’image"
                aria-label="Partager l’image"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md transition-all hover:scale-105 hover:bg-black/75 disabled:opacity-60"
              >
                {doneAction === 'shared' ? (
                  <Check className="h-4 w-4 text-emerald-400" />
                ) : (
                  <Share2 className="h-4 w-4" />
                )}
              </button>
              <button
                type="button"
                onClick={handleDownload}
                disabled={busyAction !== null}
                title="Télécharger PNG HD"
                aria-label="Télécharger PNG HD"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md transition-all hover:scale-105 hover:bg-black/75 disabled:opacity-60"
              >
                {doneAction === 'downloaded' ? (
                  <Check className="h-4 w-4 text-emerald-400" />
                ) : (
                  <Download className="h-4 w-4" />
                )}
              </button>
              <button
                type="button"
                onClick={() => setLightboxOpen(true)}
                title="Agrandir"
                aria-label="Agrandir"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md transition-all hover:scale-105 hover:bg-black/75"
              >
                <Maximize2 className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>

        {/* Sleek bottom action bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 bg-white/80 px-3.5 py-2.5 text-xs text-[#5D5D5D] backdrop-blur-xs dark:bg-[#232327]/90 dark:text-[#B4B4B4]">
          <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[#5D5D5D] dark:text-[#C7C7CC]">
            <Sparkles className="h-3.5 w-3.5 text-emerald-500" />
            {label}
          </span>

          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={handleSaveGallery}
              disabled={busyAction !== null}
              title="Enregistrer dans la galerie"
              className="inline-flex items-center gap-1.5 rounded-full bg-[#0D0D0D] px-3 py-1.5 text-[11.5px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-60 dark:bg-white dark:text-[#0D0D0D]"
            >
              {doneAction === 'saved' ? (
                <>
                  <Check className="h-3.5 w-3.5" />
                  Enregistrée
                </>
              ) : (
                <>
                  <ImageDown className="h-3.5 w-3.5" />
                  {busyAction === 'gallery' ? 'Export…' : 'Galerie'}
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleDownload}
              disabled={busyAction !== null}
              title="Télécharger PNG HD"
              className="inline-flex items-center gap-1 rounded-full border border-black/10 bg-white px-2.5 py-1.5 text-[11.5px] font-medium text-[#0D0D0D] transition-colors hover:bg-black/5 disabled:opacity-60 dark:border-white/15 dark:bg-[#2F2F2F] dark:text-white dark:hover:bg-white/10"
            >
              {doneAction === 'downloaded' ? (
                <Check className="h-3.5 w-3.5 text-[#10A37F]" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              <span className="hidden sm:inline">Télécharger</span>
            </button>

            <button
              type="button"
              onClick={handleCopy}
              disabled={busyAction !== null}
              title="Copier l’image"
              aria-label="Copier l’image"
              className="inline-flex items-center gap-1 rounded-full px-2 py-1.5 transition-colors hover:bg-black/6 hover:text-[#0D0D0D] disabled:opacity-50 dark:hover:bg-white/10 dark:hover:text-white"
            >
              {doneAction === 'copied' ? (
                <Check className="h-3.5 w-3.5 text-[#10A37F]" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
            </button>

            <button
              type="button"
              onClick={handleShare}
              disabled={busyAction !== null}
              title="Partager l’image"
              aria-label="Partager l’image"
              className="inline-flex items-center gap-1 rounded-full px-2 py-1.5 transition-colors hover:bg-black/6 hover:text-[#0D0D0D] disabled:opacity-50 dark:hover:bg-white/10 dark:hover:text-white"
            >
              {doneAction === 'shared' ? (
                <Check className="h-3.5 w-3.5 text-[#10A37F]" />
              ) : (
                <Share2 className="h-3.5 w-3.5" />
              )}
            </button>

            {onEditSubmit && (
              <button
                type="button"
                onClick={() => setEditing((v) => !v)}
                disabled={disabled}
                title="Modifier l’image"
                aria-label="Modifier l’image"
                className="inline-flex items-center gap-1 rounded-full px-2 py-1.5 transition-colors hover:bg-black/6 hover:text-[#0D0D0D] disabled:opacity-50 dark:hover:bg-white/10 dark:hover:text-white"
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
            )}

            {onRegenerate && (
              <button
                type="button"
                onClick={onRegenerate}
                disabled={disabled}
                title="Régénérer"
                aria-label="Régénérer"
                className="inline-flex items-center gap-1 rounded-full px-2 py-1.5 transition-colors hover:bg-black/6 hover:text-[#0D0D0D] disabled:opacity-50 dark:hover:bg-white/10 dark:hover:text-white"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            )}

            {onToggleFeedback && (
              <>
                <button
                  type="button"
                  onClick={() => onToggleFeedback('up')}
                  title="Bonne image"
                  aria-label="Bonne image"
                  className={`rounded-full p-1.5 transition-colors hover:bg-black/6 dark:hover:bg-white/10 ${
                    feedback === 'up' ? 'text-[#10A37F]' : ''
                  }`}
                >
                  <ThumbsUp className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onToggleFeedback('down')}
                  title="À améliorer"
                  aria-label="À améliorer"
                  className={`rounded-full p-1.5 transition-colors hover:bg-black/6 dark:hover:bg-white/10 ${
                    feedback === 'down' ? 'text-red-500' : ''
                  }`}
                >
                  <ThumbsDown className="h-3.5 w-3.5" />
                </button>
              </>
            )}
          </div>
        </div>

        {/* Inline Edit / Remix input */}
        {editing && onEditSubmit && (
          <div className="flex items-center gap-2 border-t border-black/8 bg-white px-3 py-2 dark:border-white/8 dark:bg-[#2A2A2A]">
            <input
              ref={editInputRef}
              type="text"
              value={editPrompt}
              onChange={(e) => setEditPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  submitEdit();
                } else if (e.key === 'Escape') {
                  setEditing(false);
                }
              }}
              placeholder="Décrivez la modification souhaitée…"
              className="min-w-0 flex-1 bg-transparent text-[13px] text-[#0D0D0D] placeholder:text-[#8E8E8E] focus:outline-none dark:text-white"
            />
            <button
              type="button"
              onClick={submitEdit}
              disabled={!editPrompt.trim() || disabled}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#0D0D0D] text-white hover:opacity-90 disabled:opacity-40 dark:bg-white dark:text-[#0D0D0D]"
              aria-label="Appliquer la modification"
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {errorText && (
          <p className="px-3.5 pb-2 pt-1 text-xs text-red-500">{errorText}</p>
        )}
      </div>

      {/* Fullscreen Lightbox */}
      {lightboxOpen && (
        <div
          className="fixed inset-0 z-[80] flex flex-col items-center justify-center bg-black/92 p-4"
          onClick={() => setLightboxOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Aperçu plein écran de l’image"
        >
          <button
            type="button"
            onClick={() => setLightboxOpen(false)}
            aria-label="Fermer l’aperçu"
            className="absolute right-4 top-4 inline-flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
          >
            <X className="h-5 w-5" />
          </button>

          <img
            src={renderableSrc}
            alt={alt}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[78vh] max-w-full rounded-xl object-contain shadow-2xl"
          />

          <div
            className="mt-4 flex flex-wrap items-center justify-center gap-2"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={handleSaveGallery}
              disabled={busyAction !== null}
              className="inline-flex items-center gap-2 rounded-full bg-white px-4 py-2 text-sm font-medium text-[#0D0D0D] hover:opacity-90 disabled:opacity-60"
            >
              {doneAction === 'saved' ? (
                <Check className="h-4 w-4 text-[#10A37F]" />
              ) : (
                <ImageDown className="h-4 w-4" />
              )}
              {doneAction === 'saved' ? 'Enregistrée' : 'Galerie'}
            </button>
            <button
              type="button"
              onClick={handleDownload}
              disabled={busyAction !== null}
              className="inline-flex items-center gap-2 rounded-full bg-white/15 px-4 py-2 text-sm font-medium text-white hover:bg-white/25 disabled:opacity-60"
            >
              <Download className="h-4 w-4" />
              Télécharger
            </button>
            <button
              type="button"
              onClick={handleCopy}
              disabled={busyAction !== null}
              className="inline-flex items-center gap-2 rounded-full bg-white/15 px-4 py-2 text-sm font-medium text-white hover:bg-white/25 disabled:opacity-60"
            >
              {doneAction === 'copied' ? (
                <Check className="h-4 w-4 text-emerald-400" />
              ) : (
                <Copy className="h-4 w-4" />
              )}
              Copier
            </button>
            <button
              type="button"
              onClick={handleShare}
              disabled={busyAction !== null}
              className="inline-flex items-center gap-2 rounded-full bg-white/15 px-4 py-2 text-sm font-medium text-white hover:bg-white/25 disabled:opacity-60"
            >
              <Share2 className="h-4 w-4" />
              Partager
            </button>
          </div>
        </div>
      )}
    </>
  );
});
