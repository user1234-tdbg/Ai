import 'dotenv/config';
import express from 'express';
import path from 'path';
import fs from 'fs';
import http from 'http';
import { fileURLToPath } from 'url';
import { WebSocketServer, type WebSocket } from 'ws';
import { Modality, ThinkingLevel as GeminiThinkingLevel, type LiveServerMessage } from '@google/genai';
import app, { formatUpstreamError, isAllowedOrigin } from './server/apiApp.ts';
import {
  ALLOWED_LIVE_VOICES,
  LIVE_MODEL,
  LIVE_SEARCH_TOOL_DECL,
  buildLiveVoiceSystemInstruction,
  getLiveGeminiClient,
  performGroundedWebSearch,
} from './server/providers.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);

// Mount Vite in dev, static dist in production
async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  if (isProd) {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(
        express.static(distPath, {
          setHeaders: (res, filePath) => {
            if (/(?:index\.html|sw\.js|registerSW\.js|manifest\.webmanifest|version\.json)$/i.test(filePath)) {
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

  const activeLiveByIp = new Map<string, number>();
  const MAX_GLOBAL_LIVE_SESSIONS = 120;
  let globalActiveLive = 0;

  function safeSendWs(ws: WebSocket, payload: unknown) {
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  wss.on('connection', (clientWs, req) => {
    const origin = req.headers.origin;
    if (typeof origin === 'string' && origin && !isAllowedOrigin(origin, req)) {
      clientWs.close(1008, 'Forbidden origin');
      return;
    }

    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    const ip = forwarded || String(req.socket.remoteAddress || 'local');
    const currentCount = activeLiveByIp.get(ip) || 0;
    if (currentCount >= 6 || globalActiveLive >= MAX_GLOBAL_LIVE_SESSIONS) {
      safeSendWs(clientWs, {
        type: 'error',
        message: 'Trop de sessions vocales actives simultanément. Fermez une session et réessayez.',
      });
      clientWs.close(1008, 'Too many active sessions');
      return;
    }
    activeLiveByIp.set(ip, currentCount + 1);
    globalActiveLive++;

    let session: any = null;
    let connecting = false;
    let closed = false;

    const cleanup = () => {
      if (closed) return;
      closed = true;
      globalActiveLive = Math.max(0, globalActiveLive - 1);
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
      enableWebSearch?: boolean;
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
      const safeEnableWebSearch = setup.enableWebSearch !== false;
      const safeLanguage = typeof setup.language === 'string' ? setup.language : 'fr';
      const voiceName = ALLOWED_LIVE_VOICES.has(String(setup.voiceName))
        ? String(setup.voiceName)
        : 'Charon';
      const systemInstruction = buildLiveVoiceSystemInstruction({
        language: safeLanguage,
        history: setup.history,
        customInstructions: setup.customInstructions,
        enableWebSearch: safeEnableWebSearch,
      });

      const connectWithConfig = (includeThinking: boolean, includeSearchTool: boolean) =>
        liveAi.live.connect({
          model: LIVE_MODEL,
          config: {
            responseModalities: [Modality.AUDIO],
            speechConfig: {
              voiceConfig: { prebuiltVoiceConfig: { voiceName } },
            },
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            ...(includeSearchTool
              ? { tools: [{ functionDeclarations: [LIVE_SEARCH_TOOL_DECL] }] }
              : {}),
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
              if (message.toolCall?.functionCalls?.length) {
                for (const call of message.toolCall.functionCalls) {
                  if (call.name === 'search_web' && session) {
                    const args = (call.args || {}) as Record<string, unknown>;
                    const query = typeof args.query === 'string' ? args.query.trim() : '';
                    safeSendWs(clientWs, { type: 'searching', query });
                    void Promise.race([
                      performGroundedWebSearch(query, safeLanguage),
                      new Promise<{ answer: string; sources: { url: string; title?: string }[] }>((_, reject) =>
                        setTimeout(() => reject(new Error('live_search_timeout')), 4000)
                      ),
                    ])
                      .then((res) => {
                        if (closed || !session) return;
                        if (res.sources.length > 0) {
                          safeSendWs(clientWs, { type: 'sources', sources: res.sources });
                        }
                        session.sendToolResponse({
                          functionResponses: [
                            {
                              id: call.id,
                              name: call.name,
                              response: {
                                result: res.answer,
                                sources: res.sources.map((s) => s.title || s.url),
                              },
                            },
                          ],
                        });
                      })
                      .catch((err) => {
                        if (closed || !session) return;
                        console.error('[TDBG Live] search_web error:', err);
                        session.sendToolResponse({
                          functionResponses: [
                            {
                              id: call.id,
                              name: call.name,
                              response: {
                                result: 'Aucun résultat immédiat, réponds brièvement selon tes connaissances actuelles.',
                              },
                            },
                          ],
                        });
                      });
                  }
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
          // Omit thinkingConfig when search tool is enabled for lowest latency and full tool compatibility
          liveSession = await connectWithConfig(false, safeEnableWebSearch);
        } catch (firstErr) {
          if (closed) return;
          console.warn('[TDBG Live] Connect with search tool failed, retrying audio-only:', firstErr);
          liveSession = await connectWithConfig(false, false);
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

startServer().catch((err) => {
  console.error('Failed to start TDBG AI server:', err);
  process.exit(1);
});
