import type { Attachment } from '../types/tdbg.ts';
import { registerAttachmentBase64, registerAttachmentBlob } from './attachmentCache.ts';

const MAX_BYTES = 15 * 1024 * 1024; // 15 MB
const MAX_IMAGE_DIM_DESKTOP = 1280;
const MAX_IMAGE_DIM_MOBILE = 1024;
const MAX_LOCAL_TEXT_CHARS = 120_000;

export function isLowMemoryOrMobileDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const dm = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
  return isMobile || (typeof dm === 'number' && dm <= 4);
}

export function getUploadConcurrency(): number {
  return isLowMemoryOrMobileDevice() ? 1 : 2;
}

function releaseCanvas(canvas: HTMLCanvasElement | null): void {
  if (!canvas) return;
  try {
    canvas.width = 0;
    canvas.height = 0;
  } catch {
    // Ignore cleanup failures
  }
}

const LOCAL_TEXT_EXT_RE =
  /\.(txt|md|markdown|csv|tsv|json|xml|svg|html?|css|scss|less|js|mjs|cjs|ts|tsx|jsx|py|java|c|cpp|cc|h|hpp|cs|go|rs|php|rb|sql|yaml|yml|toml|ini|env|log|sh|bash|bat|tex|latex|r|kt|swift)$/i;

const UNSUPPORTED_BINARY_EXT_RE =
  /\.(zip|rar|7z|tar|gz|mp3|mp4|wav|m4a|ogg|avi|mov|mkv|webm|exe|apk|dmg|iso)$/i;

const LEGACY_OFFICE_EXT_RE = /\.(doc|xls|ppt)$/i;

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number(code);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const n = parseInt(hex, 16);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
    });
}

function truncateText(str: string): string {
  if (str.length <= MAX_LOCAL_TEXT_CHARS) return str;
  return `${str.slice(0, MAX_LOCAL_TEXT_CHARS)}\n\n[... Document très volumineux : premiers ${MAX_LOCAL_TEXT_CHARS} caractères extraits ...]`;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

async function fileToBase64(file: File): Promise<string> {
  // Primary: native C++ FileReader (fast & zero JS loop overhead on Chromium/Safari)
  try {
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || '');
        const idx = result.indexOf(',');
        resolve(idx >= 0 ? result.slice(idx + 1) : result);
      };
      reader.onerror = () => reject(reader.error || new Error('FileReader error'));
      reader.readAsDataURL(file);
    });
  } catch {
    // Fallback: arrayBuffer() works reliably for Android/iOS content:// files
    try {
      const buf = await file.arrayBuffer();
      if (buf.byteLength === 0) {
        throw new Error(`"${file.name}" est vide ou inaccessible.`);
      }
      return arrayBufferToBase64(buf);
    } catch {
      throw new Error(
        `Impossible de lire "${file.name}". Essayez de l'enregistrer d'abord sur votre appareil avant de l'importer.`
      );
    }
  }
}

/** Reads only the first 16 bytes (< 1ms) to detect file type without encoding the whole file. */
async function sniffHeaderBytes(file: File): Promise<{
  mime: string | null;
  isZip: boolean;
  bytes: Uint8Array | null;
}> {
  try {
    const slice = await file.slice(0, 16).arrayBuffer();
    const bytes = new Uint8Array(slice);
    if (bytes.length >= 5) {
      // %PDF-
      if (
        bytes[0] === 0x25 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x44 &&
        bytes[3] === 0x46 &&
        bytes[4] === 0x2d
      ) {
        return { mime: 'application/pdf', isZip: false, bytes };
      }
    }
    if (bytes.length >= 4) {
      // PK\x03\x04 (OOXML: .docx, .xlsx, .pptx or generic zip)
      if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) {
        return { mime: 'application/zip', isZip: true, bytes };
      }
      // PNG: 89 50 4E 47
      if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
        return { mime: 'image/png', isZip: false, bytes };
      }
      // GIF: GIF8
      if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
        return { mime: 'image/gif', isZip: false, bytes };
      }
      // RIFF....WEBP
      if (
        bytes.length >= 12 &&
        bytes[0] === 0x52 &&
        bytes[1] === 0x49 &&
        bytes[2] === 0x46 &&
        bytes[3] === 0x46 &&
        bytes[8] === 0x57 &&
        bytes[9] === 0x45 &&
        bytes[10] === 0x42 &&
        bytes[11] === 0x50
      ) {
        return { mime: 'image/webp', isZip: false, bytes };
      }
    }
    if (bytes.length >= 3) {
      // JPEG: FF D8 FF
      if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
        return { mime: 'image/jpeg', isZip: false, bytes };
      }
    }
    return { mime: null, isZip: false, bytes };
  } catch {
    return { mime: null, isZip: false, bytes: null };
  }
}

async function isLikelyTextFile(file: File): Promise<boolean> {
  try {
    const buf = await file.slice(0, 4096).arrayBuffer();
    const bytes = new Uint8Array(buf);
    if (bytes.length === 0) return false;
    let nonText = 0;
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i];
      if (b === 0 || b < 0x09 || (b > 0x0d && b < 0x20)) {
        nonText++;
      }
    }
    return nonText / bytes.length <= 0.1;
  } catch {
    return false;
  }
}

function normalizeImageMime(mimeType: string, fileName: string): string {
  const lower = (mimeType || '').toLowerCase();
  if (lower === 'image/jpg' || lower === 'image/pjpeg') return 'image/jpeg';
  if (
    lower === 'image/png' ||
    lower === 'image/jpeg' ||
    lower === 'image/webp' ||
    lower === 'image/gif'
  ) {
    return lower;
  }
  if (/\.png$/i.test(fileName)) return 'image/png';
  if (/\.webp$/i.test(fileName)) return 'image/webp';
  if (/\.gif$/i.test(fileName)) return 'image/gif';
  return 'image/jpeg';
}

function isHeicFile(mimeType: string, fileName: string): boolean {
  return /^image\/hei[cf]$/i.test(mimeType || '') || /\.(heic|heif)$/i.test(fileName || '');
}

/**
 * Fast zero-decode image dimension reader (reads only the first 64 KB of the file, <1 ms).
 * Lets createImageBitmap() decode directly at target size without allocating 50-400 MB raw bitmaps in RAM.
 */
async function readImageDimensions(file: File): Promise<{ width: number; height: number } | null> {
  try {
    const slice = await file.slice(0, 65536).arrayBuffer();
    const view = new DataView(slice);
    const len = view.byteLength;
    if (len < 16) return null;

    // PNG: signature + IHDR width/height at offsets 16..23
    if (
      len >= 24 &&
      view.getUint32(0) === 0x89504e47 &&
      view.getUint32(4) === 0x0d0a1a0a
    ) {
      const w = view.getUint32(16);
      const h = view.getUint32(20);
      if (w > 0 && h > 0) return { width: w, height: h };
    }

    // GIF: GIF87a / GIF89a, little-endian uint16 at offsets 6 and 8
    if (view.getUint8(0) === 0x47 && view.getUint8(1) === 0x49 && view.getUint8(2) === 0x46) {
      const w = view.getUint16(6, true);
      const h = view.getUint16(8, true);
      if (w > 0 && h > 0) return { width: w, height: h };
    }

    // WebP: RIFF....WEBP (VP8X / VP8L / VP8)
    if (
      len >= 30 &&
      view.getUint32(0) === 0x52494646 &&
      view.getUint32(8) === 0x57454250
    ) {
      const chunk = view.getUint32(12);
      if (chunk === 0x56503858 && len >= 30) {
        const w = 1 + (view.getUint8(24) | (view.getUint8(25) << 8) | (view.getUint8(26) << 16));
        const h = 1 + (view.getUint8(27) | (view.getUint8(28) << 8) | (view.getUint8(29) << 16));
        if (w > 0 && h > 0) return { width: w, height: h };
      }
      if (chunk === 0x56503820 && len >= 30) {
        const w = view.getUint16(26, true) & 0x3fff;
        const h = view.getUint16(28, true) & 0x3fff;
        if (w > 0 && h > 0) return { width: w, height: h };
      }
    }

    // JPEG: scan SOF0..SOF3 / SOF5..SOF7 / SOF9..SOF11 markers
    if (view.getUint16(0) === 0xffd8) {
      let offset = 2;
      while (offset + 9 < len) {
        if (view.getUint8(offset) !== 0xff) {
          offset++;
          continue;
        }
        const marker = view.getUint8(offset + 1);
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
          offset += 2;
          continue;
        }
        if (marker === 0xd9 || marker === 0xda) break;
        const segLen = view.getUint16(offset + 2);
        if (segLen < 2) break;
        if (
          (marker >= 0xc0 && marker <= 0xc3) ||
          (marker >= 0xc5 && marker <= 0xc7) ||
          (marker >= 0xc9 && marker <= 0xcb)
        ) {
          const h = view.getUint16(offset + 5);
          const w = view.getUint16(offset + 7);
          if (w > 0 && h > 0) return { width: w, height: h };
          break;
        }
        offset += 2 + segLen;
      }
    }
  } catch {
    // Fallback to standard decode
  }
  return null;
}

function drawBitmapOrImageToOutput(
  source: CanvasImageSource,
  natW: number,
  natH: number,
  safeMime: string,
  fileSize: number,
  maxDim: number,
  quality: number,
  thumbMaxDim: number
): { base64: string; mimeType: string; previewUrl: string } | null {
  const safeW = natW || 1;
  const safeH = natH || 1;
  const scale = Math.min(1, maxDim / Math.max(safeW, safeH));
  const width = Math.max(1, Math.round(safeW * scale));
  const height = Math.max(1, Math.round(safeH * scale));
  let canvas: HTMLCanvasElement | null = null;
  let tCanvas: HTMLCanvasElement | null = null;
  try {
    canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(source, 0, 0, width, height);
    const keepPng = safeMime === 'image/png' && fileSize < 200_000;
    const outMime = keepPng ? 'image/png' : 'image/jpeg';
    const dataUrl = canvas.toDataURL(outMime, keepPng ? undefined : quality);
    const commaIdx = dataUrl.indexOf(',');
    const outBase64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : '';
    if (!outBase64) return null;

    let previewUrl = dataUrl;
    if (Math.max(width, height) > thumbMaxDim && outBase64.length > 50_000) {
      const tScale = thumbMaxDim / Math.max(width, height);
      tCanvas = document.createElement('canvas');
      tCanvas.width = Math.max(1, Math.round(width * tScale));
      tCanvas.height = Math.max(1, Math.round(height * tScale));
      const tCtx = tCanvas.getContext('2d');
      if (tCtx) {
        tCtx.drawImage(canvas, 0, 0, tCanvas.width, tCanvas.height);
        previewUrl = tCanvas.toDataURL('image/jpeg', 0.6);
      }
    }
    return { base64: outBase64, mimeType: outMime, previewUrl };
  } catch {
    return null;
  } finally {
    releaseCanvas(tCanvas);
    releaseCanvas(canvas);
  }
}

/**
 * Downscales and compresses photos client-side using minimal peak RAM:
 * - Reads image header dimensions (<1 ms) so createImageBitmap() decodes directly at target size.
 * - Immediately closes ImageBitmap and zeroes Canvas backing stores to free Android/mobile GPU RAM.
 * - Uses adaptive limits (<=1024px on mobile/low-memory devices, <=1280px on desktop).
 */
async function compressImageAndThumb(
  file: File,
  safeMime: string
): Promise<{ base64: string; mimeType: string; previewUrl: string }> {
  const lowMem = isLowMemoryOrMobileDevice();
  const maxDim = lowMem ? MAX_IMAGE_DIM_MOBILE : MAX_IMAGE_DIM_DESKTOP;
  const quality = lowMem ? 0.72 : 0.78;
  const thumbMaxDim = lowMem ? 320 : 480;
  const heic = isHeicFile(file.type, file.name);
  const needsConvert =
    heic ||
    file.size > 160 * 1024 ||
    !/^image\/(jpeg|png|webp|gif)$/i.test(file.type || '');

  if (!needsConvert || typeof document === 'undefined') {
    const rawBase64 = await fileToBase64(file);
    const previewUrl = await buildImageThumbnail(rawBase64, safeMime);
    return { base64: rawBase64, mimeType: safeMime, previewUrl };
  }

  // Fast, low-RAM path: decode directly at target size with createImageBitmap
  if (typeof createImageBitmap === 'function' && !heic) {
    const dims = await readImageDimensions(file);
    const bitmapAttempts: Array<{ dim: number; q: number }> = [
      { dim: maxDim, q: quality },
      { dim: 768, q: 0.62 },
    ];
    for (const attempt of bitmapAttempts) {
      let bitmap: ImageBitmap | null = null;
      try {
        const opts: ImageBitmapOptions = { imageOrientation: 'from-image' };
        if (dims && Math.max(dims.width, dims.height) > attempt.dim) {
          const scale = attempt.dim / Math.max(dims.width, dims.height);
          opts.resizeWidth = Math.max(1, Math.round(dims.width * scale));
          opts.resizeHeight = Math.max(1, Math.round(dims.height * scale));
          opts.resizeQuality = 'medium';
        }
        bitmap = await createImageBitmap(file, opts).catch(() =>
          createImageBitmap(file)
        );
        const result = drawBitmapOrImageToOutput(
          bitmap,
          bitmap.width,
          bitmap.height,
          safeMime,
          file.size,
          attempt.dim,
          attempt.q,
          thumbMaxDim
        );
        if (result) return result;
      } catch {
        // Retry with smaller dimensions or fall through to HTMLImageElement
      } finally {
        if (bitmap) {
          try {
            bitmap.close();
          } catch {
            // Ignore close error
          }
        }
      }
    }
  }

  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    let settled = false;
    const finish = (res: { base64: string; mimeType: string; previewUrl: string }) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      URL.revokeObjectURL(objectUrl);
      resolve(res);
    };
    const fallbackToRaw = async () => {
      // Never double-decode very large raw images into base64 on mobile (causes OS out-of-memory kill)
      if (file.size > 2_500_000) {
        fail(
          new Error(
            `Mémoire insuffisante sur votre appareil pour traiter "${file.name}". Essayez d'importer une seule photo à la fois ou de réduire sa résolution.`
          )
        );
        return;
      }
      try {
        const rawBase64 = await fileToBase64(file);
        finish({
          base64: rawBase64,
          mimeType: safeMime,
          previewUrl: `data:${safeMime};base64,${rawBase64}`,
        });
      } catch (err) {
        fail(err instanceof Error ? err : new Error(`Impossible de lire "${file.name}".`));
      }
    };
    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      URL.revokeObjectURL(objectUrl);
      reject(err);
    };
    const timer = window.setTimeout(() => {
      if (heic) {
        fail(
          new Error(
            `"${file.name}" (HEIC) n'a pas pu être converti. Essayez une photo JPG ou une capture d'écran.`
          )
        );
      } else {
        void fallbackToRaw();
      }
    }, 8000);

    img.onload = () => {
      try {
        const res =
          drawBitmapOrImageToOutput(
            img,
            img.naturalWidth,
            img.naturalHeight,
            safeMime,
            file.size,
            maxDim,
            quality,
            thumbMaxDim
          ) ||
          drawBitmapOrImageToOutput(
            img,
            img.naturalWidth,
            img.naturalHeight,
            safeMime,
            file.size,
            768,
            0.62,
            280
          );
        if (!res) {
          void fallbackToRaw();
          return;
        }
        finish(res);
      } catch {
        void fallbackToRaw();
      }
    };
    img.onerror = () => {
      if (heic) {
        fail(
          new Error(
            `Le format HEIC de "${file.name}" n'est pas supporté par ce navigateur. Convertissez-la en JPG ou prenez une capture d'écran.`
          )
        );
      } else {
        void fallbackToRaw();
      }
    };
    img.src = objectUrl;
  });
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
}

async function buildImageThumbnail(base64: string, mimeType: string): Promise<string> {
  const fullDataUrl = `data:${mimeType};base64,${base64}`;
  if (typeof document === 'undefined' || base64.length <= 70_000) {
    return fullDataUrl;
  }
  return new Promise((resolve) => {
    const img = new Image();
    let settled = false;
    const finish = (url: string) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(url);
    };
    const timer = window.setTimeout(() => finish(fullDataUrl), 4000);
    img.onload = () => {
      let canvas: HTMLCanvasElement | null = null;
      try {
        const maxSide = isLowMemoryOrMobileDevice() ? 320 : 480;
        const scale = Math.min(
          1,
          maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1)
        );
        const width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
        const height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
        canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return finish(fullDataUrl);
        ctx.drawImage(img, 0, 0, width, height);
        finish(canvas.toDataURL('image/jpeg', 0.64));
      } catch {
        finish(fullDataUrl);
      } finally {
        releaseCanvas(canvas);
      }
    };
    img.onerror = () => finish(fullDataUrl);
    img.src = fullDataUrl;
  });
}

function stripSlideXml(xml: string): string {
  return decodeXmlEntities(
    xml
      .replace(/<a:br\s*\/?>/gi, '\n')
      .replace(/<\/a:p>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n\s*\n+/g, '\n')
      .trim()
  );
}

function extractDocxXml(xml: string): string {
  // Preserve paragraph breaks, tabs, line breaks, and table row separators
  const normalized = xml
    .replace(/<w:tab\b[^>]*\/>/gi, '\t')
    .replace(/<w:br\b[^>]*\/>/gi, '\n')
    .replace(/<\/w:tc>/gi, ' | ')
    .replace(/<\/w:tr>/gi, '\n')
    .replace(/<\/w:p>/gi, '\n');

  const tMatches = normalized.match(/<w:t(?:\s[^>]*)?>[\s\S]*?<\/w:t>|\n|\t| \| /g);
  if (tMatches && tMatches.length > 0) {
    const joined = tMatches
      .map((tok) => {
        if (tok === '\n' || tok === '\t' || tok === ' | ') return tok;
        return decodeXmlEntities(tok.replace(/<[^>]+>/g, ''));
      })
      .join('');
    return joined
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/ \| \n/g, '\n')
      .trim();
  }
  return decodeXmlEntities(normalized.replace(/<[^>]+>/g, ' ').replace(/[ \t]+/g, ' ')).trim();
}

/**
 * Ultra-fast client-side OOXML extraction (.docx, .xlsx, .pptx) using lazy JSZip.
 * Runs locally in ~10–40ms with zero Base64 bloat, zero server upload, and works offline.
 */
async function extractOfficeClientSide(
  file: File
): Promise<{ kind: Attachment['kind']; extractedText: string; summary: string } | null> {
  const { default: JSZip } = await import('jszip');
  const buf = await file.arrayBuffer();
  const zip = await JSZip.loadAsync(buf);

  // Word (.docx)
  const docFile = zip.files['word/document.xml'];
  if (docFile) {
    const extraParts: string[] = [];
    const headerKeys = Object.keys(zip.files)
      .filter((k) => /^word\/(header|footer)\d*\.xml$/i.test(k))
      .sort()
      .slice(0, 6);
    const [mainXml, ...hdrXmls] = await Promise.all([
      docFile.async('string'),
      ...headerKeys.map((k) => zip.files[k].async('string')),
    ]);
    for (const hXml of hdrXmls) {
      const hTxt = extractDocxXml(hXml);
      if (hTxt && hTxt.length < 400) extraParts.push(hTxt);
    }
    const bodyText = extractDocxXml(mainXml);
    const fullText = bodyText || extraParts.join('\n');
    const words = fullText ? fullText.split(/\s+/).length : 0;
    return {
      kind: 'document',
      extractedText: truncateText(fullText),
      summary: `Word (.docx) · ~${words} mots extraits`,
    };
  }

  // Excel (.xlsx)
  const sheetFiles = Object.keys(zip.files)
    .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
    .sort((a, b) => {
      const na = parseInt(a.match(/(\d+)/)?.[1] || '0', 10);
      const nb = parseInt(b.match(/(\d+)/)?.[1] || '0', 10);
      return na - nb;
    });
  if (sheetFiles.length > 0 || zip.files['xl/workbook.xml']) {
    const sharedStrings: string[] = [];
    const ssFile = zip.files['xl/sharedStrings.xml'];
    const wbFile = zip.files['xl/workbook.xml'];
    const targetSheets = sheetFiles.slice(0, 25);

    const [ssXml, wbXml, ...sheetXmls] = await Promise.all([
      ssFile ? ssFile.async('string') : Promise.resolve(''),
      wbFile ? wbFile.async('string') : Promise.resolve(''),
      ...targetSheets.map((k) => zip.files[k].async('string')),
    ]);

    if (ssXml) {
      const siMatches = ssXml.match(/<si[\s\S]*?<\/si>/g) || [];
      for (const si of siMatches) {
        const cleanedSi = si.replace(/<rPh[\s\S]*?<\/rPh>/g, '');
        const tMatches = cleanedSi.match(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g) || [];
        sharedStrings.push(
          tMatches.map((t) => decodeXmlEntities(t.replace(/<[^>]+>/g, ''))).join('')
        );
      }
    }

    const sheetNames: string[] = [];
    if (wbXml) {
      const sheetTags = wbXml.match(/<sheet\b[^>]*>/g) || [];
      for (const tag of sheetTags) {
        const m = tag.match(/\bname="([^"]+)"/);
        if (m) sheetNames.push(decodeXmlEntities(m[1]));
      }
    }

    const sections: string[] = [];
    let totalRows = 0;
    let totalChars = 0;

    for (let i = 0; i < sheetXmls.length; i++) {
      const xml = sheetXmls[i];
      const rowMatches = xml.match(/<row\b[\s\S]*?<\/row>/g) || [];
      totalRows += rowMatches.length;
      if (totalChars >= MAX_LOCAL_TEXT_CHARS) break;

      const lines: string[] = [];
      for (const rowXml of rowMatches.slice(0, 1000)) {
        const cellMatches = rowXml.match(/<c\b[^>]*\/>|<c\b[^>]*>[\s\S]*?<\/c>/g) || [];
        const values: string[] = [];
        for (const cellXml of cellMatches) {
          if (cellXml.endsWith('/>')) continue;
          const typeMatch = cellXml.match(/\bt="([^"]+)"/);
          const cellType = typeMatch?.[1] || '';
          const valMatch = cellXml.match(/<v[^>]*>([\s\S]*?)<\/v>/);
          const inlineBlock = cellXml.match(/<is\b[^>]*>([\s\S]*?)<\/is>/);
          if (cellType === 's' && valMatch) {
            values.push(sharedStrings[parseInt(valMatch[1], 10)] ?? '');
          } else if (cellType === 'inlineStr' && inlineBlock) {
            const tParts = inlineBlock[1].match(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g) || [];
            values.push(tParts.map((t) => decodeXmlEntities(t.replace(/<[^>]+>/g, ''))).join(''));
          } else if (valMatch) {
            values.push(decodeXmlEntities(valMatch[1]));
          }
        }
        const line = values.join(' | ').trim();
        if (line) {
          lines.push(line);
          totalChars += line.length + 1;
          if (totalChars >= MAX_LOCAL_TEXT_CHARS) break;
        }
      }
      const title = sheetNames[i] || `Feuille ${i + 1}`;
      sections.push(`### Feuille : ${title} (${rowMatches.length} lignes)\n${lines.join('\n')}`);
    }

    return {
      kind: 'spreadsheet',
      extractedText: truncateText(sections.join('\n\n')),
      summary: `Excel (.xlsx) · ${sheetFiles.length} feuille(s), ~${totalRows} lignes`,
    };
  }

  // PowerPoint (.pptx)
  const slideFiles = Object.keys(zip.files)
    .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
    .sort((a, b) => {
      const na = parseInt(a.match(/(\d+)/)?.[1] || '0', 10);
      const nb = parseInt(b.match(/(\d+)/)?.[1] || '0', 10);
      return na - nb;
    });
  if (slideFiles.length > 0) {
    const targetSlides = slideFiles.slice(0, 120);
    const slideXmls = await Promise.all(targetSlides.map((k) => zip.files[k].async('string')));
    const slides: string[] = [];
    let totalChars = 0;
    for (let i = 0; i < targetSlides.length; i++) {
      const cleaned = stripSlideXml(slideXmls[i]);
      const num = targetSlides[i].match(/(\d+)/)?.[1] || '?';
      if (cleaned) {
        slides.push(`### Diapositive ${num}\n${cleaned}`);
        totalChars += cleaned.length + 20;
        if (totalChars >= MAX_LOCAL_TEXT_CHARS) break;
      }
    }
    return {
      kind: 'presentation',
      extractedText: truncateText(slides.join('\n\n')),
      summary: `PowerPoint (.pptx) · ${slideFiles.length} diapositive(s) lue(s)`,
    };
  }

  return null;
}

async function parseErrorResponse(resp: Response, fallback: string): Promise<string> {
  if (resp.status === 404) {
    return 'Service de lecture de fichiers introuvable (404). Vérifiez que l’application est bien redéployée avec son serveur API.';
  }
  if (resp.status === 413) {
    return 'Ce fichier est trop volumineux pour être traité. Réduisez sa taille ou convertissez-le en PDF plus léger.';
  }
  if (resp.status === 429) {
    return 'Trop de requêtes simultanées. Patientez quelques secondes et réessayez.';
  }
  const raw = await resp.text().catch(() => '');
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) {
      return parsed.error.trim();
    }
  } catch {
    // Non-JSON HTML gateway response — fall through to clean French fallback
  }
  if (resp.status >= 502 && resp.status <= 504) {
    return 'Le serveur met trop de temps à répondre. Réessayez dans un instant.';
  }
  return fallback;
}

async function extractOnServerWithRetry(payload: {
  name: string;
  mimeType: string;
  dataBase64: string;
}): Promise<{ kind?: Attachment['kind']; extractedText?: string; summary?: string }> {
  let lastErr: Error | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 15000);
    try {
      const resp = await fetch('/api/files/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify(payload),
      });
      if (!resp.ok) {
        const msg = await parseErrorResponse(
          resp,
          `Impossible d'extraire "${payload.name}".`
        );
        if (resp.status >= 400 && resp.status < 500 && resp.status !== 429) {
          throw new Error(msg);
        }
        lastErr = new Error(msg);
      } else {
        const raw = await resp.text();
        return JSON.parse(raw);
      }
    } catch (err) {
      const isAbort = (err as Error)?.name === 'AbortError';
      if (isAbort) {
        lastErr = new Error(`Délai dépassé lors de la lecture de "${payload.name}".`);
      } else if (err instanceof Error) {
        lastErr = err;
        if (/format|endommagé|protégé|trop volumineux|limite/i.test(err.message)) {
          throw err;
        }
      } else {
        lastErr = new Error(`Impossible de lire "${payload.name}".`);
      }
    } finally {
      window.clearTimeout(timer);
    }
    if (attempt === 0) {
      await new Promise((r) => window.setTimeout(r, 300));
    }
  }
  throw lastErr || new Error(`Impossible d'extraire "${payload.name}".`);
}

async function readFileAsLocalText(
  file: File,
  id: string,
  mimeType: string
): Promise<Attachment> {
  let rawText = '';
  try {
    rawText = await file.text();
  } catch {
    const buf = await file.arrayBuffer();
    rawText = new TextDecoder('utf-8', { fatal: false }).decode(buf);
  }
  const lowerName = file.name.toLowerCase();
  const isCsv = /\.(csv|tsv)$/i.test(lowerName) || mimeType === 'text/csv';
  const trimmed = truncateText(rawText);
  const lines = rawText ? rawText.split(/\r?\n/).length : 0;
  registerAttachmentBlob(id, file, file.name, mimeType || 'text/plain');
  return {
    id,
    name: file.name,
    mimeType: mimeType || 'text/plain',
    size: file.size,
    kind: isCsv ? 'spreadsheet' : 'text',
    extractedText: trimmed,
    summary: isCsv ? `Tableau CSV · ${lines} ligne(s)` : `Texte/Code · ${lines} ligne(s)`,
  };
}

export async function processUploadedFile(file: File): Promise<Attachment> {
  if (file.size === 0) {
    throw new Error(`"${file.name}" est vide.`);
  }
  if (file.size > MAX_BYTES) {
    throw new Error(`"${file.name}" dépasse la limite de 15 Mo.`);
  }

  const mimeType = file.type || 'application/octet-stream';
  const lowerName = file.name.toLowerCase();
  const id = `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  // 0. Reject unsupported binary & legacy Office formats in 0ms (zero bytes read)
  if (LEGACY_OFFICE_EXT_RE.test(lowerName)) {
    throw new Error(
      `L'ancien format "${file.name}" n'est pas lisible directement. Convertissez-le en .docx, .xlsx, .pptx ou PDF.`
    );
  }
  if (UNSUPPORTED_BINARY_EXT_RE.test(lowerName)) {
    throw new Error(
      `Le format de "${file.name}" n'est pas pris en charge directement. Envoyez un PDF, une image, un document Office (.docx/.xlsx/.pptx) ou un fichier texte.`
    );
  }

  // 1. Plain text / CSV / TSV / JSON / SVG / Code -> read locally in ~1ms (offline-ready)
  const isKnownText =
    LOCAL_TEXT_EXT_RE.test(lowerName) ||
    mimeType.startsWith('text/') ||
    mimeType === 'application/json' ||
    mimeType === 'application/xml' ||
    mimeType === 'image/svg+xml';
  if (isKnownText) {
    return readFileAsLocalText(file, id, mimeType);
  }

  // 2. Images -> hardware-accelerated off-main-thread compression + thumbnail in ONE pass
  if (
    mimeType.startsWith('image/') ||
    /\.(png|jpe?g|webp|gif|heic|heif|avif|bmp)$/i.test(lowerName)
  ) {
    const initialMime = normalizeImageMime(mimeType, file.name);
    const optimized = await compressImageAndThumb(file, initialMime);
    registerAttachmentBase64(id, optimized.base64, optimized.mimeType, file.name);
    return {
      id,
      name: file.name,
      mimeType: optimized.mimeType,
      size: file.size,
      kind: 'image',
      dataBase64: optimized.base64,
      previewUrl: optimized.previewUrl,
      summary: `Image · ${formatBytes(file.size)}`,
    };
  }

  // 3. PDF -> native Gemini document block (zero server parsing overhead)
  if (mimeType === 'application/pdf' || lowerName.endsWith('.pdf')) {
    const base64 = await fileToBase64(file);
    registerAttachmentBlob(id, file.slice(0, file.size, 'application/pdf'), file.name, 'application/pdf');
    return {
      id,
      name: file.name,
      mimeType: 'application/pdf',
      size: file.size,
      kind: 'pdf',
      dataBase64: base64,
      summary: `PDF · ${formatBytes(file.size)}`,
    };
  }

  // 4. Office (.docx, .xlsx, .pptx) -> blazingly fast local JSZip extraction (~10-40ms, zero upload)
  const isKnownOffice =
    /\.(docx|xlsx|pptx)$/i.test(lowerName) ||
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    mimeType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
    mimeType === 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

  if (isKnownOffice) {
    registerAttachmentBlob(id, file, file.name, mimeType || 'application/octet-stream');
    try {
      const local = await extractOfficeClientSide(file);
      if (local) {
        return {
          id,
          name: file.name,
          mimeType,
          size: file.size,
          kind: local.kind,
          extractedText: local.extractedText,
          summary: local.summary,
        };
      }
    } catch {
      // Fall through to server extractor fallback for edge-case Office files
    }
    const base64 = await fileToBase64(file);
    const data = await extractOnServerWithRetry({
      name: file.name,
      mimeType,
      dataBase64: base64,
    });
    return {
      id,
      name: file.name,
      mimeType,
      size: file.size,
      kind: data.kind || 'document',
      extractedText: data.extractedText,
      summary: data.summary || formatBytes(file.size),
    };
  }

  // 5. Generic/extensionless files (common on Android/WhatsApp/Drive) -> sniff first 16 bytes in <1ms
  const sniff = await sniffHeaderBytes(file);
  if (sniff.mime === 'application/pdf') {
    const base64 = await fileToBase64(file);
    registerAttachmentBlob(id, file.slice(0, file.size, 'application/pdf'), file.name, 'application/pdf');
    return {
      id,
      name: file.name,
      mimeType: 'application/pdf',
      size: file.size,
      kind: 'pdf',
      dataBase64: base64,
      summary: `PDF · ${formatBytes(file.size)}`,
    };
  }
  if (sniff.mime && sniff.mime.startsWith('image/')) {
    const initialMime = normalizeImageMime(sniff.mime, file.name);
    const optimized = await compressImageAndThumb(file, initialMime);
    registerAttachmentBase64(id, optimized.base64, optimized.mimeType, file.name);
    return {
      id,
      name: file.name,
      mimeType: optimized.mimeType,
      size: file.size,
      kind: 'image',
      dataBase64: optimized.base64,
      previewUrl: optimized.previewUrl,
      summary: `Image · ${formatBytes(file.size)}`,
    };
  }
  if (sniff.isZip) {
    try {
      const local = await extractOfficeClientSide(file);
      if (local) {
        registerAttachmentBlob(id, file, file.name, mimeType || 'application/octet-stream');
        return {
          id,
          name: file.name,
          mimeType,
          size: file.size,
          kind: local.kind,
          extractedText: local.extractedText,
          summary: local.summary,
        };
      }
    } catch {
      // Not a valid OOXML office archive
    }
    throw new Error(
      `Le format de "${file.name}" n'est pas pris en charge directement. Envoyez un PDF, une image, un document Office (.docx/.xlsx/.pptx) ou un fichier texte.`
    );
  }

  // 6. Unknown extension that looks like plain text -> read locally in ~1ms
  if (await isLikelyTextFile(file)) {
    return readFileAsLocalText(file, id, mimeType);
  }

  throw new Error(
    `Le format binaire de "${file.name}" n'est pas lisible directement. Envoyez un PDF, une image, un document Office (.docx/.xlsx/.pptx) ou un fichier texte.`
  );
}
