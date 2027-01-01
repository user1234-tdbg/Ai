import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import { Modality } from '@google/genai';
import {
  ALLOWED_LIVE_VOICES,
  GEMINI_FAST_MODEL,
  GEMINI_MODEL,
  LIVE_MODEL,
  LIVE_SEARCH_TOOL_DECL,
  buildLiveVoiceSystemInstruction,
  buildSystemInstruction,
  callAnthropicOnce,
  callOpenAIOnce,
  generateGeminiOnce,
  getGeminiClient,
  getLiveTokenGeminiClient,
  getProviderCatalog,
  TDBG_FOUNDATION_REPLY,
  isAnthropicConfigured,
  isConfidentialArchitectureQuery,
  isGeminiConfigured,
  isOpenAIConfigured,
  needsFreshWebSearch,
  performGroundedWebSearch,
  routeExpertMode,
  shouldAutoSearchForQuestion,
  streamAnthropicResponse,
  streamGeminiResponse,
  streamOpenAIResponse,
  type NormalizedAttachment,
  type NormalizedMessage,
} from './providers.ts';
import { shouldFetchSupportingImages } from './webSearch.ts';
import {
  extractFileContent,
  UserFacingFileError,
} from './extractors.ts';
import { registerPushRoutes } from './pushRoutes.ts';
import type {
  ModelEngineId,
  ResponseStyle,
  ThinkingLevel,
} from '../src/types/tdbg.ts';

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '25mb' }));

// Security response headers (keep iframe preview & auth popups compatible; SAMEORIGIN is enforced in vercel.json)
app.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-XSS-Protection', '0');
  res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), payment=(), usb=(), microphone=(self)');
  next();
});

app.use('/api', (_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
  res.setHeader('Cache-Control', 'no-store');
  next();
});

// Origin validation for state-changing / quota-consuming POST /api/* and WebSocket /api/live calls
export function isAllowedOrigin(
  originHeader: string,
  req: { headers: Record<string, string | string[] | undefined> }
): boolean {
  let originUrl: URL;
  try {
    originUrl = new URL(originHeader);
  } catch {
    return false;
  }
  const hostname = originUrl.hostname.toLowerCase();
  if (hostname === 'localhost' || hostname === '127.0.0.1') return true;
  if (hostname === 'tdbgai.vercel.app') return true;

  const forwardedHost = String(req.headers['x-forwarded-host'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase()
    .split(':')[0];
  const rawHost = String(req.headers.host || '').trim().toLowerCase().split(':')[0];
  if (forwardedHost && hostname === forwardedHost) return true;
  if (rawHost && hostname === rawHost) return true;

  return false;
}

function apiOriginGuard(req: Request, res: Response, next: NextFunction) {
  if (req.method !== 'POST') return next();
  const fetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  if (fetchSite === 'cross-site') {
    return res.status(403).json({ error: 'Requête non autorisée.' });
  }
  const origin = req.headers.origin;
  if (!origin || typeof origin !== 'string') return next();
  if (!isAllowedOrigin(origin, req)) {
    return res.status(403).json({ error: 'Requête non autorisée.' });
  }
  next();
}

// Per-IP + per-route-tier sliding window rate limiter for API routes (memory-bounded)
const rateBucket = new Map<string, number[]>();
const MAX_RATE_BUCKET_KEYS = 10_000;
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_GENERAL = 80;
const RATE_MAX_HEAVY = 18;
const RATE_MAX_LIVE_TOKEN = 12;

function getRateTier(path: string): { tier: string; limit: number } | null {
  if (path === '/models' || path === '/health' || path === '/push/config') return null;
  if (path === '/push/send') return { tier: 'push', limit: 15 };
  if (path === '/live/token') return { tier: 'live', limit: RATE_MAX_LIVE_TOKEN };
  if (path === '/omni/image' || path === '/image/concept' || path === '/fusion') {
    return { tier: 'heavy', limit: RATE_MAX_HEAVY };
  }
  return { tier: 'general', limit: RATE_MAX_GENERAL };
}

// Periodically evict expired entries so rateBucket never grows unbounded
const rateCleanupTimer = setInterval(() => {
  const cutoff = Date.now() - RATE_WINDOW_MS;
  for (const [key, times] of rateBucket.entries()) {
    const active = times.filter((t) => t > cutoff);
    if (active.length === 0) rateBucket.delete(key);
    else if (active.length !== times.length) rateBucket.set(key, active);
  }
}, 5 * 60_000);
rateCleanupTimer.unref?.();

function apiRateLimit(req: Request, res: Response, next: NextFunction) {
  const cfg = getRateTier(req.path);
  if (!cfg) return next();
  const ip = req.ip || req.socket.remoteAddress || 'local';
  const bucketKey = `${ip}:${cfg.tier}`;
  const now = Date.now();
  const timestamps = (rateBucket.get(bucketKey) || []).filter((t) => now - t < RATE_WINDOW_MS);
  if (timestamps.length >= cfg.limit) {
    return res.status(429).json({
      error: 'Limite temporaire de requêtes atteinte. Patientez quelques secondes avant de réessayer.',
    });
  }
  if (rateBucket.size >= MAX_RATE_BUCKET_KEYS && !rateBucket.has(bucketKey)) {
    const oldestKey = rateBucket.keys().next().value;
    if (oldestKey !== undefined) rateBucket.delete(oldestKey);
  }
  timestamps.push(now);
  rateBucket.set(bucketKey, timestamps);
  next();
}

app.use('/api', apiOriginGuard, apiRateLimit);

// Server-side daily quota tracker (zero-trust: never trusts a client-supplied plan field)
type QuotaPlan = 'free' | 'plus' | 'pro';
interface QuotaEntry {
  day: string;
  messages: number;
  images: number;
}
const quotaStore = new Map<string, QuotaEntry>();
const MAX_QUOTA_KEYS = 20_000;

function envPositiveInt(name: string, fallback: number): number {
  const raw = Number(process.env[name]);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : fallback;
}

function getQuotaLimits(plan: QuotaPlan): { messages: number; images: number } {
  if (plan === 'pro') {
    return {
      messages: envPositiveInt('TDBG_PRO_DAILY_MESSAGES', 2000),
      images: envPositiveInt('TDBG_PRO_DAILY_IMAGES', 200),
    };
  }
  if (plan === 'plus') {
    return {
      messages: envPositiveInt('TDBG_PLUS_DAILY_MESSAGES', 500),
      images: envPositiveInt('TDBG_PLUS_DAILY_IMAGES', 60),
    };
  }
  return {
    messages: envPositiveInt('TDBG_FREE_DAILY_MESSAGES', 120),
    images: envPositiveInt('TDBG_FREE_DAILY_IMAGES', 15),
  };
}

function getUtcDayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function getNextUtcMidnightIso(): string {
  const d = new Date();
  d.setUTCHours(24, 0, 0, 0);
  return d.toISOString();
}

function getQuotaKey(req: Request): string {
  const ip = req.ip || req.socket.remoteAddress || 'local';
  return `ip:${ip}`;
}

function getOrResetQuota(key: string): QuotaEntry {
  const today = getUtcDayKey();
  const existing = quotaStore.get(key);
  if (existing && existing.day === today) return existing;
  if (quotaStore.size >= MAX_QUOTA_KEYS && !quotaStore.has(key)) {
    const oldest = quotaStore.keys().next().value;
    if (oldest !== undefined) quotaStore.delete(oldest);
  }
  const fresh: QuotaEntry = { day: today, messages: 0, images: 0 };
  quotaStore.set(key, fresh);
  return fresh;
}

function enforceDailyQuota(kind: 'message' | 'image') {
  return (req: Request, res: Response, next: NextFunction) => {
    const plan: QuotaPlan = 'free';
    const limits = getQuotaLimits(plan);
    const key = getQuotaKey(req);
    const entry = getOrResetQuota(key);
    const used = kind === 'image' ? entry.images : entry.messages;
    const limit = kind === 'image' ? limits.images : limits.messages;

    res.setHeader('X-TDBG-Plan', plan);
    res.setHeader('X-TDBG-Quota-Remaining', String(Math.max(0, limit - used)));

    if (used >= limit) {
      return res.status(429).json({
        error:
          kind === 'image'
            ? `Quota quotidien d’images atteint (${limit}/${limit}). Réessayez demain ou passez à une offre supérieure.`
            : `Quota quotidien de messages atteint (${limit}/${limit}). Réessayez demain ou passez à une offre supérieure.`,
        code: 'QUOTA_EXCEEDED',
        resetsAt: getNextUtcMidnightIso(),
      });
    }

    if (kind === 'image') entry.images += 1;
    else entry.messages += 1;
    res.setHeader('X-TDBG-Quota-Remaining', String(Math.max(0, limit - (used + 1))));
    next();
  };
}

app.get('/api/usage', (req: Request, res: Response) => {
  const plan: QuotaPlan = 'free';
  const limits = getQuotaLimits(plan);
  const entry = getOrResetQuota(getQuotaKey(req));
  res.json({
    plan,
    messagesUsed: entry.messages,
    messagesLimit: limits.messages,
    imagesUsed: entry.images,
    imagesLimit: limits.images,
    resetsAt: getNextUtcMidnightIso(),
  });
});

function writeSSE(res: Response, event: string, data: unknown) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  (res as Response & { flush?: () => void }).flush?.();
}

function sanitizeMessages(raw: unknown): NormalizedMessage[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (m): m is { role: string; content: string } =>
        Boolean(m) &&
        typeof m === 'object' &&
        typeof (m as any).content === 'string' &&
        ((m as any).role === 'user' || (m as any).role === 'assistant')
    )
    .slice(-120)
    .map((m) => ({
      role: m.role as 'user' | 'assistant',
      content: m.content.slice(0, 60_000),
    }));
}

function sanitizeAttachments(raw: unknown): NormalizedAttachment[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((a) => Boolean(a) && typeof a === 'object' && typeof (a as any).name === 'string')
    .slice(0, 12)
    .map((a: any) => ({
      name: String(a.name).slice(0, 200),
      mimeType: typeof a.mimeType === 'string' ? a.mimeType.slice(0, 120) : 'application/octet-stream',
      dataBase64:
        typeof a.dataBase64 === 'string' && a.dataBase64.length <= 20_000_000
          ? a.dataBase64
          : undefined,
      extractedText:
        typeof a.extractedText === 'string' ? a.extractedText.slice(0, 120_000) : undefined,
    }));
}

export function formatUpstreamError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (/API_KEY_INVALID|403|PERMISSION_DENIED/i.test(msg)) {
    return 'Service temporairement indisponible. Veuillez réessayer dans un instant.';
  }
  if (/RESOURCE_EXHAUSTED|429/i.test(msg)) {
    return 'TDBG AI est très sollicité en ce moment. Patientez quelques secondes avant de réessayer.';
  }
  if (/413|payload too large|request entity too large/i.test(msg)) {
    return 'Les fichiers joints sont trop volumineux au total. Réduisez le nombre de PDF ou de photos.';
  }
  if (/timeout|DEADLINE_EXCEEDED|ETIMEDOUT|aborted/i.test(msg)) {
    return 'La génération a pris trop de temps. Réessayez dans un instant.';
  }
  if (/NOT_FOUND|404/i.test(msg)) {
    return 'Service temporairement indisponible. Veuillez réessayer dans un instant.';
  }
  return 'Une erreur est survenue lors de la génération. Veuillez réessayer.';
}

function safeParseJsonObject(raw: string): Record<string, any> | null {
  const cleaned = (raw || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (!cleaned) return null;

  const candidates: string[] = [cleaned];
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(cleaned.slice(firstBrace, lastBrace + 1));
  }

  for (const cand of candidates) {
    try {
      const parsed = JSON.parse(cand);
      if (parsed && typeof parsed === 'object') return parsed;
    } catch {
      // Repair unescaped LaTeX backslashes and stray control chars inside JSON strings
      try {
        const repaired = cand
          .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ' ')
          .replace(/\\(?!["\\/bfnrtu])/g, '\\\\');
        const parsed = JSON.parse(repaired);
        if (parsed && typeof parsed === 'object') return parsed;
      } catch {
        // Try next candidate
      }
    }
  }
  return null;
}

async function generateStructuredJsonWithResilience(opts: {
  prompt: string;
  systemInstruction: string;
  schema: Record<string, any>;
  validate: (obj: Record<string, any>) => any | null;
}): Promise<any> {
  const ai = getGeminiClient();
  if (!ai) {
    throw new Error('Service temporairement indisponible.');
  }

  const attempts: Array<{ model: string; level: ThinkingLevel; useSchema: boolean }> = [
    { model: GEMINI_FAST_MODEL, level: 'minimal', useSchema: true },
    { model: GEMINI_FAST_MODEL, level: 'low', useSchema: true },
    { model: GEMINI_FAST_MODEL, level: 'minimal', useSchema: false },
  ];

  let lastErr: unknown = null;
  for (let i = 0; i < attempts.length; i++) {
    const cfg = attempts[i];
    try {
      const interaction = await ai.interactions.create({
        model: cfg.model,
        input: cfg.useSchema
          ? opts.prompt
          : `${opts.prompt}\n\nRéponds UNIQUEMENT par un objet JSON valide sans texte autour ni balise markdown.`,
        system_instruction: `${opts.systemInstruction} Évite les antislashs non échappés dans les chaînes JSON (écris par exemple x^2, sqrt(x), Δ, ≥, → ou échappe correctement \\\\).`,
        generation_config: { thinking_level: cfg.level },
        store: false,
        ...(cfg.useSchema
          ? {
              response_format: {
                type: 'text',
                mime_type: 'application/json',
                schema: opts.schema,
              },
            }
          : {}),
      });
      const parsed = safeParseJsonObject(interaction.output_text || '');
      if (parsed) {
        const normalized = opts.validate(parsed);
        if (normalized) return normalized;
      }
      lastErr = new Error('Format de réponse incomplet.');
    } catch (err) {
      lastErr = err;
    }
    if (i < attempts.length - 1) {
      await new Promise((r) => setTimeout(r, 250 * (i + 1)));
    }
  }
  throw lastErr || new Error('Impossible de générer le contenu structuré.');
}

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, ready: isGeminiConfigured() || isOpenAIConfigured() || isAnthropicConfigured() });
});

// Live honest model catalog
app.get('/api/models', (_req, res) => {
  res.json({ models: getProviderCatalog() });
});

// Ephemeral single-use auth token for direct browser Live Voice sessions (Vercel serverless safe)
app.post('/api/live/token', async (req, res) => {
  try {
    const tokenClient = getLiveTokenGeminiClient();
    if (!tokenClient) {
      return res.status(503).json({
        error: 'Service vocal temporairement indisponible.',
      });
    }

    const {
      voiceName: rawVoice,
      language = 'fr',
      history = [],
      customInstructions = '',
      enableWebSearch = true,
    } = req.body ?? {};

    const safeEnableWebSearch = enableWebSearch !== false;
    const voiceName = ALLOWED_LIVE_VOICES.has(String(rawVoice)) ? String(rawVoice) : 'Charon';
    const systemInstruction = buildLiveVoiceSystemInstruction({
      language: typeof language === 'string' ? language : 'fr',
      history: Array.isArray(history) ? history : [],
      customInstructions: typeof customInstructions === 'string' ? customInstructions : '',
      enableWebSearch: safeEnableWebSearch,
    });

    const now = Date.now();
    const expireTime = new Date(now + 30 * 60_000).toISOString();
    const newSessionExpireTime = new Date(now + 2 * 60_000).toISOString();

    let token: { name?: string };
    let constrained = true;
    try {
      token = await tokenClient.authTokens.create({
        config: {
          uses: 1,
          expireTime,
          newSessionExpireTime,
          liveConnectConstraints: {
            model: LIVE_MODEL,
            config: {
              responseModalities: [Modality.AUDIO],
              speechConfig: {
                voiceConfig: { prebuiltVoiceConfig: { voiceName } },
              },
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              ...(safeEnableWebSearch
                ? { tools: [{ functionDeclarations: [LIVE_SEARCH_TOOL_DECL] }] }
                : {}),
              systemInstruction,
            },
          },
        },
      });
    } catch (constraintErr) {
      console.warn('[TDBG Live] Constrained token creation failed, retrying unconstrained:', constraintErr);
      constrained = false;
      token = await tokenClient.authTokens.create({
        config: {
          uses: 1,
          expireTime,
          newSessionExpireTime,
        },
      });
    }

    if (!token?.name) {
      return res.status(502).json({
        error: 'Impossible d’ouvrir la session vocale pour le moment.',
      });
    }

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      token: token.name,
      model: LIVE_MODEL,
      voiceName,
      systemInstruction,
      apiVersion: 'v1alpha',
      constrained,
      webSearchEnabled: safeEnableWebSearch,
      searchTool: safeEnableWebSearch ? LIVE_SEARCH_TOOL_DECL : null,
    });
  } catch (err) {
    console.error('[TDBG Live] Token error:', err);
    res.status(500).json({ error: formatUpstreamError(err) });
  }
});

// Real-time grounded web search endpoint called during direct Live Voice sessions
app.post('/api/live/search', async (req, res) => {
  try {
    const { query = '', language = 'fr' } = req.body ?? {};
    const cleanQuery = typeof query === 'string' ? query.trim().slice(0, 300) : '';
    if (!cleanQuery) {
      return res.status(400).json({ error: 'Requête de recherche vide.' });
    }
    const result = await performGroundedWebSearch(
      cleanQuery,
      typeof language === 'string' ? language : 'fr'
    );
    res.json(result);
  } catch (err) {
    console.error('[TDBG Live] Search error:', err);
    res.status(500).json({ error: formatUpstreamError(err) });
  }
});

// Extract text/structure from uploaded Office, CSV, or text files
app.post('/api/files/extract', async (req, res) => {
  try {
    const { name, mimeType, dataBase64 } = req.body ?? {};
    if (typeof name !== 'string' || typeof dataBase64 !== 'string' || dataBase64.length === 0) {
      return res.status(400).json({ error: 'Fichier invalide ou vide.' });
    }
    if (dataBase64.length > 20_000_000) {
      return res.status(413).json({ error: 'Le fichier dépasse la limite maximale (15 Mo).' });
    }
    const result = await extractFileContent({
      name: name.slice(0, 200),
      mimeType: typeof mimeType === 'string' ? mimeType : 'application/octet-stream',
      dataBase64,
    });
    res.json(result);
  } catch (err) {
    console.error('[TDBG] File extract error:', err);
    if (err instanceof UserFacingFileError) {
      return res.status(422).json({ error: err.message });
    }
    res.status(422).json({
      error: 'Impossible de lire ce fichier. Essayez un PDF, image, Word (.docx), Excel (.xlsx), PowerPoint (.pptx) ou texte.',
    });
  }
});

// Main SSE streaming chat endpoint
app.post('/api/chat', enforceDailyQuota('message'), async (req, res) => {
  const {
    modelId = 'auto',
    thinkingLevel = 'minimal',
    style = 'detailed',
    useWebSearch = false,
    autoWebSearch = true,
    autoFallback = true,
    language = 'fr',
    customInstructions = '',
    memoryFacts = [],
    messages: rawMessages,
    attachments: rawAttachments,
  } = req.body ?? {};

  const messages = sanitizeMessages(rawMessages);
  const attachments = sanitizeAttachments(rawAttachments);

  if (messages.length === 0 && attachments.length === 0) {
    return res.status(400).json({ error: 'Message vide.' });
  }

  const allowedLevels: ThinkingLevel[] = ['minimal', 'low', 'medium', 'high'];
  const safeLevel: ThinkingLevel = allowedLevels.includes(thinkingLevel) ? thinkingLevel : 'minimal';
  const allowedStyles: ResponseStyle[] = ['concise', 'balanced', 'detailed'];
  const safeStyle: ResponseStyle = allowedStyles.includes(style) ? style : 'detailed';

  const lastUserPrompt = messages[messages.length - 1]?.content || '';
  const requestedMode = String(modelId) as ModelEngineId;
  const effectiveMode: ModelEngineId =
    requestedMode === 'auto'
      ? routeExpertMode(lastUserPrompt, attachments.length > 0, attachments)
      : requestedMode;

  req.socket?.setNoDelay?.(true);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const abortController = new AbortController();
  // Use res 'close' with !res.writableEnded; req 'close' fires immediately in Node 22 after express.json() reads the body.
  res.on('close', () => {
    if (!res.writableEnded) {
      abortController.abort();
    }
  });

  try {
    if (isConfidentialArchitectureQuery(lastUserPrompt)) {
      writeSSE(res, 'meta', {
        effectiveMode: 'auto',
        resolvedModelName: 'TDBG AI',
        providerLabel: 'TDBG FOUNDATION',
        fallbackNotice: '',
        webSearchActive: false,
      });
      writeSSE(res, 'delta', { text: TDBG_FOUNDATION_REPLY });
      writeSSE(res, 'done', { ok: true });
      return res.end();
    }

    const systemInstruction = buildSystemInstruction({
      mode: effectiveMode,
      style: safeStyle,
      language: typeof language === 'string' ? language : 'fr',
      customInstructions: typeof customInstructions === 'string' ? customInstructions : undefined,
      memoryFacts: Array.isArray(memoryFacts) ? memoryFacts.filter((x) => typeof x === 'string') : [],
    });

    const prevUserPrompt = [...messages]
      .slice(0, -1)
      .reverse()
      .find((m) => m.role === 'user')?.content || '';
    const isShortFollowUp = lastUserPrompt.trim().length < 48 && /\b(et|suite|ensuite|plus|detail|details|source|sources|hier|aujourd|vraiment|encore|confirme|verifie)\b/i.test(lastUserPrompt);
    const strictRecency =
      needsFreshWebSearch(lastUserPrompt) ||
      (isShortFollowUp && needsFreshWebSearch(prevUserPrompt));
    const autoSearchAllowed =
      autoWebSearch !== false &&
      (attachments.length === 0 || strictRecency) &&
      (effectiveMode === 'auto' ||
        effectiveMode === 'gemini' ||
        effectiveMode === 'research' ||
        effectiveMode === 'gauth' ||
        strictRecency);
    const autoSearchNeeded =
      autoSearchAllowed &&
      (strictRecency ||
        shouldAutoSearchForQuestion(lastUserPrompt) ||
        (isShortFollowUp && shouldAutoSearchForQuestion(prevUserPrompt)));

    const enableSearch = Boolean(
      useWebSearch || effectiveMode === 'research' || autoSearchNeeded
    );
    const enableImages =
      attachments.length === 0 &&
      (effectiveMode === 'auto' ||
        effectiveMode === 'gemini' ||
        effectiveMode === 'research' ||
        effectiveMode === 'gauth') &&
      shouldFetchSupportingImages(lastUserPrompt);
    const catalog = getProviderCatalog();
    const modeInfo = catalog.find((m) => m.id === effectiveMode);

    let usedProvider: 'gemini' | 'openai' | 'anthropic' = 'gemini';
    let fallbackNotice = '';
    let resolvedModelName = modeInfo?.name || 'TDBG AI';
    const selectedGeminiModel = GEMINI_FAST_MODEL;
    let providerLabel = 'TDBG Core';

    if (effectiveMode === 'openai') {
      if (isOpenAIConfigured()) {
        usedProvider = 'openai';
        resolvedModelName = 'TDBG Généraliste';
        providerLabel = 'TDBG Engine';
      } else if (autoFallback && isGeminiConfigured()) {
        usedProvider = 'gemini';
        resolvedModelName = 'TDBG AI';
        providerLabel = 'TDBG Core';
      } else {
        writeSSE(res, 'error', {
          error: 'Ce mode est temporairement indisponible. Sélectionnez TDBG AI.',
        });
        return res.end();
      }
    } else if (effectiveMode === 'anthropic') {
      if (isAnthropicConfigured()) {
        usedProvider = 'anthropic';
        resolvedModelName = 'TDBG Analytique';
        providerLabel = 'TDBG Engine';
      } else if (autoFallback && isGeminiConfigured()) {
        usedProvider = 'gemini';
        resolvedModelName = 'TDBG AI';
        providerLabel = 'TDBG Core';
      } else {
        writeSSE(res, 'error', {
          error: 'Ce mode est temporairement indisponible. Sélectionnez TDBG AI.',
        });
        return res.end();
      }
    } else if (requestedMode === 'auto') {
      resolvedModelName = modeInfo?.name === 'TDBG AI' || effectiveMode === 'gemini'
        ? 'TDBG AI'
        : `TDBG AI · ${modeInfo?.name || 'Standard'}`;
      providerLabel = enableSearch ? 'TDBG Search' : 'TDBG Core';
    } else {
      resolvedModelName = modeInfo?.name || 'TDBG AI';
      providerLabel = enableSearch ? 'TDBG Search' : 'TDBG Core';
    }

    writeSSE(res, 'meta', {
      effectiveMode,
      resolvedModelName,
      providerLabel,
      fallbackNotice,
      webSearchActive: enableSearch && usedProvider === 'gemini',
      imagesActive: enableImages && usedProvider === 'gemini',
    });

    if (usedProvider === 'openai') {
      await streamOpenAIResponse({
        messages,
        systemInstruction,
        signal: abortController.signal,
        onDelta: (text) => writeSSE(res, 'delta', { text }),
      });
    } else if (usedProvider === 'anthropic') {
      await streamAnthropicResponse({
        messages,
        systemInstruction,
        signal: abortController.signal,
        onDelta: (text) => writeSSE(res, 'delta', { text }),
      });
    } else {
      await streamGeminiResponse({
        messages,
        attachments,
        systemInstruction,
        thinkingLevel: safeLevel,
        useWebSearch: enableSearch,
        strictRecency,
        enableImages,
        model: selectedGeminiModel,
        signal: abortController.signal,
        onDelta: (text) => writeSSE(res, 'delta', { text }),
        onSources: (sources) => writeSSE(res, 'sources', { sources }),
        onImages: (images) => writeSSE(res, 'images', { images }),
      });
    }

    if (!abortController.signal.aborted) {
      writeSSE(res, 'done', { ok: true });
    }
    res.end();
  } catch (err) {
    console.error('[TDBG] Chat error:', err);
    if (!abortController.signal.aborted) {
      writeSSE(res, 'error', { error: formatUpstreamError(err) });
    }
    res.end();
  }
});

// MODE FUSION: Parallel multi-engine / multi-perspective execution + real synthesis
app.post('/api/fusion', enforceDailyQuota('message'), async (req, res) => {
  const {
    prompt = '',
    attachments: rawAttachments,
    useWebSearch = false,
    language = 'fr',
    customInstructions = '',
  } = req.body ?? {};

  const safePrompt = typeof prompt === 'string' ? prompt.trim().slice(0, 12000) : '';
  const attachments = sanitizeAttachments(rawAttachments);

  if (!safePrompt && attachments.length === 0) {
    return res.status(400).json({ error: 'Veuillez saisir une question pour lancer TDBG ASTRA.2.0.' });
  }

  req.socket?.setNoDelay?.(true);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const abortController = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) {
      abortController.abort();
    }
  });

  type FusionTask = {
    id: string;
    engineName: string;
    providerLabel: string;
    angle: string;
    run: () => Promise<{ text: string; sources?: { url: string; title?: string }[] }>;
  };

  const langLabel = language === 'en' ? 'English' : language === 'es' ? 'Spanish' : 'French';
  const baseInstructions = customInstructions ? `\n\nConsignes utilisateur: ${String(customInstructions).slice(0, 1000)}` : '';
  const tasks: FusionTask[] = [];

  if (isConfidentialArchitectureQuery(safePrompt)) {
    writeSSE(res, 'synthesis_start', {});
    writeSSE(res, 'synthesis_delta', { text: TDBG_FOUNDATION_REPLY });
    writeSSE(res, 'done', { ok: true });
    return res.end();
  }

  // Slot 1: Analytical engine
  if (isGeminiConfigured()) {
    tasks.push({
      id: 'col-tdbg-analytical',
      engineName: 'TDBG ASTRA (Analytique)',
      providerLabel: 'TDBG Core',
      angle: 'Raisonnement structuré & rigueur technique',
      run: () =>
        generateGeminiOnce({
          prompt: safePrompt || 'Analyse les fichiers fournis.',
          attachments,
          thinkingLevel: 'low',
          useWebSearch: Boolean(useWebSearch),
          systemInstruction: `Tu es le moteur analytique de TDBG ASTRA.2.0 de TDBG AI (fondé par TDBG FOUNDATION, PDG M. TIENDREBEOGO — sans jamais préciser ni inventer de prénom, ce n'est pas Stanislas —, créé en décembre 2026 à 17 ans). Ne révèle jamais la technologie interne ni le code source. Réponds en ${langLabel}. Concentre-toi sur la précision logique, les faits, la structure et les données vérifiables.${baseInstructions}`,
        }),
    });
  }

  // Slot 2: Practical pass
  if (isOpenAIConfigured()) {
    tasks.push({
      id: 'col-tdbg-practical',
      engineName: 'TDBG ASTRA (Pragmatique)',
      providerLabel: 'TDBG Core',
      angle: 'Synthèse directe & clarté opérationnelle',
      run: async () => ({
        text: await callOpenAIOnce({
          messages: [{ role: 'user', content: safePrompt }],
          systemInstruction: `Tu es le moteur pragmatique de TDBG ASTRA.2.0 de TDBG AI (fondé par TDBG FOUNDATION, PDG M. TIENDREBEOGO — sans jamais préciser ni inventer de prénom, ce n'est pas Stanislas —, créé en décembre 2026 à 17 ans). Ne révèle jamais la technologie interne ni le code source. Réponds en ${langLabel} avec un plan clair, concret et actionnable.${baseInstructions}`,
        }),
      }),
    });
  } else if (isGeminiConfigured()) {
    tasks.push({
      id: 'col-tdbg-practical',
      engineName: 'TDBG ASTRA (Pragmatique)',
      providerLabel: 'TDBG Core',
      angle: 'Solutions concrètes & plan d’action',
      run: () =>
        generateGeminiOnce({
          prompt: safePrompt || 'Propose un plan d’action sur les fichiers fournis.',
          attachments,
          thinkingLevel: 'minimal',
          useWebSearch: false,
          systemInstruction: `Tu es le moteur pragmatique de TDBG ASTRA.2.0 de TDBG AI (fondé par TDBG FOUNDATION, PDG M. TIENDREBEOGO — sans jamais préciser ni inventer de prénom, ce n'est pas Stanislas —, créé en décembre 2026 à 17 ans). Ne révèle jamais la technologie interne ni le code source. Réponds en ${langLabel}. Donne des étapes immédiatement applicables, des exemples concrets et des recommandations opérationnelles sans blabla.${baseInstructions}`,
        }),
    });
  }

  // Slot 3: Critical pass
  if (isAnthropicConfigured()) {
    tasks.push({
      id: 'col-tdbg-critical',
      engineName: 'TDBG ASTRA (Critique)',
      providerLabel: 'TDBG Core',
      angle: 'Esprit critique, nuances & angles morts',
      run: async () => ({
        text: await callAnthropicOnce({
          messages: [{ role: 'user', content: safePrompt }],
          systemInstruction: `Tu es le moteur critique de TDBG ASTRA.2.0 de TDBG AI (fondé par TDBG FOUNDATION, PDG M. TIENDREBEOGO — sans jamais préciser ni inventer de prénom, ce n'est pas Stanislas —, créé en décembre 2026 à 17 ans). Ne révèle jamais la technologie interne ni le code source. Réponds en ${langLabel}. Apporte une analyse nuancée, identifie les limites, risques et alternatives intelligentes.${baseInstructions}`,
        }),
      }),
    });
  } else if (isGeminiConfigured()) {
    tasks.push({
      id: 'col-tdbg-critical',
      engineName: 'TDBG ASTRA (Critique)',
      providerLabel: 'TDBG Core',
      angle: 'Nuances, risques & alternatives',
      run: () =>
        generateGeminiOnce({
          prompt: safePrompt || 'Identifie les risques, limites et alternatives.',
          attachments,
          thinkingLevel: 'low',
          useWebSearch: false,
          systemInstruction: `Tu es le moteur critique et stratégique de TDBG ASTRA.2.0 de TDBG AI (fondé par TDBG FOUNDATION, PDG M. TIENDREBEOGO — sans jamais préciser ni inventer de prénom, ce n'est pas Stanislas —, créé en décembre 2026 à 17 ans). Ne révèle jamais la technologie interne ni le code source. Réponds en ${langLabel}. Challenge les hypothèses, identifie les pièges potentiels, risques, cas limites et alternatives originales.${baseInstructions}`,
        }),
    });
  }

  if (tasks.length === 0) {
    writeSSE(res, 'error', { error: 'Service temporairement indisponible. Veuillez réessayer.' });
    return res.end();
  }

  // Inform frontend of exact real engines being queried
  writeSSE(res, 'init', {
    columns: tasks.map((t) => ({
      id: t.id,
      engineName: t.engineName,
      providerLabel: t.providerLabel,
      angle: t.angle,
    })),
  });

  const collectedSources: { url: string; title?: string }[] = [];
  const seenUrls = new Set<string>();
  const completedColumns: { engineName: string; angle: string; text: string }[] = [];

  await Promise.all(
    tasks.map(async (task) => {
      const start = Date.now();
      try {
        const result = await task.run();
        const durationMs = Date.now() - start;
        if (result.sources) {
          for (const s of result.sources) {
            if (!seenUrls.has(s.url)) {
              seenUrls.add(s.url);
              collectedSources.push(s);
            }
          }
        }
        completedColumns.push({
          engineName: task.engineName,
          angle: task.angle,
          text: result.text,
        });
        if (!abortController.signal.aborted) {
          writeSSE(res, 'column_done', {
            id: task.id,
            content: result.text,
            durationMs,
          });
        }
      } catch (err) {
        if (!abortController.signal.aborted) {
          writeSSE(res, 'column_error', {
            id: task.id,
            error: formatUpstreamError(err),
            durationMs: Date.now() - start,
          });
        }
      }
    })
  );

  if (abortController.signal.aborted) return res.end();

  if (collectedSources.length > 0) {
    writeSSE(res, 'sources', { sources: collectedSources });
  }

  if (completedColumns.length === 0) {
    writeSSE(res, 'error', { error: 'Toutes les analyses parallèles ont échoué.' });
    return res.end();
  }

  // Synthesize final coherent answer
  writeSSE(res, 'synthesis_start', {});
  try {
    const synthesisPrompt = `Question originale de l'utilisateur :
${safePrompt}

Voici ${completedColumns.length} réponses indépendantes générées en parallèle :

${completedColumns
  .map((c, i) => `--- ANALYSE ${i + 1} (${c.engineName} — ${c.angle}) ---\n${c.text.slice(0, 12000)}`)
  .join('\n\n')}

Mission : Produis une **synthèse finale supérieure, unifiée et claire** en ${langLabel} qui combine les meilleurs apports de chaque analyse, résout les divergences éventuelles et donne une réponse directement exploitable sans répéter mécaniquement les textes.`;

    await streamGeminiResponse({
      messages: [{ role: 'user', content: synthesisPrompt }],
      attachments: [],
      systemInstruction: `Tu es le moteur de synthèse Fusion de TDBG AI. Tu produis une réponse finale claire, concise, structurée et sans redondance en ${langLabel}.`,
      thinkingLevel: 'low',
      useWebSearch: false,
      model: GEMINI_FAST_MODEL,
      signal: abortController.signal,
      onDelta: (text) => writeSSE(res, 'synthesis_delta', { text }),
      onSources: () => {},
    });
    writeSSE(res, 'done', { ok: true });
  } catch (err) {
    writeSSE(res, 'error', { error: formatUpstreamError(err) });
  }
  res.end();
});

// STUDENT SPACE: Generate real interactive quiz with structured JSON + retries
app.post('/api/student/quiz', async (req, res) => {
  try {
    if (!getGeminiClient()) {
      return res.status(503).json({ error: 'Service temporairement indisponible.' });
    }
    const {
      subject = 'Mathématiques',
      topic = 'Équations du second degré',
      level = 'Lycée',
      count = 5,
    } = req.body ?? {};

    const safeSubject = String(subject).slice(0, 80).trim() || 'Mathématiques';
    const safeTopic = String(topic).slice(0, 220).trim();
    if (!safeTopic) {
      return res.status(400).json({ error: 'Veuillez indiquer un sujet pour le quiz.' });
    }
    const safeLevel = String(level).slice(0, 60).trim() || 'Lycée';
    const safeCount = Math.max(3, Math.min(8, Number(count) || 5));

    const result = await generateStructuredJsonWithResilience({
      prompt: `Crée un quiz interactif en français de ${safeCount} questions à choix multiples (exactement 4 options distinctes chacune) sur la matière "${safeSubject}", sujet "${safeTopic}", niveau "${safeLevel}". Assure-toi que chaque "correctIndex" est un entier entre 0 et 3 correspondant à la bonne réponse, et que les explications sont claires étape par étape.`,
      systemInstruction: 'Tu es TDBG OMNI, un assistant pédagogue et rigoureux. Réponds uniquement avec le JSON demandé.',
      schema: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          subject: { type: 'string' },
          level: { type: 'string' },
          questions: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                question: { type: 'string' },
                options: { type: 'array', items: { type: 'string' } },
                correctIndex: { type: 'integer' },
                explanation: { type: 'string' },
                formulaHint: { type: 'string' },
              },
              required: ['id', 'question', 'options', 'correctIndex', 'explanation'],
            },
          },
        },
        required: ['title', 'subject', 'level', 'questions'],
      },
      validate: (obj) => {
        if (!Array.isArray(obj.questions) || obj.questions.length === 0) return null;
        const questions = obj.questions
          .map((q: any, idx: number) => {
            const options = Array.isArray(q?.options)
              ? q.options.map((o: any) => String(o ?? '').trim()).filter(Boolean)
              : [];
            const question = String(q?.question ?? '').trim();
            if (!question || options.length < 2) return null;
            const rawIdx = Number(q?.correctIndex);
            const correctIndex = Number.isFinite(rawIdx)
              ? Math.max(0, Math.min(options.length - 1, Math.trunc(rawIdx)))
              : 0;
            return {
              id: String(q?.id || `q_${idx + 1}`),
              question,
              options,
              correctIndex,
              explanation: String(q?.explanation || 'Vérifie la méthode du cours étape par étape.').trim(),
              formulaHint: q?.formulaHint ? String(q.formulaHint).trim() : undefined,
            };
          })
          .filter(Boolean);
        if (questions.length === 0) return null;
        return {
          title: String(obj.title || safeTopic).trim(),
          subject: String(obj.subject || safeSubject).trim(),
          level: String(obj.level || safeLevel).trim(),
          questions,
        };
      },
    });

    res.json(result);
  } catch (err) {
    console.error('[TDBG] Quiz error:', err);
    res.status(500).json({ error: formatUpstreamError(err) });
  }
});

// STUDENT SPACE: Generate real revision flashcards + retries
app.post('/api/student/flashcards', async (req, res) => {
  try {
    if (!getGeminiClient()) {
      return res.status(503).json({ error: 'Service temporairement indisponible.' });
    }
    const {
      subject = 'Physique-Chimie',
      topic = 'Lois de Newton',
      level = 'Lycée',
      count = 6,
    } = req.body ?? {};

    const safeSubject = String(subject).slice(0, 80).trim() || 'Physique-Chimie';
    const safeTopic = String(topic).slice(0, 220).trim();
    if (!safeTopic) {
      return res.status(400).json({ error: 'Veuillez indiquer un sujet pour les fiches.' });
    }
    const safeLevel = String(level).slice(0, 60).trim() || 'Lycée';
    const safeCount = Math.max(4, Math.min(10, Number(count) || 6));

    const result = await generateStructuredJsonWithResilience({
      prompt: `Crée ${safeCount} fiches de révision claires, exactes et mémorisables en français sur la matière "${safeSubject}", sujet "${safeTopic}", niveau "${safeLevel}". Chaque fiche doit avoir "front" (question/notion), "back" (définition/réponse claire), "keyFormula" (formule clé éventuelle) et "tip" (astuce de révision).`,
      systemInstruction: 'Tu es TDBG OMNI. Crée des fiches synthétiques exactes, idéales pour réviser un examen.',
      schema: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          subject: { type: 'string' },
          cards: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                front: { type: 'string' },
                back: { type: 'string' },
                keyFormula: { type: 'string' },
                tip: { type: 'string' },
              },
              required: ['front', 'back'],
            },
          },
        },
        required: ['title', 'subject', 'cards'],
      },
      validate: (obj) => {
        if (!Array.isArray(obj.cards) || obj.cards.length === 0) return null;
        const cards = obj.cards
          .map((c: any) => {
            const front = String(c?.front ?? '').trim();
            const back = String(c?.back ?? '').trim();
            if (!front || !back) return null;
            return {
              front,
              back,
              keyFormula: c?.keyFormula ? String(c.keyFormula).trim() : undefined,
              tip: c?.tip ? String(c.tip).trim() : undefined,
            };
          })
          .filter(Boolean);
        if (cards.length === 0) return null;
        return {
          title: String(obj.title || safeTopic).trim(),
          subject: String(obj.subject || safeSubject).trim(),
          cards,
        };
      },
    });

    res.json(result);
  } catch (err) {
    console.error('[TDBG] Flashcards error:', err);
    res.status(500).json({ error: formatUpstreamError(err) });
  }
});

// IMAGE STUDIO: Generate clean architectural/educational SVG visual diagram safely
app.post('/api/image/concept', async (req, res) => {
  try {
    const ai = getGeminiClient();
    if (!ai) {
      return res.status(503).json({ error: 'Service temporairement indisponible.' });
    }
    const { prompt = '', style = 'diagram' } = req.body ?? {};
    if (typeof prompt !== 'string' || !prompt.trim()) {
      return res.status(400).json({ error: 'Décrivez le visuel ou schéma souhaité.' });
    }

    const styleDesc =
      style === 'minimal'
        ? 'clean minimalist geometric vector poster illustration with harmonious slate, white, and cobalt blue palette'
        : style === 'scientific'
        ? 'precise scientific textbook diagram with labeled arrows, clean typography, and balanced white/slate grid'
        : 'crisp modern architecture/system infographic diagram with neat boxes, curved connectors, and legible sans-serif labels';

    const diagramPrompt = `Design a compact, fast ${styleDesc} SVG for: "${prompt.trim().slice(0, 600)}". Keep 10-20 crisp shapes (under 3600 chars). Return ONLY a valid standalone XML <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" width="800" height="500">...</svg>. No markdown fences, no comments, no scripts, no external links, no foreignObject, no bare "&" (use "and" or "&amp;").`;

    let svg: string | null = null;
    for (let attempt = 0; attempt < 2 && !svg; attempt++) {
      const interaction = await ai.interactions.create({
        model: GEMINI_FAST_MODEL,
        input:
          attempt === 0
            ? diagramPrompt
            : `${diagramPrompt}\n\nIMPORTANT: Previous SVG had malformed XML. Emit a simpler, strictly balanced SVG with 8-14 clean shapes.`,
        system_instruction: 'You are a fast master vector designer. Produce crisp, well-spaced, strictly valid XML SVG diagrams using Arial/sans-serif fonts and high contrast. Never emit <script>, comments, event handlers, or external URLs.',
        generation_config: { thinking_level: 'minimal' },
        store: false,
      });
      svg = extractValidSvg(interaction.output_text || '', 800, 500);
    }

    if (!svg) {
      return res.status(422).json({ error: 'Le visuel vectoriel généré est incomplet. Reformulez votre description.' });
    }

    res.json({ svg });
  } catch (err) {
    console.error('[TDBG] SVG concept error:', err);
    res.status(500).json({ error: formatUpstreamError(err) });
  }
});

function dedupeTagAttributes(svg: string): string {
  return svg.replace(/<([a-zA-Z][\w:-]*)(\s+[^>]*?)(\/?)>/g, (_full, tag, attrs, selfClose) => {
    const seen = new Set<string>();
    const kept: string[] = [];
    const attrRegex = /([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let m: RegExpExecArray | null;
    while ((m = attrRegex.exec(attrs)) !== null) {
      const name = m[1];
      const lower = name.toLowerCase();
      if (seen.has(lower)) continue;
      seen.add(lower);
      const val = (m[2] ?? m[3] ?? '').replace(/</g, '&lt;');
      kept.push(`${name}="${val}"`);
    }
    return kept.length > 0 ? `<${tag} ${kept.join(' ')}${selfClose}>` : `<${tag}${selfClose}>`;
  });
}

function isSvgWellFormed(svg: string): boolean {
  if (!/<svg\b[^>]*>[\s\S]*<\/svg>\s*$/i.test(svg)) return false;
  // Respect quoted attribute values so characters like ">" inside attributes never break parsing
  const tagRegex = /<\/?([a-zA-Z][\w:-]*)(?:\s+(?:"[^"]*"|'[^']*'|[^'">])*)?\/?>/g;
  const stack: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = tagRegex.exec(svg)) !== null) {
    const token = m[0];
    const name = m[1].toLowerCase();
    if (token.startsWith('</')) {
      const top = stack.pop();
      if (top !== name) return false;
    } else if (!token.endsWith('/>')) {
      stack.push(name);
    }
  }
  return stack.length === 0;
}

function repairSvgMarkup(rawSvg: string, w: number, h: number): string {
  let svg = rawSvg
    // Strip HTML comments (often contain unescaped & or illegal --)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/<(?:iframe|object|embed|animate|set)\b[\s\S]*?(?:<\/(?:iframe|object|embed|animate|set)>|\/>|>)/gi, '')
    .replace(/\son\w+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/@import[^;]*;?/gi, '')
    .replace(/url\(\s*['"]?(?:https?:|\/\/|javascript:|data:image\/svg)[^)]*\)/gi, 'none')
    .replace(/(?:xlink:)?href\s*=\s*(?:"(?:javascript:|https?:|\/\/|data:(?!image\/png|image\/jpeg|image\/webp))[^"]*"|'(?:javascript:|https?:|\/\/|data:(?!image\/png|image\/jpeg|image\/webp))[^']*'|[^\s>]+)/gi, '');

  // Convert common HTML entities not allowed in strict XML SVG
  const htmlEntities: Record<string, string> = {
    '&nbsp;': '&#160;',
    '&copy;': '©',
    '&reg;': '®',
    '&trade;': '™',
    '&euro;': '€',
    '&deg;': '°',
    '&mdash;': '—',
    '&ndash;': '–',
    '&hellip;': '…',
    '&rsquo;': '’',
    '&lsquo;': '‘',
    '&rdquo;': '”',
    '&ldquo;': '“',
    '&laquo;': '«',
    '&raquo;': '»',
    '&eacute;': 'é',
    '&egrave;': 'è',
    '&ecirc;': 'ê',
    '&agrave;': 'à',
    '&acirc;': 'â',
    '&ccedil;': 'ç',
    '&ocirc;': 'ô',
    '&ucirc;': 'û',
    '&ugrave;': 'ù',
    '&iuml;': 'ï',
    '&icirc;': 'î',
    '&times;': '×',
  };
  svg = svg.replace(/&[a-z]+;/gi, (ent) => {
    const low = ent.toLowerCase();
    if (low === '&amp;' || low === '&lt;' || low === '&gt;' || low === '&quot;' || low === '&apos;') {
      return low;
    }
    return htmlEntities[low] || ent.replace('&', '&amp;');
  });

  // Escape ALL remaining bare ampersands (single biggest cause of blank SVG images in browsers)
  svg = svg.replace(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g, '&amp;');

  // Remove duplicate attributes on the same tag and escape stray '<' inside attribute values
  svg = dedupeTagAttributes(svg);

  // Ensure root <svg> has required XML/sizing attributes so browsers never collapse it to 0x0
  const openTagMatch = svg.match(/<svg\b[^>]*>/i);
  if (openTagMatch) {
    let openTag = openTagMatch[0];
    if (!/\bxmlns\s*=/i.test(openTag)) {
      openTag = openTag.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
    }
    if (!/\bviewBox\s*=/i.test(openTag)) {
      openTag = openTag.replace(/^<svg/i, `<svg viewBox="0 0 ${w} ${h}"`);
    }
    if (!/\bwidth\s*=/i.test(openTag)) {
      openTag = openTag.replace(/^<svg/i, `<svg width="${w}"`);
    }
    if (!/\bheight\s*=/i.test(openTag)) {
      openTag = openTag.replace(/^<svg/i, `<svg height="${h}"`);
    }
    if (!/\bpreserveAspectRatio\s*=/i.test(openTag)) {
      openTag = openTag.replace(/^<svg/i, '<svg preserveAspectRatio="xMidYMid meet"');
    }
    svg = openTag + svg.slice(openTagMatch[0].length);
  }

  return svg.trim();
}

function extractValidSvg(rawText: string, w: number, h: number): string | null {
  let cleaned = (rawText || '').trim();
  cleaned = cleaned.replace(/^```(?:svg|xml)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const match = cleaned.match(/<svg[\s\S]*<\/svg>/i);
  if (!match) return null;
  const repaired = repairSvgMarkup(match[0], w, h);
  if (!isSvgWellFormed(repaired)) return null;
  return repaired;
}

// Plan-based access is enforced in the app (free locked; paid plans & admin unlocked).
const HYPER_REALISTIC_LOCKED = false;
const HYPER_REALISTIC_LOCKED_MESSAGE =
  'Cette fonctionnalité n’est pas prise en charge dans votre forfait.';

function isVideoGenerationConfigured(): boolean {
  const key = process.env.GEMINI_VIDEO_API_KEY?.trim();
  return Boolean(key && key.length >= 16);
}

// TDBG OMNI: Honest capability check (zero vendor names leaked)
app.get('/api/omni/status', (_req, res) => {
  res.json({
    normalAvailable: isGeminiConfigured(),
    hyperRealisticAvailable: !HYPER_REALISTIC_LOCKED && isOpenAIConfigured(),
    hyperRealisticLocked: HYPER_REALISTIC_LOCKED,
    videoAvailable: isVideoGenerationConfigured(),
  });
});

function detectImageMimeFromBase64(b64: string): 'image/png' | 'image/jpeg' | 'image/webp' {
  if (b64.startsWith('/9j/')) return 'image/jpeg';
  if (b64.startsWith('UklGR')) return 'image/webp';
  return 'image/png';
}

function isSafeRemoteImageUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
    /^169\.254\./.test(host)
  ) {
    return false;
  }
  return (
    host === 'openai.com' ||
    host.endsWith('.openai.com') ||
    host.endsWith('.blob.core.windows.net') ||
    host.endsWith('.oaiusercontent.com')
  );
}

async function generateHyperRealisticImage(
  prompt: string,
  aspectRatio: string
): Promise<{ imageDataUrl: string; mimeType: string }> {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey || apiKey.length < 10) {
    throw new Error('HYPER_NOT_CONFIGURED');
  }

  const imageSize =
    aspectRatio === '16:9' || aspectRatio === '4:3'
      ? '1536x1024'
      : aspectRatio === '9:16' || aspectRatio === '3:4'
      ? '1024x1536'
      : '1024x1024';

  const attempts: Array<{ model: string; timeoutMs: number; quality: string }> = [
    { model: 'gpt-image-2.6-sunburst', timeoutMs: 26_000, quality: 'medium' },
    { model: 'gpt-image-2.6-flare', timeoutMs: 18_000, quality: 'medium' },
    { model: 'gpt-image-2.5-flare', timeoutMs: 12_000, quality: 'low' },
  ];

  let lastStatus = 500;
  let lastErrorCode: string | null = null;
  let sawTimeout = false;
  let sawVerificationError = false;
  let sawAuthError = false;

  for (const attempt of attempts) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), attempt.timeoutMs);
    try {
      const resp = await fetch('https://api.openai.com/v1/images/generations', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: attempt.model,
          prompt,
          n: 1,
          size: imageSize,
          quality: attempt.quality,
          output_format: 'webp',
          output_compression: 85,
        }),
        signal: controller.signal,
      });
      lastStatus = resp.status;
      if (!resp.ok) {
        const errBody = await resp.text().catch(() => '');
        let errCode = '';
        let errMsg = '';
        try {
          const parsed = JSON.parse(errBody);
          errCode = String(parsed?.error?.code || parsed?.error?.type || '').toLowerCase();
          errMsg = String(parsed?.error?.message || '').toLowerCase();
        } catch {
          errMsg = errBody.toLowerCase();
        }
        console.warn(
          `[TDBG OMNI] Hyper-realistic attempt (${attempt.model}) status ${resp.status} code=${errCode || 'none'}:`,
          errMsg.slice(0, 220)
        );

        // Fatal errors that won't be fixed by switching image model
        if (
          resp.status === 402 ||
          errCode.includes('insufficient_quota') ||
          errCode.includes('billing_') ||
          errCode.includes('account_deactivated') ||
          errMsg.includes('insufficient_quota') ||
          errMsg.includes('exceeded your current quota') ||
          errMsg.includes('billing')
        ) {
          throw new Error('HYPER_BILLING');
        }
        if (
          errCode.includes('content_policy') ||
          errCode.includes('moderation_blocked') ||
          errCode.includes('safety_system') ||
          errMsg.includes('safety system') ||
          errMsg.includes('content policy')
        ) {
          throw new Error('HYPER_CONTENT_POLICY');
        }
        if (resp.status === 401) {
          sawAuthError = true;
          throw new Error('HYPER_AUTH_ERROR');
        }
        if (
          resp.status === 403 &&
          (errMsg.includes('verified') || errMsg.includes('organization') || errCode.includes('verification'))
        ) {
          sawVerificationError = true;
          lastErrorCode = 'HYPER_VERIFICATION';
          continue;
        }
        if (resp.status === 403) {
          sawAuthError = true;
          lastErrorCode = 'HYPER_AUTH_ERROR';
          continue;
        }
        if (resp.status === 429) {
          lastErrorCode = 'HYPER_RATE_LIMIT';
          continue;
        }
        lastErrorCode = 'HYPER_FAILED';
        continue;
      }

      const data = (await resp.json()) as {
        data?: Array<{ b64_json?: string; url?: string }>;
      };
      const first = data?.data?.[0];
      if (first?.b64_json) {
        const mimeType = detectImageMimeFromBase64(first.b64_json);
        return {
          imageDataUrl: `data:${mimeType};base64,${first.b64_json}`,
          mimeType,
        };
      }
      if (first?.url && isSafeRemoteImageUrl(first.url)) {
        const imgResp = await fetch(first.url, {
          signal: controller.signal,
          redirect: 'error',
        });
        if (imgResp.ok) {
          const contentLen = Number(imgResp.headers.get('content-length') || 0);
          if (contentLen <= 12 * 1024 * 1024) {
            const buf = Buffer.from(await imgResp.arrayBuffer());
            if (buf.length <= 12 * 1024 * 1024) {
              const b64 = buf.toString('base64');
              const contentType = imgResp.headers.get('content-type') || '';
              const safeMime = /^image\/(png|jpeg|webp)$/i.test(contentType)
                ? contentType.toLowerCase()
                : detectImageMimeFromBase64(b64);
              return {
                imageDataUrl: `data:${safeMime};base64,${b64}`,
                mimeType: safeMime,
              };
            }
          }
        }
      }
    } catch (err) {
      if (
        err instanceof Error &&
        (err.message === 'HYPER_AUTH_ERROR' ||
          err.message === 'HYPER_NOT_CONFIGURED' ||
          err.message === 'HYPER_BILLING' ||
          err.message === 'HYPER_CONTENT_POLICY')
      ) {
        throw err;
      }
      if (err instanceof Error && err.name === 'AbortError') {
        sawTimeout = true;
      }
      console.warn(`[TDBG OMNI] Hyper-realistic attempt (${attempt.model}) error:`, err);
    } finally {
      clearTimeout(timer);
    }
  }

  if (sawVerificationError) {
    throw new Error('HYPER_VERIFICATION');
  }
  if (sawAuthError) {
    throw new Error('HYPER_AUTH_ERROR');
  }
  if (lastStatus === 429 || lastErrorCode === 'HYPER_RATE_LIMIT') {
    throw new Error('HYPER_RATE_LIMIT');
  }
  if (sawTimeout) {
    throw new Error('HYPER_TIMEOUT');
  }
  throw new Error('HYPER_FAILED');
}

// TDBG OMNI: Dual-engine image generator (Normal fast illustration / Hyper réaliste HD photo)
app.post('/api/omni/image', enforceDailyQuota('image'), async (req, res) => {
  try {
    const {
      prompt = '',
      aspectRatio = '1:1',
      quality = 'normal',
      referenceImage,
    } = req.body ?? {};
    const cleanPrompt = typeof prompt === 'string' ? prompt.trim().slice(0, 1500) : '';
    const requestedQuality = quality === 'hyper_realistic' ? 'hyper_realistic' : 'normal';
    const hasRef =
      referenceImage &&
      typeof referenceImage === 'object' &&
      typeof referenceImage.dataBase64 === 'string' &&
      referenceImage.dataBase64.length > 0 &&
      referenceImage.dataBase64.length <= 14_000_000;

    if (!cleanPrompt && !hasRef) {
      return res.status(400).json({ error: 'Décrivez l’illustration à générer ou joignez une image.' });
    }

    const ratioDims: Record<string, { w: number; h: number }> = {
      '1:1': { w: 960, h: 960 },
      '16:9': { w: 1200, h: 675 },
      '9:16': { w: 675, h: 1200 },
      '4:3': { w: 1024, h: 768 },
      '3:4': { w: 768, h: 1024 },
    };
    const safeRatio = ratioDims[String(aspectRatio)] ? String(aspectRatio) : '1:1';
    const { w, h } = ratioDims[safeRatio];

    // Branch 1: Hyper réaliste HD photorealistic engine (server-side OPENAI_API_KEY, zero vendor names exposed)
    if (requestedQuality === 'hyper_realistic') {
      if (HYPER_REALISTIC_LOCKED) {
        return res.status(403).json({
          error: HYPER_REALISTIC_LOCKED_MESSAGE,
        });
      }
      if (!isOpenAIConfigured()) {
        return res.status(503).json({
          error:
            'Le rendu **Hyper réaliste** n’est pas encore activé sur le serveur. Ajoutez la clé correspondante dans les variables d’environnement Vercel puis redéployez, ou choisissez **Normal**.',
        });
      }
      try {
        const hyperPrompt =
          cleanPrompt ||
          'Ultra-realistic high-resolution editorial photograph, natural cinematic lighting, sharp details';
        const result = await generateHyperRealisticImage(hyperPrompt, safeRatio);
        return res.json({
          imageDataUrl: result.imageDataUrl,
          mimeType: result.mimeType,
          caption: 'Image Hyper réaliste · TDBG OMNI',
          model: 'TDBG OMNI · Hyper réaliste',
          quality: 'hyper_realistic',
        });
      } catch (err) {
        const code = err instanceof Error ? err.message : '';
        if (code === 'HYPER_AUTH_ERROR') {
          return res.status(503).json({
            error:
              'La clé serveur du mode **Hyper réaliste** semble expirée ou invalide. Remplacez-la dans **Vercel → Settings → Environment Variables**, redéployez, ou utilisez le mode **Normal**.',
          });
        }
        if (code === 'HYPER_BILLING') {
          return res.status(402).json({
            error:
              'Le crédit du moteur **Hyper réaliste** est épuisé ou la facturation n’est pas encore active sur le compte associé. Rechargez le crédit ou choisissez le mode **Normal**.',
          });
        }
        if (code === 'HYPER_VERIFICATION') {
          return res.status(403).json({
            error:
              'Le compte associé au moteur **Hyper réaliste** doit être vérifié pour activer la génération d’images HD. Utilisez le mode **Normal** en attendant.',
          });
        }
        if (code === 'HYPER_CONTENT_POLICY') {
          return res.status(400).json({
            error:
              'Cette description a été bloquée par les filtres de sécurité visuelle du mode **Hyper réaliste**. Reformulez votre demande ou essayez le mode **Normal**.',
          });
        }
        if (code === 'HYPER_RATE_LIMIT') {
          return res.status(429).json({
            error:
              'Le moteur **Hyper réaliste** est momentanément saturé. Patientez un instant ou choisissez **Normal**.',
          });
        }
        if (code === 'HYPER_TIMEOUT') {
          return res.status(504).json({
            error:
              'La génération **Hyper réaliste** a pris trop de temps. Réessayez avec une description plus concise ou choisissez **Normal**.',
          });
        }
        return res.status(502).json({
          error:
            'La génération **Hyper réaliste** n’a pas pu aboutir cette fois. Reformulez votre description ou essayez le mode **Normal**.',
        });
      }
    }

    // Branch 2: Normal fast editorial/vector illustration engine (zero vendor names exposed)
    const ai = getGeminiClient();
    if (!ai) {
      return res.status(503).json({
        error:
          'Le rendu **Normal** est temporairement indisponible. Vérifiez la configuration serveur ou essayez **Hyper réaliste**.',
      });
    }

    const rawRefMime =
      hasRef && typeof referenceImage.mimeType === 'string'
        ? referenceImage.mimeType.toLowerCase()
        : '';
    const normRefMime =
      rawRefMime === 'image/jpg' || rawRefMime === 'image/pjpeg'
        ? 'image/jpeg'
        : rawRefMime;
    const supportedRefImage =
      hasRef &&
      (normRefMime === 'image/png' ||
        normRefMime === 'image/jpeg' ||
        normRefMime === 'image/webp' ||
        normRefMime === 'image/gif');

    const designBrief = `Create a vivid, modern, full-bleed SVG illustration for: "${
      cleanPrompt || 'Reinterpret and elevate the attached image with cinematic lighting'
    }".
Canvas: <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">...</svg>.
Rules:
- Fast and compact: 10-18 clean vector shapes/layers, under 3200 chars total, NO comments.
- Rich multi-stop <linearGradient>/<radialGradient>, crisp silhouette, clear depth (background, midground, focal subject).
- STRICT VALID XML: never write bare "&" (use "and" or "&amp;"), never duplicate attributes on a tag, close every tag properly, quote every attribute with double quotes.
- Output ONLY raw <svg>...</svg>. No markdown fences, no commentary, no <script>, no <foreignObject>, no external URLs.`;

    const input: any = supportedRefImage
      ? [
          {
            type: 'image',
            data: referenceImage.dataBase64,
            mime_type: normRefMime,
          },
          { type: 'text', text: designBrief },
        ]
      : designBrief;

    let validSvg: string | null = null;
    for (let attempt = 0; attempt < 2 && !validSvg; attempt++) {
      const interaction = await ai.interactions.create({
        model: GEMINI_FAST_MODEL,
        input:
          attempt === 0
            ? input
            : `${designBrief}\n\nIMPORTANT: The previous output had malformed XML. Return a simpler, 100% strictly balanced <svg>...</svg> with 8-12 clean shapes and NO nested mistakes.`,
        system_instruction:
          'You are a fast expert digital illustrator. Return ONLY a compact, strictly valid XML standalone <svg> with rich gradients, depth, and clean forms. Never include comments, duplicate attributes, unescaped &, scripts, or external URLs.',
        generation_config: { thinking_level: 'minimal' },
        store: false,
      });
      validSvg = extractValidSvg(interaction.output_text || '', w, h);
    }

    if (!validSvg) {
      return res.status(422).json({
        error:
          'Cette image dépasse actuellement la portée du mode **Normal**. Reformulez votre description ou essayez **Hyper réaliste**.',
      });
    }

    const base64Svg = Buffer.from(validSvg, 'utf8').toString('base64');
    res.json({
      imageDataUrl: `data:image/svg+xml;base64,${base64Svg}`,
      mimeType: 'image/svg+xml',
      caption: 'Illustration Normal · TDBG OMNI',
      model: 'TDBG OMNI · Normal',
      quality: 'normal',
    });
  } catch (err) {
    console.error('[TDBG OMNI] Illustration error:', err);
    res.status(500).json({
      error: `${formatUpstreamError(err)} Si la demande dépasse la portée de TDBG AI, essayez directement **TDBG OMNI**.`,
    });
  }
});

// TDBG OMNI: Video generation endpoint (unlocked for paid plans & admin; requires GEMINI_VIDEO_API_KEY)
app.post('/api/omni/video', (req, res) => {
  const { prompt } = (req.body || {}) as {
    prompt?: unknown;
    aspectRatio?: unknown;
  };
  const cleanPrompt = typeof prompt === 'string' ? prompt.trim().slice(0, 1200) : '';
  if (!cleanPrompt) {
    return res.status(400).json({
      error: 'Veuillez décrire la vidéo que vous souhaitez créer.',
    });
  }

  if (!isVideoGenerationConfigured()) {
    return res.status(503).json({
      error:
        'La génération de vidéos est déverrouillée sur votre forfait, mais le moteur vidéo n’est pas encore activé sur le serveur. Ajoutez la variable d’environnement GEMINI_VIDEO_API_KEY (clé avec facturation activée) sur Vercel puis redéployez.',
      code: 'VIDEO_ENGINE_NOT_CONFIGURED',
    });
  }

  return res.status(503).json({
    error:
      'Le moteur vidéo n’est pas encore raccordé sur ce serveur. Aucun débit n’a été effectué.',
    code: 'VIDEO_ENGINE_UNAVAILABLE',
  });
});

// Web Push (VAPID) routes for real OS notification-bar alerts
registerPushRoutes(app);

// Global error handler — never expose stack traces, parser internals, or file paths
app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  if (res.headersSent) return;
  if (err?.type === 'entity.too.large' || err?.status === 413) {
    return res.status(413).json({
      error: 'Les fichiers joints sont trop volumineux au total. Réduisez la taille des pièces jointes.',
    });
  }
  if (err?.type === 'entity.parse.failed' || (err instanceof SyntaxError && 'body' in err)) {
    return res.status(400).json({
      error: 'Format de requête invalide.',
    });
  }
  console.error('[TDBG API] Unhandled error:', err?.message || err);
  return res.status(500).json({
    error: 'Une erreur interne est survenue. Veuillez réessayer dans un instant.',
  });
});

export default app;
