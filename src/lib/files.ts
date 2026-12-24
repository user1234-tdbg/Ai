import type { Attachment } from '../types/tdbg.ts';

const MAX_BYTES = 10 * 1024 * 1024; // 10 MB

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Impossible de lire le fichier.'));
    reader.readAsDataURL(file);
  });
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
}

export async function processUploadedFile(file: File): Promise<Attachment> {
  if (file.size > MAX_BYTES) {
    throw new Error(`"${file.name}" dépasse la limite de 10 Mo.`);
  }

  const base64 = await fileToBase64(file);
  const mimeType = file.type || 'application/octet-stream';
  const id = `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  // Images: native preview + base64
  if (mimeType.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(file.name)) {
    const safeMime = mimeType.startsWith('image/') ? mimeType : 'image/jpeg';
    return {
      id,
      name: file.name,
      mimeType: safeMime,
      size: file.size,
      kind: 'image',
      dataBase64: base64,
      previewUrl: `data:${safeMime};base64,${base64}`,
      summary: `Image · ${formatBytes(file.size)}`,
    };
  }

  // PDF: native Gemini document block
  if (mimeType === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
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

  // Office / CSV / Text / Code -> extract real content on server
  const resp = await fetch('/api/files/extract', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: file.name,
      mimeType,
      dataBase64: base64,
    }),
  });

  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    throw new Error(err.error || `Impossible d'extraire "${file.name}".`);
  }

  const data = await resp.json();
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
