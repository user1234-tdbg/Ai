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
  isAnthropicConfigured,
  isGeminiConfigured,
  isOpenAIConfigured,
  routeExpertMode,
  streamAnthropicResponse,
  streamGeminiResponse,
  streamOpenAIResponse,
  type NormalizedAttachment,
  type NormalizedMessage,
} from './server/providers.ts';
import { extractFileContent } from './server/extractors.ts';
import type {
  ModelEngineId,
  ResponseStyle,
  ThinkingLevel,
} from './src/types/tdbg.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT || 3000);

app.disable('x-powered-by');
app.use(express.json({ limit: '20mb' }));

// Lightweight per-IP sliding window rate limiter for API routes
const rateBucket = new Map<string, number[]>();
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 45;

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
    .slice(-18)
    .map((m) => ({
      role: m.role as 'user' | 'assistant',
      content: m.content.slice(0, 20000),
    }));
}

function sanitizeAttachments(raw: unknown): NormalizedAttachment[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((a) => Boolean(a) && typeof a === 'object' && typeof (a as any).name === 'string')
    .slice(0, 5)
    .map((a: any) => ({
      name: String(a.name).slice(0, 200),
      mimeType: typeof a.mimeType === 'string' ? a.mimeType.slice(0, 120) : 'application/octet-stream',
      dataBase64:
        typeof a.dataBase64 === 'string' && a.dataBase64.length <= 14_000_000
          ? a.dataBase64
          : undefined,
      extractedText:
        typeof a.extractedText === 'string' ? a.extractedText.slice(0, 35000) : undefined,
    }));
}

function formatUpstreamError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (/API_KEY_INVALID|403|PERMISSION_DENIED/i.test(msg)) {
    return 'Clé API invalide ou non autorisée. Vérifiez la configuration dans Settings > Secrets.';
  }
  if (/RESOURCE_EXHAUSTED|429/i.test(msg)) {
    return 'Quota API temporairement atteint (429). Réessayez dans un instant ou vérifiez votre forfait API.';
  }
  if (/NOT_FOUND|404/i.test(msg)) {
    return 'Modèle distant introuvable (404). Vérifiez la disponibilité du fournisseur.';
  }
  return msg.slice(0, 280) || 'Erreur inattendue lors de la génération.';
}

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, gemini: isGeminiConfigured(), openai: isOpenAIConfigured(), anthropic: isAnthropicConfigured() });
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
    if (dataBase64.length > 14_000_000) {
      return res.status(413).json({ error: 'Le fichier dépasse la limite maximale (10 Mo).' });
    }
    const result = await extractFileContent({
      name: name.slice(0, 200),
      mimeType: typeof mimeType === 'string' ? mimeType : 'application/octet-stream',
      dataBase64,
    });
    res.json(result);
  } catch (err) {
    console.error('[TDBG] File extract error:', err);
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
      ? routeExpertMode(lastUserPrompt, attachments.length > 0)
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
    let resolvedModelName = modeInfo?.name || 'Google Gemini';
    const useDeepGemini =
      enableSearch || safeLevel === 'medium' || safeLevel === 'high';
    const selectedGeminiModel = useDeepGemini ? GEMINI_MODEL : GEMINI_FAST_MODEL;
    let providerLabel = selectedGeminiModel;

    if (effectiveMode === 'openai') {
      if (isOpenAIConfigured()) {
        usedProvider = 'openai';
        resolvedModelName = 'OpenAI GPT';
        providerLabel = 'gpt-4o-mini';
      } else if (autoFallback && isGeminiConfigured()) {
        usedProvider = 'gemini';
        resolvedModelName = 'Google Gemini (repli)';
        providerLabel = selectedGeminiModel;
        fallbackNotice =
          'Clé OPENAI_API_KEY non configurée sur le serveur. Bascule automatique vers Google Gemini.';
      } else {
        writeSSE(res, 'error', {
          error: 'OpenAI GPT n’est pas encore connecté (variable OPENAI_API_KEY absente côté serveur). Activez la bascule automatique ou sélectionnez Google Gemini.',
        });
        return res.end();
      }
    } else if (effectiveMode === 'anthropic') {
      if (isAnthropicConfigured()) {
        usedProvider = 'anthropic';
        resolvedModelName = 'Anthropic Claude';
        providerLabel = 'claude-3-5-sonnet-latest';
      } else if (autoFallback && isGeminiConfigured()) {
        usedProvider = 'gemini';
        resolvedModelName = 'Google Gemini (repli)';
        providerLabel = selectedGeminiModel;
        fallbackNotice =
          'Clé ANTHROPIC_API_KEY non configurée sur le serveur. Bascule automatique vers Google Gemini.';
      } else {
        writeSSE(res, 'error', {
          error: 'Anthropic Claude n’est pas encore connecté (variable ANTHROPIC_API_KEY absente côté serveur). Activez la bascule automatique ou sélectionnez Google Gemini.',
        });
        return res.end();
      }
    } else if (requestedMode === 'auto') {
      resolvedModelName = modeInfo?.name === 'TDBG AI' || effectiveMode === 'gemini'
        ? 'TDBG AI'
        : `TDBG AI · ${modeInfo?.name || 'Gemini'}`;
      providerLabel = enableSearch ? `${GEMINI_MODEL} + Search` : selectedGeminiModel;
    } else {
      resolvedModelName = modeInfo?.name || 'Google Gemini';
      providerLabel = enableSearch ? `${GEMINI_MODEL} + Search` : selectedGeminiModel;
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

  // Slot 1: Real Gemini (Analytical / Deep reasoning)
  if (isGeminiConfigured()) {
    tasks.push({
      id: 'col-gemini-analytical',
      engineName: 'Google Gemini (Analytique)',
      providerLabel: useWebSearch ? GEMINI_MODEL : GEMINI_FAST_MODEL,
      angle: 'Raisonnement structuré & rigueur technique',
      run: () =>
        generateGeminiOnce({
          prompt: safePrompt || 'Analyse les fichiers fournis.',
          attachments,
          thinkingLevel: 'low',
          useWebSearch: Boolean(useWebSearch),
          systemInstruction: `Tu es le moteur analytique de TDBG ASTRA.2.0 de TDBG AI. Réponds en ${langLabel}. Concentre-toi sur la précision logique, les faits, la structure et les données vérifiables.${baseInstructions}`,
        }),
    });
  }

  // Slot 2: Real OpenAI if configured, else real Gemini Practical pass
  if (isOpenAIConfigured()) {
    tasks.push({
      id: 'col-openai',
      engineName: 'OpenAI GPT',
      providerLabel: 'gpt-4o-mini',
      angle: 'Synthèse directe & clarté opérationnelle',
      run: async () => ({
        text: await callOpenAIOnce({
          messages: [{ role: 'user', content: safePrompt }],
          systemInstruction: `Tu es OpenAI GPT dans TDBG ASTRA.2.0 de TDBG AI. Réponds en ${langLabel} avec un plan clair, concret et actionnable.${baseInstructions}`,
        }),
      }),
    });
  } else if (isGeminiConfigured()) {
    tasks.push({
      id: 'col-gemini-practical',
      engineName: 'Gemini (Pragmatique)',
      providerLabel: GEMINI_FAST_MODEL,
      angle: 'Solutions concrètes & plan d’action',
      run: () =>
        generateGeminiOnce({
          prompt: safePrompt || 'Propose un plan d’action sur les fichiers fournis.',
          attachments,
          thinkingLevel: 'minimal',
          useWebSearch: false,
          systemInstruction: `Tu es le moteur pragmatique de TDBG ASTRA.2.0 de TDBG AI. Réponds en ${langLabel}. Donne des étapes immédiatement applicables, des exemples concrets et des recommandations opérationnelles sans blabla.${baseInstructions}`,
        }),
    });
  }

  // Slot 3: Real Anthropic Claude if configured, else real Gemini Critical pass
  if (isAnthropicConfigured()) {
    tasks.push({
      id: 'col-anthropic',
      engineName: 'Anthropic Claude',
      providerLabel: 'claude-3-5-sonnet-latest',
      angle: 'Esprit critique, nuances & angles morts',
      run: async () => ({
        text: await callAnthropicOnce({
          messages: [{ role: 'user', content: safePrompt }],
          systemInstruction: `Tu es Anthropic Claude dans TDBG ASTRA.2.0 de TDBG AI. Réponds en ${langLabel}. Apporte une analyse nuancée, identifie les limites, risques et alternatives intelligentes.${baseInstructions}`,
        }),
      }),
    });
  } else if (isGeminiConfigured()) {
    tasks.push({
      id: 'col-gemini-critical',
      engineName: 'Gemini (Critique)',
      providerLabel: GEMINI_FAST_MODEL,
      angle: 'Nuances, risques & alternatives',
      run: () =>
        generateGeminiOnce({
          prompt: safePrompt || 'Identifie les risques, limites et alternatives.',
          attachments,
          thinkingLevel: 'low',
          useWebSearch: false,
          systemInstruction: `Tu es le moteur critique et stratégique de TDBG ASTRA.2.0 de TDBG AI. Réponds en ${langLabel}. Challenge les hypothèses, identifie les pièges potentiels, risques, cas limites et alternatives originales.${baseInstructions}`,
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
  .map((c, i) => `--- ANALYSE ${i + 1} (${c.engineName} — ${c.angle}) ---\n${c.text.slice(0, 6000)}`)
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

// STUDENT SPACE: Generate real interactive quiz with structured JSON
app.post('/api/student/quiz', async (req, res) => {
  try {
    const ai = getGeminiClient();
    if (!ai) {
      return res.status(503).json({ error: 'Clé GEMINI_API_KEY non configurée côté serveur.' });
    }
    const {
      subject = 'Mathématiques',
      topic = 'Équations du second degré',
      level = 'Lycée',
      count = 5,
    } = req.body ?? {};

    const safeCount = Math.max(3, Math.min(8, Number(count) || 5));

    const interaction = await ai.interactions.create({
      model: GEMINI_FAST_MODEL,
      input: `Crée un quiz interactif en français de ${safeCount} questions à choix multiples (4 options chacune) sur la matière "${String(subject).slice(0, 80)}", sujet "${String(topic).slice(0, 180)}", niveau "${String(level).slice(0, 60)}". Assure-toi que les explications pédagogiques sont claires et étape par étape.`,
      system_instruction: 'Tu es TDBG OMNI, un assistant pédagogue et rigoureux. Réponds uniquement avec le JSON demandé.',
      generation_config: { thinking_level: 'low' },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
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
      },
    });

    const parsed = JSON.parse(interaction.output_text?.trim() || '{}');
    res.json(parsed);
  } catch (err) {
    console.error('[TDBG] Quiz error:', err);
    res.status(500).json({ error: formatUpstreamError(err) });
  }
});

// STUDENT SPACE: Generate real revision flashcards
app.post('/api/student/flashcards', async (req, res) => {
  try {
    const ai = getGeminiClient();
    if (!ai) {
      return res.status(503).json({ error: 'Clé GEMINI_API_KEY non configurée côté serveur.' });
    }
    const {
      subject = 'Physique-Chimie',
      topic = 'Lois de Newton',
      level = 'Lycée',
      count = 6,
    } = req.body ?? {};

    const safeCount = Math.max(4, Math.min(10, Number(count) || 6));

    const interaction = await ai.interactions.create({
      model: GEMINI_FAST_MODEL,
      input: `Crée ${safeCount} fiches de révision claires et mémorisables en français sur la matière "${String(subject).slice(0, 80)}", sujet "${String(topic).slice(0, 180)}", niveau "${String(level).slice(0, 60)}".`,
      system_instruction: 'Tu es TDBG OMNI. Crée des fiches synthétiques exactes, idéales pour réviser un examen.',
      generation_config: { thinking_level: 'low' },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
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
      },
    });

    const parsed = JSON.parse(interaction.output_text?.trim() || '{}');
    res.json(parsed);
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
      return res.status(503).json({ error: 'Clé GEMINI_API_KEY non configurée côté serveur.' });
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

// TDBG OMNI: Generate illustrative vector visuals on the free tier using GEMINI_FAST_MODEL
app.post('/api/omni/image', async (req, res) => {
  try {
    const ai = getGeminiClient();
    if (!ai) {
      return res.status(503).json({ error: 'Clé GEMINI_API_KEY non configurée côté serveur.' });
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
      '1:1': { w: 800, h: 800 },
      '16:9': { w: 960, h: 540 },
      '9:16': { w: 540, h: 960 },
      '4:3': { w: 800, h: 600 },
      '3:4': { w: 600, h: 800 },
    };
    const safeRatio = ratioDims[String(aspectRatio)] ? String(aspectRatio) : '1:1';
    const { w, h } = ratioDims[safeRatio];

    const designBrief = `Create a rich, polished, high-craft standalone SVG vector illustration for: "${
      cleanPrompt || 'Reinterpret and illustrate the attached image cleanly'
    }".
Canvas: EXACTLY <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"> ... </svg>.
Style guidelines:
- Use layered gradients (<linearGradient>, <radialGradient>), soft shadows/glows, crisp shapes, rich harmonious colors, depth, and clean composition that fills the whole canvas.
- Make it look like a refined editorial vector illustration or modern poster artwork.
- If the prompt asks for text, labels, or a logo, render legible clean sans-serif typography with strong contrast.
- Return ONLY the raw SVG markup starting with <svg and ending with </svg>. No markdown fences, no commentary, no <script>, no <foreignObject>, no external URLs, no event handlers.`;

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

    const interaction = await ai.interactions.create({
      model: GEMINI_FAST_MODEL,
      input,
      system_instruction:
        'You are an expert vector illustrator and graphic designer. Output only a complete, valid, self-contained, visually stunning SVG illustration with rich gradients, clean composition, and zero scripts or external links.',
      generation_config: { thinking_level: 'low' },
      store: false,
    });

    let svg = (interaction.output_text || '').trim();
    svg = svg.replace(/^```(?:svg|xml)?\s*/i, '').replace(/\s*```$/i, '').trim();
    const match = svg.match(/<svg[\s\S]*<\/svg>/i);
    if (!match) {
      return res.status(422).json({
        error: 'L’illustration générée est incomplète. Essayez de reformuler votre description.',
      });
    }
    svg = match[0]
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
      .replace(/\son\w+\s*=\s*["'][^"']*["']/gi, '')
      .replace(/(?:xlink:)?href\s*=\s*["'](?:javascript:|https?:|data:(?!image\/png|image\/jpeg))[^"']*["']/gi, '');

    if (!/xmlns=/i.test(svg)) {
      svg = svg.replace(/<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
    }

    const base64Svg = Buffer.from(svg, 'utf8').toString('base64');
    res.json({
      imageDataUrl: `data:image/svg+xml;base64,${base64Svg}`,
      mimeType: 'image/svg+xml',
      caption: cleanPrompt ? `Illustration vectorielle · ${safeRatio}` : `Illustration créée (${safeRatio})`,
      model: GEMINI_FAST_MODEL,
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
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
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
    if (currentCount >= 3) {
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
          message: 'Clé GEMINI_API_KEY non configurée côté serveur.',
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
            .slice(-8)
            .map((m) => `${m.role === 'user' ? 'Utilisateur' : 'TDBG AI'}: ${m.content.slice(0, 600)}`)
            .join('\n')
        : '';

      const customNote =
        typeof setup.customInstructions === 'string' && setup.customInstructions.trim()
          ? `\nConsignes personnalisées de l'utilisateur : ${setup.customInstructions.trim().slice(0, 600)}`
          : '';

      const systemInstruction = [
        `Tu es TDBG AI en mode vocal en temps réel, propulsé par Gemini.`,
        `Parle naturellement en ${langLabel} (sauf si l'utilisateur change de langue), avec un ton chaleureux, fluide, direct et humain.`,
        `Fais des phrases courtes et naturelles à l'oral, sans Markdown, sans astérisques, sans listes à puces ni symboles techniques.`,
        `Réponds instantanément à la question, va à l'essentiel, et laisse l'utilisateur t'interrompre librement.`,
        customNote,
        historyLines ? `\nContexte récent de la discussion :\n${historyLines}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      try {
        const liveSession = await liveAi.live.connect({
          model: LIVE_MODEL,
          config: {
            responseModalities: [Modality.AUDIO],
            speechConfig: {
              voiceConfig: { prebuiltVoiceConfig: { voiceName } },
            },
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            thinkingConfig: {
              thinkingLevel: GeminiThinkingLevel.MINIMAL,
            },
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

startServer().catch((err) => {
  console.error('Failed to start TDBG AI server:', err);
  process.exit(1);
});
