import type { WhisperLanguageCode, WhisperModelId, WhisperWordChunk } from '../types/studio';

interface WorkerRunRequest {
  type: 'transcribe';
  audio16k: Float32Array;
  modelId: WhisperModelId;
  language: WhisperLanguageCode;
}

type PipelineRunner = (
  audio: Float32Array,
  options: Record<string, unknown>
) => Promise<{
  text?: string;
  chunks?: WhisperWordChunk[];
}>;

const pipelineCache = new Map<string, PipelineRunner>();

// Map Xenova model IDs to WebGPU-ready onnx-community repos for Transformers.js v3
const WEBGPU_MODEL_MAP: Record<WhisperModelId, string> = {
  'Xenova/whisper-tiny': 'onnx-community/whisper-tiny',
  'Xenova/whisper-base': 'onnx-community/whisper-base',
  'Xenova/whisper-small': 'onnx-community/whisper-small',
};

const SEGMENT_SECONDS = 90;
const SAMPLE_RATE = 16000;

async function hasWebGpuInWorker(): Promise<boolean> {
  try {
    const nav = self.navigator as Navigator & {
      gpu?: { requestAdapter: () => Promise<unknown | null> };
    };
    if (!nav || !('gpu' in nav) || !nav.gpu) return false;
    const adapter = await nav.gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
}

function postProgress(
  stage: 'loading_model' | 'transcribing',
  percent: number,
  message: string,
  backend: 'webgpu' | 'wasm'
) {
  self.postMessage({ type: 'progress', stage, percent, message, backend });
}

async function loadWebGpuPipeline(modelId: WhisperModelId): Promise<PipelineRunner> {
  const gpuKey = `${modelId}:webgpu`;
  const cached = pipelineCache.get(gpuKey);
  if (cached) return cached;

  postProgress(
    'loading_model',
    15,
    `${modelId.replace('Xenova/', '')} modeli (WebGPU) hazırlanıyor...`,
    'webgpu'
  );

  const hfMod = (await import(
    /* @vite-ignore */ 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.1.2'
  )) as {
    env: {
      allowLocalModels: boolean;
      useBrowserCache: boolean;
    };
    pipeline: (
      task: string,
      model: string,
      opts: Record<string, unknown>
    ) => Promise<PipelineRunner>;
  };

  hfMod.env.allowLocalModels = false;
  hfMod.env.useBrowserCache = true;

  const webgpuModelId = WEBGPU_MODEL_MAP[modelId] || 'onnx-community/whisper-tiny';
  const runner = await hfMod.pipeline('automatic-speech-recognition', webgpuModelId, {
    device: 'webgpu',
    dtype: {
      encoder_model: 'fp32',
      decoder_model_merged: 'q4',
    },
    progress_callback: (data: { status?: string; progress?: number; file?: string }) => {
      if (data.status === 'progress' && typeof data.progress === 'number') {
        const pct = Math.min(72, Math.max(18, Math.round(15 + data.progress * 0.55)));
        postProgress(
          'loading_model',
          pct,
          `Model indiriliyor (${data.file || 'WebGPU'}): %${Math.round(data.progress)}`,
          'webgpu'
        );
      }
    },
  });

  pipelineCache.set(gpuKey, runner);
  return runner;
}

async function loadWasmPipeline(modelId: WhisperModelId): Promise<PipelineRunner> {
  const wasmKey = `${modelId}:wasm`;
  const cached = pipelineCache.get(wasmKey);
  if (cached) return cached;

  postProgress(
    'loading_model',
    15,
    `${modelId.replace('Xenova/', '')} modeli (WASM) hazırlanıyor...`,
    'wasm'
  );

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
    ) => Promise<PipelineRunner>;
  };

  xenovaMod.env.allowLocalModels = false;
  xenovaMod.env.useBrowserCache = true;
  if (xenovaMod.env.backends?.onnx?.wasm) {
    // Single-threaded WASM inside worker avoids SharedArrayBuffer/COOP restrictions on GitHub Pages
    xenovaMod.env.backends.onnx.wasm.numThreads = 1;
    xenovaMod.env.backends.onnx.wasm.proxy = false;
  }

  const runner = await xenovaMod.pipeline('automatic-speech-recognition', modelId, {
    quantized: true,
    progress_callback: (data: { status?: string; progress?: number; file?: string }) => {
      if (data.status === 'progress' && typeof data.progress === 'number') {
        const pct = Math.min(72, Math.max(18, Math.round(15 + data.progress * 0.55)));
        postProgress(
          'loading_model',
          pct,
          `Model indiriliyor (${data.file || 'WASM'}): %${Math.round(data.progress)}`,
          'wasm'
        );
      }
    },
  });

  pipelineCache.set(wasmKey, runner);
  return runner;
}

async function runSegmentedInference(
  runner: PipelineRunner,
  audio16k: Float32Array,
  language: WhisperLanguageCode,
  backend: 'webgpu' | 'wasm'
): Promise<{ text: string; chunks: WhisperWordChunk[] }> {
  const segmentSamples = SEGMENT_SECONDS * SAMPLE_RATE;
  const totalSegments = Math.max(1, Math.ceil(audio16k.length / segmentSamples));
  const combinedText: string[] = [];
  const combinedChunks: WhisperWordChunk[] = [];

  for (let segIdx = 0; segIdx < totalSegments; segIdx++) {
    const startSample = segIdx * segmentSamples;
    const endSample = Math.min(audio16k.length, startSample + segmentSamples);
    const slice = audio16k.subarray(startSample, endSample);
    const offsetSec = startSample / SAMPLE_RATE;

    const basePct = 76 + Math.round((segIdx / totalSegments) * 20);
    postProgress(
      'transcribing',
      basePct,
      totalSegments > 1
        ? `Konuşma çözümleniyor (Bölüm ${segIdx + 1}/${totalSegments})...`
        : 'Konuşma kelime zaman damgalarıyla çözümleniyor...',
      backend
    );

    const output = await runner(slice, {
      chunk_length_s: 30,
      stride_length_s: 5,
      return_timestamps: 'word',
      task: 'transcribe',
      ...(language !== 'auto' ? { language } : {}),
    });

    if (output?.text?.trim()) {
      combinedText.push(output.text.trim());
    }

    if (Array.isArray(output?.chunks)) {
      for (const ch of output.chunks) {
        const s = (ch.timestamp?.[0] ?? 0) + offsetSec;
        const e =
          ch.timestamp?.[1] !== null && ch.timestamp?.[1] !== undefined
            ? ch.timestamp[1] + offsetSec
            : null;
        combinedChunks.push({
          text: ch.text,
          timestamp: [s, e],
        });
      }
    }
  }

  return {
    text: combinedText.join(' '),
    chunks: combinedChunks,
  };
}

self.onmessage = async (event: MessageEvent<WorkerRunRequest>) => {
  const msg = event.data;
  if (!msg || msg.type !== 'transcribe') return;

  const { audio16k, modelId, language } = msg;

  // Attempt WebGPU first if available, and fall back to WASM if either loading OR inference fails
  if (await hasWebGpuInWorker()) {
    try {
      const gpuRunner = await loadWebGpuPipeline(modelId);
      const result = await runSegmentedInference(gpuRunner, audio16k, language, 'webgpu');
      self.postMessage({
        type: 'result',
        backend: 'webgpu',
        text: result.text,
        chunks: result.chunks,
      });
      return;
    } catch {
      pipelineCache.delete(`${modelId}:webgpu`);
    }
  }

  try {
    const wasmRunner = await loadWasmPipeline(modelId);
    const result = await runSegmentedInference(wasmRunner, audio16k, language, 'wasm');
    self.postMessage({
      type: 'result',
      backend: 'wasm',
      text: result.text,
      chunks: result.chunks,
    });
  } catch (err) {
    const detail =
      err instanceof Error
        ? err.message
        : 'Whisper modeli çalıştırılırken beklenmeyen bir hata oluştu.';
    self.postMessage({
      type: 'error',
      message: detail,
    });
  }
};
