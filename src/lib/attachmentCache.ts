import type { Attachment } from '../types/tdbg.ts';

function isLowMemoryOrMobile(): boolean {
  if (typeof navigator === 'undefined') return false;
  const dm = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
  return isMobile || (typeof dm === 'number' && dm <= 4);
}

export interface CachedAttachmentEntry {
  url: string;
  mimeType: string;
  name: string;
  size: number;
  blob: Blob;
}

const MAX_ENTRIES_MOBILE = 16;
const MAX_ENTRIES_DESKTOP = 30;
const MAX_BYTES_MOBILE = 24 * 1024 * 1024;
const MAX_BYTES_DESKTOP = 64 * 1024 * 1024;

const cache = new Map<string, CachedAttachmentEntry>();
let totalBytes = 0;

function getLimits(): { maxEntries: number; maxBytes: number } {
  if (isLowMemoryOrMobile()) {
    return { maxEntries: MAX_ENTRIES_MOBILE, maxBytes: MAX_BYTES_MOBILE };
  }
  return { maxEntries: MAX_ENTRIES_DESKTOP, maxBytes: MAX_BYTES_DESKTOP };
}

function evictIfNeeded(): void {
  const { maxEntries, maxBytes } = getLimits();
  while (cache.size > maxEntries || totalBytes > maxBytes) {
    const oldestKey = cache.keys().next().value;
    if (!oldestKey) break;
    const entry = cache.get(oldestKey);
    cache.delete(oldestKey);
    if (entry) {
      totalBytes = Math.max(0, totalBytes - entry.size);
      try {
        URL.revokeObjectURL(entry.url);
      } catch {
        // Ignore revoke errors
      }
    }
  }
}

export function registerAttachmentBlob(
  id: string,
  blob: Blob,
  name: string,
  mimeType: string
): string | null {
  if (!id || !blob || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return null;
  }
  try {
    const existing = cache.get(id);
    if (existing) {
      cache.delete(id);
      totalBytes = Math.max(0, totalBytes - existing.size);
      try {
        URL.revokeObjectURL(existing.url);
      } catch {
        // Ignore revoke errors
      }
    }
    const url = URL.createObjectURL(blob);
    const size = Math.max(0, blob.size || 0);
    cache.set(id, {
      url,
      mimeType: mimeType || blob.type || 'application/octet-stream',
      name,
      size,
      blob,
    });
    totalBytes += size;
    evictIfNeeded();
    return url;
  } catch {
    return null;
  }
}

function base64ToBlob(base64: string, mimeType: string): Blob | null {
  try {
    const clean = base64.includes(',') ? base64.split(',')[1] || '' : base64;
    const binary = atob(clean);
    const len = binary.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mimeType || 'application/octet-stream' });
  } catch {
    return null;
  }
}

export function registerAttachmentBase64(
  id: string,
  base64: string,
  mimeType: string,
  name: string
): string | null {
  if (!id || !base64) return null;
  const blob = base64ToBlob(base64, mimeType);
  if (!blob) return null;
  return registerAttachmentBlob(id, blob, name, mimeType);
}

export function getAttachmentEntry(id?: string): CachedAttachmentEntry | null {
  if (!id) return null;
  const entry = cache.get(id);
  if (!entry) return null;
  // Refresh LRU recency
  cache.delete(id);
  cache.set(id, entry);
  return entry;
}

export function getAttachmentUrl(id?: string): string | null {
  return getAttachmentEntry(id)?.url ?? null;
}

export function getBestImageSrc(
  att: Pick<Attachment, 'id' | 'previewUrl' | 'mimeType' | 'name'> & { dataBase64?: string }
): string | undefined {
  const cachedUrl = getAttachmentUrl(att.id);
  if (cachedUrl) return cachedUrl;
  if (att.dataBase64) {
    const created = registerAttachmentBase64(
      att.id,
      att.dataBase64,
      att.mimeType || 'image/jpeg',
      att.name
    );
    if (created) return created;
    return `data:${att.mimeType || 'image/jpeg'};base64,${att.dataBase64}`;
  }
  return att.previewUrl;
}

export function triggerBlobDownload(url: string, fileName: string): void {
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName || 'fichier';
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

export function downloadTextAsFile(text: string, fileName: string): void {
  const baseName = fileName.replace(/\.[^.]+$/, '') || 'document';
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    triggerBlobDownload(url, `${baseName}.txt`);
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
}

export function downloadAttachmentFile(
  att: Pick<Attachment, 'id' | 'name' | 'mimeType' | 'previewUrl' | 'extractedText'>
): boolean {
  const entry = getAttachmentEntry(att.id);
  if (entry) {
    triggerBlobDownload(entry.url, att.name);
    return true;
  }
  if (att.previewUrl) {
    triggerBlobDownload(att.previewUrl, att.name);
    return true;
  }
  if (att.extractedText) {
    downloadTextAsFile(att.extractedText, att.name);
    return true;
  }
  return false;
}

export async function shareAttachmentFile(
  att: Pick<Attachment, 'id' | 'name' | 'mimeType' | 'previewUrl' | 'extractedText'>
): Promise<'shared' | 'downloaded' | 'unsupported'> {
  const entry = getAttachmentEntry(att.id);
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  if (canShare && entry) {
    try {
      const file = new File([entry.blob], att.name, {
        type: entry.mimeType || att.mimeType || 'application/octet-stream',
      });
      if (!navigator.canShare || navigator.canShare({ files: [file] })) {
        await navigator.share({ title: att.name, files: [file] });
        return 'shared';
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return 'shared';
    }
  }

  if (canShare && att.extractedText && !entry) {
    try {
      await navigator.share({
        title: att.name,
        text: att.extractedText.slice(0, 4000),
      });
      return 'shared';
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return 'shared';
    }
  }

  const downloaded = downloadAttachmentFile(att);
  return downloaded ? 'downloaded' : 'unsupported';
}
