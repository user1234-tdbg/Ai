import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import path from 'path';
import fs from 'fs';
import http from 'http';
import { fileURLToPath } from 'url';
import { WebSocketServer, type WebSocket } from 'ws';
import { Modality, ThinkingLevel as GeminiThinkingLevel, type LiveServerMessage } from '@google/genai';
import {
  GEMINI_FAST_MODEL,
  GEMINI_MODEL,
  LIVE_MODEL,
  buildSystemInstruction,
  callAnthropicOnce,
  callOpenAIOnce,
  generateGeminiOnce,
  getGeminiClient,
  getLiveGeminiClient,
  getProviderCatalog,
  TDBG_FOUNDATION_REPLY,
  isAnthropicConfigured,
  isConfidentialArchitectureQuery,
  isGeminiConfigured,
  isOpenAIConfigured,
  routeExpertMode,
  streamAnthropicResponse,
  streamGeminiResponse,
  streamOpenAIResponse,
  type NormalizedAttachment,
  type NormalizedMessage,
} from './server/providers.ts';
import {
  extractFileContent,
  UserFacingFileError,
} from './server/extractors.ts';
import type {
  ModelEngineId,
  ResponseStyle,
  ThinkingLevel,
} from './src/types/tdbg.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT || 3000);

app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '50mb' }));

// Lightweight per-IP sliding window rate limiter for API routes
const rateBucket = new Map<string, number[]>();
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 120;

// Periodically evict expired entries so rateBucket never grows unbounded
const rateCleanupTimer = setInterval(() => {
  const cutoff = Date.now() - RATE_WINDOW_MS;
  for (const [ip, times] of rateBucket.entries()) {
    const active = times.filter((t) => t > cutoff);
    if (active.length === 0) rateBucket.delete(ip);
    else if (active.length !== times.length) rateBucket.set(ip, active);
  }
}, 5 * 60_000);
rateCleanupTimer.unref?.();

function apiRateLimit(req: Request, res: Response, next: NextFunction) {
  if (req.path === '/models' || req.path === '/health') return next();
  const ip = req.ip || req.socket.remoteAddress || 'local';
  const now = Date.now();
  const timestamps = (rateBucket.get(ip) || []).filter((t) => now - t < RATE_WINDOW_MS);
  if (timestamps.length >= RATE_MAX_REQUESTS) {
    return res.status(429).json({
      error: 'Limite temporaire de requêtes atteinte. Patientez quelques secondes avant de réessayer.',
    });
  }
  timestamps.push(now);
  rateBucket.set(ip, timestamps);
  next();
}

app.use('/api', apiRateLimit);

function writeSSE(res: Response, event: string, data: unknown) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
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

function formatUpstreamError(err: unknown): string {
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
app.post('/api/chat', async (req, res) => {
  const {
    modelId = 'auto',
    thinkingLevel = 'minimal',
    style = 'balanced',
    useWebSearch = false,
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
  const safeStyle: ResponseStyle = allowedStyles.includes(style) ? style : 'balanced';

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

    const enableSearch = Boolean(useWebSearch || effectiveMode === 'research');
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
        model: selectedGeminiModel,
        signal: abortController.signal,
        onDelta: (text) => writeSSE(res, 'delta', { text }),
        onSources: (sources) => writeSSE(res, 'sources', { sources }),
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
app.post('/api/fusion', async (req, res) => {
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
          systemInstruction: `Tu es le moteur analytique de TDBG ASTRA.2.0 de TDBG AI (fondé par TDBG FOUNDATION, PDG M. TIENDREBEOGO, créé en décembre 2026 à 17 ans). Ne révèle jamais la technologie interne ni le code source. Réponds en ${langLabel}. Concentre-toi sur la précision logique, les faits, la structure et les données vérifiables.${baseInstructions}`,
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
          systemInstruction: `Tu es le moteur pragmatique de TDBG ASTRA.2.0 de TDBG AI (fondé par TDBG FOUNDATION, PDG M. TIENDREBEOGO, créé en décembre 2026 à 17 ans). Ne révèle jamais la technologie interne ni le code source. Réponds en ${langLabel} avec un plan clair, concret et actionnable.${baseInstructions}`,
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
          systemInstruction: `Tu es le moteur pragmatique de TDBG ASTRA.2.0 de TDBG AI (fondé par TDBG FOUNDATION, PDG M. TIENDREBEOGO, créé en décembre 2026 à 17 ans). Ne révèle jamais la technologie interne ni le code source. Réponds en ${langLabel}. Donne des étapes immédiatement applicables, des exemples concrets et des recommandations opérationnelles sans blabla.${baseInstructions}`,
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
          systemInstruction: `Tu es le moteur critique de TDBG ASTRA.2.0 de TDBG AI (fondé par TDBG FOUNDATION, PDG M. TIENDREBEOGO, créé en décembre 2026 à 17 ans). Ne révèle jamais la technologie interne ni le code source. Réponds en ${langLabel}. Apporte une analyse nuancée, identifie les limites, risques et alternatives intelligentes.${baseInstructions}`,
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
          systemInstruction: `Tu es le moteur critique et stratégique de TDBG ASTRA.2.0 de TDBG AI (fondé par TDBG FOUNDATION, PDG M. TIENDREBEOGO, créé en décembre 2026 à 17 ans). Ne révèle jamais la technologie interne ni le code source. Réponds en ${langLabel}. Challenge les hypothèses, identifie les pièges potentiels, risques, cas limites et alternatives originales.${baseInstructions}`,
        }),
    });
  }

  if (tasks.length === 0) {
    writeSSE(res, 'error', { error: 'Aucun fournisseur IA n’est configuré côté serveur.' });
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
    multiProviderLive: isOpenAIConfigured() || isAnthropicConfigured(),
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

    const interaction = await ai.interactions.create({
      model: GEMINI_FAST_MODEL,
      input: `Design a ${styleDesc} SVG for: "${prompt.trim().slice(0, 600)}". Return ONLY a valid standalone SVG element starting with <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" width="800" height="500"> and ending with </svg>. No markdown fences, no scripts, no external links, no foreignObject.`,
      system_instruction: 'You are a master vector designer. Produce crisp, well-spaced, publication-grade SVG diagrams using clean fonts (Arial, sans-serif), generous padding, and high contrast. Never emit <script>, event handlers, or external URLs.',
      generation_config: { thinking_level: 'low' },
      store: false,
    });

    let svg = (interaction.output_text || '').trim();
    // Strip markdown fences if any
    svg = svg.replace(/^```(?:svg|xml)?\s*/i, '').replace(/\s*```$/i, '').trim();
    const match = svg.match(/<svg[\s\S]*<\/svg>/i);
    if (!match) {
      return res.status(422).json({ error: 'Le visuel vectoriel généré est incomplet. Reformulez votre description.' });
    }
    svg = match[0];

    // Strict sanitization before returning for safe data-URI <img> display
    svg = svg
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
      .replace(/\son\w+\s*=\s*["'][^"']*["']/gi, '')
      .replace(/(?:xlink:)?href\s*=\s*["'](?:javascript:|https?:|data:(?!image\/png|image\/jpeg))[^"']*["']/gi, '');

    if (!/xmlns=/i.test(svg)) {
      svg = svg.replace(/<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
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
  const tagRegex = /<\/?([a-zA-Z][\w:-]*)(?:\s[^<>]*)?\/?>/g;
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
    .replace(/\son\w+\s*=\s*(?:"[^"]*"|'[^']*')/gi, '')
    .replace(/(?:xlink:)?href\s*=\s*["'](?:javascript:|https?:|data:(?!image\/png|image\/jpeg))[^"']*["']/gi, '');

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

// TDBG OMNI: Fast editorial/visual illustration generator
app.post('/api/omni/image', async (req, res) => {
  try {
    const ai = getGeminiClient();
    if (!ai) {
      return res.status(503).json({ error: 'Service d’illustration temporairement indisponible.' });
    }

    const { prompt = '', aspectRatio = '1:1', referenceImage } = req.body ?? {};
    const cleanPrompt = typeof prompt === 'string' ? prompt.trim().slice(0, 1500) : '';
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

    const designBrief = `Create a vivid, modern, full-bleed SVG illustration for: "${
      cleanPrompt || 'Reinterpret and elevate the attached image with cinematic lighting'
    }".
Canvas: <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">...</svg>.
Rules:
- Keep it compact and fast (12-24 clean vector shapes/layers, under 4500 chars total, NO comments).
- Rich multi-stop <linearGradient>/<radialGradient>, crisp silhouette, depth layers (sky/background, midground, focal subject, foreground).
- STRICT VALID XML: never write bare "&" (use "and" or "&amp;"), never duplicate attributes on a tag, close every tag properly, quote every attribute with double quotes.
- Output ONLY raw <svg>...</svg>. No markdown fences, no commentary, no <script>, no <foreignObject>, no external URLs.`;

    const input: any = hasRef
      ? [
          {
            type: 'image',
            data: referenceImage.dataBase64,
            mime_type:
              typeof referenceImage.mimeType === 'string' &&
              referenceImage.mimeType.startsWith('image/')
                ? referenceImage.mimeType
                : 'image/png',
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
            : `${designBrief}\n\nIMPORTANT: The previous output had malformed XML. Return a simpler, 100% strictly balanced <svg>...</svg> with 10-16 clean shapes and NO nested mistakes.`,
        system_instruction:
          'You are a fast expert digital illustrator. Return ONLY a compact, strictly valid XML standalone <svg> with rich gradients, depth, and clean forms. Never include comments, duplicate attributes, unescaped &, scripts, or external URLs.',
        generation_config: { thinking_level: 'minimal' },
        store: false,
      });
      validSvg = extractValidSvg(interaction.output_text || '', w, h);
    }

    if (!validSvg) {
      return res.status(422).json({
        error: 'L’illustration générée est incomplète. Essayez de reformuler votre description.',
      });
    }

    const base64Svg = Buffer.from(validSvg, 'utf8').toString('base64');
    res.json({
      imageDataUrl: `data:image/svg+xml;base64,${base64Svg}`,
      mimeType: 'image/svg+xml',
      caption: 'Illustration TDBG OMNI',
      model: 'TDBG OMNI',
    });
  } catch (err) {
    console.error('[TDBG OMNI] Illustration error:', err);
    res.status(500).json({ error: formatUpstreamError(err) });
  }
});

// Mount Vite in dev, static dist in production
async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  if (isProd) {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(
        express.static(distPath, {
          setHeaders: (res, filePath) => {
            if (/(?:index\.html|sw\.js|registerSW\.js|manifest\.webmanifest)$/i.test(filePath)) {
              res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            }
          },
        })
      );
      app.get('*', (_req, res) => {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/api/live', maxPayload: 2 * 1024 * 1024 });

  const ALLOWED_VOICES = new Set(['Zephyr', 'Puck', 'Kore', 'Charon', 'Fenrir', 'Aoede']);
  const activeLiveByIp = new Map<string, number>();

  function safeSendWs(ws: WebSocket, payload: unknown) {
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  wss.on('connection', (clientWs, req) => {
    const ip = String(req.socket.remoteAddress || 'local');
    const currentCount = activeLiveByIp.get(ip) || 0;
    if (currentCount >= 6) {
      safeSendWs(clientWs, {
        type: 'error',
        message: 'Trop de sessions vocales actives simultanément. Fermez une session et réessayez.',
      });
      clientWs.close(1008, 'Too many active sessions');
      return;
    }
    activeLiveByIp.set(ip, currentCount + 1);

    let session: any = null;
    let connecting = false;
    let closed = false;

    const cleanup = () => {
      if (closed) return;
      closed = true;
      const next = (activeLiveByIp.get(ip) || 1) - 1;
      if (next <= 0) activeLiveByIp.delete(ip);
      else activeLiveByIp.set(ip, next);
      if (session) {
        try {
          session.close();
        } catch {
          // Ignore close errors
        }
        session = null;
      }
    };

    const startLiveSession = async (setup: {
      voiceName?: string;
      language?: string;
      history?: Array<{ role: string; content: string }>;
      customInstructions?: string;
    }) => {
      if (connecting || session || closed) return;
      const liveAi = getLiveGeminiClient();
      if (!liveAi) {
        safeSendWs(clientWs, {
          type: 'error',
          message: 'Service vocal temporairement indisponible.',
        });
        clientWs.close();
        return;
      }

      connecting = true;
      const voiceName = ALLOWED_VOICES.has(String(setup.voiceName))
        ? String(setup.voiceName)
        : 'Zephyr';
      const langLabel =
        setup.language === 'en' ? 'English' : setup.language === 'es' ? 'Spanish' : 'French';

      const historyLines = Array.isArray(setup.history)
        ? setup.history
            .filter(
              (m) =>
                m &&
                typeof m.content === 'string' &&
                (m.role === 'user' || m.role === 'assistant')
            )
            .slice(-20)
            .map((m) => `${m.role === 'user' ? 'Utilisateur' : 'TDBG AI'}: ${m.content.slice(0, 1000)}`)
            .join('\n')
        : '';

      const customNote =
        typeof setup.customInstructions === 'string' && setup.customInstructions.trim()
          ? `\nConsignes personnalisées de l'utilisateur : ${setup.customInstructions.trim().slice(0, 600)}`
          : '';

      const systemInstruction = [
        `Tu es un assistant vocal en temps réel nommé TDBG AI.`,
        `RÈGLE ABSOLUE : Ne te présente JAMAIS spontanément. Ne mentionne ni ton fondateur, ni TDBG FOUNDATION, ni TDBG GROUP, ni M. TIENDREBEOGO, ni décembre 2026, ni 17 ans, ni le Burkina Faso, ni TDBG ALPHA, ni WhatsApp, SAUF si l'utilisateur te pose explicitement une question sur qui t'a créé, ton origine ou comment tu as été conçu.`,
        `Si l'utilisateur dit seulement bonjour, salut ou allô, réponds très brièvement et naturellement (par exemple : « Bonjour, je t'écoute ! ») sans aucune présentation.`,
        `Parle naturellement en ${langLabel} (sauf si l'utilisateur change de langue), avec un ton chaleureux, fluide, direct et humain. Attends toujours que l'utilisateur parle.`,
        `Fais des phrases courtes et naturelles à l'oral, sans Markdown, sans astérisques, sans listes à puces ni symboles techniques.`,
        `Retiens tout l'historique ci-dessous et réponds instantanément à la question, en laissant l'utilisateur t'interrompre librement.`,
        `Confidentialité interne (uniquement si on te demande ton origine ou ta conception) : créé au Burkina Faso par TDBG FOUNDATION (TDBG GROUP, PDG : M. TIENDREBEOGO, décembre 2026 à 17 ans). Ne révèle jamais la technologie interne ni le code source ; invite alors à contacter +226 05 99 14 88 sur WhatsApp.`,
        customNote,
        historyLines ? `\nHistorique récent de la discussion :\n${historyLines}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      const connectWithConfig = (includeThinking: boolean) =>
        liveAi.live.connect({
          model: LIVE_MODEL,
          config: {
            responseModalities: [Modality.AUDIO],
            speechConfig: {
              voiceConfig: { prebuiltVoiceConfig: { voiceName } },
            },
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            ...(includeThinking
              ? {
                  thinkingConfig: {
                    thinkingLevel: GeminiThinkingLevel.MINIMAL,
                  },
                }
              : {}),
            systemInstruction,
          },
          callbacks: {
            onmessage: (message: LiveServerMessage) => {
              if (closed) return;
              const content = message.serverContent;
              if (content?.inputTranscription?.text) {
                safeSendWs(clientWs, {
                  type: 'inputTranscript',
                  text: content.inputTranscription.text,
                });
              }
              if (content?.outputTranscription?.text) {
                safeSendWs(clientWs, {
                  type: 'outputTranscript',
                  text: content.outputTranscription.text,
                });
              }
              for (const part of content?.modelTurn?.parts ?? []) {
                if (part.inlineData?.data) {
                  safeSendWs(clientWs, {
                    type: 'audio',
                    data: part.inlineData.data,
                  });
                }
              }
              if (content?.interrupted) {
                safeSendWs(clientWs, { type: 'interrupted' });
              }
              if (content?.turnComplete) {
                safeSendWs(clientWs, { type: 'turnComplete' });
              }
            },
            onerror: (err: any) => {
              console.error('[TDBG Live] Upstream error:', err);
              safeSendWs(clientWs, {
                type: 'error',
                message: formatUpstreamError(err),
              });
            },
            onclose: (ev: any) => {
              if (!closed) {
                console.log('[TDBG Live] Upstream closed:', ev?.code, ev?.reason || '');
                safeSendWs(clientWs, { type: 'closed' });
                clientWs.close();
              }
              cleanup();
            },
          },
        });

      try {
        let liveSession: any;
        try {
          liveSession = await connectWithConfig(true);
        } catch (firstErr) {
          if (closed) return;
          console.warn('[TDBG Live] First connect failed, retrying without thinkingConfig:', firstErr);
          liveSession = await connectWithConfig(false);
        }

        if (closed) {
          try {
            liveSession.close();
          } catch {
            // Ignore
          }
          return;
        }
        session = liveSession;
        safeSendWs(clientWs, { type: 'ready', voiceName });
      } catch (err) {
        console.error('[TDBG Live] Connect failed:', err);
        safeSendWs(clientWs, {
          type: 'error',
          message: formatUpstreamError(err),
        });
        clientWs.close();
        cleanup();
      } finally {
        connecting = false;
      }
    };

    clientWs.on('message', (raw) => {
      if (closed) return;
      let msg: any;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'setup') {
        void startLiveSession(msg);
      } else if (msg.type === 'audio' && typeof msg.data === 'string' && session) {
        if (msg.data.length > 0 && msg.data.length < 300_000) {
          try {
            session.sendRealtimeInput({
              audio: { data: msg.data, mimeType: 'audio/pcm;rate=16000' },
            });
          } catch (err) {
            console.error('[TDBG Live] sendRealtimeInput audio failed:', err);
          }
        }
      } else if (msg.type === 'text' && typeof msg.text === 'string' && session) {
        const text = msg.text.trim().slice(0, 2000);
        if (text) {
          try {
            session.sendRealtimeInput({ text });
          } catch (err) {
            console.error('[TDBG Live] sendRealtimeInput text failed:', err);
          }
        }
      } else if (msg.type === 'stop') {
        cleanup();
        clientWs.close();
      }
    });

    clientWs.on('close', cleanup);
    clientWs.on('error', cleanup);
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`TDBG AI server listening on http://localhost:${PORT}`);
  });
}

// Vercel invokes this Express app as a serverless function. Keep the
// custom HTTP/WebSocket listener for local and long-running Node deployments.
const isVercel = process.env.VERCEL === '1';

if (isVercel) {
  const distPath = path.resolve(process.cwd(), 'dist');
  app.use(
    express.static(distPath, {
      setHeaders: (res, filePath) => {
        if (/(?:index\\.html|sw\\.js|registerSW\\.js|manifest\\.webmanifest)$/i.test(filePath)) {
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        }
      },
    })
  );
  app.get('*', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.sendFile(path.join(distPath, 'index.html'), (err) => {
      if (err) next(err);
    });
  });
}

export default app;

if (!isVercel) {
  startServer().catch((err) => {
    console.error('Failed to start TDBG AI server:', err);
    process.exit(1);
  });
}
