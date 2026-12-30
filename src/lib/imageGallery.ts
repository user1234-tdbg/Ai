const ALLOWED_DATA_IMAGE_PREFIX = /^data:image\/(svg\+xml|png|jpeg|jpg|webp|gif);(?:charset=utf-8;)?base64,/i;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Impossible de charger l’image.'));
    img.src = src;
  });
}

function getSvgDimensions(dataUrl: string): { width: number; height: number } {
  try {
    const base64 = dataUrl.split(',')[1] || '';
    const svg = atob(base64);
    const viewBox = svg.match(/viewBox=["']\s*[\d.-]+\s+[\d.-]+\s+([\d.]+)\s+([\d.]+)\s*["']/i);
    if (viewBox) {
      const w = Number(viewBox[1]);
      const h = Number(viewBox[2]);
      if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
        return { width: w, height: h };
      }
    }
    const widthMatch = svg.match(/\bwidth=["']([\d.]+)/i);
    const heightMatch = svg.match(/\bheight=["']([\d.]+)/i);
    const w = widthMatch ? Number(widthMatch[1]) : 1024;
    const h = heightMatch ? Number(heightMatch[1]) : 1024;
    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
      return { width: w, height: h };
    }
  } catch {
    // Fallback to square HD
  }
  return { width: 1024, height: 1024 };
}

function dataUrlToBlobSync(dataUrl: string): Blob {
  const commaIdx = dataUrl.indexOf(',');
  const header = commaIdx >= 0 ? dataUrl.slice(0, commaIdx) : '';
  const b64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  const mimeMatch = header.match(/^data:([^;,]+)/i);
  const mime = mimeMatch ? mimeMatch[1] : 'image/png';
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

export async function convertImageToPngBlob(
  imageDataUrl: string,
  minLongSide = 1440
): Promise<Blob> {
  if (!ALLOWED_DATA_IMAGE_PREFIX.test(imageDataUrl)) {
    throw new Error('Format d’image non pris en charge.');
  }

  // Fast path if already a PNG raster image
  if (/^data:image\/png;base64,/i.test(imageDataUrl)) {
    return dataUrlToBlobSync(imageDataUrl);
  }

  const isSvg = /^data:image\/svg\+xml;(?:charset=utf-8;)?base64,/i.test(imageDataUrl);
  const normalizedSrc = isSvg
    ? imageDataUrl.replace(/^data:image\/svg\+xml;charset=utf-8;base64,/i, 'data:image/svg+xml;base64,')
    : imageDataUrl;

  try {
    const img = await loadImage(normalizedSrc);
    const rawDims = isSvg
      ? getSvgDimensions(normalizedSrc)
      : { width: img.naturalWidth || 1024, height: img.naturalHeight || 1024 };

    const longSide = Math.max(rawDims.width, rawDims.height, 1);
    const scale = isSvg ? Math.max(1.5, minLongSide / longSide) : 1;
    const width = Math.min(2048, Math.max(1, Math.round(rawDims.width * scale)));
    const height = Math.min(2048, Math.max(1, Math.round(rawDims.height * scale)));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas indisponible sur cet appareil.');

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, width, height);

    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error('Conversion PNG échouée.'));
        },
        'image/png',
        0.95
      );
    });
  } catch {
    // Reliable fallback for JPEG/WebP/GIF or low-RAM mobile WebViews where canvas export fails
    if (!isSvg) {
      return dataUrlToBlobSync(imageDataUrl);
    }
    throw new Error('Conversion PNG échouée.');
  }
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function extensionForMime(mime: string): string {
  if (mime === 'image/jpeg' || mime === 'image/jpg') return 'jpg';
  if (mime === 'image/webp') return 'webp';
  if (mime === 'image/gif') return 'gif';
  if (mime === 'image/svg+xml') return 'svg';
  return 'png';
}

/**
 * Downloads the image as a crisp HD PNG (or original raster format if PNG conversion falls back).
 */
export async function downloadImageAsPng(
  imageDataUrl: string,
  baseName = 'tdbg-omni'
): Promise<void> {
  const blob = await convertImageToPngBlob(imageDataUrl);
  const ext = extensionForMime(blob.type);
  const safeName = `${baseName.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'tdbg-omni'}.${ext}`;
  triggerBlobDownload(blob, safeName);
}

/**
 * Saves the image directly to the device gallery:
 * - On mobile (Android/iOS/PWA/APK), invokes the native share/save sheet with the image file
 *   so the user can tap "Enregistrer l'image" directly into Photos/Galerie.
 * - Falls back cleanly to direct download on desktop or unsupported browsers.
 */
export async function saveImageToGallery(
  imageDataUrl: string,
  baseName = 'tdbg-omni'
): Promise<'shared' | 'downloaded'> {
  const blob = await convertImageToPngBlob(imageDataUrl);
  const ext = extensionForMime(blob.type);
  const safeName = `${baseName.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'tdbg-omni'}.${ext}`;
  const file = new File([blob], safeName, { type: blob.type || 'image/png' });

  const isTouchDevice =
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(pointer: coarse)').matches ||
      /Android|iPhone|iPad|iPod/i.test(navigator.userAgent));

  if (isTouchDevice && typeof navigator.share === 'function' && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({
        files: [file],
        title: 'Image TDBG AI',
      });
      return 'shared';
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        return 'shared';
      }
      // Fall through to direct download
    }
  }

  triggerBlobDownload(blob, safeName);
  return 'downloaded';
}

/**
 * Copies the image to the system clipboard as a real PNG image (pasteable into WhatsApp, Word, Docs, etc.).
 */
export async function copyImageToClipboard(imageDataUrl: string): Promise<boolean> {
  if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
    return false;
  }
  const pngBlob = await convertImageToPngBlob(imageDataUrl);
  if (pngBlob.type !== 'image/png') return false;
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Shares the image as a real file via native Share Sheet,
 * falling back to downloading the image if native file sharing is unavailable (e.g., iframe / desktop).
 */
export async function shareImageFile(
  imageDataUrl: string,
  baseName = 'tdbg-omni',
  caption = 'Image créée avec TDBG AI'
): Promise<'shared' | 'downloaded'> {
  const blob = await convertImageToPngBlob(imageDataUrl);
  const ext = extensionForMime(blob.type);
  const safeName = `${baseName.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'tdbg-omni'}.${ext}`;
  const file = new File([blob], safeName, { type: blob.type || 'image/png' });

  if (typeof navigator.share === 'function' && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({
        files: [file],
        title: 'TDBG AI',
        text: caption.slice(0, 140),
      });
      return 'shared';
    } catch (err: any) {
      if (err?.name === 'AbortError') return 'shared';
    }
  }

  triggerBlobDownload(blob, safeName);
  return 'downloaded';
}

/**
 * Converts any generated image (SVG or raster) into a PNG base64 string for editing/remixing.
 */
export async function imageUrlToPngBase64(
  imageDataUrl: string
): Promise<{ dataBase64: string; mimeType: string }> {
  const pngBlob = await convertImageToPngBlob(imageDataUrl, 1024);
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Lecture de l’image impossible.'));
    reader.readAsDataURL(pngBlob);
  });
  const base64 = dataUrl.split(',')[1] || '';
  return { dataBase64: base64, mimeType: 'image/png' };
}

/**
 * Normalizes and compresses a data:image/* URL so it reliably fits inside Firestore
 * document size caps while preserving crisp visual quality.
 */
export async function compressImageForStorage(
  rawDataUrl: string,
  maxChars = 650000,
  initialMaxDim = 1024
): Promise<string | undefined> {
  if (typeof rawDataUrl !== 'string') return undefined;
  const normalized = rawDataUrl
    .trim()
    .replace(
      /^data:image\/(svg\+xml|png|jpeg|jpg|webp);charset=utf-8;base64,/i,
      'data:image/$1;base64,'
    );
  const validPrefix = /^data:image\/(svg\+xml|png|jpeg|jpg|webp);base64,/i;
  if (!validPrefix.test(normalized)) return undefined;
  if (normalized.length <= maxChars) return normalized;
  if (/^data:image\/svg\+xml;base64,/i.test(normalized)) {
    return normalized.length <= maxChars ? normalized : undefined;
  }
  if (typeof document === 'undefined') return undefined;

  const img = await new Promise<HTMLImageElement | null>((resolve) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => resolve(null);
    el.src = normalized;
  });
  if (!img || !img.naturalWidth || !img.naturalHeight) return undefined;

  const attempts: Array<{ maxDim: number; quality: number }> = [
    { maxDim: initialMaxDim, quality: 0.84 },
    { maxDim: Math.min(initialMaxDim, 896), quality: 0.76 },
    { maxDim: Math.min(initialMaxDim, 768), quality: 0.68 },
    { maxDim: Math.min(initialMaxDim, 640), quality: 0.58 },
    { maxDim: Math.min(initialMaxDim, 512), quality: 0.48 },
    { maxDim: Math.min(initialMaxDim, 384), quality: 0.42 },
  ];

  const canvas = document.createElement('canvas');
  try {
    for (const { maxDim, quality } of attempts) {
      const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
      const width = Math.max(1, Math.round(img.naturalWidth * scale));
      const height = Math.max(1, Math.round(img.naturalHeight * scale));
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return undefined;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      const jpegUrl = canvas.toDataURL('image/jpeg', quality);
      if (jpegUrl.length <= maxChars) return jpegUrl;
    }
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }

  return undefined;
}

