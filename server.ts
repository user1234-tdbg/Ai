import 'dotenv/config';
import express from 'express';
import path from 'path';
import fs from 'fs';
import http from 'http';
import { fileURLToPath } from 'url';
import { WebSocketServer, type WebSocket } from 'ws';
import { Modality, ThinkingLevel as GeminiThinkingLevel, type LiveServerMessage } from '@google/genai';
import app, { formatUpstreamError } from './server/apiApp.ts';
import { LIVE_MODEL, getLiveGeminiClient } from './server/providers.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);

// Mount Vite in dev, static dist in production
export async function createTdbgServer(options: { serveFrontend?: boolean } = {}) {
  const serveFrontend = options.serveFrontend ?? true;
  const isProd = process.env.NODE_ENV === 'production';
  if (serveFrontend && isProd) {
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
  } else if (serveFrontend) {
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

  return server;
}

if (process.env.VERCEL !== '1') {
  void createTdbgServer()
    .then((server) => {
      server.listen(PORT, '0.0.0.0', () => {
        console.log(`TDBG AI server listening on http://localhost:${PORT}`);
      });
    })
    .catch((err) => {
      console.error('Failed to start TDBG AI server:', err);
      process.exit(1);
    });
}
