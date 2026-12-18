export interface WordTiming {
  id: string;
  text: string;
  start: number;
  end: number;
}

export interface CaptionBlock {
  id: string;
  start: number;
  end: number;
  text: string;
  words: WordTiming[];
}

export type HighlightColorOption = '#FACC15' | '#39FF14' | '#38BDF8' | '#F472B6';

export interface SubtitleStyleConfig {
  highlightColor: HighlightColorOption;
  baseColor: string;
  showBox: boolean;
  fontSize: number;
  uppercase: boolean;
  yPosition: number; // 15..88 (% of canvas height)
  wordsPerGroup: 2 | 3 | 4;
  popScale: number;
  strokeWidth: number;
}

export type WhisperModelId =
  | 'Xenova/whisper-tiny'
  | 'Xenova/whisper-base'
  | 'Xenova/whisper-small';

export type WhisperLanguageCode = 'az' | 'tr' | 'en' | 'ru' | 'auto';

export interface WhisperWordChunk {
  text: string;
  timestamp: [number, number | null];
}

export interface TranscriptionProgress {
  stage: 'idle' | 'extracting' | 'loading_model' | 'transcribing' | 'done' | 'error';
  percent: number;
  message: string;
  backend?: 'webgpu' | 'wasm';
}

export interface LiveTranscriptItem {
  id: string;
  direction: 'input' | 'output';
  text: string;
  timestamp: number;
}
