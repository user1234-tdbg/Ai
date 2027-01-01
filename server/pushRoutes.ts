import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';

type WebPushClient = typeof import('web-push');
let cachedWebPush: WebPushClient | null = null;

async function getWebPush(): Promise<WebPushClient> {
  if (cachedWebPush) return cachedWebPush;
  const mod = (await import('web-push')) as unknown as WebPushClient & {
    default?: WebPushClient;
  };
  const resolved =
    mod && typeof mod.setVapidDetails === 'function'
      ? mod
      : mod?.default && typeof mod.default.setVapidDetails === 'function'
        ? mod.default
        : mod;
  cachedWebPush = resolved;
  return resolved;
}

const ADMIN_EMAIL = 'tdbgpaules@gmail.com';
const MAX_SUBSCRIPTIONS_PER_BATCH = 500;
const PUSH_CONCURRENCY = 20;

const ALLOWED_PUSH_HOST_EXACT = new Set([
  'fcm.googleapis.com',
  'android.googleapis.com',
  'jmt17.google.com',
  'updates.push.services.mozilla.com',
  'web.push.apple.com',
]);

const ALLOWED_PUSH_HOST_SUFFIXES = [
  '.push.services.mozilla.com',
  '.push.apple.com',
  '.notify.windows.com',
  '.push.samsungosp.com',
];

function isTrustedPushEndpoint(rawUrl: string): boolean {
  if (typeof rawUrl !== 'string' || rawUrl.length < 16 || rawUrl.length > 1000) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  const host = parsed.hostname.toLowerCase();
  if (!host || host === 'localhost' || /^[\d.]+$/.test(host) || host.includes(':')) {
    return false;
  }
  if (ALLOWED_PUSH_HOST_EXACT.has(host)) return true;
  return ALLOWED_PUSH_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix) && host.length > suffix.length);
}

function sanitizeSafeActionUrl(rawUrl: unknown): string {
  if (typeof rawUrl !== 'string') return '/';
  const trimmed = rawUrl.trim().slice(0, 500);
  if (!trimmed) return '/';
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
  } catch {
    // Fallback
  }
  return '/';
}

const DEFAULT_PROJECT_ID = 'gen-lang-client-0617378251';
let cachedProjectId: string | null = null;
function getFirebaseProjectId(): string {
  if (cachedProjectId) return cachedProjectId;
  const envId = (
    process.env.FIREBASE_PROJECT_ID ||
    process.env.VITE_FIREBASE_PROJECT_ID ||
    process.env.GCLOUD_PROJECT ||
    ''
  ).trim();
  if (envId) {
    cachedProjectId = envId;
    return envId;
  }
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      const pid = typeof parsed?.projectId === 'string' ? parsed.projectId.trim() : '';
      if (pid && pid !== 'remixed-project-id') {
        cachedProjectId = pid;
        return pid;
      }
    }
  } catch {
    // Ignore read error
  }
  cachedProjectId = DEFAULT_PROJECT_ID;
  return DEFAULT_PROJECT_ID;
}

async function getVerifyAuth() {
  const [{ getApps, initializeApp, getApp }, { getAuth }] = await Promise.all([
    import('firebase-admin/app'),
    import('firebase-admin/auth'),
  ]);
  const projectId = getFirebaseProjectId();
  const adminApp = getApps().length > 0 ? getApp() : initializeApp({ projectId });
  return getAuth(adminApp);
}

function stripEnvQuotesAndSpaces(raw: string): string {
  let s = String(raw || '').trim();
  // Strip accidental wrapping quotes added when pasting into hosting dashboards
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1).trim();
  }
  // Remove stray whitespace/newlines and trailing base64 padding
  return s.replace(/\s+/g, '').replace(/=+$/, '');
}

function normalizeVapidSubject(raw: string): string {
  let cleaned = String(raw || '').trim();
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'"))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  if (!cleaned) return `mailto:${ADMIN_EMAIL}`;
  if (/^https:\/\//i.test(cleaned)) return cleaned;
  const mailMatch = cleaned.match(/^mailto:\s*<?\s*([^\s<>]+@[^\s<>]+)\s*>?$/i);
  if (mailMatch) return `mailto:${mailMatch[1]}`;
  if (/^[^\s<>]+@[^\s<>]+$/.test(cleaned)) return `mailto:${cleaned}`;
  return `mailto:${ADMIN_EMAIL}`;
}

function getVapidConfig(): { publicKey: string; privateKey: string; subject: string } | null {
  const publicKey = stripEnvQuotesAndSpaces(process.env.VAPID_PUBLIC_KEY || '');
  const privateKey = stripEnvQuotesAndSpaces(process.env.VAPID_PRIVATE_KEY || '');
  const subject = normalizeVapidSubject(process.env.VAPID_SUBJECT || `mailto:${ADMIN_EMAIL}`);
  if (!publicKey || !privateKey) return null;
  return { publicKey, privateKey, subject };
}

let vapidInitializedFor: string | null = null;
async function ensureWebPushConfigured(): Promise<{
  cfg: { publicKey: string; privateKey: string; subject: string } | null;
  webPush: WebPushClient | null;
  error: string | null;
}> {
  const cfg = getVapidConfig();
  if (!cfg) {
    return {
      cfg: null,
      webPush: null,
      error:
        'Variables VAPID_PUBLIC_KEY et/ou VAPID_PRIVATE_KEY absentes sur ce serveur (vérifiez Vercel et redéployez).',
    };
  }
  const webPush = await getWebPush();
  const sig = `${cfg.subject}|${cfg.publicKey}`;
  if (vapidInitializedFor !== sig) {
    try {
      webPush.setVapidDetails(cfg.subject, cfg.publicKey, cfg.privateKey);
      vapidInitializedFor = sig;
    } catch (err: any) {
      vapidInitializedFor = null;
      const rawMsg = String(err?.message || '').toLowerCase();
      let friendly =
        'Format des clés VAPID invalide sur le serveur. Régénérez une paire propre sans espaces ni guillemets.';
      if (rawMsg.includes('public key')) {
        friendly =
          'VAPID_PUBLIC_KEY invalide (elle doit faire 65 octets en base64url sans guillemets ni espaces).';
      } else if (rawMsg.includes('private key')) {
        friendly =
          'VAPID_PRIVATE_KEY invalide (elle doit faire 32 octets en base64url sans guillemets ni espaces).';
      } else if (rawMsg.includes('subject')) {
        friendly =
          'VAPID_SUBJECT invalide (utilisez mailto:tdbgpaules@gmail.com sans chevrons ni espaces).';
      }
      console.error('[TDBG Push] Invalid VAPID config:', err?.message || err);
      return { cfg: null, webPush: null, error: friendly };
    }
  }
  return { cfg, webPush, error: null };
}

function summarizePushError(statusCode: number, rawBody: string): string {
  const low = rawBody.toLowerCase();
  if (statusCode === 403 || low.includes('vapidpkhashmismatch') || low.includes('public key')) {
    return 'Clé VAPID différente de celle de l’abonnement de l’appareil. Cliquez sur « Activer / Synchroniser cet appareil » puis réessayez.';
  }
  if (statusCode === 401) {
    return 'Authentification VAPID refusée par le service de notification (vérifiez VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY et VAPID_SUBJECT).';
  }
  if (statusCode === 400) {
    return 'Requête Push refusée par le navigateur (400). Re-synchronisez cet appareil.';
  }
  if (statusCode === 429) {
    return 'Limite temporaire du service Push atteinte (429). Réessayez dans quelques minutes.';
  }
  return statusCode
    ? `Erreur du service Push (code ${statusCode}).`
    : 'Impossible de joindre le service Push du navigateur.';
}

interface IncomingSubscription {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

const KEY_PATTERN = /^[A-Za-z0-9\-_=]+$/;
const ID_PATTERN = /^[a-zA-Z0-9_\-]+$/;

function validateSubscription(raw: unknown): IncomingSubscription | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === 'string' ? obj.id.trim() : '';
  const endpoint = typeof obj.endpoint === 'string' ? obj.endpoint.trim() : '';
  const p256dh = typeof obj.p256dh === 'string' ? obj.p256dh.trim() : '';
  const auth = typeof obj.auth === 'string' ? obj.auth.trim() : '';

  if (!id || id.length > 128 || !ID_PATTERN.test(id)) return null;
  if (!isTrustedPushEndpoint(endpoint)) return null;
  if (p256dh.length < 16 || p256dh.length > 256 || !KEY_PATTERN.test(p256dh)) return null;
  if (auth.length < 8 || auth.length > 128 || !KEY_PATTERN.test(auth)) return null;

  return { id, endpoint, p256dh, auth };
}

export function registerPushRoutes(app: express.Express): void {
  // Public endpoint returning only the intentionally public VAPID key (never the private key)
  app.get('/api/push/config', async (_req: Request, res: Response) => {
    try {
      const { cfg, error } = await ensureWebPushConfigured();
      return res.json({
        configured: Boolean(cfg),
        publicKey: cfg ? cfg.publicKey : null,
        error: cfg ? null : error,
      });
    } catch (err: any) {
      console.error('[TDBG Push] Config error:', err?.message || err);
      return res.json({
        configured: false,
        publicKey: null,
        error: 'Configuration Push temporairement indisponible.',
      });
    }
  });

  // Admin-only broadcast endpoint: verifies Firebase ID token (no IAM needed)
  // and dispatches encrypted VAPID Web Push alerts to subscribed OS notification bars.
  app.post('/api/push/send', async (req: Request, res: Response) => {
    try {
      const authHeader = String(req.headers.authorization || '');
      const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!token) {
        return res.status(401).json({ error: 'Authentification administrateur requise.' });
      }

      const verifyAuth = await getVerifyAuth();

      let decoded;
      try {
        decoded = await verifyAuth.verifyIdToken(token);
      } catch (err: any) {
        console.error('[TDBG Push] verifyIdToken failed:', err?.message || err);
        return res.status(401).json({ error: 'Session expirée ou invalide. Reconnectez-vous.' });
      }

      const email = String(decoded.email || '').trim().toLowerCase();
      if (decoded.email_verified !== true || email !== ADMIN_EMAIL) {
        return res.status(403).json({ error: 'Accès réservé à l’administrateur.' });
      }

      const { cfg, webPush, error: vapidErr } = await ensureWebPushConfigured();
      if (!cfg || !webPush) {
        return res.status(503).json({
          configured: false,
          error:
            vapidErr ||
            'Les clés Web Push (VAPID) ne sont pas encore configurées sur le serveur.',
        });
      }

      const bodyObj = (req.body ?? {}) as Record<string, unknown>;
      const title = typeof bodyObj.title === 'string' ? bodyObj.title.trim().slice(0, 100) : '';
      const body = typeof bodyObj.body === 'string' ? bodyObj.body.trim().slice(0, 400) : '';
      const tag =
        typeof bodyObj.tag === 'string' && bodyObj.tag.trim()
          ? bodyObj.tag.trim().slice(0, 80)
          : 'tdbg-ai-push';
      const url = sanitizeSafeActionUrl(bodyObj.url);
      const rawSubs = Array.isArray(bodyObj.subscriptions) ? bodyObj.subscriptions : [];

      if (!title || !body) {
        return res.status(400).json({ error: 'Titre et message requis.' });
      }

      const validSubs: IncomingSubscription[] = [];
      const seenEndpoints = new Set<string>();
      for (const item of rawSubs.slice(0, MAX_SUBSCRIPTIONS_PER_BATCH)) {
        const clean = validateSubscription(item);
        if (!clean || seenEndpoints.has(clean.endpoint)) continue;
        seenEndpoints.add(clean.endpoint);
        validSubs.push(clean);
      }

      if (validSubs.length === 0) {
        return res.json({
          configured: true,
          sent: 0,
          failed: 0,
          expiredIds: [],
          lastError:
            rawSubs.length > 0
              ? 'Aucun abonnement Push valide (format d’adresse non reconnu).'
              : null,
        });
      }

      const payload = JSON.stringify({ title, body, url, tag });
      let sent = 0;
      let failed = 0;
      let lastError: string | null = null;
      const expiredIds: string[] = [];

      for (let i = 0; i < validSubs.length; i += PUSH_CONCURRENCY) {
        const chunk = validSubs.slice(i, i + PUSH_CONCURRENCY);
        await Promise.all(
          chunk.map(async (sub) => {
            try {
              await webPush.sendNotification(
                {
                  endpoint: sub.endpoint,
                  keys: {
                    p256dh: sub.p256dh,
                    auth: sub.auth,
                  },
                },
                payload,
                { TTL: 86400, urgency: 'high' }
              );
              sent += 1;
            } catch (err: any) {
              const statusCode = Number(err?.statusCode || 0);
              const errBody = String(err?.body || err?.message || '').slice(0, 200);
              if (statusCode === 404 || statusCode === 410) {
                expiredIds.push(sub.id);
              } else {
                failed += 1;
                if (!lastError) {
                  lastError = summarizePushError(statusCode, errBody);
                }
                console.error('[TDBG Push] Send error:', statusCode, errBody);
              }
            }
          })
        );
      }

      return res.json({
        configured: true,
        sent,
        failed,
        expiredIds,
        lastError,
      });
    } catch (err: any) {
      console.error('[TDBG Push] Broadcast error:', err?.message || err);
      return res.status(500).json({ error: 'Erreur interne lors de l’envoi Push.' });
    }
  });
}
