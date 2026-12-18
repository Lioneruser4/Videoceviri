import type { CaptionBlock, SubtitleStyleConfig } from '../types/studio';
import { renderSubtitleOverlay } from './canvasRenderer';
import { renderDemoVideoFrame } from './demoClip';

const mediaSourceMap = new WeakMap<HTMLVideoElement, MediaElementAudioSourceNode>();
const mediaAudioCtxMap = new WeakMap<HTMLVideoElement, AudioContext>();

export interface ExportResult {
  blob: Blob;
  mimeType: string;
  extension: 'mp4' | 'webm';
}

export function selectSupportedVideoMimeType(): { mimeType: string; extension: 'mp4' | 'webm' } {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('Tarayıcınız video dışa aktarma için MediaRecorder API desteklemiyor.');
  }

  const candidates: Array<{ mimeType: string; extension: 'mp4' | 'webm' }> = [
    { mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', extension: 'mp4' },
    { mimeType: 'video/mp4', extension: 'mp4' },
    { mimeType: 'video/webm;codecs=vp9,opus', extension: 'webm' },
    { mimeType: 'video/webm;codecs=vp8,opus', extension: 'webm' },
    { mimeType: 'video/webm', extension: 'webm' },
  ];

  for (const candidate of candidates) {
    if (MediaRecorder.isTypeSupported(candidate.mimeType)) {
      return candidate;
    }
  }

  return { mimeType: 'video/webm', extension: 'webm' };
}

export async function exportBurnedVideo(params: {
  mode: 'video' | 'demo';
  videoElement: HTMLVideoElement | null;
  width: number;
  height: number;
  duration: number;
  blocks: CaptionBlock[];
  style: SubtitleStyleConfig;
  onProgress: (percent: number) => void;
  signal?: AbortSignal;
}): Promise<ExportResult> {
  const { mode, videoElement, width, height, duration, blocks, style, onProgress, signal } = params;
  const { mimeType, extension } = selectSupportedVideoMimeType();

  const exportCanvas = document.createElement('canvas');
  exportCanvas.width = width;
  exportCanvas.height = height;
  const ctx = exportCanvas.getContext('2d');
  if (!ctx) {
    throw new Error('Dışa aktarma tuvali (Canvas 2D) oluşturulamadı.');
  }

  const canvasStream = exportCanvas.captureStream(30);
  const combinedStream = new MediaStream();

  for (const track of canvasStream.getVideoTracks()) {
    combinedStream.addTrack(track);
  }

  let demoAudioCtx: AudioContext | null = null;
  let demoOsc: OscillatorNode | null = null;
  let previousMuted = false;

  if (mode === 'video' && videoElement) {
    previousMuted = videoElement.muted;
    videoElement.muted = false;

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (AudioCtx) {
      let audioCtx = mediaAudioCtxMap.get(videoElement);
      let sourceNode = mediaSourceMap.get(videoElement);

      if (!audioCtx || !sourceNode) {
        audioCtx = new AudioCtx();
        sourceNode = audioCtx.createMediaElementSource(videoElement);
        mediaAudioCtxMap.set(videoElement, audioCtx);
        mediaSourceMap.set(videoElement, sourceNode);
      }

      if (audioCtx.state === 'suspended') {
        await audioCtx.resume();
      }

      const dest = audioCtx.createMediaStreamDestination();
      sourceNode.connect(dest);
      sourceNode.connect(audioCtx.destination);

      for (const audioTrack of dest.stream.getAudioTracks()) {
        combinedStream.addTrack(audioTrack);
      }
    }
  } else {
    // Silent/ambient low-gain audio track for valid container muxing in Demo Mode
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (AudioCtx) {
      demoAudioCtx = new AudioCtx();
      const dest = demoAudioCtx.createMediaStreamDestination();
      const gain = demoAudioCtx.createGain();
      gain.gain.value = 0.001;
      demoOsc = demoAudioCtx.createOscillator();
      demoOsc.frequency.value = 220;
      demoOsc.connect(gain);
      gain.connect(dest);
      demoOsc.start();
      for (const audioTrack of dest.stream.getAudioTracks()) {
        combinedStream.addTrack(audioTrack);
      }
    }
  }

  return new Promise<ExportResult>((resolve, reject) => {
    const chunks: BlobPart[] = [];
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(combinedStream, {
        mimeType,
        videoBitsPerSecond: 4_500_000,
      });
    } catch {
      recorder = new MediaRecorder(combinedStream);
    }

    let rafId = 0;
    let finished = false;

    const cleanup = () => {
      cancelAnimationFrame(rafId);
      if (videoElement) {
        videoElement.pause();
        videoElement.muted = previousMuted;
      }
      if (demoOsc) {
        try {
          demoOsc.stop();
        } catch {
          // ignore
        }
      }
      if (demoAudioCtx) {
        demoAudioCtx.close().catch(() => {});
      }
    };

    if (signal) {
      signal.addEventListener('abort', () => {
        if (!finished) {
          finished = true;
          try {
            recorder.stop();
          } catch {
            // ignore
          }
          cleanup();
          reject(new Error('Dışa aktarma iptal edildi.'));
        }
      });
    }

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        chunks.push(ev.data);
      }
    };

    recorder.onerror = () => {
      if (!finished) {
        finished = true;
        cleanup();
        reject(new Error('Video kaydı sırasında codec hatası oluştu.'));
      }
    };

    recorder.onstop = () => {
      if (finished) return;
      finished = true;
      cleanup();
      onProgress(100);
      const blob = new Blob(chunks, { type: mimeType });
      resolve({ blob, mimeType, extension });
    };

    const safeDuration = Math.max(0.5, duration);
    const startTimeMs = performance.now();

    const drawLoop = () => {
      if (finished) return;

      let currentTime = 0;
      if (mode === 'video' && videoElement) {
        currentTime = videoElement.currentTime;
        ctx.drawImage(videoElement, 0, 0, width, height);
      } else {
        currentTime = (performance.now() - startTimeMs) / 1000;
        renderDemoVideoFrame(ctx, width, height, currentTime);
      }

      renderSubtitleOverlay(ctx, width, height, blocks, currentTime, style);

      const pct = Math.min(99, Math.max(1, Math.round((currentTime / safeDuration) * 100)));
      onProgress(pct);

      const reachedEnd =
        mode === 'video' && videoElement
          ? videoElement.ended || currentTime >= safeDuration - 0.04
          : currentTime >= safeDuration;

      if (reachedEnd) {
        if (recorder.state === 'recording') {
          recorder.stop();
        }
        return;
      }

      rafId = requestAnimationFrame(drawLoop);
    };

    const beginRecording = async () => {
      if (mode === 'video' && videoElement) {
        videoElement.currentTime = 0;
        await new Promise<void>((res) => {
          const onSeeked = () => {
            videoElement.removeEventListener('seeked', onSeeked);
            res();
          };
          videoElement.addEventListener('seeked', onSeeked);
          setTimeout(res, 250);
        });
        await videoElement.play();
      }
      recorder.start(250);
      rafId = requestAnimationFrame(drawLoop);
    };

    beginRecording().catch((err) => {
      if (!finished) {
        finished = true;
        cleanup();
        reject(err instanceof Error ? err : new Error('Video dışa aktarma başlatılamadı.'));
      }
    });
  });
}
