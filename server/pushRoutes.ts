import express, { type Request, type Response } from 'express';
import { sendNotification, setVapidDetails } from 'web-push';
import { getApps, initializeApp, getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import fs from 'fs';
import path from 'path';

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

let cachedProjectId: string | null = null;
function getFirebaseProjectId(): string | null {
  if (cachedProjectId) return cachedProjectId;
  const envId = (process.env.FIREBASE_PROJECT_ID || '').trim();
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
  return null;
}

function getVerifyAuth() {
  const projectId = getFirebaseProjectId();
  if (!projectId) return null;
  const adminApp = getApps().length > 0 ? getApp() : initializeApp({ projectId });
  return getAuth(adminApp);
}

function normalizeVapidSubject(raw: string): string {
  const cleaned = raw.trim();
  if (!cleaned) return `mailto:${ADMIN_EMAIL}`;
  if (/^https:\/\//i.test(cleaned)) return cleaned;
  const mailMatch = cleaned.match(/^mailto:\s*<?\s*([^\s<>]+@[^\s<>]+)\s*>?$/i);
  if (mailMatch) return `mailto:${mailMatch[1]}`;
  if (/^[^\s<>]+@[^\s<>]+$/.test(cleaned)) return `mailto:${cleaned}`;
  return `mailto:${ADMIN_EMAIL}`;
}

function getVapidConfig(): { publicKey: string; privateKey: string; subject: string } | null {
  const publicKey = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const subject = normalizeVapidSubject(process.env.VAPID_SUBJECT || `mailto:${ADMIN_EMAIL}`);
  if (!publicKey || !privateKey) return null;
  return { publicKey, privateKey, subject };
}

let vapidInitializedFor: string | null = null;
function ensureWebPushConfigured() {
  const cfg = getVapidConfig();
  if (!cfg) return null;
  const sig = `${cfg.subject}|${cfg.publicKey}`;
  if (vapidInitializedFor !== sig) {
    setVapidDetails(cfg.subject, cfg.publicKey, cfg.privateKey);
    vapidInitializedFor = sig;
  }
  return cfg;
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
  app.get('/api/push/config', (_req: Request, res: Response) => {
    const cfg = getVapidConfig();
    res.json({
      configured: Boolean(cfg),
      publicKey: cfg ? cfg.publicKey : null,
    });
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

      const verifyAuth = getVerifyAuth();
      if (!verifyAuth) {
        return res.status(503).json({ error: 'Vérification d’identité indisponible.' });
      }

      let decoded;
      try {
        decoded = await verifyAuth.verifyIdToken(token);
      } catch {
        return res.status(401).json({ error: 'Session expirée ou invalide.' });
      }

      const email = String(decoded.email || '').trim().toLowerCase();
      if (decoded.email_verified !== true || email !== ADMIN_EMAIL) {
        return res.status(403).json({ error: 'Accès réservé à l’administrateur.' });
      }

      const cfg = ensureWebPushConfigured();
      if (!cfg) {
        return res.status(503).json({
          configured: false,
          error: 'Les clés Web Push (VAPID) ne sont pas encore configurées sur le serveur.',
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
        return res.json({ configured: true, sent: 0, failed: 0, expiredIds: [] });
      }

      const payload = JSON.stringify({ title, body, url, tag });
      let sent = 0;
      let failed = 0;
      const expiredIds: string[] = [];

      for (let i = 0; i < validSubs.length; i += PUSH_CONCURRENCY) {
        const chunk = validSubs.slice(i, i + PUSH_CONCURRENCY);
        await Promise.all(
          chunk.map(async (sub) => {
            try {
              await sendNotification(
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
              if (statusCode === 404 || statusCode === 410) {
                expiredIds.push(sub.id);
              } else {
                failed += 1;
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
      });
    } catch (err: any) {
      console.error('[TDBG Push] Broadcast error:', err?.message || err);
      return res.status(500).json({ error: 'Erreur interne lors de l’envoi Push.' });
    }
  });
}
