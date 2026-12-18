import type { CaptionBlock, WhisperWordChunk, WordTiming } from '../types/studio';

function makeId(prefix: string, index: number): string {
  return `${prefix}-${index}-${Math.random().toString(36).slice(2, 7)}`;
}

export function formatSrtTime(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalMs = Math.round(safe * 1000);
  const hours = Math.floor(totalMs / 3_600_000);
  const minutes = Math.floor((totalMs % 3_600_000) / 60_000);
  const secs = Math.floor((totalMs % 60_000) / 1000);
  const ms = totalMs % 1000;

  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

export function formatDisplayTime(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe % 1) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

export function parseSrtTime(raw: string): number {
  const cleaned = raw.trim().replace(',', '.');
  const parts = cleaned.split(':');
  if (parts.length === 3) {
    const h = Number(parts[0]) || 0;
    const m = Number(parts[1]) || 0;
    const s = Number(parts[2]) || 0;
    return Math.max(0, h * 3600 + m * 60 + s);
  }
  if (parts.length === 2) {
    const m = Number(parts[0]) || 0;
    const s = Number(parts[1]) || 0;
    return Math.max(0, m * 60 + s);
  }
  return Math.max(0, Number(cleaned) || 0);
}

export function distributeWordTimings(
  text: string,
  start: number,
  end: number,
  blockId: string
): WordTiming[] {
  const tokens = text
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (tokens.length === 0) {
    return [];
  }

  const safeStart = Math.max(0, start);
  const safeEnd = Math.max(safeStart + 0.1, end);
  const duration = safeEnd - safeStart;
  const totalChars = tokens.reduce((acc, t) => acc + Math.max(1, t.length), 0);

  let cursor = safeStart;
  return tokens.map((token, idx) => {
    const weight = Math.max(1, token.length) / totalChars;
    const wordDuration = idx === tokens.length - 1 ? safeEnd - cursor : duration * weight;
    const wStart = Number(cursor.toFixed(3));
    const wEnd = Number((cursor + wordDuration).toFixed(3));
    cursor += wordDuration;
    return {
      id: `${blockId}-w-${idx}`,
      text: token,
      start: wStart,
      end: Math.max(wStart + 0.05, wEnd),
    };
  });
}

export function chunksToCaptionBlocks(
  chunks: WhisperWordChunk[],
  wordsPerGroup = 3
): CaptionBlock[] {
  const groupSize = Math.max(1, Math.min(6, Math.round(wordsPerGroup)));
  const cleanedWords: WordTiming[] = [];

  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    const wordText = (chunk.text || '').trim();
    if (!wordText) continue;

    const rawStart = chunk.timestamp?.[0] ?? 0;
    const nextStart = chunks[i + 1]?.timestamp?.[0];
    const rawEnd =
      chunk.timestamp?.[1] !== null && chunk.timestamp?.[1] !== undefined
        ? chunk.timestamp[1]
        : nextStart !== undefined && nextStart > rawStart
          ? nextStart
          : rawStart + 0.35;

    const start = Math.max(0, Number(rawStart.toFixed(3)));
    const end = Math.max(start + 0.08, Number(rawEnd.toFixed(3)));

    cleanedWords.push({
      id: makeId('w', i),
      text: wordText,
      start,
      end,
    });
  }

  const blocks: CaptionBlock[] = [];
  for (let i = 0; i < cleanedWords.length; i += groupSize) {
    const slice = cleanedWords.slice(i, i + groupSize);
    if (slice.length === 0) continue;

    const blockId = makeId('blk', blocks.length);
    blocks.push({
      id: blockId,
      start: slice[0].start,
      end: slice[slice.length - 1].end,
      text: slice.map((w) => w.text).join(' '),
      words: slice.map((w, idx) => ({ ...w, id: `${blockId}-w-${idx}` })),
    });
  }

  return blocks;
}

export function updateBlockWordsFromText(block: CaptionBlock, newText: string): CaptionBlock {
  const trimmed = newText.trim();
  const tokens = trimmed.split(/\s+/).filter(Boolean);

  if (tokens.length === 0) {
    return {
      ...block,
      text: '',
      words: [],
    };
  }

  if (tokens.length === block.words.length) {
    const updatedWords = block.words.map((w, idx) => ({
      ...w,
      text: tokens[idx],
    }));
    return {
      ...block,
      text: tokens.join(' '),
      words: updatedWords,
    };
  }

  return {
    ...block,
    text: tokens.join(' '),
    words: distributeWordTimings(tokens.join(' '), block.start, block.end, block.id),
  };
}

export function regroupCaptionBlocks(blocks: CaptionBlock[], wordsPerGroup: number): CaptionBlock[] {
  const allWords: WordTiming[] = blocks.flatMap((b) =>
    b.words.length > 0 ? b.words : distributeWordTimings(b.text, b.start, b.end, b.id)
  );
  const groupSize = Math.max(1, Math.min(6, Math.round(wordsPerGroup)));
  const result: CaptionBlock[] = [];

  for (let i = 0; i < allWords.length; i += groupSize) {
    const slice = allWords.slice(i, i + groupSize);
    const id = `blk-regroup-${result.length}`;
    result.push({
      id,
      start: slice[0].start,
      end: slice[slice.length - 1].end,
      text: slice.map((w) => w.text).join(' '),
      words: slice.map((w, idx) => ({ ...w, id: `${id}-w-${idx}` })),
    });
  }

  return result;
}

export function exportToSrt(blocks: CaptionBlock[]): string {
  const validBlocks = blocks.filter((b) => b.text.trim().length > 0);
  return validBlocks
    .map((block, index) => {
      return `${index + 1}\n${formatSrtTime(block.start)} --> ${formatSrtTime(block.end)}\n${block.text.trim()}`;
    })
    .join('\n\n');
}

export function parseSrt(srtContent: string, wordsPerGroup = 3): CaptionBlock[] {
  const normalized = srtContent.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!normalized) return [];

  const rawEntries = normalized.split(/\n{2,}/);
  const parsedBlocks: CaptionBlock[] = [];

  for (let i = 0; i < rawEntries.length; i++) {
    const lines = rawEntries[i]
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) continue;

    const timingLineIndex = lines[0].includes('-->') ? 0 : lines[1]?.includes('-->') ? 1 : -1;
    if (timingLineIndex === -1) continue;

    const timingParts = lines[timingLineIndex].split('-->');
    if (timingParts.length !== 2) continue;

    const start = parseSrtTime(timingParts[0]);
    const end = Math.max(start + 0.1, parseSrtTime(timingParts[1]));
    const text = lines.slice(timingLineIndex + 1).join(' ').trim();
    if (!text) continue;

    const blockWords = distributeWordTimings(text, start, end, `srt-${i}`);

    // If imported SRT block is long, split into OpusClip word groups
    if (blockWords.length > wordsPerGroup) {
      for (let j = 0; j < blockWords.length; j += wordsPerGroup) {
        const slice = blockWords.slice(j, j + wordsPerGroup);
        const id = `srt-${parsedBlocks.length}`;
        parsedBlocks.push({
          id,
          start: slice[0].start,
          end: slice[slice.length - 1].end,
          text: slice.map((w) => w.text).join(' '),
          words: slice.map((w, idx) => ({ ...w, id: `${id}-w-${idx}` })),
        });
      }
    } else {
      const id = `srt-${parsedBlocks.length}`;
      parsedBlocks.push({
        id,
        start,
        end,
        text,
        words: blockWords.map((w, idx) => ({ ...w, id: `${id}-w-${idx}` })),
      });
    }
  }

  return parsedBlocks;
}

export function findActiveCaption(
  blocks: CaptionBlock[],
  currentTime: number
): { block: CaptionBlock; activeWordIndex: number } | null {
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    if (currentTime >= block.start && currentTime <= block.end) {
      let activeWordIndex = block.words.findIndex(
        (w) => currentTime >= w.start && currentTime <= w.end
      );
      if (activeWordIndex === -1 && block.words.length > 0) {
        // Pick the closest preceding word if between slight gaps
        for (let w = block.words.length - 1; w >= 0; w--) {
          if (currentTime >= block.words[w].start) {
            activeWordIndex = w;
            break;
          }
        }
        if (activeWordIndex === -1) activeWordIndex = 0;
      }
      return { block, activeWordIndex };
    }
  }
  return null;
}
