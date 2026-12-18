import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chunksToCaptionBlocks,
  exportToSrt,
  findActiveCaption,
  formatSrtTime,
  parseSrt,
  parseSrtTime,
  updateBlockWordsFromText,
} from './subtitles';

test('formatSrtTime and parseSrtTime roundtrip accurately', () => {
  const formatted = formatSrtTime(3661.452);
  assert.equal(formatted, '01:01:01,452');
  const parsed = parseSrtTime(formatted);
  assert.ok(Math.abs(parsed - 3661.452) < 0.002);
});

test('chunksToCaptionBlocks groups Whisper word timestamps into 3-word blocks', () => {
  const chunks = [
    { text: ' Salam', timestamp: [0.0, 0.4] as [number, number] },
    { text: ' əziz', timestamp: [0.4, 0.85] as [number, number] },
    { text: ' dostlar,', timestamp: [0.85, 1.3] as [number, number] },
    { text: ' bu', timestamp: [1.4, 1.6] as [number, number] },
    { text: ' gün', timestamp: [1.6, null] as [number, null] },
  ];

  const blocks = chunksToCaptionBlocks(chunks, 3);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].text, 'Salam əziz dostlar,');
  assert.equal(blocks[0].words.length, 3);
  assert.equal(blocks[0].start, 0.0);
  assert.equal(blocks[0].end, 1.3);

  assert.equal(blocks[1].text, 'bu gün');
  assert.equal(blocks[1].words.length, 2);
  assert.ok(blocks[1].end > blocks[1].start);
});

test('updateBlockWordsFromText updates Azerbaijani words while keeping timings', () => {
  const [block] = chunksToCaptionBlocks(
    [
      { text: 'Bakı', timestamp: [1.0, 1.4] },
      { text: 'gözəl', timestamp: [1.4, 1.9] },
      { text: 'şəhərdir', timestamp: [1.9, 2.5] },
    ],
    3
  );

  const editedSameCount = updateBlockWordsFromText(block, 'Şuşa qədim şəhərdir');
  assert.equal(editedSameCount.text, 'Şuşa qədim şəhərdir');
  assert.equal(editedSameCount.words[0].start, 1.0);
  assert.equal(editedSameCount.words[1].text, 'qədim');
  assert.equal(editedSameCount.words[2].end, 2.5);

  const editedDiffCount = updateBlockWordsFromText(block, 'Azərbaycan çox gözəldir');
  assert.equal(editedDiffCount.words.length, 3);
  assert.equal(editedDiffCount.words[0].text, 'Azərbaycan');
});

test('exportToSrt and parseSrt preserve Azerbaijani and Turkish characters', () => {
  const blocks = chunksToCaptionBlocks(
    [
      { text: 'Ələkbər', timestamp: [0.2, 0.7] },
      { text: 'Şuşaya', timestamp: [0.7, 1.2] },
      { text: 'getdi', timestamp: [1.2, 1.7] },
    ],
    3
  );

  const srt = exportToSrt(blocks);
  assert.match(srt, /00:00:00,200 --> 00:00:01,700/);
  assert.match(srt, /Ələkbər Şuşaya getdi/);

  const reparsed = parseSrt(srt, 3);
  assert.equal(reparsed.length, 1);
  assert.equal(reparsed[0].text, 'Ələkbər Şuşaya getdi');
  assert.equal(reparsed[0].words.length, 3);
});

test('findActiveCaption identifies active block and active word index', () => {
  const blocks = chunksToCaptionBlocks(
    [
      { text: 'Bir', timestamp: [0.0, 0.5] },
      { text: 'İki', timestamp: [0.5, 1.0] },
      { text: 'Üç', timestamp: [1.0, 1.5] },
    ],
    3
  );

  const midSecondWord = findActiveCaption(blocks, 0.75);
  assert.ok(midSecondWord);
  assert.equal(midSecondWord.activeWordIndex, 1);

  const outside = findActiveCaption(blocks, 2.2);
  assert.equal(outside, null);
});
