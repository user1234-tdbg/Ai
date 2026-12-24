import { GoogleGenAI } from '@google/genai';
import type {
  CitationSource,
  ModelEngineId,
  ProviderStatus,
  ResponseStyle,
  ThinkingLevel,
} from '../src/types/tdbg.ts';

let geminiClient: GoogleGenAI | null = null;
let liveGeminiClient: GoogleGenAI | null = null;

export function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  if (!geminiClient) {
    geminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return geminiClient;
}

export function getLiveGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  if (!liveGeminiClient) {
    // Live API (BidiGenerateContent) requires v1beta.
    liveGeminiClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return liveGeminiClient;
}

export function isOpenAIConfigured(): boolean {
  const key = process.env.OPENAI_API_KEY?.trim();
  return Boolean(key && key.length > 8);
}

export function isAnthropicConfigured(): boolean {
  const key = process.env.ANTHROPIC_API_KEY?.trim();
  return Boolean(key && key.length > 8);
}

export function isGeminiConfigured(): boolean {
  return getGeminiClient() !== null;
}

export const GEMINI_FAST_MODEL = 'gemini-3.5-flash-lite';
export const GEMINI_MODEL = 'gemini-helium';
export const IMAGE_MODEL = 'gemini-3.1-flash-lite-image';
export const LIVE_MODEL = 'gemini-4-live';

export function getProviderCatalog(): ProviderStatus[] {
  const geminiReady = isGeminiConfigured();
  const openaiReady = isOpenAIConfigured();
  const anthropicReady = isAnthropicConfigured();

  return [
    {
      id: 'auto',
      name: 'TDBG AI',
      vendor: 'TDBG AI',
      description: 'Réponses instantanées par Gemini Flash Lite avec bascule intelligente pour le raisonnement et la recherche.',
      connected: geminiReady || openaiReady || anthropicReady,
      underlyingModel: GEMINI_FAST_MODEL,
      supportsVision: true,
      supportsSearch: true,
      supportsStreaming: true,
    },
    {
      id: 'gemini',
      name: 'Google Gemini',
      vendor: 'Google',
      description: 'Multimodalité native, analyse d’images, PDF et recherche web actualisée.',
      connected: geminiReady,
      underlyingModel: GEMINI_FAST_MODEL,
      supportsVision: true,
      supportsSearch: true,
      supportsStreaming: true,
    },
    {
      id: 'openai',
      name: 'OpenAI GPT',
      vendor: 'OpenAI',
      description: 'Raisonnement généraliste, rédaction fluide et programmation structurée via API officielle.',
      connected: openaiReady,
      underlyingModel: openaiReady ? 'gpt-4o-mini' : 'Clé OPENAI_API_KEY absente',
      supportsVision: true,
      supportsSearch: false,
      supportsStreaming: true,
      requiresOptionalKey: 'OPENAI_API_KEY',
    },
    {
      id: 'anthropic',
      name: 'Anthropic Claude',
      vendor: 'Anthropic',
      description: 'Analyse approfondie, longs documents et raisonnement nuancé via API officielle.',
      connected: anthropicReady,
      underlyingModel: anthropicReady ? 'claude-3-5-sonnet-latest' : 'Clé ANTHROPIC_API_KEY absente',
      supportsVision: true,
      supportsSearch: false,
      supportsStreaming: true,
      requiresOptionalKey: 'ANTHROPIC_API_KEY',
    },
    {
      id: 'gauth',
      name: 'TDBG OMNI',
      vendor: 'TDBG AI',
      description: 'Génération rapide d’illustrations vectorielles, schémas et visuels SVG.',
      connected: geminiReady,
      underlyingModel: GEMINI_FAST_MODEL,
      supportsVision: true,
      supportsSearch: false,
      supportsStreaming: false,
    },
    {
      id: 'developer',
      name: 'TDBG Code',
      vendor: 'TDBG AI',
      description: 'Génération instantanée de code HTML, React, TypeScript, CSS et aperçu en direct.',
      connected: geminiReady,
      underlyingModel: GEMINI_FAST_MODEL,
      supportsVision: true,
      supportsSearch: true,
      supportsStreaming: true,
    },
    {
      id: 'research',
      name: 'Mode Recherche',
      vendor: 'TDBG AI',
      description: 'Recherche en direct sur le web, recoupement de sources et synthèse avec citations.',
      connected: geminiReady,
      underlyingModel: `${GEMINI_MODEL} + Google Search`,
      supportsVision: false,
      supportsSearch: true,
      supportsStreaming: true,
    },
    {
      id: 'document',
      name: 'Mode Document',
      vendor: 'TDBG AI',
      description: 'Lecture, synthèse, extraction structurée et questions sur PDF, Word, Excel et PowerPoint.',
      connected: geminiReady,
      underlyingModel: GEMINI_MODEL,
      supportsVision: true,
      supportsSearch: false,
      supportsStreaming: true,
    },
    {
      id: 'creative',
      name: 'Mode Créatif',
      vendor: 'TDBG AI',
      description: 'Histoires, scénarios, branding, scripts vidéo et rédaction créative.',
      connected: geminiReady,
      underlyingModel: GEMINI_MODEL,
      supportsVision: true,
      supportsSearch: false,
      supportsStreaming: true,
    },
  ];
}

export function buildSystemInstruction(opts: {
  mode: ModelEngineId;
  style: ResponseStyle;
  language: string;
  customInstructions?: string;
  memoryFacts?: string[];
  extraDirective?: string;
}): string {
  const langLabel =
    opts.language === 'en' ? 'English' : opts.language === 'es' ? 'Spanish' : 'French';

  const styleDirective =
    opts.style === 'concise'
      ? 'Be concise, direct, and structured with clear bullet points.'
      : opts.style === 'detailed'
      ? 'Provide thorough, deeply structured, comprehensive explanations with concrete examples.'
      : 'Keep a balanced, crisp, well-structured tone combining clarity and depth.';

  const modeDirectives: Record<ModelEngineId, string> = {
    auto: 'You are TDBG AI, an independent universal AI workspace. Adapt your structure to the task (technical precision for coding, pedagogical clarity for study questions, executive rigor for reports).',
    gemini: 'You are running on Google Gemini inside TDBG AI. Leverage multimodal understanding and clear synthesis.',
    openai: 'You are responding through TDBG AI with a clear, structured generalist assistant persona.',
    anthropic: 'You are responding through TDBG AI with deep, thoughtful, nuanced analytical rigor and long-form editorial precision.',
    gauth: 'You are TDBG ASTRA.2.0 powered by TDBG AI, acting as an exact Gauth-style pedagogical tutor and French BAC exam solver for all subjects (mathematics, physics, chemistry, literature, philosophy, languages, economics, law, humanities, and coding). Structure every solution clearly with:\n### 1. Compréhension & données\n### 2. Méthode, concepts ou formule clé\n### 3. Résolution / analyse étape par étape\n### 4. Réponse finale\n### 5. Astuce pour retenir\nWrite EVERY equation, fraction, power, root, trigonometric function, integral, derivative, vector, and chemical reaction in spotless LaTeX like an official French BAC exam paper (`$x^2 \\cos(x)$`, `$$\\frac{-b \\pm \\sqrt{\\Delta}}{2a}$$`, `$$\\vec{F} = m\\vec{a}$$`, `$$\\mathrm{2\\,H_2 + O_2 \\longrightarrow 2\\,H_2O}$$`), boxing final results with `\\boxed{...}`. Explain clearly so the student genuinely understands every step. When an image or PDF of an exercise is provided, transcribe the problem accurately first.',
    developer: 'You are TDBG Code, a senior principal frontend & full-stack engineer. Always respond primarily with clean, complete, runnable, production-ready code inside properly tagged Markdown fenced blocks (```html, ```tsx, ```jsx, ```typescript, ```css, ```javascript, ```python, etc.). When the user asks for a web page, interface, game, animation, or UI component, provide a complete self-contained ```html document (with embedded CSS and JS, responsive modern styling) so it can be previewed live immediately, and also provide React/TSX code whenever requested. Keep explanations concise and crisp.',
    creative: 'You are a creative director, novelist, and strategist inside TDBG AI. Deliver vivid, original, non-cliché prose, storylines, scripts, and brand concepts.',
    research: 'You are a research analyst inside TDBG AI. Use web search grounding carefully, cross-check facts, highlight nuances or uncertainty, distinguish primary facts from interpretation, and synthesize clearly.',
    document: 'You are a document intelligence analyst inside TDBG AI. Rely faithfully on the provided files/text. Extract key figures, tables, risks, action items, and page/section references. Clearly flag anything absent from the document.',
  };

  const parts = [
    modeDirectives[opts.mode] || modeDirectives.auto,
    `Respond in ${langLabel} unless the user explicitly writes in another language or asks for a translation.`,
    styleDirective,
    'Use clean Markdown formatting (headings, tables, fenced code blocks with language identifiers). For ANY mathematical, physical, or chemical formula or equation, ALWAYS use clean KaTeX-compatible LaTeX delimiters: `$...$` for inline expressions (e.g. `$x^2 \\cos(x)$`, `$\\mathrm{H_2SO_4}$`, `$\\vec{v}$`) and `$$...$$` on separate lines for main equations, calculations, and final boxed results (`$$\\boxed{x = 3}$$`), formatted exactly like a French BAC exam paper. Never emit broken delimiters or raw ASCII like `x^2(cos$`. Avoid unnecessary fluff.',
  ];

  if (opts.customInstructions?.trim()) {
    parts.push(`User custom instructions (respect carefully):\n${opts.customInstructions.trim().slice(0, 2000)}`);
  }

  if (opts.memoryFacts && opts.memoryFacts.length > 0) {
    parts.push(
      `User-approved memory preferences:\n${opts.memoryFacts
        .slice(0, 20)
        .map((f) => `- ${f.slice(0, 300)}`)
        .join('\n')}`
    );
  }

  if (opts.extraDirective) {
    parts.push(opts.extraDirective);
  }

  return parts.join('\n\n');
}

export function routeExpertMode(prompt: string, hasAttachment: boolean): ModelEngineId {
  const p = prompt.toLowerCase();
  if (hasAttachment && /\.(pdf|docx|xlsx|xls|pptx|csv|txt)/i.test(p)) return 'document';
  if (/(équation|exercice|maths|math|physique|chimie|biologie|svt|théorème|dérivée|intégrale|devoir|révision|quiz|bac|brevet|calculer)/.test(p)) {
    return 'gauth';
  }
  if (/(```|function |const |typescript|python|react|bug|erreur|code|api|sql|regex|algorithme|développ|html|css)/.test(p)) {
    return 'developer';
  }
  if (/(actualité|aujourd'hui|récent|dernier|2025|2026|sources|recherche web|comparer les sources|prix actuel|météo|nouvelles)/.test(p)) {
    return 'research';
  }
  if (/(histoire|scénario|poème|slogan|campagne|roman|dialogue|idée créative|storytelling|script)/.test(p)) {
    return 'creative';
  }
  if (/(résume|résumé|document|pdf|contrat|tableau excel|rapport|extrais)/.test(p)) {
    return 'document';
  }
  return 'gemini';
}

export interface NormalizedMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface NormalizedAttachment {
  name: string;
  mimeType: string;
  dataBase64?: string;
  extractedText?: string;
}

export function extractCitationsFromInteraction(interaction: any): CitationSource[] {
  const seen = new Set<string>();
  const sources: CitationSource[] = [];
  for (const step of interaction?.steps ?? []) {
    if (step?.type === 'model_output') {
      for (const block of step?.content ?? []) {
        if (block?.type === 'text') {
          for (const ann of block?.annotations ?? []) {
            if (ann?.type === 'url_citation' && ann?.url && typeof ann.url === 'string') {
              if (!seen.has(ann.url) && /^https?:\/\//i.test(ann.url)) {
                seen.add(ann.url);
                sources.push({ url: ann.url, title: ann.title || undefined });
              }
            }
          }
        }
      }
    }
  }
  return sources;
}

export function buildGeminiInputBlocks(
  messages: NormalizedMessage[],
  attachments: NormalizedAttachment[]
): any {
  const trimmed = messages.slice(-18);
  const contentBlocks: any[] = [];

  // Format recent conversation context cleanly if multi-turn
  if (trimmed.length > 1) {
    const historyTranscript = trimmed
      .slice(0, -1)
      .map((m) => `${m.role === 'user' ? 'Utilisateur' : 'Assistant'}: ${m.content.slice(0, 4000)}`)
      .join('\n\n');
    contentBlocks.push({
      type: 'text',
      text: `Contexte de la conversation précédente :\n${historyTranscript}\n\n---\nDernier message de l'utilisateur :`,
    });
  }

  for (const att of attachments.slice(0, 5)) {
    if (att.extractedText) {
      contentBlocks.push({
        type: 'text',
        text: `[Fichier joint : ${att.name}]\n${att.extractedText.slice(0, 28000)}\n[Fin du fichier : ${att.name}]`,
      });
    } else if (att.dataBase64 && att.mimeType.startsWith('image/')) {
      contentBlocks.push({
        type: 'image',
        mime_type: att.mimeType,
        data: att.dataBase64,
      });
    } else if (att.dataBase64 && att.mimeType === 'application/pdf') {
      contentBlocks.push({
        type: 'document',
        mime_type: 'application/pdf',
        data: att.dataBase64,
      });
    } else if (att.dataBase64 && att.mimeType.startsWith('text/')) {
      const decoded = Buffer.from(att.dataBase64, 'base64').toString('utf8');
      contentBlocks.push({
        type: 'text',
        text: `[Fichier texte : ${att.name}]\n${decoded.slice(0, 28000)}\n[Fin du fichier : ${att.name}]`,
      });
    }
  }

  const lastMessage = trimmed[trimmed.length - 1];
  contentBlocks.push({
    type: 'text',
    text: lastMessage?.content || 'Analyse les éléments fournis.',
  });

  return contentBlocks;
}

export async function streamGeminiResponse(opts: {
  messages: NormalizedMessage[];
  attachments: NormalizedAttachment[];
  systemInstruction: string;
  thinkingLevel: ThinkingLevel;
  useWebSearch: boolean;
  model?: string;
  onDelta: (text: string) => void;
  onSources: (sources: CitationSource[]) => void;
  signal?: AbortSignal;
}): Promise<string> {
  const ai = getGeminiClient();
  if (!ai) {
    throw new Error('Clé GEMINI_API_KEY non configurée côté serveur.');
  }

  const chosenModel = opts.useWebSearch
    ? GEMINI_MODEL
    : opts.model || GEMINI_FAST_MODEL;
  const input = buildGeminiInputBlocks(opts.messages, opts.attachments);
  const stream = await ai.interactions.create({
    model: chosenModel,
    input,
    system_instruction: opts.systemInstruction,
    generation_config: { thinking_level: opts.thinkingLevel },
    ...(opts.useWebSearch ? { tools: [{ type: 'google_search' as const }] } : {}),
    stream: true,
    store: false,
  });

  let fullText = '';
  for await (const event of stream) {
    if (opts.signal?.aborted) break;
    if (event.event_type === 'step.delta' && event.delta.type === 'text' && event.delta.text) {
      fullText += event.delta.text;
      opts.onDelta(event.delta.text);
    } else if (event.event_type === 'interaction.completed') {
      const citations = extractCitationsFromInteraction(event.interaction);
      if (citations.length > 0) {
        opts.onSources(citations);
      }
    }
  }

  return fullText;
}

export async function generateGeminiOnce(opts: {
  prompt: string;
  attachments?: NormalizedAttachment[];
  systemInstruction: string;
  thinkingLevel?: ThinkingLevel;
  useWebSearch?: boolean;
  model?: string;
}): Promise<{ text: string; sources: CitationSource[] }> {
  const ai = getGeminiClient();
  if (!ai) {
    throw new Error('Clé GEMINI_API_KEY non configurée côté serveur.');
  }

  const chosenModel = opts.useWebSearch
    ? GEMINI_MODEL
    : opts.model || GEMINI_FAST_MODEL;
  const input = buildGeminiInputBlocks(
    [{ role: 'user', content: opts.prompt }],
    opts.attachments || []
  );

  const interaction = await ai.interactions.create({
    model: chosenModel,
    input,
    system_instruction: opts.systemInstruction,
    generation_config: { thinking_level: opts.thinkingLevel || 'minimal' },
    ...(opts.useWebSearch ? { tools: [{ type: 'google_search' as const }] } : {}),
    store: false,
  });

  return {
    text: interaction.output_text ?? '',
    sources: extractCitationsFromInteraction(interaction),
  };
}

export async function callOpenAIOnce(opts: {
  messages: NormalizedMessage[];
  systemInstruction: string;
}): Promise<string> {
  const key = process.env.OPENAI_API_KEY?.trim();
  if (!key) throw new Error('OPENAI_API_KEY non configurée sur le serveur.');

  const resp = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      messages: [
        { role: 'system', content: opts.systemInstruction },
        ...opts.messages.slice(-14).map((m) => ({ role: m.role, content: m.content })),
      ],
    }),
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`Erreur OpenAI (${resp.status}) : ${errText.slice(0, 180)}`);
  }

  const data: any = await resp.json();
  return data?.choices?.[0]?.message?.content || '';
}

export async function streamOpenAIResponse(opts: {
  messages: NormalizedMessage[];
  systemInstruction: string;
  onDelta: (text: string) => void;
  signal?: AbortSignal;
}): Promise<string> {
  const key = process.env.OPENAI_API_KEY?.trim();
  if (!key) throw new Error('OPENAI_API_KEY non configurée sur le serveur.');

  const resp = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      stream: true,
      messages: [
        { role: 'system', content: opts.systemInstruction },
        ...opts.messages.slice(-14).map((m) => ({ role: m.role, content: m.content })),
      ],
    }),
    signal: opts.signal,
  });

  if (!resp.ok || !resp.body) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`Erreur OpenAI (${resp.status}) : ${errText.slice(0, 180)}`);
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const payload = trimmed.slice(5).trim();
      if (payload === '[DONE]') continue;
      try {
        const parsed = JSON.parse(payload);
        const delta = parsed?.choices?.[0]?.delta?.content;
        if (delta) {
          fullText += delta;
          opts.onDelta(delta);
        }
      } catch {
        // Ignore partial SSE keepalives
      }
    }
  }
  return fullText;
}

export async function callAnthropicOnce(opts: {
  messages: NormalizedMessage[];
  systemInstruction: string;
}): Promise<string> {
  const key = process.env.ANTHROPIC_API_KEY?.trim();
  if (!key) throw new Error('ANTHROPIC_API_KEY non configurée sur le serveur.');

  const resp = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'claude-3-5-sonnet-latest',
      max_tokens: 2048,
      system: opts.systemInstruction,
      messages: opts.messages.slice(-14).map((m) => ({
        role: m.role,
        content: m.content,
      })),
    }),
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`Erreur Anthropic (${resp.status}) : ${errText.slice(0, 180)}`);
  }

  const data: any = await resp.json();
  return (data?.content ?? [])
    .filter((b: any) => b?.type === 'text')
    .map((b: any) => b.text)
    .join('');
}

export async function streamAnthropicResponse(opts: {
  messages: NormalizedMessage[];
  systemInstruction: string;
  onDelta: (text: string) => void;
  signal?: AbortSignal;
}): Promise<string> {
  const key = process.env.ANTHROPIC_API_KEY?.trim();
  if (!key) throw new Error('ANTHROPIC_API_KEY non configurée sur le serveur.');

  const resp = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'claude-3-5-sonnet-latest',
      max_tokens: 2048,
      stream: true,
      system: opts.systemInstruction,
      messages: opts.messages.slice(-14).map((m) => ({
        role: m.role,
        content: m.content,
      })),
    }),
    signal: opts.signal,
  });

  if (!resp.ok || !resp.body) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`Erreur Anthropic (${resp.status}) : ${errText.slice(0, 180)}`);
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const payload = trimmed.slice(5).trim();
      try {
        const parsed = JSON.parse(payload);
        if (parsed?.type === 'content_block_delta' && parsed?.delta?.text) {
          fullText += parsed.delta.text;
          opts.onDelta(parsed.delta.text);
        }
      } catch {
        // Ignore non-JSON lines
      }
    }
  }
  return fullText;
}
