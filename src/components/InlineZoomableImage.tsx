import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type TouchEvent as ReactTouchEvent,
} from 'react';
import { Download, RotateCcw, RotateCw, ZoomIn, ZoomOut } from 'lucide-react';
import { downloadAttachmentFile } from '../lib/attachmentCache.ts';
import type { Attachment } from '../types/tdbg.ts';

interface InlineZoomableImageProps {
  src: string;
  alt: string;
  attachment?: Pick<Attachment, 'id' | 'name' | 'mimeType' | 'previewUrl' | 'extractedText'>;
  /** Compact frame when inside a multi-image grid (expands automatically when zoomed) */
  compact?: boolean;
  /** Optional class override for default resting size */
  frameClassName?: string;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 5;
const DOUBLE_TAP_ZOOM = 2.5;

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function getTouchDistance(
  t1: { clientX: number; clientY: number },
  t2: { clientX: number; clientY: number }
): number {
  return Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
}

/**
 * Renders a photo directly inside the chat message with inline pinch/double-tap/wheel zoom,
 * drag-to-pan, and 90° rotation — without opening any fullscreen modal overlay.
 */
export function InlineZoomableImage({
  src,
  alt,
  attachment,
  compact = false,
  frameClassName,
}: InlineZoomableImageProps) {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [rotation, setRotation] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const pinchStartRef = useRef<{
    distance: number;
    zoom: number;
    midX: number;
    midY: number;
    panX: number;
    panY: number;
  } | null>(null);
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const hideTimerRef = useRef<number | null>(null);

  const isManipulated = zoom > 1.01 || rotation !== 0;

  const showControlsBriefly = useCallback(() => {
    setControlsVisible(true);
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    hideTimerRef.current = window.setTimeout(() => {
      setControlsVisible(false);
      hideTimerRef.current = null;
    }, 2800);
  }, []);

  useEffect(() => {
    return () => {
      if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current);
    };
  }, []);

  const reset = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setRotation(0);
  }, []);

  const zoomAtPoint = useCallback((nextZoomRaw: number, clientX?: number, clientY?: number) => {
    const nextZoom = clamp(Number(nextZoomRaw.toFixed(2)), MIN_ZOOM, MAX_ZOOM);
    if (nextZoom <= 1.01) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
      return;
    }
    setZoom((prevZoom) => {
      if (clientX === undefined || clientY === undefined || !containerRef.current) {
        return nextZoom;
      }
      const rect = containerRef.current.getBoundingClientRect();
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

  // Desktop wheel zoom: only intercepts when zoomed > 1 or holding Ctrl/Meta
  // so normal vertical chat scrolling always stays effortless.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey && zoom <= 1.01) return;
      e.preventDefault();
      e.stopPropagation();
      const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
      zoomAtPoint(zoom * factor, e.clientX, e.clientY);
      showControlsBriefly();
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [showControlsBriefly, zoom, zoomAtPoint]);

  const handleMouseDown = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || zoom <= 1.01) return;
    e.preventDefault();
    setIsDragging(true);
    dragStartRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
  };

  const handleMouseMove = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) return;
    setPan({
      x: dragStartRef.current.panX + (e.clientX - dragStartRef.current.x),
      y: dragStartRef.current.panY + (e.clientY - dragStartRef.current.y),
    });
  };

  const handleMouseUp = () => {
    dragStartRef.current = null;
    setIsDragging(false);
  };

  const handleDoubleClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    showControlsBriefly();
    if (zoom > 1.05) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
    } else {
      zoomAtPoint(DOUBLE_TAP_ZOOM, e.clientX, e.clientY);
    }
  };

  const handleTouchStart = (e: ReactTouchEvent<HTMLDivElement>) => {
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
      showControlsBriefly();
      return;
    }

    if (e.touches.length === 1) {
      const t = e.touches[0];
      const now = Date.now();
      showControlsBriefly();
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
        dragStartRef.current = { x: t.clientX, y: t.clientY, panX: pan.x, panY: pan.y };
      }
    }
  };

  const handleTouchMove = (e: ReactTouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2 && pinchStartRef.current) {
      const t1 = e.touches[0];
      const t2 = e.touches[1];
      const dist = getTouchDistance(t1, t2);
      const scaleFactor = dist / Math.max(10, pinchStartRef.current.distance);
      const nextZoom = clamp(pinchStartRef.current.zoom * scaleFactor, MIN_ZOOM, MAX_ZOOM);
      const midX = (t1.clientX + t2.clientX) / 2;
      const midY = (t1.clientY + t2.clientY) / 2;

      setZoom(Number(nextZoom.toFixed(2)));
      if (nextZoom <= 1.02) {
        setPan({ x: 0, y: 0 });
      } else {
        setPan({
          x: pinchStartRef.current.panX + (midX - pinchStartRef.current.midX),
          y: pinchStartRef.current.panY + (midY - pinchStartRef.current.midY),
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
    if (pinchStartRef.current && e.touches.length < 2) {
      pinchStartRef.current = null;
      if (zoom <= 1.02) {
        setZoom(1);
        setPan({ x: 0, y: 0 });
      }
    }
    dragStartRef.current = null;
    setIsDragging(false);
  };

  const defaultFrameClass = isManipulated
    ? 'w-full max-w-[540px] h-[55vh] max-h-[460px] min-h-[240px]'
    : frameClassName || (compact ? 'aspect-square w-full' : 'max-h-[300px] min-h-[120px] w-full');

  return (
    <div
      className={`group/zoom relative overflow-hidden rounded-2xl border bg-black/5 shadow-sm transition-all duration-200 dark:bg-[#171717] ${
        isManipulated
          ? 'col-span-full border-blue-500/40 ring-1 ring-blue-500/20'
          : 'border-black/10 dark:border-white/12'
      } ${defaultFrameClass}`}
    >
      <div
        ref={containerRef}
        onClick={() => showControlsBriefly()}
        onDoubleClick={handleDoubleClick}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        className={`flex h-full w-full items-center justify-center overflow-hidden select-none ${
          zoom > 1.01
            ? isDragging
              ? 'cursor-grabbing touch-none'
              : 'cursor-grab touch-none'
            : 'cursor-zoom-in touch-pan-y'
        }`}
        aria-label={`Photo : ${alt} — double-cliquez ou utilisez les boutons pour zoomer`}
      >
        <img
          src={src}
          alt={alt}
          draggable={false}
          style={{
            transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom}) rotate(${rotation}deg)`,
            transition: isDragging || pinchStartRef.current ? 'none' : 'transform 160ms ease-out',
          }}
          className={`h-full w-full will-change-transform ${
            isManipulated || !compact ? 'object-contain' : 'object-cover'
          }`}
        />
      </div>

      {/* Inline Floating Zoom Toolbar (stays strictly inside the chat photo frame) */}
      <div
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
        className={`absolute bottom-2 left-1/2 z-10 flex -translate-x-1/2 items-center gap-0.5 rounded-full bg-black/75 px-1.5 py-1 text-white shadow-lg backdrop-blur-md transition-opacity duration-150 ${
          isManipulated || controlsVisible
            ? 'opacity-100'
            : 'opacity-0 group-hover/zoom:opacity-100 group-focus-within/zoom:opacity-100'
        }`}
      >
        <button
          type="button"
          onClick={() => {
            zoomAtPoint(zoom - 0.5);
            showControlsBriefly();
          }}
          disabled={zoom <= MIN_ZOOM}
          aria-label="Dézoomer"
          title="Dézoomer"
          className="inline-flex h-6 w-6 items-center justify-center rounded-full hover:bg-white/20 disabled:opacity-35"
        >
          <ZoomOut className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => {
            reset();
            showControlsBriefly();
          }}
          title="Réinitialiser le zoom"
          className="min-w-[40px] rounded-full px-1 text-center text-[11px] font-medium tabular-nums hover:bg-white/20"
        >
          {Math.round(zoom * 100)}%
        </button>
        <button
          type="button"
          onClick={() => {
            zoomAtPoint(zoom + 0.5);
            showControlsBriefly();
          }}
          disabled={zoom >= MAX_ZOOM}
          aria-label="Zoomer"
          title="Zoomer"
          className="inline-flex h-6 w-6 items-center justify-center rounded-full hover:bg-white/20 disabled:opacity-35"
        >
          <ZoomIn className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => {
            setRotation((r) => (r + 90) % 360);
            showControlsBriefly();
          }}
          aria-label="Pivoter de 90 degrés"
          title="Pivoter"
          className="inline-flex h-6 w-6 items-center justify-center rounded-full hover:bg-white/20"
        >
          <RotateCw className="h-3.5 w-3.5" />
        </button>
        {isManipulated && (
          <button
            type="button"
            onClick={reset}
            aria-label="Réinitialiser la photo"
            title="Réinitialiser"
            className="inline-flex h-6 w-6 items-center justify-center rounded-full hover:bg-white/20"
          >
            <RotateCcw className="h-3 w-3" />
          </button>
        )}
        {attachment && (
          <button
            type="button"
            onClick={() => downloadAttachmentFile(attachment)}
            aria-label={`Télécharger ${alt}`}
            title="Télécharger"
            className="inline-flex h-6 w-6 items-center justify-center rounded-full hover:bg-white/20"
          >
            <Download className="h-3 w-3" />
          </button>
        )}
      </div>

      {/* Subtle corner hint when untouched */}
      {!isManipulated && !controlsVisible && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            zoomAtPoint(2);
            showControlsBriefly();
          }}
          aria-label={`Zoomer ${alt}`}
          title="Zoomer dans le chat"
          className="absolute right-2 top-2 inline-flex h-7 w-7 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-sm transition-colors hover:bg-black/80"
        >
          <ZoomIn className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}
