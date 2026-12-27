import type { Attachment } from '../types/tdbg.ts';

const MAX_BYTES = 15 * 1024 * 1024; // 15 MB
const MAX_IMAGE_DIM = 1500;
const MAX_LOCAL_TEXT_CHARS = 120_000;

const LOCAL_TEXT_EXT_RE =
  /\.(txt|md|markdown|csv|tsv|json|xml|html?|css|scss|less|js|mjs|cjs|ts|tsx|jsx|py|java|c|cpp|cc|h|hpp|cs|go|rs|php|rb|sql|yaml|yml|toml|ini|env|log|sh|bash|bat|tex|latex|r|kt|swift)$/i;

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
  // Primary: FileReader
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
    // Fallback: arrayBuffer() works reliably for many Android/iOS content:// files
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

function sniffMimeFromBase64(b64: string): string | null {
  const head = b64.slice(0, 24);
  if (head.startsWith('JVBERi0')) return 'application/pdf'; // %PDF-
  if (head.startsWith('/9j/')) return 'image/jpeg'; // FF D8 FF
  if (head.startsWith('iVBORw0KGgo')) return 'image/png'; // PNG header
  if (head.startsWith('R0lGOD')) return 'image/gif'; // GIF header
  if (head.startsWith('UklGR')) return 'image/webp'; // RIFF...WEBP
  return null;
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
 * Downscales and compresses photos client-side (<=1500px, JPEG 0.80) so multi-photo
 * uploads are fast, reliable, crisp for handwritten math, and stay well under body limits.
 */
async function compressImageIfNeeded(
  file: File,
  fallbackBase64: string,
  safeMime: string
): Promise<{ base64: string; mimeType: string }> {
  const heic = isHeicFile(file.type, file.name);
  const needsConvert =
    heic ||
    file.size > 220 * 1024 ||
    !/^image\/(jpeg|png|webp|gif)$/i.test(file.type || '');
  if (!needsConvert || typeof document === 'undefined') {
    return { base64: fallbackBase64, mimeType: safeMime };
  }

  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    let settled = false;
    const finish = (res: { base64: string; mimeType: string }) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      URL.revokeObjectURL(objectUrl);
      resolve(res);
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
        finish({ base64: fallbackBase64, mimeType: safeMime });
      }
    }, 10000);

    img.onload = () => {
      try {
        const scale = Math.min(
          1,
          MAX_IMAGE_DIM / Math.max(img.naturalWidth || 1, img.naturalHeight || 1)
        );
        const width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
        const height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          return finish({ base64: fallbackBase64, mimeType: safeMime });
        }
        ctx.drawImage(img, 0, 0, width, height);
        const keepPng = safeMime === 'image/png' && file.size < 220_000;
        const outMime = keepPng ? 'image/png' : 'image/jpeg';
        const dataUrl = canvas.toDataURL(outMime, keepPng ? undefined : 0.8);
        const commaIdx = dataUrl.indexOf(',');
        const outBase64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : fallbackBase64;
        finish({ base64: outBase64, mimeType: outMime });
      } catch {
        finish({ base64: fallbackBase64, mimeType: safeMime });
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
        finish({ base64: fallbackBase64, mimeType: safeMime });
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
    const timer = window.setTimeout(() => finish(fullDataUrl), 6000);
    img.onload = () => {
      try {
        const maxSide = 480;
        const scale = Math.min(
          1,
          maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1)
        );
        const width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
        const height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return finish(fullDataUrl);
        ctx.drawImage(img, 0, 0, width, height);
        finish(canvas.toDataURL('image/jpeg', 0.68));
      } catch {
        finish(fullDataUrl);
      }
    };
    img.onerror = () => finish(fullDataUrl);
    img.src = fullDataUrl;
  });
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
    const timer = window.setTimeout(() => controller.abort(), 30000);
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
        // Do not retry client-side format/size errors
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
        // Stop retrying deterministic format errors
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
      await new Promise((r) => window.setTimeout(r, 400));
    }
  }
  throw lastErr || new Error(`Impossible d'extraire "${payload.name}".`);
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

  // 1. Plain text / CSV / TSV / JSON / Code -> read locally in 0ms (no network error, works offline)
  const isLocalText =
    LOCAL_TEXT_EXT_RE.test(lowerName) ||
    mimeType.startsWith('text/') ||
    mimeType === 'application/json' ||
    mimeType === 'application/xml';
  if (isLocalText) {
    let rawText = '';
    try {
      rawText = await file.text();
    } catch {
      const buf = await file.arrayBuffer();
      rawText = new TextDecoder('utf-8', { fatal: false }).decode(buf);
    }
    const isCsv = /\.(csv|tsv)$/i.test(lowerName) || mimeType === 'text/csv';
    const trimmed =
      rawText.length > MAX_LOCAL_TEXT_CHARS
        ? `${rawText.slice(0, MAX_LOCAL_TEXT_CHARS)}\n\n[... Fichier volumineux : premiers ${MAX_LOCAL_TEXT_CHARS} caractères extraits ...]`
        : rawText;
    const lines = rawText ? rawText.split(/\r?\n/).length : 0;
    return {
      id,
      name: file.name,
      mimeType,
      size: file.size,
      kind: isCsv ? 'spreadsheet' : 'text',
      extractedText: trimmed,
      summary: isCsv ? `Tableau CSV · ${lines} ligne(s)` : `Texte/Code · ${lines} ligne(s)`,
    };
  }

  // 2. Reject legacy binary Office formats immediately with clear guidance
  if (/\.(doc|xls|ppt)$/i.test(lowerName)) {
    throw new Error(
      `L'ancien format "${file.name}" n'est pas lisible directement. Convertissez-le en .docx, .xlsx, .pptx ou PDF.`
    );
  }

  const base64 = await fileToBase64(file);
  const sniffedMime = sniffMimeFromBase64(base64);
  const effectiveMime =
    mimeType && mimeType !== 'application/octet-stream'
      ? mimeType
      : sniffedMime || mimeType;

  // 3. Images: normalize + compress cleanly for fast, reliable multimodal analysis
  if (
    effectiveMime.startsWith('image/') ||
    /\.(png|jpe?g|webp|gif|heic|heif|avif|bmp)$/i.test(lowerName)
  ) {
    const initialMime = normalizeImageMime(effectiveMime, file.name);
    const optimized = await compressImageIfNeeded(file, base64, initialMime);
    const previewUrl = await buildImageThumbnail(optimized.base64, optimized.mimeType);
    return {
      id,
      name: file.name,
      mimeType: optimized.mimeType,
      size: file.size,
      kind: 'image',
      dataBase64: optimized.base64,
      previewUrl,
      summary: `Image · ${formatBytes(file.size)}`,
    };
  }

  // 4. PDF: native Gemini document block (also catch extensionless PDFs via magic bytes)
  if (effectiveMime === 'application/pdf' || lowerName.endsWith('.pdf')) {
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

  // 5. Office (.docx, .xlsx, .pptx) and other files -> extract on server with timeout + retry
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
    kind: data.kind || 'text',
    extractedText: data.extractedText,
    summary: data.summary || formatBytes(file.size),
  };
}
