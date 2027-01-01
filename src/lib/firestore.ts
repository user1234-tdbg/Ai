import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getCountFromServer,
  getDocFromServer,
  getDocs,
  getFirestore,
  increment,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type DocumentReference,
  type Unsubscribe,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { auth, type GoogleAccountInfo } from './auth.ts';
import { compressImageForStorage } from './imageGallery.ts';
import type {
  Attachment,
  BroadcastNotification,
  BroadcastNotificationKind,
  BroadcastNotificationTarget,
  ChatMessage,
  CitationSource,
  Conversation,
  FusionColumnResult,
  MemoryFact,
  ModelEngineId,
  StoredFileRecord,
  SubscriptionPlanId,
  SubscriptionRecord,
  ThinkingLevel,
  UserProfile,
} from '../types/tdbg.ts';

const resolvedFirebaseConfig =
  typeof window !== 'undefined' && window.location.hostname === 'tdbgai.vercel.app'
    ? { ...firebaseConfig, authDomain: 'tdbgai.vercel.app' }
    : firebaseConfig;

const app = getApps().length > 0 ? getApp() : initializeApp(resolvedFirebaseConfig);
// Pass explicit firestoreDatabaseId provisioned for this applet.
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// Startup connectivity validation
async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

const VALID_MODES = new Set<ModelEngineId>([
  'auto',
  'gemini',
  'openai',
  'anthropic',
  'gauth',
  'developer',
  'creative',
  'research',
  'document',
]);

const VALID_THINKING_LEVELS = new Set<ThinkingLevel>(['minimal', 'low', 'medium', 'high']);

const VALID_FILE_KINDS = new Set<Attachment['kind']>([
  'image',
  'pdf',
  'document',
  'spreadsheet',
  'presentation',
  'text',
]);

const MAX_TIMESTAMP_MS = 4102444800000;
const MAX_BATCH_OPS = 400;

function sanitizeId(raw: string, fallbackPrefix: string): string {
  const cleaned = String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned.length > 0 ? cleaned : `${fallbackPrefix}_${Date.now()}`;
}

function clampTimestampMs(value: number): number {
  const raw = Number.isFinite(value) ? Math.floor(value) : Date.now();
  return Math.max(0, Math.min(MAX_TIMESTAMP_MS, raw));
}

function toMillis(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  return Date.now();
}

function sanitizeSources(sources?: CitationSource[]): Array<{ url: string; title?: string }> {
  if (!Array.isArray(sources)) return [];
  return sources
    .filter((s) => s && typeof s.url === 'string' && /^https?:\/\//i.test(s.url))
    .slice(0, 15)
    .map((s) =>
      typeof s.title === 'string' && s.title.trim()
        ? { url: s.url.slice(0, 1000), title: s.title.trim().slice(0, 200) }
        : { url: s.url.slice(0, 1000) }
    );
}

/**
 * Strip binary blobs (`dataBase64`, `previewUrl`) before saving attachment metadata to Firestore.
 */
function sanitizeAttachments(
  attachments?: Omit<Attachment, 'dataBase64'>[]
): Array<Record<string, unknown>> {
  if (!Array.isArray(attachments)) return [];
  return attachments
    .filter((att) => att && typeof att.name === 'string' && att.name.trim().length > 0)
    .slice(0, 12)
    .map((att, idx) => {
      const kind: Attachment['kind'] = VALID_FILE_KINDS.has(att.kind) ? att.kind : 'document';
      const entry: Record<string, unknown> = {
        id: sanitizeId(att.id || `att_${idx}`, 'att'),
        name: att.name.trim().slice(0, 240),
        mimeType: String(att.mimeType || 'application/octet-stream').slice(0, 120),
        size: Math.max(0, Math.min(104857600, Math.floor(Number.isFinite(att.size) ? att.size : 0))),
        kind,
      };
      if (typeof att.summary === 'string' && att.summary.trim()) {
        entry.summary = att.summary.trim().slice(0, 200);
      }
      if (typeof att.extractedText === 'string' && att.extractedText.trim()) {
        entry.extractedText = att.extractedText.trim().slice(0, 2000);
      }
      return entry;
    });
}

function hydrateAttachments(raw: unknown): Omit<Attachment, 'dataBase64'>[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const items: Omit<Attachment, 'dataBase64'>[] = [];
  for (const item of raw.slice(0, 12)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const name = typeof obj.name === 'string' ? obj.name.trim() : '';
    if (!name) continue;
    const kindRaw = typeof obj.kind === 'string' ? (obj.kind as Attachment['kind']) : 'document';
    items.push({
      id: typeof obj.id === 'string' && obj.id ? obj.id : `att_${items.length}`,
      name,
      mimeType: typeof obj.mimeType === 'string' ? obj.mimeType : 'application/octet-stream',
      size: typeof obj.size === 'number' && Number.isFinite(obj.size) ? obj.size : 0,
      kind: VALID_FILE_KINDS.has(kindRaw) ? kindRaw : 'document',
      summary: typeof obj.summary === 'string' ? obj.summary : undefined,
      extractedText: typeof obj.extractedText === 'string' ? obj.extractedText : undefined,
    });
  }
  return items.length > 0 ? items : undefined;
}

function sanitizeFusionColumns(columns?: FusionColumnResult[]): Array<Record<string, unknown>> {
  if (!Array.isArray(columns)) return [];
  return columns
    .filter((col) => col && typeof col.content === 'string')
    .slice(0, 6)
    .map((col, idx) => {
      const status: FusionColumnResult['status'] =
        col.status === 'error' ? 'error' : col.status === 'loading' ? 'loading' : 'done';
      const entry: Record<string, unknown> = {
        id: sanitizeId(col.id || `fc_${idx}`, 'fc'),
        engineName: String(col.engineName || 'Analyse').slice(0, 100),
        providerLabel: String(col.providerLabel || '').slice(0, 80),
        angle: String(col.angle || '').slice(0, 120),
        content: String(col.content || '').slice(0, 4000),
        status,
      };
      if (typeof col.error === 'string' && col.error.trim()) {
        entry.error = col.error.trim().slice(0, 300);
      }
      if (typeof col.durationMs === 'number' && Number.isFinite(col.durationMs) && col.durationMs >= 0) {
        entry.durationMs = Math.min(600000, Math.floor(col.durationMs));
      }
      return entry;
    });
}

function hydrateFusionColumns(raw: unknown): FusionColumnResult[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const cols: FusionColumnResult[] = [];
  for (const item of raw.slice(0, 6)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const statusRaw = obj.status;
    const status: FusionColumnResult['status'] =
      statusRaw === 'error' ? 'error' : statusRaw === 'loading' ? 'loading' : 'done';
    cols.push({
      id: typeof obj.id === 'string' && obj.id ? obj.id : `fc_${cols.length}`,
      engineName: typeof obj.engineName === 'string' ? obj.engineName : 'Analyse',
      providerLabel: typeof obj.providerLabel === 'string' ? obj.providerLabel : '',
      angle: typeof obj.angle === 'string' ? obj.angle : '',
      content: typeof obj.content === 'string' ? obj.content : '',
      status,
      error: typeof obj.error === 'string' ? obj.error : undefined,
      durationMs: typeof obj.durationMs === 'number' ? obj.durationMs : undefined,
    });
  }
  return cols.length > 0 ? cols : undefined;
}

function sanitizeMemoryFacts(facts?: MemoryFact[]): Array<{ id: string; content: string; createdAt: number }> {
  if (!Array.isArray(facts)) return [];
  return facts
    .filter((f) => f && typeof f.content === 'string' && f.content.trim().length > 0)
    .slice(0, 30)
    .map((f, idx) => ({
      id: sanitizeId(f.id || `mem_${idx}`, 'mem'),
      content: f.content.trim().slice(0, 400),
      createdAt: clampTimestampMs(f.createdAt),
    }));
}

function getClientContext(): {
  locale: string;
  timezone: string;
  deviceType: 'mobile' | 'tablet' | 'desktop';
} {
  const locale = (typeof navigator !== 'undefined' && navigator.language ? navigator.language : 'fr-FR').slice(0, 32);
  let timezone = 'UTC';
  try {
    timezone = (Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC').slice(0, 80);
  } catch {
    timezone = 'UTC';
  }
  const w = typeof window !== 'undefined' ? window.innerWidth : 1200;
  const deviceType: 'mobile' | 'tablet' | 'desktop' =
    w < 768 ? 'mobile' : w < 1024 ? 'tablet' : 'desktop';
  return { locale, timezone, deviceType };
}

function buildMessageDocPayload(uid: string, msg: ChatMessage): Record<string, unknown> {
  const msgId = sanitizeId(msg.id, 'm');
  const createdAtMs = clampTimestampMs(msg.createdAt);
  const { locale, deviceType } = getClientContext();

  const payload: Record<string, unknown> = {
    id: msgId,
    ownerId: uid,
    role: msg.role === 'assistant' ? 'assistant' : 'user',
    content: String(msg.content || '').slice(0, 32000),
    deviceType,
    locale,
    createdAtMs,
    createdAt: serverTimestamp(),
  };

  if (msg.modelId && VALID_MODES.has(msg.modelId)) {
    payload.modelId = msg.modelId;
  }
  if (typeof msg.resolvedModelName === 'string' && msg.resolvedModelName.trim()) {
    payload.resolvedModelName = msg.resolvedModelName.trim().slice(0, 100);
  }
  if (typeof msg.providerLabel === 'string' && msg.providerLabel.trim()) {
    payload.providerLabel = msg.providerLabel.trim().slice(0, 80);
  }
  if (msg.thinkingLevel && VALID_THINKING_LEVELS.has(msg.thinkingLevel)) {
    payload.thinkingLevel = msg.thinkingLevel;
  }
  if (typeof msg.fallbackNotice === 'string' && msg.fallbackNotice.trim()) {
    payload.fallbackNotice = msg.fallbackNotice.trim().slice(0, 300);
  }
  if (typeof msg.isError === 'boolean') {
    payload.isError = msg.isError;
  }
  if (msg.feedback === 'up' || msg.feedback === 'down') {
    payload.feedback = msg.feedback;
  }

  const safeSources = sanitizeSources(msg.sources);
  if (safeSources.length > 0) {
    payload.sources = safeSources;
  }

  const safeAttachments = sanitizeAttachments(msg.attachments);
  if (safeAttachments.length > 0) {
    payload.attachments = safeAttachments;
  }

  const safeFusionColumns = sanitizeFusionColumns(msg.fusionColumns);
  if (safeFusionColumns.length > 0) {
    payload.fusionColumns = safeFusionColumns;
  }

  if (typeof msg.imageDataUrl === 'string') {
    const normalizedImg = msg.imageDataUrl
      .trim()
      .replace(
        /^data:image\/(svg\+xml|png|jpeg|jpg|webp);charset=utf-8;base64,/i,
        'data:image/$1;base64,'
      );
    if (
      normalizedImg.length <= 700000 &&
      /^data:image\/(svg\+xml|png|jpeg|jpg|webp);base64,/i.test(normalizedImg)
    ) {
      payload.imageDataUrl = normalizedImg;
    }
  }

  return payload;
}

async function buildMessageDocPayloadAsync(
  uid: string,
  msg: ChatMessage
): Promise<Record<string, unknown>> {
  let preparedMsg = msg;
  if (typeof msg.imageDataUrl === 'string' && msg.imageDataUrl.trim()) {
    const compact = await compressImageForStorage(msg.imageDataUrl, 650000, 1024);
    preparedMsg = { ...msg, imageDataUrl: compact };
  }
  return buildMessageDocPayload(uid, preparedMsg);
}

export async function ensureUserProfile(
  account: GoogleAccountInfo,
  localProfile?: Partial<UserProfile>
): Promise<void> {
  const uid = account.uid;
  const userPath = `users/${uid}`;
  const ref = doc(db, 'users', uid);

  const displayName = (account.displayName || 'Utilisateur').trim().slice(0, 120) || 'Utilisateur';
  const email = (account.email || '').trim().slice(0, 254);
  const rawPhotoURL =
    typeof account.photoURL === 'string' ? account.photoURL.trim().slice(0, 1000) : '';
  const photoURL = /^https:\/\//i.test(rawPhotoURL) ? rawPhotoURL : undefined;
  const { locale, timezone, deviceType } = getClientContext();

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      const payload: Record<string, unknown> = {
        uid,
        displayName,
        email,
        isAnonymous: Boolean(account.isAnonymous),
        locale,
        timezone,
        deviceType,
        language:
          localProfile?.language === 'en' || localProfile?.language === 'es'
            ? localProfile.language
            : 'fr',
        theme: localProfile?.theme === 'light' ? 'light' : 'dark',
        customInstructions: String(localProfile?.customInstructions || '').slice(0, 2000),
        memoryEnabled:
          typeof localProfile?.memoryEnabled === 'boolean' ? localProfile.memoryEnabled : true,
        memoryFacts: sanitizeMemoryFacts(localProfile?.memoryFacts),
        totalMessages: 0,
        totalImages: 0,
        totalConversations: 0,
        lastActiveAt: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (photoURL) payload.photoURL = photoURL;
      await setDoc(ref, payload);
    } else {
      const patch: Record<string, unknown> = {
        displayName,
        email,
        isAnonymous: Boolean(account.isAnonymous),
        locale,
        timezone,
        deviceType,
        lastActiveAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (photoURL) patch.photoURL = photoURL;
      await updateDoc(ref, patch);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }
}

export interface CloudUserPreferences {
  language?: 'fr' | 'en' | 'es';
  theme?: 'dark' | 'light';
  customInstructions?: string;
  memoryEnabled?: boolean;
  memoryFacts?: MemoryFact[];
  lastMode?: string;
}

export async function loadUserProfileFromCloud(uid: string): Promise<CloudUserPreferences | null> {
  const userPath = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    const data = snap.data();
    const out: CloudUserPreferences = {};
    if (data.language === 'fr' || data.language === 'en' || data.language === 'es') {
      out.language = data.language;
    }
    if (data.theme === 'dark' || data.theme === 'light') {
      out.theme = data.theme;
    }
    if (typeof data.customInstructions === 'string') {
      out.customInstructions = data.customInstructions.slice(0, 2000);
    }
    if (typeof data.memoryEnabled === 'boolean') {
      out.memoryEnabled = data.memoryEnabled;
    }
    if (Array.isArray(data.memoryFacts)) {
      out.memoryFacts = data.memoryFacts
        .filter((f: any) => f && typeof f.content === 'string' && f.content.trim())
        .slice(0, 30)
        .map((f: any, idx: number) => ({
          id: typeof f.id === 'string' && f.id ? f.id : `mem_${idx}`,
          content: String(f.content).slice(0, 400),
          createdAt: toMillis(f.createdAt),
        }));
    }
    if (typeof data.lastMode === 'string' && data.lastMode.trim()) {
      out.lastMode = data.lastMode.trim().slice(0, 40);
    }
    return out;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, userPath);
  }
}

export async function syncUserPreferencesToCloud(
  uid: string,
  profile: UserProfile,
  lastMode?: string
): Promise<void> {
  if (!uid || !auth.currentUser || auth.currentUser.uid !== uid) return;
  const userPath = `users/${uid}`;
  const { locale, timezone, deviceType } = getClientContext();
  try {
    const patch: Record<string, unknown> = {
      locale,
      timezone,
      deviceType,
      language: profile.language === 'en' || profile.language === 'es' ? profile.language : 'fr',
      theme: profile.theme === 'light' ? 'light' : 'dark',
      customInstructions: String(profile.customInstructions || '').slice(0, 2000),
      memoryEnabled: Boolean(profile.memoryEnabled),
      memoryFacts: sanitizeMemoryFacts(profile.memoryFacts),
      lastActiveAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (typeof lastMode === 'string' && lastMode.trim()) {
      patch.lastMode = lastMode.trim().slice(0, 40);
    }
    await updateDoc(doc(db, 'users', uid), patch);
  } catch {
    // Non-fatal: avoid disrupting UX if profile doc is still initializing
  }
}

export async function saveStoredFileToCloud(
  uid: string,
  record: StoredFileRecord
): Promise<void> {
  if (!uid || !auth.currentUser || auth.currentUser.uid !== uid) return;
  const fileId = sanitizeId(record.id, 'f');
  const filePath = `users/${uid}/files/${fileId}`;
  const kind: Attachment['kind'] = VALID_FILE_KINDS.has(record.kind) ? record.kind : 'document';
  const payload: Record<string, unknown> = {
    id: fileId,
    ownerId: uid,
    name: String(record.name || 'Fichier').trim().slice(0, 240) || 'Fichier',
    mimeType: String(record.mimeType || 'application/octet-stream').slice(0, 120),
    size: Math.max(0, Math.min(104857600, Math.floor(Number.isFinite(record.size) ? record.size : 0))),
    kind,
    uploadedAtMs: clampTimestampMs(record.uploadedAt),
    createdAt: serverTimestamp(),
  };
  if (typeof record.summary === 'string' && record.summary.trim()) {
    payload.summary = record.summary.trim().slice(0, 200);
  }
  if (typeof record.extractedPreview === 'string' && record.extractedPreview.trim()) {
    payload.extractedPreview = record.extractedPreview.trim().slice(0, 1000);
  }
  if (typeof record.conversationId === 'string' && record.conversationId.trim()) {
    payload.conversationId = sanitizeId(record.conversationId, 'c');
  }
  if (record.source === 'uploaded' || record.source === 'generated') {
    payload.source = record.source;
  }
  if (typeof record.previewDataUrl === 'string' && record.previewDataUrl.trim()) {
    const compactPreview = await compressImageForStorage(record.previewDataUrl, 260000, 560);
    if (compactPreview) {
      payload.previewDataUrl = compactPreview;
    }
  }
  try {
    await setDoc(doc(db, 'users', uid, 'files', fileId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, filePath);
  }
}

export async function loadStoredFilesFromCloud(uid: string): Promise<StoredFileRecord[]> {
  const path = `users/${uid}/files`;
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(100));
    const snap = await getDocs(q);
    const items: StoredFileRecord[] = snap.docs.map((d) => {
      const data = d.data();
      const kindRaw = typeof data.kind === 'string' ? (data.kind as Attachment['kind']) : 'document';
      return {
        id: String(data.id || d.id),
        name: String(data.name || 'Fichier'),
        mimeType: String(data.mimeType || 'application/octet-stream'),
        size: typeof data.size === 'number' && Number.isFinite(data.size) ? data.size : 0,
        kind: VALID_FILE_KINDS.has(kindRaw) ? kindRaw : 'document',
        summary: typeof data.summary === 'string' ? data.summary : undefined,
        extractedPreview:
          typeof data.extractedPreview === 'string' ? data.extractedPreview : undefined,
        conversationId:
          typeof data.conversationId === 'string' ? data.conversationId : undefined,
        source:
          data.source === 'generated' || data.source === 'uploaded' ? data.source : undefined,
        previewDataUrl:
          typeof data.previewDataUrl === 'string' &&
          /^data:image\/(svg\+xml|png|jpeg|jpg|webp);base64,/i.test(data.previewDataUrl)
            ? data.previewDataUrl
            : undefined,
        uploadedAt:
          typeof data.uploadedAtMs === 'number' ? data.uploadedAtMs : toMillis(data.createdAt),
      };
    });
    items.sort((a, b) => b.uploadedAt - a.uploadedAt);
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function deleteStoredFileFromCloud(uid: string, fileId: string): Promise<void> {
  if (!uid || !auth.currentUser || auth.currentUser.uid !== uid) return;
  const safeId = sanitizeId(fileId, 'f');
  const filePath = `users/${uid}/files/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'files', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, filePath);
  }
}

export type AnalyticsEventType =
  | 'chat_message'
  | 'image_generated'
  | 'web_search'
  | 'share_link_created'
  | 'voice_session'
  | 'app_open';

export async function logAnalyticsEvent(
  uid: string | null | undefined,
  eventType: AnalyticsEventType,
  mode?: string
): Promise<void> {
  if (!uid || !auth.currentUser || auth.currentUser.uid !== uid) return;
  try {
    const { locale, timezone, deviceType } = getClientContext();
    const eventId = `ev_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const payload: Record<string, unknown> = {
      id: eventId,
      ownerId: uid,
      eventType,
      locale,
      timezone,
      deviceType,
      createdAt: serverTimestamp(),
    };
    if (mode) payload.mode = String(mode).slice(0, 40);
    await setDoc(doc(db, 'users', uid, 'analytics', eventId), payload);

    // Keep aggregate counters fresh on the user's profile doc
    const counters: Record<string, unknown> = {
      lastActiveAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (eventType === 'chat_message') counters.totalMessages = increment(1);
    if (eventType === 'image_generated') counters.totalImages = increment(1);
    await updateDoc(doc(db, 'users', uid), counters);
  } catch {
    // Non-fatal: analytics must never interrupt the user experience
  }
}

export async function createSharedChatLink(
  uid: string,
  conv: Conversation
): Promise<{ shareId: string; url: string }> {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  const rand = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const shareId = `s_${rand}`;
  const path = `sharedChats/${shareId}`;
  const title = (conv.title || 'Conversation TDBG AI').trim().slice(0, 120) || 'Conversation TDBG AI';
  const mode: ModelEngineId = VALID_MODES.has(conv.mode) ? conv.mode : 'auto';

  // Keep snapshot strictly under Firestore's 1 MiB document cap
  let approxBytes = 0;
  const packedMessages: Array<Record<string, unknown>> = [];
  for (const m of conv.messages.slice(-60)) {
    const safeContent = String(m.content || '').slice(0, 12000);
    const entry: Record<string, unknown> = {
      id: sanitizeId(m.id, 'm'),
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: safeContent,
      createdAt: Math.floor(Number.isFinite(m.createdAt) ? m.createdAt : Date.now()),
    };
    if (typeof m.resolvedModelName === 'string' && m.resolvedModelName.trim()) {
      entry.resolvedModelName = m.resolvedModelName.trim().slice(0, 100);
    }
    const safeImg =
      typeof m.imageDataUrl === 'string'
        ? await compressImageForStorage(m.imageDataUrl, 360000, 896)
        : undefined;
    if (safeImg && approxBytes + safeImg.length < 760000) {
      entry.imageDataUrl = safeImg;
      approxBytes += safeImg.length;
    }
    approxBytes += safeContent.length + 200;
    if (approxBytes > 840000) break;
    packedMessages.push(entry);
  }

  if (packedMessages.length === 0) {
    throw new Error('Aucun message à partager.');
  }

  try {
    await setDoc(doc(db, 'sharedChats', shareId), {
      id: shareId,
      ownerId: uid,
      title,
      mode,
      isFusion: Boolean(conv.isFusion),
      messages: packedMessages,
      createdAt: serverTimestamp(),
    });
    void logAnalyticsEvent(uid, 'share_link_created', mode);
    const origin =
      typeof window !== 'undefined' ? window.location.origin : 'https://tdbg.ai';
    const shareUrlObj = new URL(origin);
    shareUrlObj.searchParams.set('share', shareId);
    return { shareId, url: shareUrlObj.toString() };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function loadSharedChat(shareId: string): Promise<Conversation | null> {
  const safeId = sanitizeId(shareId, 's');
  const path = `sharedChats/${safeId}`;
  try {
    const snap = await getDoc(doc(db, 'sharedChats', safeId));
    if (!snap.exists()) return null;
    const data = snap.data();
    const mode: ModelEngineId = VALID_MODES.has(data.mode) ? data.mode : 'auto';
    const rawMsgs = Array.isArray(data.messages) ? data.messages : [];
    const messages: ChatMessage[] = rawMsgs.map((m: any, idx: number) => ({
      id: String(m?.id || `sm_${idx}`),
      role: m?.role === 'assistant' ? 'assistant' : 'user',
      content: String(m?.content || ''),
      createdAt: toMillis(m?.createdAt),
      resolvedModelName:
        typeof m?.resolvedModelName === 'string' ? m.resolvedModelName : undefined,
      imageDataUrl:
        typeof m?.imageDataUrl === 'string' &&
        /^data:image\/(svg\+xml|png|jpeg|jpg|webp);base64,/i.test(m.imageDataUrl)
          ? m.imageDataUrl
          : undefined,
    }));
    return {
      id: String(data.id || safeId),
      title: String(data.title || 'Conversation partagée'),
      createdAt: toMillis(data.createdAt),
      updatedAt: toMillis(data.createdAt),
      mode,
      isFusion: Boolean(data.isFusion),
      messages,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export function subscribeUserConversations(
  uid: string,
  onConversations: (items: Conversation[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const path = `users/${uid}/conversations`;
  const q = query(
    collection(db, path),
    where('ownerId', '==', uid),
    limit(150)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: Conversation[] = snapshot.docs.map((d) => {
        const data = d.data();
        const mode: ModelEngineId = VALID_MODES.has(data.mode) ? data.mode : 'auto';
        return {
          id: String(data.id || d.id),
          title: String(data.title || 'Nouveau chat'),
          createdAt:
            typeof data.createdAtMs === 'number' ? data.createdAtMs : toMillis(data.createdAt),
          updatedAt: toMillis(data.updatedAt),
          mode,
          isFusion: Boolean(data.isFusion),
          pinned: Boolean(data.pinned),
          messages: [],
        };
      });
      items.sort((a, b) => {
        if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
        return b.updatedAt - a.updatedAt;
      });
      onConversations(items);
    },
    (error) => {
      if (onError) onError(error);
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch {
        // Error already logged in structured format
      }
    }
  );
}

export async function loadConversationMessages(
  uid: string,
  conversationId: string
): Promise<ChatMessage[]> {
  const convId = sanitizeId(conversationId, 'c');
  const path = `users/${uid}/conversations/${convId}/messages`;
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(500));
    const snap = await getDocs(q);
    const msgs: ChatMessage[] = snap.docs.map((d) => {
      const data = d.data();
      const modelIdRaw = typeof data.modelId === 'string' ? (data.modelId as ModelEngineId) : undefined;
      const thinkingRaw =
        typeof data.thinkingLevel === 'string' ? (data.thinkingLevel as ThinkingLevel) : undefined;
      const feedback: ChatMessage['feedback'] =
        data.feedback === 'up' || data.feedback === 'down' ? data.feedback : undefined;
      return {
        id: String(data.id || d.id),
        role: data.role === 'assistant' ? 'assistant' : 'user',
        content: String(data.content || ''),
        createdAt: typeof data.createdAtMs === 'number' ? data.createdAtMs : toMillis(data.createdAt),
        modelId: modelIdRaw && VALID_MODES.has(modelIdRaw) ? modelIdRaw : undefined,
        resolvedModelName:
          typeof data.resolvedModelName === 'string' ? data.resolvedModelName : undefined,
        providerLabel:
          typeof data.providerLabel === 'string' ? data.providerLabel : undefined,
        thinkingLevel:
          thinkingRaw && VALID_THINKING_LEVELS.has(thinkingRaw) ? thinkingRaw : undefined,
        fallbackNotice:
          typeof data.fallbackNotice === 'string' ? data.fallbackNotice : undefined,
        isError: typeof data.isError === 'boolean' ? data.isError : undefined,
        sources: Array.isArray(data.sources) ? data.sources : undefined,
        attachments: hydrateAttachments(data.attachments),
        fusionColumns: hydrateFusionColumns(data.fusionColumns),
        feedback,
        imageDataUrl:
          typeof data.imageDataUrl === 'string' &&
          /^data:image\/(svg\+xml|png|jpeg|jpg|webp);base64,/i.test(data.imageDataUrl)
            ? data.imageDataUrl
            : undefined,
      };
    });
    msgs.sort((a, b) => a.createdAt - b.createdAt);
    return msgs;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

type PendingOp =
  | { kind: 'set'; ref: DocumentReference; data: Record<string, unknown> }
  | { kind: 'update'; ref: DocumentReference; data: Record<string, unknown> }
  | { kind: 'delete'; ref: DocumentReference };

async function commitOpsInChunks(ops: PendingOp[]): Promise<void> {
  for (let i = 0; i < ops.length; i += MAX_BATCH_OPS) {
    const batch = writeBatch(db);
    const slice = ops.slice(i, i + MAX_BATCH_OPS);
    for (const op of slice) {
      if (op.kind === 'set') batch.set(op.ref, op.data);
      else if (op.kind === 'update') batch.update(op.ref, op.data);
      else batch.delete(op.ref);
    }
    await batch.commit();
  }
}

export async function saveConversationToCloud(
  uid: string,
  conv: Conversation,
  alreadyExistsInCloud: boolean,
  knownMessageIds: Set<string>
): Promise<Set<string>> {
  const convId = sanitizeId(conv.id, 'c');
  const convPath = `users/${uid}/conversations/${convId}`;
  const messagesPath = `${convPath}/messages`;
  const title = (conv.title || 'Nouveau chat').trim().slice(0, 120) || 'Nouveau chat';
  const mode: ModelEngineId = VALID_MODES.has(conv.mode) ? conv.mode : 'auto';
  const boundedMessages = conv.messages.slice(-500);
  const nextIds = new Set(boundedMessages.map((m) => sanitizeId(m.id, 'm')));
  const { locale, deviceType } = getClientContext();

  const attachmentCount = Math.min(
    1000,
    boundedMessages.reduce(
      (sum, m) => sum + (Array.isArray(m.attachments) ? m.attachments.length : 0),
      0
    )
  );
  const generatedImageCount = Math.min(
    1000,
    boundedMessages.reduce(
      (sum, m) =>
        sum + (m.role === 'assistant' && typeof m.imageDataUrl === 'string' && m.imageDataUrl ? 1 : 0),
      0
    )
  );
  const lastMsg = boundedMessages[boundedMessages.length - 1];
  const lastMessagePreview = lastMsg
    ? String(lastMsg.content || '').replace(/\s+/g, ' ').trim().slice(0, 300)
    : undefined;
  const lastAssistantMsg = [...boundedMessages]
    .reverse()
    .find((m) => m.role === 'assistant' && typeof m.content === 'string' && m.content.trim());
  const lastAssistantReply = lastAssistantMsg
    ? String(lastAssistantMsg.content).trim().slice(0, 4000)
    : undefined;
  const lastMessageRole: 'user' | 'assistant' | undefined = lastMsg
    ? lastMsg.role === 'assistant'
      ? 'assistant'
      : 'user'
    : undefined;

  try {
    const convRef = doc(db, 'users', uid, 'conversations', convId);
    const ops: PendingOp[] = [];

    if (!alreadyExistsInCloud) {
      const createData: Record<string, unknown> = {
        id: convId,
        ownerId: uid,
        title,
        mode,
        isFusion: Boolean(conv.isFusion),
        pinned: Boolean(conv.pinned),
        messageCount: boundedMessages.length,
        attachmentCount,
        generatedImageCount,
        deviceType,
        locale,
        createdAtMs: clampTimestampMs(conv.createdAt),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (lastMessagePreview) createData.lastMessagePreview = lastMessagePreview;
      if (lastAssistantReply) createData.lastAssistantReply = lastAssistantReply;
      if (lastMessageRole) createData.lastMessageRole = lastMessageRole;
      ops.push({ kind: 'set', ref: convRef, data: createData });
    } else {
      const updateData: Record<string, unknown> = {
        title,
        mode,
        isFusion: Boolean(conv.isFusion),
        pinned: Boolean(conv.pinned),
        messageCount: boundedMessages.length,
        attachmentCount,
        generatedImageCount,
        deviceType,
        locale,
        updatedAt: serverTimestamp(),
      };
      if (lastMessagePreview) updateData.lastMessagePreview = lastMessagePreview;
      if (lastAssistantReply) updateData.lastAssistantReply = lastAssistantReply;
      if (lastMessageRole) updateData.lastMessageRole = lastMessageRole;
      ops.push({ kind: 'update', ref: convRef, data: updateData });
    }

    // Write only new immutable message documents (saves quota and avoids duplicates)
    for (const msg of boundedMessages) {
      const msgId = sanitizeId(msg.id, 'm');
      if (!knownMessageIds.has(msgId)) {
        const msgPayload = await buildMessageDocPayloadAsync(uid, { ...msg, id: msgId });
        ops.push({
          kind: 'set',
          ref: doc(db, messagesPath, msgId),
          data: msgPayload,
        });
      }
    }

    // Remove any orphaned messages if the user edited/regenerated an earlier turn
    for (const oldId of knownMessageIds) {
      if (!nextIds.has(oldId)) {
        ops.push({
          kind: 'delete',
          ref: doc(db, messagesPath, oldId),
        });
      }
    }

    await commitOpsInChunks(ops);

    // Non-fatal counter bump on user profile when a brand-new conversation is created
    if (!alreadyExistsInCloud) {
      void updateDoc(doc(db, 'users', uid), {
        totalConversations: increment(1),
        lastActiveAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }

    return nextIds;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, convPath);
  }
}

export async function saveMessageFeedbackInCloud(
  uid: string,
  conversationId: string,
  messageId: string,
  feedback: 'up' | 'down' | null
): Promise<void> {
  if (!uid || !auth.currentUser || auth.currentUser.uid !== uid) return;
  const convId = sanitizeId(conversationId, 'c');
  const msgId = sanitizeId(messageId, 'm');
  const msgPath = `users/${uid}/conversations/${convId}/messages/${msgId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'conversations', convId, 'messages', msgId), {
      feedback: feedback === 'up' || feedback === 'down' ? feedback : 'none',
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, msgPath);
  }
}

export async function renameConversationInCloud(
  uid: string,
  conversationId: string,
  title: string
): Promise<void> {
  const convId = sanitizeId(conversationId, 'c');
  const convPath = `users/${uid}/conversations/${convId}`;
  const cleanTitle = title.trim().slice(0, 120);
  if (!cleanTitle) return;
  try {
    await updateDoc(doc(db, 'users', uid, 'conversations', convId), {
      title: cleanTitle,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, convPath);
  }
}

export async function togglePinConversationInCloud(
  uid: string,
  conversationId: string,
  pinned: boolean
): Promise<void> {
  const convId = sanitizeId(conversationId, 'c');
  const convPath = `users/${uid}/conversations/${convId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'conversations', convId), {
      pinned: Boolean(pinned),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, convPath);
  }
}

export async function deleteConversationFromCloud(
  uid: string,
  conversationId: string
): Promise<void> {
  const convId = sanitizeId(conversationId, 'c');
  const convPath = `users/${uid}/conversations/${convId}`;
  const messagesPath = `${convPath}/messages`;
  try {
    const msgSnap = await getDocs(
      query(collection(db, messagesPath), where('ownerId', '==', uid), limit(1000))
    );
    const ops: PendingOp[] = msgSnap.docs.map((d) => ({ kind: 'delete', ref: d.ref }));
    ops.push({ kind: 'delete', ref: doc(db, 'users', uid, 'conversations', convId) });
    await commitOpsInChunks(ops);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, convPath);
  }
}

export async function migrateLocalConversationsToCloud(
  uid: string,
  localConversations: Conversation[],
  existingCloudIds: Set<string>
): Promise<string[]> {
  const migrated: string[] = [];
  for (const conv of localConversations) {
    const convId = sanitizeId(conv.id, 'c');
    if (existingCloudIds.has(convId) || conv.messages.length === 0) continue;
    try {
      await saveConversationToCloud(uid, { ...conv, id: convId }, false, new Set());
      migrated.push(convId);
    } catch {
      // Non-fatal: continue migrating remaining conversations
    }
  }
  return migrated;
}

const VALID_NOTIF_KINDS = new Set<BroadcastNotificationKind>(['info', 'feature', 'update', 'alert']);
const VALID_NOTIF_TARGETS = new Set<BroadcastNotificationTarget>(['all', 'guests', 'signed_in']);

function mapBroadcastNotification(id: string, data: Record<string, unknown>): BroadcastNotification {
  const kindRaw = typeof data.kind === 'string' ? (data.kind as BroadcastNotificationKind) : 'info';
  const targetRaw = typeof data.target === 'string' ? (data.target as BroadcastNotificationTarget) : 'all';
  return {
    id: typeof data.id === 'string' && data.id ? data.id : id,
    createdBy: typeof data.createdBy === 'string' ? data.createdBy : '',
    title: typeof data.title === 'string' ? data.title : '',
    body: typeof data.body === 'string' ? data.body : '',
    kind: VALID_NOTIF_KINDS.has(kindRaw) ? kindRaw : 'info',
    target: VALID_NOTIF_TARGETS.has(targetRaw) ? targetRaw : 'all',
    actionLabel: typeof data.actionLabel === 'string' && data.actionLabel.trim() ? data.actionLabel.trim() : undefined,
    actionUrl:
      typeof data.actionUrl === 'string' && /^https?:\/\//i.test(data.actionUrl.trim())
        ? data.actionUrl.trim()
        : undefined,
    active: Boolean(data.active),
    viewCount:
      typeof data.viewCount === 'number' && Number.isFinite(data.viewCount) && data.viewCount >= 0
        ? Math.floor(data.viewCount)
        : 0,
    createdAt: toMillis(data.createdAt),
    updatedAt: toMillis(data.updatedAt),
  };
}

export function subscribeBroadcastNotifications(
  account: GoogleAccountInfo | null,
  isAdmin: boolean,
  onNotifications: (items: BroadcastNotification[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  if (!account?.uid) {
    return () => {};
  }
  const colPath = 'broadcastNotifications';
  const q = isAdmin
    ? query(collection(db, colPath), limit(60))
    : account.isAnonymous
    ? query(
        collection(db, colPath),
        where('active', '==', true),
        where('target', 'in', ['all', 'guests']),
        limit(25)
      )
    : query(
        collection(db, colPath),
        where('active', '==', true),
        where('target', 'in', ['all', 'signed_in']),
        limit(25)
      );

  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((d) =>
        mapBroadcastNotification(d.id, d.data() as Record<string, unknown>)
      );
      items.sort((a, b) => b.createdAt - a.createdAt);
      onNotifications(items);
    },
    (error) => {
      if (onError) onError(error);
      try {
        handleFirestoreError(error, OperationType.LIST, colPath);
      } catch {
        // Error already logged in structured format
      }
    }
  );
}

export interface CreateBroadcastNotificationInput {
  title: string;
  body: string;
  kind: BroadcastNotificationKind;
  target: BroadcastNotificationTarget;
  actionLabel?: string;
  actionUrl?: string;
}

export async function createBroadcastNotification(
  adminUid: string,
  input: CreateBroadcastNotificationInput
): Promise<string> {
  const notifId = `n_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const path = `broadcastNotifications/${notifId}`;
  const title = input.title.trim().slice(0, 100);
  const body = input.body.trim().slice(0, 600);
  if (!title || !body) {
    throw new Error('Le titre et le message sont obligatoires.');
  }
  const kind: BroadcastNotificationKind = VALID_NOTIF_KINDS.has(input.kind) ? input.kind : 'info';
  const target: BroadcastNotificationTarget = VALID_NOTIF_TARGETS.has(input.target) ? input.target : 'all';
  const rawActionUrl = (input.actionUrl || '').trim().slice(0, 500);
  const rawActionLabel = (input.actionLabel || '').trim().slice(0, 40);

  if (rawActionUrl && !/^https?:\/\/.+/i.test(rawActionUrl)) {
    throw new Error('Le lien doit commencer par https:// ou http://');
  }

  const payload: Record<string, unknown> = {
    id: notifId,
    createdBy: sanitizeId(adminUid, 'admin'),
    title,
    body,
    kind,
    target,
    active: true,
    viewCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (rawActionUrl) {
    payload.actionUrl = rawActionUrl;
    payload.actionLabel = rawActionLabel || 'Ouvrir';
  }

  try {
    await setDoc(doc(db, 'broadcastNotifications', notifId), payload);
    return notifId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function setBroadcastNotificationActive(
  notifId: string,
  active: boolean
): Promise<void> {
  const safeId = sanitizeId(notifId, 'n');
  const path = `broadcastNotifications/${safeId}`;
  try {
    await updateDoc(doc(db, 'broadcastNotifications', safeId), {
      active: Boolean(active),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteBroadcastNotification(notifId: string): Promise<void> {
  const safeId = sanitizeId(notifId, 'n');
  const path = `broadcastNotifications/${safeId}`;
  try {
    await deleteDoc(doc(db, 'broadcastNotifications', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function recordBroadcastNotificationView(
  notifId: string,
  account: GoogleAccountInfo
): Promise<'recorded' | 'already' | 'error'> {
  if (!account?.uid || !auth.currentUser || auth.currentUser.uid !== account.uid) {
    return 'error';
  }
  const safeNotifId = sanitizeId(notifId, 'n');
  const safeViewerId = sanitizeId(account.uid, 'u');
  const notifRef = doc(db, 'broadcastNotifications', safeNotifId);
  const viewRef = doc(db, 'broadcastNotifications', safeNotifId, 'views', safeViewerId);

  try {
    return await runTransaction(db, async (tx) => {
      const existingView = await tx.get(viewRef);
      if (existingView.exists()) return 'already' as const;

      const notifSnap = await tx.get(notifRef);
      if (!notifSnap.exists()) return 'already' as const;
      const data = notifSnap.data() as Record<string, unknown>;
      if (!data.active) return 'already' as const;

      const currentCount =
        typeof data.viewCount === 'number' && Number.isFinite(data.viewCount) && data.viewCount >= 0
          ? Math.floor(data.viewCount)
          : 0;

      tx.set(viewRef, {
        notifId: safeNotifId,
        viewerId: safeViewerId,
        isGuest: Boolean(account.isAnonymous),
        viewedAt: serverTimestamp(),
      });
      tx.update(notifRef, {
        viewCount: currentCount + 1,
      });
      return 'recorded' as const;
    });
  } catch {
    // Non-fatal: view tracking must never disrupt the user experience
    return 'error';
  }
}

export interface StoredPushSubscription {
  id: string;
  ownerId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  isGuest: boolean;
  deviceType: 'mobile' | 'tablet' | 'desktop';
}

async function hashEndpointHex(endpoint: string): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const data = new TextEncoder().encode(endpoint);
      const digest = await crypto.subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(digest))
        .slice(0, 12)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // Fallback hash
  }
  let h = 2166136261;
  for (let i = 0; i < endpoint.length; i++) {
    h ^= endpoint.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export async function savePushSubscriptionToCloud(
  account: GoogleAccountInfo,
  sub: { endpoint: string; p256dh: string; auth: string }
): Promise<string | null> {
  if (!account?.uid || !auth.currentUser || auth.currentUser.uid !== account.uid) {
    return null;
  }
  if (!/^https:\/\/.+/i.test(sub.endpoint)) return null;
  const endpointHash = await hashEndpointHex(sub.endpoint);
  const subId = sanitizeId(`${account.uid.slice(0, 24)}_${endpointHash}`, 'ps');
  const path = `pushSubscriptions/${subId}`;
  const { deviceType } = getClientContext();

  try {
    const ref = doc(db, 'pushSubscriptions', subId);
    const existing = await getDoc(ref);
    const baseData = {
      endpoint: sub.endpoint.slice(0, 1000),
      p256dh: sub.p256dh.slice(0, 256),
      auth: sub.auth.slice(0, 128),
      isGuest: Boolean(account.isAnonymous),
      deviceType,
      updatedAt: serverTimestamp(),
    };
    if (existing.exists()) {
      await updateDoc(ref, baseData);
    } else {
      await setDoc(ref, {
        id: subId,
        ownerId: sanitizeId(account.uid, 'u'),
        ...baseData,
        createdAt: serverTimestamp(),
      });
    }
    return subId;
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.WRITE, path);
    } catch {
      return null;
    }
  }
}

export async function countAdminPushSubscriptions(): Promise<number> {
  try {
    const snap = await getCountFromServer(collection(db, 'pushSubscriptions'));
    return snap.data().count;
  } catch {
    return 0;
  }
}

export async function loadAdminPushSubscriptions(
  target: BroadcastNotificationTarget
): Promise<StoredPushSubscription[]> {
  const path = 'pushSubscriptions';
  try {
    const q =
      target === 'guests'
        ? query(collection(db, path), where('isGuest', '==', true), limit(500))
        : target === 'signed_in'
        ? query(collection(db, path), where('isGuest', '==', false), limit(500))
        : query(collection(db, path), limit(500));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data() as Record<string, unknown>;
        const deviceRaw = data.deviceType;
        const deviceType: 'mobile' | 'tablet' | 'desktop' =
          deviceRaw === 'mobile' || deviceRaw === 'tablet' ? deviceRaw : 'desktop';
        return {
          id: typeof data.id === 'string' && data.id ? data.id : d.id,
          ownerId: typeof data.ownerId === 'string' ? data.ownerId : '',
          endpoint: typeof data.endpoint === 'string' ? data.endpoint : '',
          p256dh: typeof data.p256dh === 'string' ? data.p256dh : '',
          auth: typeof data.auth === 'string' ? data.auth : '',
          isGuest: Boolean(data.isGuest),
          deviceType,
        };
      })
      .filter((s) => s.endpoint.startsWith('https://') && s.p256dh && s.auth);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function deletePushSubscription(subId: string): Promise<void> {
  const safeId = sanitizeId(subId, 'ps');
  try {
    await deleteDoc(doc(db, 'pushSubscriptions', safeId));
  } catch {
    // Non-fatal cleanup
  }
}

const VALID_PLANS = new Set<SubscriptionPlanId>(['free', 'standard', 'premium', 'ultimate']);
const EMAIL_PATTERN = /^[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}$/;

export function normalizeSubscriptionEmail(raw: string): string {
  return String(raw || '').trim().toLowerCase().slice(0, 254);
}

export function isSubscriptionCurrentlyActive(sub: SubscriptionRecord | null | undefined): boolean {
  if (!sub || !sub.active) return false;
  if (sub.plan === 'free') return false;
  if (typeof sub.expiresAtMs === 'number' && sub.expiresAtMs > 0 && Date.now() > sub.expiresAtMs) {
    return false;
  }
  return true;
}

async function computeSubscriptionId(emailLower: string): Promise<string> {
  const hex = await hashEndpointHex(`sub:${emailLower}`);
  return sanitizeId(`sub_${hex}`, 'sub');
}

function mapSubscriptionDoc(id: string, data: Record<string, unknown>): SubscriptionRecord {
  const planRaw = typeof data.plan === 'string' ? (data.plan as SubscriptionPlanId) : 'free';
  return {
    id: typeof data.id === 'string' && data.id ? data.id : id,
    email: typeof data.email === 'string' ? data.email.toLowerCase() : '',
    plan: VALID_PLANS.has(planRaw) ? planRaw : 'free',
    active: Boolean(data.active),
    paymentMethod:
      typeof data.paymentMethod === 'string' && data.paymentMethod.trim()
        ? data.paymentMethod.trim()
        : undefined,
    note: typeof data.note === 'string' && data.note.trim() ? data.note.trim() : undefined,
    expiresAtMs:
      typeof data.expiresAtMs === 'number' && Number.isFinite(data.expiresAtMs) && data.expiresAtMs > 0
        ? Math.floor(data.expiresAtMs)
        : undefined,
    grantedBy: typeof data.grantedBy === 'string' ? data.grantedBy : '',
    createdAt: toMillis(data.createdAt),
    updatedAt: toMillis(data.updatedAt),
  };
}

export function subscribeUserSubscription(
  account: GoogleAccountInfo | null,
  onSubscription: (sub: SubscriptionRecord | null) => void
): Unsubscribe {
  if (!account?.uid || account.isAnonymous || !account.emailVerified || !account.email) {
    onSubscription(null);
    return () => {};
  }
  const emailLower = normalizeSubscriptionEmail(account.email);
  if (!EMAIL_PATTERN.test(emailLower)) {
    onSubscription(null);
    return () => {};
  }
  const colPath = 'subscriptions';
  const q = query(collection(db, colPath), where('email', '==', emailLower), limit(1));
  return onSnapshot(
    q,
    (snapshot) => {
      if (snapshot.empty) {
        onSubscription(null);
        return;
      }
      const docSnap = snapshot.docs[0];
      onSubscription(mapSubscriptionDoc(docSnap.id, docSnap.data() as Record<string, unknown>));
    },
    (error) => {
      onSubscription(null);
      try {
        handleFirestoreError(error, OperationType.LIST, colPath);
      } catch {
        // Logged in structured format; non-fatal fallback to free plan
      }
    }
  );
}

export function subscribeAdminSubscriptions(
  onSubscriptions: (items: SubscriptionRecord[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const colPath = 'subscriptions';
  const q = query(collection(db, colPath), limit(200));
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((d) =>
        mapSubscriptionDoc(d.id, d.data() as Record<string, unknown>)
      );
      items.sort((a, b) => b.updatedAt - a.updatedAt);
      onSubscriptions(items);
    },
    (error) => {
      if (onError) onError(error);
      try {
        handleFirestoreError(error, OperationType.LIST, colPath);
      } catch {
        // Logged in structured format
      }
    }
  );
}

export interface GrantSubscriptionInput {
  email: string;
  plan: SubscriptionPlanId;
  paymentMethod?: string;
  note?: string;
  durationDays?: number; // 0 or omitted = no expiration
}

export async function grantSubscription(
  adminUid: string,
  input: GrantSubscriptionInput
): Promise<string> {
  const emailLower = normalizeSubscriptionEmail(input.email);
  if (!EMAIL_PATTERN.test(emailLower)) {
    throw new Error('Veuillez saisir une adresse e-mail valide.');
  }
  if (!VALID_PLANS.has(input.plan) || input.plan === 'free') {
    throw new Error('Choisissez un forfait payant (Standard, Premium ou Ultimate).');
  }
  const subId = await computeSubscriptionId(emailLower);
  const path = `subscriptions/${subId}`;
  const ref = doc(db, 'subscriptions', subId);
  const paymentMethod = (input.paymentMethod || 'Orange Money').trim().slice(0, 40) || 'Admin';
  const note = (input.note || '').trim().slice(0, 240);
  const days =
    typeof input.durationDays === 'number' && Number.isFinite(input.durationDays) && input.durationDays > 0
      ? Math.floor(input.durationDays)
      : 0;
  const expiresAtMs = days > 0 ? clampTimestampMs(Date.now() + days * 24 * 60 * 60 * 1000) : 0;

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      const patch: Record<string, unknown> = {
        plan: input.plan,
        active: true,
        paymentMethod,
        expiresAtMs,
        grantedBy: sanitizeId(adminUid, 'admin'),
        updatedAt: serverTimestamp(),
      };
      if (note) patch.note = note;
      await updateDoc(ref, patch);
    } else {
      const createData: Record<string, unknown> = {
        id: subId,
        email: emailLower,
        plan: input.plan,
        active: true,
        paymentMethod,
        expiresAtMs,
        grantedBy: sanitizeId(adminUid, 'admin'),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (note) createData.note = note;
      await setDoc(ref, createData);
    }
    return subId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function setSubscriptionActive(
  subId: string,
  adminUid: string,
  active: boolean
): Promise<void> {
  const safeId = sanitizeId(subId, 'sub');
  const path = `subscriptions/${safeId}`;
  try {
    await updateDoc(doc(db, 'subscriptions', safeId), {
      active: Boolean(active),
      grantedBy: sanitizeId(adminUid, 'admin'),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteSubscription(subId: string): Promise<void> {
  const safeId = sanitizeId(subId, 'sub');
  const path = `subscriptions/${safeId}`;
  try {
    await deleteDoc(doc(db, 'subscriptions', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

