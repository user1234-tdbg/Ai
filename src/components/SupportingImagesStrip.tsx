import { useState } from 'react';
import { ExternalLink, ZoomIn } from 'lucide-react';
import type { SupportingImage } from '../types/tdbg.ts';
import type { ViewerItem } from './AttachmentViewerModal.tsx';

interface SupportingImagesStripProps {
  images: SupportingImage[];
  onOpenAttachments: (items: ViewerItem[], index: number) => void;
}

/** Displays real supporting photographs above an answer (ChatGPT Search style), clickable for fullscreen zoom. */
export function SupportingImagesStrip({
  images,
  onOpenAttachments,
}: SupportingImagesStripProps) {
  const [brokenUrls, setBrokenUrls] = useState<Record<string, boolean>>({});

  const visible = images.filter(
    (img) =>
      img &&
      typeof img.url === 'string' &&
      /^https:\/\//i.test(img.url) &&
      !brokenUrls[img.url]
  );

  if (visible.length === 0) return null;

  const viewerItems: ViewerItem[] = visible.map((img, idx) => ({
    id: `webimg_${idx}_${img.url.slice(-16).replace(/[^a-zA-Z0-9]/g, '')}`,
    name: img.title || 'Image d’appui',
    mimeType: 'image/jpeg',
    kind: 'image',
    src: img.url,
    previewUrl: img.url,
    summary: img.credit,
    extraActions:
      img.sourceUrl && /^https:\/\//i.test(img.sourceUrl) ? (
        <a
          href={img.sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1.5 text-xs font-medium text-white backdrop-blur-md transition-colors hover:bg-white/25"
        >
          <ExternalLink className="h-3.5 w-3.5" />
          <span>Source</span>
        </a>
      ) : undefined,
  }));

  const gridCols =
    visible.length === 1
      ? 'grid-cols-1 max-w-[290px]'
      : visible.length === 2
      ? 'grid-cols-2 max-w-[460px]'
      : 'grid-cols-3 max-w-[600px]';

  return (
    <div
      className={`mb-2.5 grid gap-1.5 sm:gap-2 ${gridCols}`}
      aria-label="Images d’appui liées à la réponse"
    >
      {visible.map((img, idx) => (
        <button
          key={img.url}
          type="button"
          onClick={() => onOpenAttachments(viewerItems, idx)}
          title={`${img.title} — Cliquer pour ouvrir en plein écran et zoomer`}
          aria-label={`Ouvrir l’image ${img.title} en plein écran`}
          className={`group/simg relative cursor-zoom-in overflow-hidden rounded-2xl border border-black/10 bg-black/5 text-left shadow-xs transition-transform duration-150 hover:scale-[1.015] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D0D0D]/40 dark:border-white/10 dark:bg-white/5 dark:focus-visible:ring-white/40 ${
            visible.length === 1
              ? 'aspect-[4/3] max-h-[210px]'
              : visible.length === 2
              ? 'aspect-[4/3] max-h-[168px]'
              : 'aspect-[4/3] max-h-[146px]'
          }`}
        >
          <img
            src={img.url}
            alt={img.title}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() =>
              setBrokenUrls((prev) => (prev[img.url] ? prev : { ...prev, [img.url]: true }))
            }
            className="h-full w-full object-cover transition-transform duration-300 group-hover/simg:scale-[1.04]"
          />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/35 to-transparent px-2.5 pb-2 pt-7">
            <p className="line-clamp-1 text-[11px] font-medium leading-tight text-white">
              {img.title}
            </p>
            {img.credit && (
              <p className="mt-0.5 line-clamp-1 text-[10px] leading-tight text-white/75">
                {img.credit}
              </p>
            )}
          </div>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full bg-black/45 text-white opacity-0 backdrop-blur-sm transition-opacity group-hover/simg:opacity-100"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </span>
        </button>
      ))}
    </div>
  );
}
