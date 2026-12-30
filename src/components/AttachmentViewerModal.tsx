import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type TouchEvent as ReactTouchEvent,
} from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Presentation,
  RotateCcw,
  RotateCw,
  Search,
  Share2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  downloadAttachmentFile,
  getAttachmentUrl,
  getBestImageSrc,
  shareAttachmentFile,
} from '../lib/attachmentCache.ts';
import { isLowMemoryOrMobileDevice } from '../lib/files.ts';
import type { Attachment } from '../types/tdbg.ts';

export interface ViewerItem {
  id: string;
  name: string;
  mimeType: string;
  size?: number;
  kind: Attachment['kind'];
  src?: string;
  previewUrl?: string;
  extractedText?: string;
  summary?: string;
  /** Optional custom actions appended to the bottom toolbar (e.g. "Galerie" / "Copier" for generated images) */
  extraActions?: ReactNode;
  onShareOverride?: () => void;
  onDownloadOverride?: () => void;
}

export function attachmentToViewerItem(
  att: Pick<Attachment, 'id' | 'name' | 'mimeType' | 'size' | 'kind' | 'previewUrl' | 'extractedText' | 'summary'> & {
    dataBase64?: string;
  }
): ViewerItem {
  const isImage = att.kind === 'image' || att.mimeType.startsWith('image/');
  return {
    id: att.id,
    name: att.name,
    mimeType: att.mimeType,
    size: att.size,
    kind: isImage ? 'image' : att.kind,
    src: isImage ? getBestImageSrc(att) : getAttachmentUrl(att.id) || undefined,
    previewUrl: att.previewUrl,
    extractedText: att.extractedText,
    summary: att.summary,
  };
}

interface AttachmentViewerModalProps {
  items: ViewerItem[];
  initialIndex?: number;
  onClose: () => void;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 5;
const DOUBLE_TAP_ZOOM = 2.5;

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function getTouchDistance(t1: { clientX: number; clientY: number }, t2: { clientX: number; clientY: number }): number {
  return Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
}

function renderKindIcon(kind: Attachment['kind']) {
  if (kind === 'spreadsheet') return <FileSpreadsheet className="h-5 w-5" />;
  if (kind === 'presentation') return <Presentation className="h-5 w-5" />;
  return <FileText className="h-5 w-5" />;
}

function formatSize(bytes?: number): string | null {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return null;
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1).replace('.', ',')} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} Mo`;
}

export function AttachmentViewerModal({
  items,
  initialIndex = 0,
  onClose,
}: AttachmentViewerModalProps) {
  const safeInitial = clamp(initialIndex, 0, Math.max(0, items.length - 1));
  const [index, setIndex] = useState(safeInitial);

  // Image zoom / pan / rotate state
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [rotation, setRotation] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [copiedText, setCopiedText] = useState(false);

  // Text document reader state
  const [textZoom, setTextZoom] = useState(100);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const docBodyRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Pointer & touch gesture refs
  const dragStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const pinchStartRef = useRef<{
    distance: number;
    zoom: number;
    midX: number;
    midY: number;
    panX: number;
    panY: number;
  } | null>(null);
  const swipeStartRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);

  const item = items[index] ?? items[0];
  const hasMultiple = items.length > 1;
  const isImage = item?.kind === 'image';
  const isPdf = item?.kind === 'pdf' || item?.mimeType === 'application/pdf';
  const isMobile = useMemo(() => isLowMemoryOrMobileDevice(), []);

  const blobUrl = useMemo(() => {
    if (!item) return null;
    if (item.src) return item.src;
    return getAttachmentUrl(item.id);
  }, [item]);

  const resetTransform = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setRotation(0);
  }, []);

  const goPrev = useCallback(() => {
    if (!hasMultiple) return;
    setIndex((i) => (i - 1 + items.length) % items.length);
  }, [hasMultiple, items.length]);

  const goNext = useCallback(() => {
    if (!hasMultiple) return;
    setIndex((i) => (i + 1) % items.length);
  }, [hasMultiple, items.length]);

  // Reset zoom/rotation/search when switching item
  useEffect(() => {
    resetTransform();
    setCopiedText(false);
    setSearchOpen(false);
    setSearchQuery('');
    setActiveMatchIdx(0);
    setTextZoom(100);
  }, [index, resetTransform]);

  // Lock body scroll while viewer is open + keyboard shortcuts
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (searchOpen) {
          setSearchOpen(false);
          return;
        }
        onClose();
      } else if (e.key === 'ArrowLeft' && !searchOpen && zoom <= 1.05) {
        goPrev();
      } else if (e.key === 'ArrowRight' && !searchOpen && zoom <= 1.05) {
        goNext();
      } else if ((e.key === '+' || e.key === '=') && !searchOpen) {
        e.preventDefault();
        if (isImage) setZoom((z) => clamp(Number((z + 0.5).toFixed(2)), MIN_ZOOM, MAX_ZOOM));
        else setTextZoom((z) => clamp(z + 15, 75, 220));
      } else if (e.key === '-' && !searchOpen) {
        e.preventDefault();
        if (isImage) {
          setZoom((z) => {
            const next = clamp(Number((z - 0.5).toFixed(2)), MIN_ZOOM, MAX_ZOOM);
            if (next <= 1) setPan({ x: 0, y: 0 });
            return next;
          });
        } else {
          setTextZoom((z) => clamp(z - 15, 75, 220));
        }
      } else if (e.key === '0' && !searchOpen && (e.ctrlKey || e.metaKey || isImage)) {
        e.preventDefault();
        if (isImage) resetTransform();
        else setTextZoom(100);
      } else if ((e.key === 'f' || e.key === 'F') && (e.ctrlKey || e.metaKey) && !isImage && item?.extractedText) {
        e.preventDefault();
        setSearchOpen(true);
        window.setTimeout(() => searchInputRef.current?.focus(), 20);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [goNext, goPrev, isImage, item?.extractedText, onClose, resetTransform, searchOpen, zoom]);

  const zoomAtPoint = useCallback((nextZoomRaw: number, clientX?: number, clientY?: number) => {
    const nextZoom = clamp(Number(nextZoomRaw.toFixed(2)), MIN_ZOOM, MAX_ZOOM);
    if (nextZoom <= 1) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
      return;
    }
    setZoom((prevZoom) => {
      if (clientX === undefined || clientY === undefined || !stageRef.current) {
        return nextZoom;
      }
      const rect = stageRef.current.getBoundingClientRect();
      const cx = clientX - (rect.left + rect.width / 2);
      const cy = clientY - (rect.top + rect.height / 2);
      const ratio = nextZoom / prevZoom;
      setPan((prevPan) => ({
        x: cx - (cx - prevPan.x) * ratio,
        y: cy - (cy - prevPan.y) * ratio,
      }));
      return nextZoom;
    });
  }, []);

  useEffect(() => {
    const el = stageRef.current;
    if (!el || !isImage) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
      zoomAtPoint(zoom * factor, e.clientX, e.clientY);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [isImage, zoom, zoomAtPoint]);

  const handleMouseDown = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (!isImage || e.button !== 0 || zoom <= 1) return;
    e.preventDefault();
    setIsDragging(true);
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      panX: pan.x,
      panY: pan.y,
    };
  };

  const handleMouseMove = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (!isImage || !dragStartRef.current) return;
    const dx = e.clientX - dragStartRef.current.x;
    const dy = e.clientY - dragStartRef.current.y;
    setPan({
      x: dragStartRef.current.panX + dx,
      y: dragStartRef.current.panY + dy,
    });
  };

  const handleMouseUp = () => {
    dragStartRef.current = null;
    setIsDragging(false);
  };

  const handleDoubleClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (!isImage) return;
    e.stopPropagation();
    if (zoom > 1.05) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
    } else {
      zoomAtPoint(DOUBLE_TAP_ZOOM, e.clientX, e.clientY);
    }
  };

  const handleTouchStart = (e: ReactTouchEvent<HTMLDivElement>) => {
    if (!isImage) return;
    if (e.touches.length === 2) {
      const t1 = e.touches[0];
      const t2 = e.touches[1];
      pinchStartRef.current = {
        distance: getTouchDistance(t1, t2),
        zoom,
        midX: (t1.clientX + t2.clientX) / 2,
        midY: (t1.clientY + t2.clientY) / 2,
        panX: pan.x,
        panY: pan.y,
      };
      dragStartRef.current = null;
      swipeStartRef.current = null;
      return;
    }

    if (e.touches.length === 1) {
      const t = e.touches[0];
      const now = Date.now();
      // Detect double-tap to zoom right on tap coordinates
      if (
        lastTapRef.current &&
        now - lastTapRef.current.time < 280 &&
        Math.hypot(t.clientX - lastTapRef.current.x, t.clientY - lastTapRef.current.y) < 36
      ) {
        lastTapRef.current = null;
        if (zoom > 1.05) {
          setZoom(1);
          setPan({ x: 0, y: 0 });
        } else {
          zoomAtPoint(DOUBLE_TAP_ZOOM, t.clientX, t.clientY);
        }
        return;
      }
      lastTapRef.current = { time: now, x: t.clientX, y: t.clientY };

      if (zoom > 1.02) {
        setIsDragging(true);
        dragStartRef.current = {
          x: t.clientX,
          y: t.clientY,
          panX: pan.x,
          panY: pan.y,
        };
        swipeStartRef.current = null;
      } else if (hasMultiple) {
        swipeStartRef.current = { x: t.clientX, y: t.clientY, time: now };
      }
    }
  };

  const handleTouchMove = (e: ReactTouchEvent<HTMLDivElement>) => {
    if (!isImage) return;
    if (e.touches.length === 2 && pinchStartRef.current) {
      const t1 = e.touches[0];
      const t2 = e.touches[1];
      const dist = getTouchDistance(t1, t2);
      const scaleFactor = dist / Math.max(10, pinchStartRef.current.distance);
      const nextZoom = clamp(pinchStartRef.current.zoom * scaleFactor, MIN_ZOOM, MAX_ZOOM);
      const midX = (t1.clientX + t2.clientX) / 2;
      const midY = (t1.clientY + t2.clientY) / 2;
      const dx = midX - pinchStartRef.current.midX;
      const dy = midY - pinchStartRef.current.midY;

      setZoom(Number(nextZoom.toFixed(2)));
      if (nextZoom <= 1.02) {
        setPan({ x: 0, y: 0 });
      } else {
        setPan({
          x: pinchStartRef.current.panX + dx,
          y: pinchStartRef.current.panY + dy,
        });
      }
      return;
    }

    if (e.touches.length === 1 && dragStartRef.current && zoom > 1.02) {
      const t = e.touches[0];
      setPan({
        x: dragStartRef.current.panX + (t.clientX - dragStartRef.current.x),
        y: dragStartRef.current.panY + (t.clientY - dragStartRef.current.y),
      });
    }
  };

  const handleTouchEnd = (e: ReactTouchEvent<HTMLDivElement>) => {
    if (!isImage) return;
    if (pinchStartRef.current && e.touches.length < 2) {
      pinchStartRef.current = null;
      if (zoom <= 1.02) {
        setZoom(1);
        setPan({ x: 0, y: 0 });
      }
    }
    if (swipeStartRef.current && e.changedTouches.length === 1 && zoom <= 1.02) {
      const t = e.changedTouches[0];
      const dx = t.clientX - swipeStartRef.current.x;
      const dy = t.clientY - swipeStartRef.current.y;
      const dt = Date.now() - swipeStartRef.current.time;
      if (Math.abs(dx) > 65 && Math.abs(dy) < 55 && dt < 450) {
        if (dx > 0) goPrev();
        else goNext();
      }
    }
    swipeStartRef.current = null;
    dragStartRef.current = null;
    setIsDragging(false);
  };

  const handleShare = () => {
    if (!item) return;
    if (item.onShareOverride) {
      item.onShareOverride();
      return;
    }
    void shareAttachmentFile({
      id: item.id,
      name: item.name,
      mimeType: item.mimeType,
      previewUrl: item.previewUrl,
      extractedText: item.extractedText,
    });
  };

  const handleDownload = () => {
    if (!item) return;
    if (item.onDownloadOverride) {
      item.onDownloadOverride();
      return;
    }
    downloadAttachmentFile({
      id: item.id,
      name: item.name,
      mimeType: item.mimeType,
      previewUrl: item.previewUrl,
      extractedText: item.extractedText,
    });
  };

  const handleCopyDocText = async () => {
    if (!item?.extractedText) return;
    try {
      await navigator.clipboard.writeText(item.extractedText);
      setCopiedText(true);
      window.setTimeout(() => setCopiedText(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  // Search highlighting for extracted document text
  const searchResult = useMemo(() => {
    const text = item?.extractedText || '';
    const q = searchQuery.trim();
    if (!text || !q) return { parts: null as null | Array<{ text: string; matchIdx: number }>, count: 0 };
    const lowerText = text.toLowerCase();
    const lowerQ = q.toLowerCase();
    const parts: Array<{ text: string; matchIdx: number }> = [];
    let cursor = 0;
    let count = 0;
    while (cursor < text.length && count < 300) {
      const idx = lowerText.indexOf(lowerQ, cursor);
      if (idx === -1) break;
      if (idx > cursor) parts.push({ text: text.slice(cursor, idx), matchIdx: -1 });
      parts.push({ text: text.slice(idx, idx + q.length), matchIdx: count });
      count++;
      cursor = idx + q.length;
    }
    if (cursor < text.length) parts.push({ text: text.slice(cursor), matchIdx: -1 });
    return { parts, count };
  }, [item?.extractedText, searchQuery]);

  useEffect(() => {
    setActiveMatchIdx(0);
  }, [searchQuery]);

  useEffect(() => {
    if (!searchResult.count || !docBodyRef.current) return;
    const el = docBodyRef.current.querySelector(`[data-match-idx="${activeMatchIdx}"]`);
    if (el instanceof HTMLElement) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [activeMatchIdx, searchResult.count]);

  if (!item) return null;

  const sizeLabel = formatSize(item.size);
  const canOpenDirectLink = Boolean(blobUrl && /^blob:|^https?:|^data:application\/pdf/i.test(blobUrl));
  const isSvgImage = Boolean(
    isImage && (item.mimeType === 'image/svg+xml' || blobUrl?.startsWith('data:image/svg+xml'))
  );

  const modalContent = (
    <div
      className="fixed inset-0 z-[120] flex h-dvh w-screen flex-col bg-black/96 text-white select-none"
      role="dialog"
      aria-modal="true"
      aria-label={`Aperçu : ${item.name}`}
      onClick={onClose}
    >
      {/* Top Bar */}
      <header
        className="relative z-20 flex shrink-0 items-center justify-between gap-2 border-b border-white/10 bg-black/75 px-3 py-2.5 backdrop-blur-md sm:px-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          {!isImage && (
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-white/10 text-white">
              {renderKindIcon(item.kind)}
            </div>
          )}
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-white">{item.name}</p>
            <p className="truncate text-[11px] text-white/60">
              {[item.summary || sizeLabel, hasMultiple ? `${index + 1} / ${items.length}` : null]
                .filter(Boolean)
                .join(' · ') || (isImage ? 'Image · pincez ou double-cliquez pour zoomer' : 'Fichier joint')}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {!isImage && item.extractedText && (
            <button
              type="button"
              onClick={() => {
                setSearchOpen((v) => {
                  const next = !v;
                  if (next) window.setTimeout(() => searchInputRef.current?.focus(), 20);
                  return next;
                });
              }}
              aria-label="Rechercher dans le document"
              title="Rechercher"
              className={`inline-flex h-9 w-9 items-center justify-center rounded-full transition-colors ${
                searchOpen ? 'bg-white text-[#0D0D0D]' : 'bg-white/10 text-white hover:bg-white/20'
              }`}
            >
              <Search className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer l’aperçu"
            title="Fermer (Échap)"
            className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-white/12 text-white hover:bg-white/25"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </header>

      {/* Optional in-document search bar */}
      {!isImage && searchOpen && item.extractedText && (
        <div
          className="relative z-20 flex shrink-0 items-center gap-2 border-b border-white/10 bg-[#171717] px-3 py-2 sm:px-5"
          onClick={(e) => e.stopPropagation()}
        >
          <Search className="h-4 w-4 shrink-0 text-white/50" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Rechercher un mot, une formule…"
            className="min-w-0 flex-1 bg-transparent text-sm text-white placeholder:text-white/40 focus:outline-none"
          />
          {searchQuery.trim() && (
            <span className="shrink-0 text-xs tabular-nums text-white/60">
              {searchResult.count > 0 ? `${activeMatchIdx + 1}/${searchResult.count}` : '0'}
            </span>
          )}
          {searchResult.count > 1 && (
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => setActiveMatchIdx((i) => (i - 1 + searchResult.count) % searchResult.count)}
                className="rounded-md bg-white/10 p-1 hover:bg-white/20"
                aria-label="Résultat précédent"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setActiveMatchIdx((i) => (i + 1) % searchResult.count)}
                className="rounded-md bg-white/10 p-1 hover:bg-white/20"
                aria-label="Résultat suivant"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              setSearchOpen(false);
            }}
            className="rounded-md p-1 text-white/60 hover:bg-white/10 hover:text-white"
            aria-label="Fermer la recherche"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Main Content Stage */}
      <div
        ref={stageRef}
        className={`relative flex min-h-0 flex-1 items-center justify-center overflow-hidden ${
          isImage ? 'touch-none' : ''
        } ${isImage && zoom > 1 ? (isDragging ? 'cursor-grabbing' : 'cursor-grab') : isImage ? 'cursor-zoom-in' : ''}`}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        onDoubleClick={handleDoubleClick}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
      >
        {/* Previous / Next Navigation Arrows */}
        {hasMultiple && (
          <>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                goPrev();
              }}
              aria-label="Fichier précédent"
              className="absolute left-2.5 top-1/2 z-20 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-sm transition-colors hover:bg-black/80 sm:left-4"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                goNext();
              }}
              aria-label="Fichier suivant"
              className="absolute right-2.5 top-1/2 z-20 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-sm transition-colors hover:bg-black/80 sm:right-4"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          </>
        )}

        {/* IMAGE VIEWER */}
        {isImage && blobUrl && (
          <img
            src={blobUrl}
            alt={item.name}
            draggable={false}
            onClick={(e) => e.stopPropagation()}
            style={{
              transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom}) rotate(${rotation}deg)`,
              transition: isDragging || pinchStartRef.current ? 'none' : 'transform 160ms ease-out',
            }}
            className={`${
              isSvgImage
                ? 'h-[86%] w-[94%] max-w-5xl'
                : 'max-h-[96%] max-w-[96%]'
            } rounded-lg object-contain will-change-transform`}
          />
        )}

        {isImage && !blobUrl && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="mx-4 max-w-md rounded-2xl border border-white/15 bg-white/8 p-6 text-center backdrop-blur-md"
          >
            <p className="text-sm font-medium text-white">Aperçu complet non disponible</p>
            <p className="mt-1.5 text-xs text-white/65">
              Cette photo provient d’une session précédente et n’est plus en mémoire locale.
            </p>
          </div>
        )}

        {/* PDF VIEWER */}
        {!isImage && isPdf && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex h-full w-full flex-col items-center justify-center p-2 sm:p-4"
          >
            {blobUrl && !isMobile ? (
              <iframe
                src={`${blobUrl}#toolbar=1&navpanes=0`}
                title={item.name}
                className="h-full w-full max-w-5xl rounded-2xl border border-white/12 bg-white shadow-2xl"
              />
            ) : (
              <div className="w-full max-w-md rounded-3xl border border-white/15 bg-[#1B1B1B] p-6 text-center shadow-2xl">
                <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-red-500/20 text-red-300">
                  <FileText className="h-7 w-7" />
                </div>
                <p className="truncate text-base font-semibold text-white">{item.name}</p>
                <p className="mt-1 text-xs text-white/60">
                  {item.summary || sizeLabel || 'Document PDF'}
                </p>
                {blobUrl ? (
                  <>
                    <p className="mt-3 text-xs leading-relaxed text-white/70">
                      Ouvrez le PDF en plein écran pour profiter du zoom natif et faire défiler toutes les pages confortablement.
                    </p>
                    <div className="mt-5 flex flex-col gap-2.5 sm:flex-row sm:justify-center">
                      {canOpenDirectLink && (
                        <a
                          href={blobUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center justify-center gap-2 rounded-full bg-white px-5 py-2.5 text-sm font-medium text-[#0D0D0D] hover:opacity-90"
                        >
                          <ExternalLink className="h-4 w-4" />
                          Ouvrir &amp; zoomer
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={handleDownload}
                        className="inline-flex items-center justify-center gap-2 rounded-full bg-white/15 px-5 py-2.5 text-sm font-medium text-white hover:bg-white/25"
                      >
                        <Download className="h-4 w-4" />
                        Télécharger
                      </button>
                    </div>
                  </>
                ) : (
                  <p className="mt-3 text-xs leading-relaxed text-white/65">
                    Le PDF complet est conservé pendant la session active afin de préserver la mémoire de votre appareil.
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {/* DOCUMENT / SPREADSHEET / PRESENTATION / TEXT READER */}
        {!isImage && !isPdf && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex h-full w-full max-w-4xl flex-col p-2 sm:p-5"
          >
            {item.extractedText ? (
              <div
                ref={docBodyRef}
                className="min-h-0 flex-1 overflow-auto rounded-2xl border border-white/12 bg-[#161616] p-4 sm:p-7 select-text"
                style={{ fontSize: `${(14 * textZoom) / 100}px`, lineHeight: 1.65 }}
              >
                <pre className="whitespace-pre-wrap break-words font-sans text-[#EDEDED]">
                  {searchResult.parts
                    ? searchResult.parts.map((part, i) =>
                        part.matchIdx >= 0 ? (
                          <mark
                            key={i}
                            data-match-idx={part.matchIdx}
                            className={`rounded px-0.5 ${
                              part.matchIdx === activeMatchIdx
                                ? 'bg-amber-400 text-black'
                                : 'bg-amber-400/35 text-white'
                            }`}
                          >
                            {part.text}
                          </mark>
                        ) : (
                          part.text
                        )
                      )
                    : item.extractedText}
                </pre>
              </div>
            ) : (
              <div className="m-auto w-full max-w-md rounded-3xl border border-white/15 bg-[#1B1B1B] p-6 text-center shadow-2xl">
                <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-white/10 text-white">
                  {renderKindIcon(item.kind)}
                </div>
                <p className="truncate text-base font-semibold text-white">{item.name}</p>
                <p className="mt-1 text-xs text-white/60">{item.summary || sizeLabel || 'Document'}</p>
                <p className="mt-3 text-xs leading-relaxed text-white/70">
                  Aucun aperçu texte n’est disponible pour ce fichier. Vous pouvez le télécharger ou le partager s’il est encore en mémoire.
                </p>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom Interactive Toolbar */}
      <footer
        className="relative z-20 flex shrink-0 flex-wrap items-center justify-center gap-2 border-t border-white/10 bg-black/80 px-3 py-2.5 backdrop-blur-md sm:px-5"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Image zoom & rotate controls */}
        {isImage && blobUrl && (
          <div className="flex items-center gap-1 rounded-full bg-white/10 p-1">
            <button
              type="button"
              onClick={() => zoomAtPoint(zoom - 0.5)}
              disabled={zoom <= MIN_ZOOM}
              aria-label="Dézoomer"
              title="Dézoomer (-)"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full text-white hover:bg-white/15 disabled:opacity-35"
            >
              <ZoomOut className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={resetTransform}
              title="Réinitialiser le zoom"
              className="min-w-[52px] rounded-full px-2 py-1 text-center text-xs font-medium tabular-nums text-white hover:bg-white/15"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => zoomAtPoint(zoom + 0.5)}
              disabled={zoom >= MAX_ZOOM}
              aria-label="Zoomer"
              title="Zoomer (+)"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full text-white hover:bg-white/15 disabled:opacity-35"
            >
              <ZoomIn className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setRotation((r) => (r + 90) % 360)}
              aria-label="Pivoter de 90 degrés"
              title="Pivoter"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full text-white hover:bg-white/15"
            >
              <RotateCw className="h-4 w-4" />
            </button>
            {(zoom > 1 || rotation !== 0) && (
              <button
                type="button"
                onClick={resetTransform}
                aria-label="Réinitialiser l’affichage"
                title="Réinitialiser"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full text-white hover:bg-white/15"
              >
                <RotateCcw className="h-4 w-4" />
              </button>
            )}
          </div>
        )}

        {/* Text zoom controls */}
        {!isImage && !isPdf && item.extractedText && (
          <div className="flex items-center gap-1 rounded-full bg-white/10 p-1">
            <button
              type="button"
              onClick={() => setTextZoom((z) => clamp(z - 15, 75, 220))}
              disabled={textZoom <= 75}
              aria-label="Réduire la taille du texte"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full text-xs font-semibold text-white hover:bg-white/15 disabled:opacity-35"
            >
              A−
            </button>
            <button
              type="button"
              onClick={() => setTextZoom(100)}
              className="min-w-[46px] rounded-full px-1.5 py-1 text-center text-xs font-medium tabular-nums text-white hover:bg-white/15"
            >
              {textZoom}%
            </button>
            <button
              type="button"
              onClick={() => setTextZoom((z) => clamp(z + 15, 75, 220))}
              disabled={textZoom >= 220}
              aria-label="Agrandir la taille du texte"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full text-xs font-semibold text-white hover:bg-white/15 disabled:opacity-35"
            >
              A+
            </button>
          </div>
        )}

        {/* Copy text for documents */}
        {!isImage && item.extractedText && (
          <button
            type="button"
            onClick={() => void handleCopyDocText()}
            className="inline-flex items-center gap-1.5 rounded-full bg-white/12 px-3.5 py-2 text-xs font-medium text-white hover:bg-white/22 sm:text-sm"
          >
            {copiedText ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            {copiedText ? 'Copié' : 'Copier'}
          </button>
        )}

        {/* Open PDF in new tab on desktop too */}
        {!isImage && isPdf && blobUrl && canOpenDirectLink && !isMobile && (
          <a
            href={blobUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-full bg-white/12 px-3.5 py-2 text-xs font-medium text-white hover:bg-white/22 sm:text-sm"
          >
            <ExternalLink className="h-4 w-4" />
            Plein écran
          </a>
        )}

        {/* Custom extra actions (e.g. Galerie / Copier for generated images) */}
        {item.extraActions}

        {/* Share & Download */}
        {(blobUrl || item.extractedText || item.onShareOverride) && (
          <button
            type="button"
            onClick={handleShare}
            className="inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-2 text-xs font-medium text-[#0D0D0D] hover:opacity-90 sm:text-sm"
          >
            <Share2 className="h-4 w-4" />
            Partager
          </button>
        )}
        {(blobUrl || item.extractedText || item.onDownloadOverride) && (
          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3.5 py-2 text-xs font-medium text-white hover:bg-white/25 sm:text-sm"
          >
            <Download className="h-4 w-4" />
            Télécharger
          </button>
        )}
      </footer>
    </div>
  );

  if (typeof document !== 'undefined') {
    return createPortal(modalContent, document.body);
  }
  return modalContent;
}
