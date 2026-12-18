import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Film,
  FileUp,
  Pause,
  Play,
  Sparkles,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { LiveTranslationPanel } from './components/LiveTranslationPanel';
import { StyleControlsPanel } from './components/StyleControlsPanel';
import { SubtitleEditorPanel } from './components/SubtitleEditorPanel';
import { TopBar, type StudioTab } from './components/TopBar';
import type {
  CaptionBlock,
  SubtitleStyleConfig,
  TranscriptionProgress,
  WhisperLanguageCode,
  WhisperModelId,
} from './types/studio';
import { renderSubtitleOverlay } from './utils/canvasRenderer';
import { DEMO_DURATION_SECONDS, getDemoCaptions, renderDemoVideoFrame } from './utils/demoClip';
import {
  distributeWordTimings,
  exportToSrt,
  formatDisplayTime,
  parseSrt,
  regroupCaptionBlocks,
  updateBlockWordsFromText,
} from './utils/subtitles';
import { exportBurnedVideo } from './utils/videoExporter';
import { transcribeMediaWithWhisper } from './utils/whisperClient';

const DEFAULT_STYLE: SubtitleStyleConfig = {
  highlightColor: '#FACC15',
  baseColor: '#FFFFFF',
  showBox: false,
  fontSize: 48,
  uppercase: true,
  yPosition: 76,
  wordsPerGroup: 3,
  popScale: 1.2,
  strokeWidth: 8,
};

export default function App() {
  const [activeTab, setActiveTab] = useState<StudioTab>('studio');
  const [sourceMode, setSourceMode] = useState<'empty' | 'demo' | 'video'>('empty');
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [videoName, setVideoName] = useState<string>('');
  const [canvasDims, setCanvasDims] = useState<{ width: number; height: number }>({
    width: 1280,
    height: 720,
  });

  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  const [blocks, setBlocks] = useState<CaptionBlock[]>([]);
  const [style, setStyle] = useState<SubtitleStyleConfig>(DEFAULT_STYLE);

  const [whisperModel, setWhisperModel] = useState<WhisperModelId>('Xenova/whisper-tiny');
  const [whisperLanguage, setWhisperLanguage] = useState<WhisperLanguageCode>('az');
  const [transcription, setTranscription] = useState<TranscriptionProgress>({
    stage: 'idle',
    percent: 0,
    message: '',
  });

  const [exportState, setExportState] = useState<{
    status: 'idle' | 'exporting' | 'done' | 'error';
    percent: number;
    message: string;
  }>({ status: 'idle', percent: 0, message: '' });

  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerNotice, setBannerNotice] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const srtInputRef = useRef<HTMLInputElement | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);

  const demoPlayingRef = useRef(false);
  const demoTimeRef = useRef(0);
  const lastFrameTsRef = useRef<number | null>(null);

  // Refs for latest state inside animation loop
  const blocksRef = useRef(blocks);
  const styleRef = useRef(style);
  const sourceModeRef = useRef(sourceMode);
  blocksRef.current = blocks;
  styleRef.current = style;
  sourceModeRef.current = sourceMode;

  const drawFrameAt = useCallback((timeSec: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const { width, height } = canvas;
    const mode = sourceModeRef.current;

    if (mode === 'video' && videoRef.current && videoRef.current.readyState >= 2) {
      ctx.drawImage(videoRef.current, 0, 0, width, height);
    } else if (mode === 'demo') {
      renderDemoVideoFrame(ctx, width, height, timeSec);
    } else {
      ctx.fillStyle = '#090C12';
      ctx.fillRect(0, 0, width, height);
    }

    renderSubtitleOverlay(ctx, width, height, blocksRef.current, timeSec, styleRef.current);
  }, []);

  // Redraw immediately whenever captions, style, or seek time change
  useEffect(() => {
    if (sourceMode !== 'empty') {
      drawFrameAt(currentTime);
    }
  }, [blocks, style, currentTime, sourceMode, canvasDims, drawFrameAt]);

  // Support ?autostart=1 for instant studio preview
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      loadDemoClip();
    }
    return () => {
      if (videoUrl) URL.revokeObjectURL(videoUrl);
    };
  }, []);

  // Animation loop for playback (real video or demo clock)
  useEffect(() => {
    if (!isPlaying || sourceMode === 'empty') {
      lastFrameTsRef.current = null;
      return;
    }

    let rafId = 0;

    const tick = (ts: number) => {
      if (sourceModeRef.current === 'demo') {
        if (lastFrameTsRef.current === null) {
          lastFrameTsRef.current = ts;
        }
        const delta = Math.min(0.1, (ts - lastFrameTsRef.current) / 1000);
        lastFrameTsRef.current = ts;

        let next = demoTimeRef.current + delta;
        if (next >= DEMO_DURATION_SECONDS) {
          next = 0;
          demoPlayingRef.current = false;
          setIsPlaying(false);
        }
        demoTimeRef.current = next;
        setCurrentTime(next);
        drawFrameAt(next);
      } else if (sourceModeRef.current === 'video' && videoRef.current) {
        const vid = videoRef.current;
        setCurrentTime(vid.currentTime);
        drawFrameAt(vid.currentTime);
        if (vid.ended) {
          setIsPlaying(false);
        }
      }

      if (demoPlayingRef.current || (sourceModeRef.current === 'video' && videoRef.current && !videoRef.current.paused)) {
        rafId = requestAnimationFrame(tick);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, sourceMode, drawFrameAt]);

  const loadDemoClip = useCallback(() => {
    setBannerError(null);
    setBannerNotice('Örnek Azerbaycanca klip yüklendi. Altyazıları düzenleyebilir, stilleri değiştirebilir veya videoya gömebilirsiniz.');
    if (videoUrl) {
      URL.revokeObjectURL(videoUrl);
      setVideoUrl(null);
    }
    setVideoFile(null);
    setVideoName('ornek-baki-klip.mp4');
    setCanvasDims({ width: 1280, height: 720 });
    setSourceMode('demo');
    setDuration(DEMO_DURATION_SECONDS);
    setCurrentTime(0.4);
    demoTimeRef.current = 0.4;
    demoPlayingRef.current = false;
    setIsPlaying(false);
    setBlocks(getDemoCaptions(styleRef.current.wordsPerGroup));
    setTranscription({
      stage: 'done',
      percent: 100,
      message: 'Örnek klip için 6 altyazı bloğu hazır.',
    });
  }, [videoUrl]);

  const handleVideoFile = useCallback(
    (file: File) => {
      setBannerError(null);
      setBannerNotice(null);

      if (!file.type.startsWith('video/') && !file.type.startsWith('audio/')) {
        setBannerError('Lütfen geçerli bir video veya ses dosyası (MP4, WebM, MOV, MP3, WAV) seçin.');
        return;
      }

      if (videoUrl) {
        URL.revokeObjectURL(videoUrl);
      }

      const nextUrl = URL.createObjectURL(file);
      setVideoFile(file);
      setVideoUrl(nextUrl);
      setVideoName(file.name);
      setSourceMode('video');
      setIsPlaying(false);
      demoPlayingRef.current = false;
      setCurrentTime(0);
      setTranscription({ stage: 'idle', percent: 0, message: '' });
    },
    [videoUrl]
  );

  const handleVideoLoadedMetadata = () => {
    const vid = videoRef.current;
    if (!vid) return;

    const vw = vid.videoWidth || 1280;
    const vh = vid.videoHeight || 720;
    // Cap export/preview canvas resolution sensibly while keeping aspect ratio
    const maxDim = 1280;
    const scale = Math.min(1, maxDim / Math.max(vw, vh));
    const targetW = Math.max(320, Math.round((vw * scale) / 2) * 2);
    const targetH = Math.max(240, Math.round((vh * scale) / 2) * 2);

    setCanvasDims({ width: targetW, height: targetH });
    setDuration(Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : 10);
    setCurrentTime(0);
    vid.currentTime = 0;
    setTimeout(() => drawFrameAt(0), 60);
  };

  const togglePlayback = async () => {
    if (sourceMode === 'empty') return;

    if (sourceMode === 'demo') {
      if (isPlaying) {
        demoPlayingRef.current = false;
        setIsPlaying(false);
      } else {
        if (demoTimeRef.current >= DEMO_DURATION_SECONDS - 0.1) {
          demoTimeRef.current = 0;
          setCurrentTime(0);
        }
        demoPlayingRef.current = true;
        setIsPlaying(true);
      }
      return;
    }

    const vid = videoRef.current;
    if (!vid) return;
    if (vid.paused) {
      if (vid.ended) vid.currentTime = 0;
      try {
        await vid.play();
        setIsPlaying(true);
      } catch {
        setBannerError('Video oynatılamadı. Tarayıcı otomatik oynatmayı engellemiş olabilir.');
      }
    } else {
      vid.pause();
      setIsPlaying(false);
    }
  };

  const handleSeek = (nextTime: number) => {
    const clamped = Math.max(0, Math.min(duration || 0, nextTime));
    setCurrentTime(clamped);
    if (sourceMode === 'demo') {
      demoTimeRef.current = clamped;
    } else if (sourceMode === 'video' && videoRef.current) {
      videoRef.current.currentTime = clamped;
    }
    drawFrameAt(clamped);
  };

  const handleToggleMute = () => {
    const next = !isMuted;
    setIsMuted(next);
    if (videoRef.current) {
      videoRef.current.muted = next;
    }
  };

  const handleRunWhisper = async () => {
    setBannerError(null);
    setBannerNotice(null);

    if (sourceMode === 'demo') {
      setBlocks(getDemoCaptions(style.wordsPerGroup));
      setTranscription({
        stage: 'done',
        percent: 100,
        message: 'Örnek klip için Azerbaycanca kelime zaman damgaları yenilendi.',
      });
      return;
    }

    if (!videoFile) {
      setBannerError('Otomatik altyazı oluşturmak için önce bir video yükleyin.');
      return;
    }

    try {
      const result = await transcribeMediaWithWhisper({
        file: videoFile,
        modelId: whisperModel,
        language: whisperLanguage,
        wordsPerGroup: style.wordsPerGroup,
        onProgress: (info) => setTranscription(info),
      });
      setBlocks(result.blocks);
      setBannerNotice(
        `${result.blocks.length} altyazı bloğu (${result.backend.toUpperCase()}) ile oluşturuldu.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Whisper çözümleme hatası.';
      setTranscription({ stage: 'error', percent: 0, message: msg });
      setBannerError(msg);
    }
  };

  const handleRegroupWords = (wordsPerGroup: 2 | 3 | 4) => {
    setStyle((prev) => ({ ...prev, wordsPerGroup }));
    if (blocks.length > 0) {
      setBlocks((prev) => regroupCaptionBlocks(prev, wordsPerGroup));
    }
  };

  const handleUpdateBlockText = (blockId: string, newText: string) => {
    setBlocks((prev) =>
      prev.map((block) => (block.id === blockId ? updateBlockWordsFromText(block, newText) : block))
    );
  };

  const handleDeleteBlock = (blockId: string) => {
    setBlocks((prev) => prev.filter((b) => b.id !== blockId));
  };

  const handleAddBlock = () => {
    const start = Number(currentTime.toFixed(2));
    const end = Number(Math.min(duration || start + 2.5, start + 2.5).toFixed(2));
    const id = `manual-${Date.now()}`;
    const defaultText = 'Yeni altyazı';
    const newBlock: CaptionBlock = {
      id,
      start,
      end: Math.max(start + 0.5, end),
      text: defaultText,
      words: distributeWordTimings(defaultText, start, Math.max(start + 0.5, end), id),
    };
    setBlocks((prev) => [...prev, newBlock].sort((a, b) => a.start - b.start));
  };

  const handleExportSrt = () => {
    if (blocks.length === 0) return;
    const srtText = exportToSrt(blocks);
    const blob = new Blob([srtText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const baseName = videoName ? videoName.replace(/\.[^.]+$/, '') : 'altyazi';
    a.href = url;
    a.download = `${baseName}.srt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleSrtFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const content = await file.text();
      const parsed = parseSrt(content, style.wordsPerGroup);
      if (parsed.length === 0) {
        setBannerError('SRT dosyasında geçerli bir altyazı zaman damgası bulunamadı.');
        return;
      }
      setBlocks(parsed);
      setActiveTab('studio');
      setBannerError(null);
      setBannerNotice(`${parsed.length} altyazı bloğu "${file.name}" dosyasından içe aktarıldı.`);
    } catch {
      setBannerError('SRT dosyası okunamadı.');
    }
  };

  const handleBurnInExport = async () => {
    if (sourceMode === 'empty') return;
    setBannerError(null);
    setBannerNotice(null);

    if (isPlaying) {
      await togglePlayback();
    }

    const controller = new AbortController();
    exportAbortRef.current = controller;
    setExportState({
      status: 'exporting',
      percent: 1,
      message: 'Altyazılar videoya gömülüyor...',
    });

    try {
      const result = await exportBurnedVideo({
        mode: sourceMode,
        videoElement: videoRef.current,
        width: canvasDims.width,
        height: canvasDims.height,
        duration: duration || DEMO_DURATION_SECONDS,
        blocks,
        style,
        onProgress: (percent) => {
          setExportState({
            status: 'exporting',
            percent,
            message: `Video işleniyor: %${percent}`,
          });
        },
        signal: controller.signal,
      });

      const downloadUrl = URL.createObjectURL(result.blob);
      const a = document.createElement('a');
      const baseName = videoName ? videoName.replace(/\.[^.]+$/, '') : 'klipsoz-video';
      a.href = downloadUrl;
      a.download = `${baseName}-altyazili.${result.extension}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(downloadUrl), 5000);

      setExportState({
        status: 'done',
        percent: 100,
        message: `Dışa aktarma tamamlandı (${result.extension.toUpperCase()}).`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Video dışa aktarılamadı.';
      setExportState({ status: 'error', percent: 0, message: msg });
      setBannerError(msg);
    } finally {
      exportAbortRef.current = null;
    }
  };

  const handleAddLiveTranscript = (text: string) => {
    const start = Number((blocks[blocks.length - 1]?.end ?? currentTime).toFixed(2));
    const end = Number((start + 2.8).toFixed(2));
    const id = `live-${Date.now()}`;
    const newBlock: CaptionBlock = {
      id,
      start,
      end,
      text,
      words: distributeWordTimings(text, start, end, id),
    };
    setBlocks((prev) => [...prev, newBlock]);
    setBannerNotice('Canlı çeviri metni altyazı listesine eklendi.');
  };

  return (
    <div
      className="min-h-screen lg:h-screen lg:overflow-hidden bg-[#0B0D11] text-slate-100 flex flex-col"
      data-state={sourceMode}
    >
      <TopBar
        activeTab={activeTab}
        onTabChange={setActiveTab}
        onTriggerVideoUpload={() => videoInputRef.current?.click()}
        onTriggerSrtImport={() => srtInputRef.current?.click()}
      />

      <input
        ref={videoInputRef}
        type="file"
        accept="video/*,audio/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) {
            setActiveTab('studio');
            handleVideoFile(file);
          }
        }}
      />

      <input
        ref={srtInputRef}
        type="file"
        accept=".srt,text/plain"
        className="hidden"
        onChange={handleSrtFileSelected}
      />

      {videoUrl && (
        <video
          ref={videoRef}
          src={videoUrl}
          playsInline
          crossOrigin="anonymous"
          muted={isMuted}
          onLoadedMetadata={handleVideoLoadedMetadata}
          onError={() =>
            setBannerError(
              'Bu video formatı tarayıcı tarafından çözümlenemedi. MP4 (H.264) veya WebM formatında bir video deneyin.'
            )
          }
          className="hidden"
        />
      )}

      {(bannerError || bannerNotice) && (
        <div className="px-4 lg:px-6 pt-3">
          {bannerError && (
            <div
              role="alert"
              className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg bg-rose-500/10 border border-rose-500/40 text-rose-200 text-xs"
            >
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" aria-hidden="true" />
                <span>{bannerError}</span>
              </div>
              <button
                type="button"
                onClick={() => setBannerError(null)}
                aria-label="Uyarıyı kapat"
                className="p-1 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          )}

          {bannerNotice && !bannerError && (
            <div
              role="status"
              className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-200 text-xs"
            >
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
                <span>{bannerNotice}</span>
              </div>
              <button
                type="button"
                onClick={() => setBannerNotice(null)}
                aria-label="Bildirimi kapat"
                className="p-1 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      )}

      {activeTab === 'live-translate' ? (
        <main className="flex-1 overflow-y-auto">
          <LiveTranslationPanel onAddTranscriptToSubtitles={handleAddLiveTranscript} />
        </main>
      ) : (
        <main className="flex-1 flex flex-col lg:flex-row min-h-0">
          {/* Left / Center Stage */}
          <div className="flex-1 flex flex-col min-w-0 min-h-0">
            {/* Whisper AI Toolbar */}
            <section
              aria-label="Yapay Zeka Konuşma Çözümleme Araçları"
              className="border-b border-[#222733] bg-[#10131A] px-4 py-3 flex flex-wrap items-center justify-between gap-3"
            >
              <div className="flex flex-wrap items-center gap-2.5">
                <label className="flex items-center gap-2 text-xs">
                  <span className="text-slate-400 whitespace-nowrap">Dil</span>
                  <select
                    value={whisperLanguage}
                    onChange={(e) => setWhisperLanguage(e.target.value as WhisperLanguageCode)}
                    aria-label="Konuşma Dili"
                    className="bg-[#0B0D11] border border-[#252B38] rounded-md px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-amber-400"
                  >
                    <option value="az">Azerbaycanca (az)</option>
                    <option value="tr">Türkçe (tr)</option>
                    <option value="en">İngilizce (en)</option>
                    <option value="ru">Rusça (ru)</option>
                    <option value="auto">Otomatik Algıla</option>
                  </select>
                </label>

                <label className="flex items-center gap-2 text-xs">
                  <span className="text-slate-400 whitespace-nowrap">Model</span>
                  <select
                    value={whisperModel}
                    onChange={(e) => setWhisperModel(e.target.value as WhisperModelId)}
                    aria-label="Whisper Modeli"
                    className="bg-[#0B0D11] border border-[#252B38] rounded-md px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-amber-400"
                  >
                    <option value="Xenova/whisper-tiny">whisper-tiny (Hızlı)</option>
                    <option value="Xenova/whisper-base">whisper-base (Dengeli)</option>
                    <option value="Xenova/whisper-small">whisper-small (Yüksek Kalite)</option>
                  </select>
                </label>

                <button
                  type="button"
                  onClick={handleRunWhisper}
                  disabled={
                    sourceMode === 'empty' ||
                    transcription.stage === 'extracting' ||
                    transcription.stage === 'loading_model' ||
                    transcription.stage === 'transcribing'
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md bg-amber-400 text-slate-950 hover:bg-amber-300 disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Otomatik Altyazı Oluştur</span>
                </button>
              </div>

              <div className="flex items-center gap-2">
                {exportState.status === 'exporting' ? (
                  <button
                    type="button"
                    onClick={() => exportAbortRef.current?.abort()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md bg-rose-500 text-white hover:bg-rose-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                    <span className="font-mono tabular-nums">
                      İptal (%{exportState.percent})
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleBurnInExport}
                    disabled={sourceMode === 'empty'}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md border border-[#2C3344] bg-[#171C26] text-slate-100 hover:bg-[#202736] disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Altyazılı Videoyu İndir</span>
                  </button>
                )}
              </div>
            </section>

            {/* Active Progress Bars (Whisper or Export) */}
            {(transcription.stage === 'extracting' ||
              transcription.stage === 'loading_model' ||
              transcription.stage === 'transcribing') && (
              <div className="px-4 py-2.5 bg-[#0F131C] border-b border-[#222733] space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-300">{transcription.message}</span>
                  <span className="font-mono tabular-nums text-amber-300">
                    %{transcription.percent}
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-[#1E2432] overflow-hidden">
                  <div
                    className="h-full bg-amber-400 transition-all duration-200"
                    style={{ width: `${transcription.percent}%` }}
                  />
                </div>
              </div>
            )}

            {exportState.status === 'exporting' && (
              <div className="px-4 py-2.5 bg-[#0F131C] border-b border-[#222733] space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-300">{exportState.message}</span>
                  <span className="font-mono tabular-nums text-emerald-300">
                    %{exportState.percent}
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-[#1E2432] overflow-hidden">
                  <div
                    className="h-full bg-emerald-400 transition-all duration-150"
                    style={{ width: `${exportState.percent}%` }}
                  />
                </div>
              </div>
            )}

            {/* Video Canvas Preview Area */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDraggingFile(true);
              }}
              onDragLeave={() => setIsDraggingFile(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDraggingFile(false);
                const file = e.dataTransfer.files?.[0];
                if (file) handleVideoFile(file);
              }}
              className={`flex-1 bg-[#080A0E] flex flex-col items-center justify-center p-3 lg:p-4 min-h-[280px] lg:min-h-0 relative transition-colors ${
                isDraggingFile ? 'ring-2 ring-inset ring-amber-400 bg-amber-400/5' : ''
              }`}
            >
              {sourceMode === 'empty' ? (
                <div className="max-w-lg w-full border border-dashed border-[#2C3344] bg-[#10141D] rounded-xl p-8 text-center space-y-5">
                  <div className="w-12 h-12 rounded-xl bg-[#181E2B] border border-[#283042] flex items-center justify-center mx-auto">
                    <Film className="w-6 h-6 text-amber-400" aria-hidden="true" />
                  </div>

                  <div className="space-y-2">
                    <h1 className="font-display text-2xl font-bold text-slate-100 text-balance">
                      Videonuzu Sürükleyip Bırakın
                    </h1>
                    <p className="text-sm text-slate-400 leading-relaxed">
                      MP4, WebM veya MOV videonuzu tamamen tarayıcınız içinde Azerbaycanca, Türkçe veya İngilizce dinamik kelime vurgulu altyazılarla hazırlayın.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => videoInputRef.current?.click()}
                      className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-amber-400 text-slate-950 hover:bg-amber-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Upload className="w-4 h-4" aria-hidden="true" />
                      <span>Bilgisayardan Video Seç</span>
                    </button>

                    <button
                      type="button"
                      onClick={loadDemoClip}
                      className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg border border-[#2C3344] bg-[#161B26] text-slate-200 hover:bg-[#1F2636] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Play className="w-4 h-4 text-amber-400" aria-hidden="true" />
                      <span>Örnek Klip ile Dene</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => srtInputRef.current?.click()}
                      className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg border border-[#252B38] bg-[#121620] text-slate-300 hover:text-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <FileUp className="w-4 h-4" aria-hidden="true" />
                      <span>SRT Yükle</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="w-full max-w-4xl flex flex-col items-center gap-3">
                  <div className="w-full flex items-center justify-between text-xs text-slate-400 px-1">
                    <span className="truncate max-w-[260px] sm:max-w-md font-medium text-slate-300">
                      {videoName}
                    </span>
                    <span className="font-mono tabular-nums whitespace-nowrap">
                      {canvasDims.width}×{canvasDims.height}
                    </span>
                  </div>

                  <div className="w-full flex items-center justify-center bg-black rounded-lg border border-[#222733] overflow-hidden shadow-2xl">
                    <canvas
                      ref={canvasRef}
                      data-testid="subtitle-canvas"
                      width={canvasDims.width}
                      height={canvasDims.height}
                      onClick={togglePlayback}
                      className="max-h-[42vh] lg:max-h-[45vh] w-auto max-w-full h-auto cursor-pointer block"
                    />
                  </div>

                  {/* Playback Transport Bar */}
                  <div className="w-full bg-[#12151C] border border-[#222733] rounded-lg px-3.5 py-2.5 flex items-center gap-3">
                    <button
                      type="button"
                      onClick={togglePlayback}
                      aria-label={isPlaying ? 'Videoyu duraklat' : 'Videoyu oynat'}
                      className="w-8 h-8 rounded-md bg-amber-400 text-slate-950 hover:bg-amber-300 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                    >
                      {isPlaying ? (
                        <Pause className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Play className="w-4 h-4 ml-0.5" aria-hidden="true" />
                      )}
                    </button>

                    <span className="font-mono tabular-nums text-xs text-slate-200 whitespace-nowrap shrink-0">
                      {formatDisplayTime(currentTime)} / {formatDisplayTime(duration)}
                    </span>

                    <input
                      type="range"
                      min={0}
                      max={Math.max(0.1, duration)}
                      step={0.05}
                      value={currentTime}
                      onChange={(e) => handleSeek(Number(e.target.value))}
                      aria-label="Video zaman çubuğu"
                      className="studio-range flex-1"
                    />

                    {sourceMode === 'video' && (
                      <button
                        type="button"
                        onClick={handleToggleMute}
                        aria-label={isMuted ? 'Sesi aç' : 'Sesi kapat'}
                        className="p-1.5 rounded-md text-slate-300 hover:text-white hover:bg-[#1E2432] transition-colors shrink-0 cursor-pointer"
                      >
                        {isMuted ? (
                          <VolumeX className="w-4 h-4" aria-hidden="true" />
                        ) : (
                          <Volume2 className="w-4 h-4" aria-hidden="true" />
                        )}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            <StyleControlsPanel
              style={style}
              onChange={setStyle}
              onRegroupWords={handleRegroupWords}
            />
          </div>

          <SubtitleEditorPanel
            blocks={blocks}
            currentTime={currentTime}
            onSeek={handleSeek}
            onUpdateBlockText={handleUpdateBlockText}
            onDeleteBlock={handleDeleteBlock}
            onAddBlock={handleAddBlock}
            onExportSrt={handleExportSrt}
            onImportSrtClick={() => srtInputRef.current?.click()}
          />
        </main>
      )}
    </div>
  );
}
