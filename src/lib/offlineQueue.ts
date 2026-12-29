import type { ActiveChatMode } from '../components/ChatGPTSidebar.tsx';
import type { Attachment, ModelEngineId, ThinkingLevel } from '../types/tdbg.ts';

export const OFFLINE_QUEUE_KEY = 'tdbg_offline_queue_v1';

export interface OfflineQueuedMessage {
  id: string;
  msgId: string;
  convId: string;
  convTitle: string;
  convCreatedAt: number;
  promptText: string;
  activeMode: ActiveChatMode;
  apiModelId: ModelEngineId;
  thinking: ThinkingLevel;
  webSearch: boolean;
  deepAnalysis: boolean;
  imageMode: boolean;
  aspectRatio: '1:1' | '16:9' | '9:16' | '4:3';
  imageQuality?: 'normal' | 'hyper_realistic';
  forceImageGen?: boolean;
  createdAt: number;
  /** Only kept when small enough for localStorage (< 350KB total base64) */
  smallAttachments?: Array<Omit<Attachment, 'previewUrl'>>;
}

export function loadOfflineQueue(): OfflineQueuedMessage[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(OFFLINE_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveOfflineQueue(items: OfflineQueuedMessage[]): void {
  if (typeof window === 'undefined') return;
  try {
    if (items.length === 0) {
      window.localStorage.removeItem(OFFLINE_QUEUE_KEY);
      return;
    }
    window.localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(items.slice(-25)));
  } catch {
    // If quota is exceeded, keep the newest items stripped of binary attachment data
    try {
      const lean = items.slice(-15).map(({ smallAttachments: _s, ...rest }) => rest);
      window.localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(lean));
    } catch {
      // Ignore storage failures
    }
  }
}

export function enqueueOfflineMessage(item: OfflineQueuedMessage): OfflineQueuedMessage[] {
  const existing = loadOfflineQueue().filter((x) => x.msgId !== item.msgId);
  const next = [...existing, item];
  saveOfflineQueue(next);
  return next;
}

export function removeOfflineMessage(msgId: string): OfflineQueuedMessage[] {
  const next = loadOfflineQueue().filter((x) => x.msgId !== msgId);
  saveOfflineQueue(next);
  return next;
}

export function isLikelyNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  if (!(err instanceof Error)) return false;
  return /Failed to fetch|NetworkError|Load failed|ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED|network request failed|fetch failed/i.test(
    err.message
  );
}
