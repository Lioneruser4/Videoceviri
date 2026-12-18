import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { GoogleGenAI, Modality, type LiveServerMessage } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;

// Dedicated v1beta Live API client (module-scope singleton)
export const liveAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const SUPPORTED_LANGUAGES = new Set([
  'az',
  'tr',
  'en',
  'ru',
  'de',
  'fr',
  'es',
  'ar',
  'ja',
  'ko',
  'zh',
  'it',
  'pt',
]);

const SUPPORTED_VOICES = new Set([
  'auto',
  'Kore',
  'Puck',
  'Charon',
  'Fenrir',
  'Zephyr',
  'Aoede',
  'Leda',
  'Orus',
]);

async function startServer() {
  const app = express();
  const server = http.createServer(app);

  app.use(express.json());

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      liveTranslateConfigured: Boolean(process.env.GEMINI_API_KEY),
    });
  });

  const wss = new WebSocketServer({
    server,
    path: '/api/live-translate',
  });

  wss.on('connection', async (clientWs: WebSocket, req) => {
    const reqUrl = new URL(req.url ?? '/api/live-translate', `http://${req.headers.host || 'localhost'}`);
    const requestedLang = reqUrl.searchParams.get('targetLang') || 'tr';
    const requestedVoice = reqUrl.searchParams.get('voice') || 'auto';

    const targetLang = SUPPORTED_LANGUAGES.has(requestedLang) ? requestedLang : 'tr';
    const voiceName = SUPPORTED_VOICES.has(requestedVoice) ? requestedVoice : 'auto';

    if (!process.env.GEMINI_API_KEY) {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(
          JSON.stringify({
            type: 'error',
            message: 'Canlı çeviri servisi için sunucu API anahtarı bulunamadı. Ayarlar > Gizli Anahtarlar panelini kontrol edin.',
          })
        );
        clientWs.close(1008, 'API key missing');
      }
      return;
    }

    let session: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;
    let closed = false;

    const sendJson = (payload: Record<string, unknown>) => {
      if (!closed && clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    try {
      session = await liveAi.live.connect({
        model: 'gemini-4-live-translate',
        config: {
          responseModalities: [Modality.AUDIO],
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          translationConfig: {
            targetLanguageCode: targetLang,
            echoTargetLanguage: false,
          },
          ...(voiceName !== 'auto'
            ? {
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: { voiceName },
                  },
                },
              }
            : {}),
        },
        callbacks: {
          onopen: () => {
            sendJson({ type: 'ready', targetLang, voiceName });
          },
          onmessage: (message: LiveServerMessage) => {
            const content = message.serverContent;
            if (content?.inputTranscription?.text) {
              sendJson({
                type: 'inputTranscript',
                text: content.inputTranscription.text,
              });
            }
            if (content?.outputTranscription?.text) {
              sendJson({
                type: 'outputTranscript',
                text: content.outputTranscription.text,
              });
            }
            for (const part of content?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                sendJson({
                  type: 'audio',
                  data: part.inlineData.data,
                });
              }
            }
            if (content?.interrupted) {
              sendJson({ type: 'interrupted' });
            }
            if (content?.turnComplete) {
              sendJson({ type: 'turnComplete' });
            }
          },
          onerror: (err: unknown) => {
            const msg = err instanceof Error ? err.message : 'Canlı çeviri bağlantısında hata oluştu.';
            sendJson({ type: 'error', message: msg });
          },
          onclose: () => {
            if (!closed && clientWs.readyState === WebSocket.OPEN) {
              sendJson({ type: 'closed' });
              clientWs.close();
            }
          },
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gemini Live API oturumu başlatılamadı.';
      sendJson({ type: 'error', message: msg });
      clientWs.close(1011, 'Session init failed');
      return;
    }

    clientWs.on('message', (raw) => {
      if (closed || !session) return;
      try {
        const parsed = JSON.parse(raw.toString()) as { audio?: unknown; type?: string; data?: unknown };
        const base64Audio =
          typeof parsed.audio === 'string'
            ? parsed.audio
            : typeof parsed.data === 'string'
              ? parsed.data
              : null;

        if (base64Audio && base64Audio.length > 0 && base64Audio.length < 2_000_000) {
          session.sendRealtimeInput({
            audio: {
              data: base64Audio,
              mimeType: 'audio/pcm;rate=16000',
            },
          });
        }
      } catch {
        // Ignore malformed client audio packets
      }
    });

    clientWs.on('close', () => {
      closed = true;
      try {
        session?.close();
      } catch {
        // Ignore close errors
      }
    });

    clientWs.on('error', () => {
      closed = true;
      try {
        session?.close();
      } catch {
        // Ignore close errors
      }
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`KlipSöz Studio listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
