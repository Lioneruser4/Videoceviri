import type {
  CaptionBlock,
  TranscriptionProgress,
  WhisperLanguageCode,
  WhisperModelId,
  WhisperWordChunk,
} from '../types/studio';
import { resampleFloat32 } from './pcmAudio';
import { chunksToCaptionBlocks } from './subtitles';

let sharedWorker: Worker | null = null;

function getWhisperWorker(): Worker {
  if (!sharedWorker) {
    sharedWorker = new Worker(new URL('../workers/whisperWorker.ts', import.meta.url), {
      type: 'module',
    });
  }
  return sharedWorker;
}

function resetWhisperWorker(): void {
  if (sharedWorker) {
    sharedWorker.terminate();
    sharedWorker = null;
  }
}

function mixDownToMono(decoded: AudioBuffer): Float32Array {
  const length = decoded.length;
  const channelCount = decoded.numberOfChannels;
  const mono = new Float32Array(length);

  if (channelCount === 1) {
    mono.set(decoded.getChannelData(0));
  } else {
    for (let ch = 0; ch < channelCount; ch++) {
      const chData = decoded.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        mono[i] += chData[i] / channelCount;
      }
    }
  }

  if (decoded.sampleRate !== 16000) {
    return resampleFloat32(mono, decoded.sampleRate, 16000);
  }
  return mono;
}

async function extractAudioViaVideoElement(
  file: File | Blob,
  unlockedAudioCtx: AudioContext,
  onProgress?: (info: TranscriptionProgress) => void
): Promise<Float32Array> {
  const objectUrl = URL.createObjectURL(file);
  const tempVideo = document.createElement('video');
  tempVideo.preload = 'auto';
  tempVideo.playsInline = true;
  tempVideo.crossOrigin = 'anonymous';
  tempVideo.muted = false;
  tempVideo.volume = 1;
  tempVideo.src = objectUrl;

  const capturedChunks16k: Float32Array[] = [];
  let totalSamples16k = 0;
  let maxAmplitude = 0;
  let sourceNode: MediaElementAudioSourceNode | null = null;
  let processor: ScriptProcessorNode | null = null;
  let zeroGain: GainNode | null = null;

  const cleanup = () => {
    try {
      tempVideo.pause();
    } catch {
      // ignore
    }
    if (processor) {
      processor.onaudioprocess = null;
      try {
        processor.disconnect();
      } catch {
        // ignore
      }
    }
    if (sourceNode) {
      try {
        sourceNode.disconnect();
      } catch {
        // ignore
      }
    }
    if (zeroGain) {
      try {
        zeroGain.disconnect();
      } catch {
        // ignore
      }
    }
    tempVideo.removeAttribute('src');
    tempVideo.load();
    URL.revokeObjectURL(objectUrl);
  };

  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        reject(new Error('Video meta verisi yüklenirken zaman aşımı oluştu.'));
      }, 15000);

      const onLoaded = () => {
        window.clearTimeout(timeout);
        tempVideo.removeEventListener('loadedmetadata', onLoaded);
        tempVideo.removeEventListener('error', onErr);
        resolve();
      };
      const onErr = () => {
        window.clearTimeout(timeout);
        tempVideo.removeEventListener('loadedmetadata', onLoaded);
        tempVideo.removeEventListener('error', onErr);
        reject(new Error('Tarayıcı bu video dosyasının kodeğini oynatamıyor.'));
      };
      tempVideo.addEventListener('loadedmetadata', onLoaded);
      tempVideo.addEventListener('error', onErr);
    });

    const duration =
      Number.isFinite(tempVideo.duration) && tempVideo.duration > 0 ? tempVideo.duration : 1;

    if (unlockedAudioCtx.state === 'suspended') {
      await unlockedAudioCtx.resume();
    }

    sourceNode = unlockedAudioCtx.createMediaElementSource(tempVideo);
    processor = unlockedAudioCtx.createScriptProcessor(4096, 1, 1);
    zeroGain = unlockedAudioCtx.createGain();
    zeroGain.gain.value = 0;

    processor.onaudioprocess = (ev) => {
      const ch = ev.inputBuffer.getChannelData(0);
      const chunk16k =
        unlockedAudioCtx.sampleRate !== 16000
          ? resampleFloat32(ch, unlockedAudioCtx.sampleRate, 16000)
          : new Float32Array(ch);

      for (let i = 0; i < chunk16k.length; i++) {
        const abs = Math.abs(chunk16k[i]);
        if (abs > maxAmplitude) maxAmplitude = abs;
      }

      capturedChunks16k.push(chunk16k);
      totalSamples16k += chunk16k.length;
    };

    sourceNode.connect(processor);
    processor.connect(zeroGain);
    zeroGain.connect(unlockedAudioCtx.destination);

    await new Promise<void>((resolve, reject) => {
      const progressTimer = window.setInterval(() => {
        const ratio = Math.min(1, Math.max(0, tempVideo.currentTime / duration));
        onProgress?.({
          stage: 'extracting',
          percent: Math.min(14, Math.max(6, Math.round(6 + ratio * 8))),
          message: `Video ses kanalı çıkarılıyor (%${Math.round(ratio * 100)})...`,
        });
      }, 250);

      const finish = () => {
        window.clearInterval(progressTimer);
        tempVideo.removeEventListener('ended', finish);
        tempVideo.removeEventListener('error', onPlayErr);
        resolve();
      };

      const onPlayErr = () => {
        window.clearInterval(progressTimer);
        tempVideo.removeEventListener('ended', finish);
        tempVideo.removeEventListener('error', onPlayErr);
        reject(new Error('Video ses akışı okunurken hata oluştu.'));
      };

      tempVideo.addEventListener('ended', finish);
      tempVideo.addEventListener('error', onPlayErr);

      tempVideo.currentTime = 0;
      tempVideo.play().catch((err) => {
        window.clearInterval(progressTimer);
        reject(err instanceof Error ? err : new Error('Video oynatılarak ses çıkarılamadı.'));
      });
    });

    if (totalSamples16k === 0 || maxAmplitude === 0) {
      throw new Error('Videoda ses parçası bulunamadı veya ses kanalı tamamen sessiz.');
    }

    const combined = new Float32Array(totalSamples16k);
    let offset = 0;
    for (const chunk of capturedChunks16k) {
      combined.set(chunk, offset);
      offset += chunk.length;
    }
    return combined;
  } finally {
    cleanup();
  }
}

export async function extractAudio16kMono(
  file: File | Blob,
  onProgress?: (info: TranscriptionProgress) => void,
  existingAudioCtx?: AudioContext
): Promise<Float32Array> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('Tarayıcınız Web Audio API ses çözümlemesini desteklemiyor.');
  }

  const audioCtx = existingAudioCtx ?? new AudioCtx();
  const ownsCtx = !existingAudioCtx;

  const isLargeVideo = file.type.startsWith('video/') && file.size > 40 * 1024 * 1024;

  try {
    if (!isLargeVideo) {
      try {
        const arrayBuffer = await file.arrayBuffer();
        const decoded = await audioCtx.decodeAudioData(arrayBuffer);
        return mixDownToMono(decoded);
      } catch {
        // Fall through to streaming video element extractor
      }
    }

    try {
      return await extractAudioViaVideoElement(file, audioCtx, onProgress);
    } catch (fallbackErr) {
      const detail =
        fallbackErr instanceof Error ? fallbackErr.message : 'Bilinmeyen ses çözümleme hatası.';
      throw new Error(
        `Videonun ses kanalı çözümlenemedi (${detail}) Lütfen geçerli bir ses parçası içeren MP4 (H.264/AAC) veya WebM dosyası deneyin.`
      );
    }
  } finally {
    if (ownsCtx) {
      await audioCtx.close().catch(() => {});
    }
  }
}

async function runWhisperOnMainThreadFallback(params: {
  audio16k: Float32Array;
  modelId: WhisperModelId;
  language: WhisperLanguageCode;
  onProgress: (info: TranscriptionProgress) => void;
}): Promise<{
  text: string;
  chunks: WhisperWordChunk[];
  backend: 'webgpu' | 'wasm';
}> {
  params.onProgress({
    stage: 'loading_model',
    percent: 16,
    backend: 'wasm',
    message: `${params.modelId.replace('Xenova/', '')} modeli (WASM) yükleniyor...`,
  });

  const xenovaMod = (await import(
    /* @vite-ignore */ 'https://cdn.jsdelivr.net/npm/@xenova/transformers@2.17.2'
  )) as {
    env: {
      allowLocalModels: boolean;
      useBrowserCache: boolean;
      backends?: {
        onnx?: {
          wasm?: {
            numThreads?: number;
            proxy?: boolean;
          };
        };
      };
    };
    pipeline: (
      task: string,
      model: string,
      opts: Record<string, unknown>
    ) => Promise<
      (
        audio: Float32Array,
        options: Record<string, unknown>
      ) => Promise<{ text?: string; chunks?: WhisperWordChunk[] }>
    >;
  };

  xenovaMod.env.allowLocalModels = false;
  xenovaMod.env.useBrowserCache = true;
  if (xenovaMod.env.backends?.onnx?.wasm) {
    xenovaMod.env.backends.onnx.wasm.numThreads = 1;
    xenovaMod.env.backends.onnx.wasm.proxy = false;
  }

  const runner = await xenovaMod.pipeline('automatic-speech-recognition', params.modelId, {
    quantized: true,
    progress_callback: (data: { status?: string; progress?: number; file?: string }) => {
      if (data.status === 'progress' && typeof data.progress === 'number') {
        const pct = Math.min(72, Math.max(18, Math.round(15 + data.progress * 0.55)));
        params.onProgress({
          stage: 'loading_model',
          percent: pct,
          backend: 'wasm',
          message: `Model indiriliyor (${data.file || 'WASM'}): %${Math.round(data.progress)}`,
        });
      }
    },
  });

  params.onProgress({
    stage: 'transcribing',
    percent: 78,
    backend: 'wasm',
    message: 'Konuşma kelime zaman damgalarıyla çözümleniyor...',
  });

  const output = await runner(params.audio16k, {
    chunk_length_s: 30,
    stride_length_s: 5,
    return_timestamps: 'word',
    task: 'transcribe',
    ...(params.language !== 'auto' ? { language: params.language } : {}),
  });

  return {
    text: output?.text ?? '',
    chunks: Array.isArray(output?.chunks) ? output.chunks : [],
    backend: 'wasm',
  };
}

function runWhisperInWorker(params: {
  audio16k: Float32Array;
  modelId: WhisperModelId;
  language: WhisperLanguageCode;
  onProgress: (info: TranscriptionProgress) => void;
}): Promise<{
  text: string;
  chunks: WhisperWordChunk[];
  backend: 'webgpu' | 'wasm';
}> {
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try {
      worker = getWhisperWorker();
    } catch {
      runWhisperOnMainThreadFallback(params).then(resolve, reject);
      return;
    }

    const cleanup = () => {
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
    };

    const onMessage = (
      ev: MessageEvent<{
        type: string;
        stage?: 'loading_model' | 'transcribing';
        percent?: number;
        message?: string;
        backend?: 'webgpu' | 'wasm';
        text?: string;
        chunks?: WhisperWordChunk[];
      }>
    ) => {
      const data = ev.data;
      if (!data) return;

      if (data.type === 'progress') {
        params.onProgress({
          stage: data.stage || 'loading_model',
          percent: data.percent ?? 20,
          backend: data.backend,
          message: data.message || 'Model hazırlanıyor...',
        });
      } else if (data.type === 'result') {
        cleanup();
        resolve({
          text: data.text || '',
          chunks: Array.isArray(data.chunks) ? data.chunks : [],
          backend: data.backend || 'wasm',
        });
      } else if (data.type === 'error') {
        cleanup();
        reject(new Error(data.message || 'Ses çözümleme hatası.'));
      }
    };

    const onError = (err: ErrorEvent) => {
      cleanup();
      resetWhisperWorker();
      // If module worker failed to initialize in this environment, transparently fall back to main-thread WASM
      if (!err.message || err.message.toLowerCase().includes('import')) {
        runWhisperOnMainThreadFallback(params).then(resolve, reject);
        return;
      }
      reject(new Error(`Whisper çalıştırma hatası: ${err.message}`));
    };

    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);

    const transferCopy = new Float32Array(params.audio16k);
    worker.postMessage(
      {
        type: 'transcribe',
        audio16k: transferCopy,
        modelId: params.modelId,
        language: params.language,
      },
      [transferCopy.buffer]
    );
  });
}

export async function transcribeMediaWithWhisper(params: {
  file: File | Blob;
  modelId: WhisperModelId;
  language: WhisperLanguageCode;
  wordsPerGroup: number;
  onProgress: (info: TranscriptionProgress) => void;
}): Promise<{ blocks: CaptionBlock[]; backend: 'webgpu' | 'wasm' }> {
  const { file, modelId, language, wordsPerGroup, onProgress } = params;

  // Create AudioContext synchronously inside user click gesture so MediaElement fallback never hits autoplay locks
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const prewarmedCtx = AudioCtx ? new AudioCtx() : undefined;

  onProgress({
    stage: 'extracting',
    percent: 6,
    message: 'Video sesi 16kHz mono formatına dönüştürülüyor...',
  });

  let audio16k: Float32Array;
  try {
    audio16k = await extractAudio16kMono(file, onProgress, prewarmedCtx);
  } finally {
    if (prewarmedCtx) {
      await prewarmedCtx.close().catch(() => {});
    }
  }

  const audioLength = audio16k.length;

  const output = await runWhisperInWorker({
    audio16k,
    modelId,
    language,
    onProgress,
  });

  const chunks: WhisperWordChunk[] = output.chunks;

  if (chunks.length === 0 && output.text.trim()) {
    const approxDuration = Math.max(1, audioLength / 16000);
    const words = output.text.trim().split(/\s+/).filter(Boolean);
    const step = approxDuration / Math.max(1, words.length);
    const syntheticChunks: WhisperWordChunk[] = words.map((w, idx) => ({
      text: w,
      timestamp: [idx * step, (idx + 1) * step],
    }));
    const blocks = chunksToCaptionBlocks(syntheticChunks, wordsPerGroup);
    onProgress({
      stage: 'done',
      percent: 100,
      backend: output.backend,
      message: `${blocks.length} altyazı bloğu oluşturuldu.`,
    });
    return { blocks, backend: output.backend };
  }

  const blocks = chunksToCaptionBlocks(chunks, wordsPerGroup);
  if (blocks.length === 0) {
    throw new Error('Videoda anlaşılır bir konuşma tespit edilemedi.');
  }

  onProgress({
    stage: 'done',
    percent: 100,
    backend: output.backend,
    message: `${blocks.length} altyazı bloğu başarıyla oluşturuldu.`,
  });

  return { blocks, backend: output.backend };
}
