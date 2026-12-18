import React, { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, PlusCircle, Volume2, AlertCircle } from 'lucide-react';
import type { LiveTranscriptItem } from '../types/studio';
import { base64ToInt16Float32, float32ToInt16Base64, resampleFloat32 } from '../utils/pcmAudio';

interface LiveTranslationPanelProps {
  onAddTranscriptToSubtitles: (text: string) => void;
}

const TARGET_LANGUAGES = [
  { code: 'tr', label: 'Türkçe (tr)' },
  { code: 'az', label: 'Azerbaycanca (az)' },
  { code: 'en', label: 'İngilizce (en)' },
  { code: 'ru', label: 'Rusça (ru)' },
  { code: 'de', label: 'Almanca (de)' },
  { code: 'es', label: 'İspanyolca (es)' },
  { code: 'fr', label: 'Fransızca (fr)' },
  { code: 'ar', label: 'Arapça (ar)' },
];

const VOICE_OPTIONS = [
  { id: 'auto', label: 'Otomatik (Konuşmacı Sesi)' },
  { id: 'Kore', label: 'Kore' },
  { id: 'Puck', label: 'Puck' },
  { id: 'Zephyr', label: 'Zephyr' },
  { id: 'Charon', label: 'Charon' },
  { id: 'Fenrir', label: 'Fenrir' },
];

export const LiveTranslationPanel: React.FC<LiveTranslationPanelProps> = ({
  onAddTranscriptToSubtitles,
}) => {
  const [targetLang, setTargetLang] = useState('tr');
  const [voice, setVoice] = useState('auto');
  const [status, setStatus] = useState<'idle' | 'connecting' | 'connected' | 'error'>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [transcripts, setTranscripts] = useState<LiveTranscriptItem[]>([]);
  const [serverConfigured, setServerConfigured] = useState<boolean | null>(null);
  const [isStaticHost, setIsStaticHost] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const inputAudioCtxRef = useRef<AudioContext | null>(null);
  const outputAudioCtxRef = useRef<AudioContext | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const scheduledSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());

  useEffect(() => {
    if (window.location.hostname.endsWith('.github.io')) {
      setIsStaticHost(true);
      setServerConfigured(false);
      return;
    }

    fetch('./api/health')
      .then(async (res) => {
        const ct = res.headers.get('content-type') || '';
        if (!res.ok || !ct.includes('application/json')) {
          setIsStaticHost(true);
          setServerConfigured(false);
          return;
        }
        const data = (await res.json()) as { liveTranslateConfigured?: boolean };
        setIsStaticHost(false);
        setServerConfigured(Boolean(data.liveTranslateConfigured));
      })
      .catch(() => {
        setIsStaticHost(true);
        setServerConfigured(false);
      });

    return () => {
      stopSession();
    };
  }, []);

  const clearPlaybackQueue = () => {
    for (const src of scheduledSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // ignore
      }
    }
    scheduledSourcesRef.current.clear();
    if (outputAudioCtxRef.current) {
      nextStartTimeRef.current = outputAudioCtxRef.current.currentTime;
    } else {
      nextStartTimeRef.current = 0;
    }
  };

  const play24kPcmChunk = (base64Pcm: string) => {
    const outCtx = outputAudioCtxRef.current;
    if (!outCtx) return;

    const float32 = base64ToInt16Float32(base64Pcm);
    if (float32.length === 0) return;

    const buffer = outCtx.createBuffer(1, float32.length, 24000);
    buffer.getChannelData(0).set(float32);

    const source = outCtx.createBufferSource();
    source.buffer = buffer;
    source.connect(outCtx.destination);

    const now = outCtx.currentTime;
    if (nextStartTimeRef.current < now) {
      nextStartTimeRef.current = now + 0.02;
    }

    source.start(nextStartTimeRef.current);
    nextStartTimeRef.current += buffer.duration;

    scheduledSourcesRef.current.add(source);
    source.onended = () => {
      scheduledSourcesRef.current.delete(source);
    };
  };

  const appendTranscript = (direction: 'input' | 'output', text: string) => {
    const clean = text.trim();
    if (!clean) return;
    setTranscripts((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.direction === direction && Date.now() - last.timestamp < 3500) {
        return [
          ...prev.slice(0, -1),
          {
            ...last,
            text: `${last.text} ${clean}`.replace(/\s+/g, ' ').trim(),
            timestamp: Date.now(),
          },
        ];
      }
      return [
        ...prev,
        {
          id: `tr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          direction,
          text: clean,
          timestamp: Date.now(),
        },
      ];
    });
  };

  const stopSession = () => {
    clearPlaybackQueue();

    if (processorRef.current) {
      processorRef.current.disconnect();
      processorRef.current.onaudioprocess = null;
      processorRef.current = null;
    }
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        track.stop();
      }
      mediaStreamRef.current = null;
    }
    if (inputAudioCtxRef.current) {
      inputAudioCtxRef.current.close().catch(() => {});
      inputAudioCtxRef.current = null;
    }
    if (outputAudioCtxRef.current) {
      outputAudioCtxRef.current.close().catch(() => {});
      outputAudioCtxRef.current = null;
    }
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }

    setStatus((prev) => (prev === 'error' ? 'error' : 'idle'));
  };

  const startSession = async () => {
    setErrorMessage(null);
    setStatus('connecting');

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setStatus('error');
      setErrorMessage('Tarayıcınız mikrofon erişimini (getUserMedia) desteklemiyor.');
      return;
    }

    let micStream: MediaStream;
    try {
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
        },
      });
    } catch {
      setStatus('error');
      setErrorMessage('Mikrofon izni alınamadı. Tarayıcı izinlerini kontrol edip tekrar deneyin.');
      return;
    }

    mediaStreamRef.current = micStream;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

    const inputCtx = new AudioCtx({ sampleRate: 16000 });
    const outputCtx = new AudioCtx({ sampleRate: 24000 });
    if (inputCtx.state === 'suspended') await inputCtx.resume();
    if (outputCtx.state === 'suspended') await outputCtx.resume();

    inputAudioCtxRef.current = inputCtx;
    outputAudioCtxRef.current = outputCtx;
    nextStartTimeRef.current = outputCtx.currentTime;

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/api/live-translate?targetLang=${encodeURIComponent(
      targetLang
    )}&voice=${encodeURIComponent(voice)}`;

    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => {
      const source = inputCtx.createMediaStreamSource(micStream);
      const processor = inputCtx.createScriptProcessor(4096, 1, 1);
      processorRef.current = processor;

      processor.onaudioprocess = (event) => {
        if (ws.readyState !== WebSocket.OPEN) return;
        const channelData = event.inputBuffer.getChannelData(0);
        const pcm16k =
          inputCtx.sampleRate !== 16000
            ? resampleFloat32(channelData, inputCtx.sampleRate, 16000)
            : channelData;
        const base64Audio = float32ToInt16Base64(pcm16k);
        ws.send(JSON.stringify({ audio: base64Audio }));
      };

      // Route through zero-gain node so ScriptProcessor fires without mic echo
      const silentGain = inputCtx.createGain();
      silentGain.gain.value = 0;
      source.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(inputCtx.destination);
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data) as {
          type?: string;
          text?: string;
          data?: string;
          message?: string;
        };

        if (msg.type === 'ready') {
          setStatus('connected');
        } else if (msg.type === 'inputTranscript' && msg.text) {
          appendTranscript('input', msg.text);
        } else if (msg.type === 'outputTranscript' && msg.text) {
          appendTranscript('output', msg.text);
        } else if (msg.type === 'audio' && msg.data) {
          play24kPcmChunk(msg.data);
        } else if (msg.type === 'interrupted') {
          clearPlaybackQueue();
        } else if (msg.type === 'error') {
          setErrorMessage(msg.message || 'Canlı çeviri oturumunda hata oluştu.');
          setStatus('error');
          stopSession();
        }
      } catch {
        // Ignore non-JSON messages
      }
    };

    ws.onerror = () => {
      setErrorMessage('Canlı çeviri sunucu bağlantısı kurulamadı.');
      setStatus('error');
      stopSession();
    };

    ws.onclose = () => {
      setStatus((prev) => (prev === 'error' ? 'error' : 'idle'));
    };
  };

  const isRunning = status === 'connecting' || status === 'connected';

  return (
    <div className="max-w-4xl mx-auto w-full px-4 py-8 space-y-6">
      <div className="border border-[#222733] bg-[#12151C] rounded-xl p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#1E2330] pb-5">
          <div className="space-y-1">
            <h1 className="font-display text-xl font-bold text-slate-100">
              Canlı Sesli Çeviri Stüdyosu
            </h1>
            <p className="text-sm text-slate-400">
              Mikrofon konuşmanızı gerçek zamanlı olarak seçtiğiniz dile sesten sese çevirin ve çevirileri tek tıkla altyazı zaman çizelgenize ekleyin.
            </p>
          </div>

          <div className="shrink-0">
            {isRunning ? (
              <button
                type="button"
                onClick={stopSession}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg bg-rose-500 text-white hover:bg-rose-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <MicOff className="w-4 h-4" aria-hidden="true" />
                <span>Çeviriyi Durdur</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={startSession}
                disabled={isStaticHost}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg bg-amber-400 text-slate-950 hover:bg-amber-300 disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Mic className="w-4 h-4" aria-hidden="true" />
                <span>Canlı Çeviriyi Başlat</span>
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="block space-y-1.5">
            <span className="block text-xs font-medium text-slate-400">Hedef Çeviri Dili</span>
            <select
              value={targetLang}
              disabled={isRunning}
              onChange={(e) => setTargetLang(e.target.value)}
              className="w-full bg-[#0B0D11] border border-[#252B38] rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-amber-400 disabled:opacity-50"
            >
              {TARGET_LANGUAGES.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.label}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1.5">
            <span className="block text-xs font-medium text-slate-400">Çeviri Sesi</span>
            <select
              value={voice}
              disabled={isRunning}
              onChange={(e) => setVoice(e.target.value)}
              className="w-full bg-[#0B0D11] border border-[#252B38] rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-amber-400 disabled:opacity-50"
            >
              {VOICE_OPTIONS.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        {serverConfigured === false && (
          <div
            role="status"
            className="flex items-start gap-2.5 p-3.5 rounded-lg bg-amber-400/10 border border-amber-400/30 text-amber-200 text-xs"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" aria-hidden="true" />
            <span>
              {isStaticHost
                ? 'Canlı Sesli Çeviri sunucu WebSocket köprüsü gerektirir (GitHub Pages gibi statik barındırmada devre dışıdır). Altyazı Stüdyosu, tarayıcı içi Whisper konuşma çözümleme, SRT düzenleme ve videoya gömülü dışa aktarma ise %100 tarayıcınızda ücretsiz çalışır.'
                : 'Canlı çeviri servisi için sunucu API anahtarı henüz tanımlanmamış. Video altyazı stüdyosu tarayıcınızda tamamen bağımsız çalışmaya devam eder.'}
            </span>
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="flex items-start gap-2.5 p-3.5 rounded-lg bg-rose-500/10 border border-rose-500/40 text-rose-200 text-xs"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
        )}

        <div className="border border-[#212632] bg-[#0B0D11] rounded-lg p-4 space-y-3 min-h-[260px] max-h-[380px] overflow-y-auto">
          <div className="flex items-center justify-between text-xs text-slate-400 border-b border-[#1A1F2A] pb-2">
            <span className="inline-flex items-center gap-2 font-medium">
              <Volume2 className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
              <span>Canlı Konuşma & Çeviri Akışı</span>
            </span>
            <span className="font-mono tabular-nums text-slate-400">
              {status === 'connected'
                ? 'Bağlı · 16kHz Giriş / 24kHz Çıkış'
                : status === 'connecting'
                  ? 'Bağlanıyor...'
                  : 'Beklemede'}
            </span>
          </div>

          {transcripts.length === 0 ? (
            <div className="py-12 text-center space-y-1.5">
              <p className="text-sm text-slate-300">Canlı transkript burada görünecek</p>
              <p className="text-xs text-slate-500">
                "Canlı Çeviriyi Başlat" düğmesine basıp konuştuğunuzda kaynak metin ve sesli çeviri anlık olarak akacaktır.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {transcripts.map((item) => (
                <div
                  key={item.id}
                  className={`flex items-start justify-between gap-3 p-3 rounded-lg border ${
                    item.direction === 'output'
                      ? 'bg-[#131924] border-amber-400/25'
                      : 'bg-[#11141C] border-[#1F2430]'
                  }`}
                >
                  <div className="space-y-1 min-w-0">
                    <div className="text-[11px] font-medium text-slate-400">
                      {item.direction === 'input' ? 'Kaynak Konuşma' : `Çeviri (${targetLang.toUpperCase()})`}
                    </div>
                    <p className="text-sm text-slate-100 leading-relaxed">{item.text}</p>
                  </div>

                  {item.direction === 'output' && (
                    <button
                      type="button"
                      onClick={() => onAddTranscriptToSubtitles(item.text)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded bg-[#1D2432] text-amber-300 hover:bg-[#273042] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <PlusCircle className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Altyazıya Ekle</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
