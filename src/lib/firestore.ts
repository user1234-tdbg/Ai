import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  Timestamp,
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { auth, type GoogleAccountInfo } from './auth.ts';
import type { ChatMessage, CitationSource, Conversation, ModelEngineId } from '../types/tdbg.ts';

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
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
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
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

function sanitizeId(raw: string, fallbackPrefix: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned.length > 0 ? cleaned : `${fallbackPrefix}_${Date.now()}`;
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

function buildMessageDocPayload(uid: string, msg: ChatMessage): Record<string, unknown> {
  const msgId = sanitizeId(msg.id, 'm');
  const createdAtMs = Math.max(
    0,
    Math.min(4102444800000, Math.floor(Number.isFinite(msg.createdAt) ? msg.createdAt : Date.now()))
  );
  const payload: Record<string, unknown> = {
    id: msgId,
    ownerId: uid,
    role: msg.role === 'assistant' ? 'assistant' : 'user',
    content: String(msg.content || '').slice(0, 32000),
    createdAtMs,
    createdAt: serverTimestamp(),
  };
  if (typeof msg.resolvedModelName === 'string' && msg.resolvedModelName.trim()) {
    payload.resolvedModelName = msg.resolvedModelName.trim().slice(0, 100);
  }
  if (typeof msg.isError === 'boolean') {
    payload.isError = msg.isError;
  }
  const safeSources = sanitizeSources(msg.sources);
  if (safeSources.length > 0) {
    payload.sources = safeSources;
  }
  return payload;
}

export async function ensureUserProfile(account: GoogleAccountInfo): Promise<void> {
  const uid = account.uid;
  const userPath = `users/${uid}`;
  const ref = doc(db, 'users', uid);

  const displayName = (account.displayName || 'Utilisateur').trim().slice(0, 120) || 'Utilisateur';
  const email = (account.email || '').trim().slice(0, 254);
  const photoURL =
    typeof account.photoURL === 'string' && account.photoURL.trim().length > 0
      ? account.photoURL.trim().slice(0, 1000)
      : undefined;

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      const payload: Record<string, unknown> = {
        uid,
        displayName,
        email,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (photoURL) payload.photoURL = photoURL;
      await setDoc(ref, payload);
    } else {
      const data = snap.data();
      const unchanged =
        data.displayName === displayName &&
        data.email === email &&
        (data.photoURL || undefined) === photoURL;
      if (!unchanged) {
        const patch: Record<string, unknown> = {
          displayName,
          email,
          updatedAt: serverTimestamp(),
        };
        if (photoURL) patch.photoURL = photoURL;
        await updateDoc(ref, patch);
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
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
    limit(60)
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
          createdAt: toMillis(data.createdAt),
          updatedAt: toMillis(data.updatedAt),
          mode,
          isFusion: Boolean(data.isFusion),
          messages: [],
        };
      });
      items.sort((a, b) => b.updatedAt - a.updatedAt);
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
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(200));
    const snap = await getDocs(q);
    const msgs: ChatMessage[] = snap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.id || d.id),
        role: data.role === 'assistant' ? 'assistant' : 'user',
        content: String(data.content || ''),
        createdAt: typeof data.createdAtMs === 'number' ? data.createdAtMs : toMillis(data.createdAt),
        resolvedModelName:
          typeof data.resolvedModelName === 'string' ? data.resolvedModelName : undefined,
        isError: typeof data.isError === 'boolean' ? data.isError : undefined,
        sources: Array.isArray(data.sources) ? data.sources : undefined,
      };
    });
    msgs.sort((a, b) => a.createdAt - b.createdAt);
    return msgs;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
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
  const boundedMessages = conv.messages.slice(-200);
  const nextIds = new Set(boundedMessages.map((m) => sanitizeId(m.id, 'm')));

  try {
    const batch = writeBatch(db);
    const convRef = doc(db, 'users', uid, 'conversations', convId);

    if (!alreadyExistsInCloud) {
      batch.set(convRef, {
        id: convId,
        ownerId: uid,
        title,
        mode,
        isFusion: Boolean(conv.isFusion),
        messageCount: boundedMessages.length,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(convRef, {
        title,
        mode,
        isFusion: Boolean(conv.isFusion),
        messageCount: boundedMessages.length,
        updatedAt: serverTimestamp(),
      });
    }

    // Write only new immutable message documents (saves quota and avoids duplicates)
    for (const msg of boundedMessages) {
      const msgId = sanitizeId(msg.id, 'm');
      if (!knownMessageIds.has(msgId)) {
        const msgRef = doc(db, messagesPath, msgId);
        batch.set(msgRef, buildMessageDocPayload(uid, { ...msg, id: msgId }));
      }
    }

    // Remove any orphaned messages if the user edited/regenerated an earlier turn
    for (const oldId of knownMessageIds) {
      if (!nextIds.has(oldId)) {
        batch.delete(doc(db, messagesPath, oldId));
      }
    }

    await batch.commit();
    return nextIds;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, convPath);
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

export async function deleteConversationFromCloud(
  uid: string,
  conversationId: string
): Promise<void> {
  const convId = sanitizeId(conversationId, 'c');
  const convPath = `users/${uid}/conversations/${convId}`;
  const messagesPath = `${convPath}/messages`;
  try {
    const msgSnap = await getDocs(
      query(collection(db, messagesPath), where('ownerId', '==', uid), limit(450))
    );
    const batch = writeBatch(db);
    for (const d of msgSnap.docs) {
      batch.delete(d.ref);
    }
    batch.delete(doc(db, 'users', uid, 'conversations', convId));
    await batch.commit();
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
  for (const conv of localConversations.slice(0, 15)) {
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
