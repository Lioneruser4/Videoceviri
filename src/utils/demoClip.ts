import type { CaptionBlock } from '../types/studio';
import { chunksToCaptionBlocks } from './subtitles';

export const DEMO_DURATION_SECONDS = 12.0;

export function getDemoCaptions(wordsPerGroup = 3): CaptionBlock[] {
  const wordChunks: Array<{ text: string; timestamp: [number, number] }> = [
    { text: 'Salam', timestamp: [0.2, 0.7] },
    { text: 'əziz', timestamp: [0.7, 1.2] },
    { text: 'dostlar,', timestamp: [1.2, 1.8] },
    { text: 'bu', timestamp: [2.0, 2.3] },
    { text: 'gün', timestamp: [2.3, 2.7] },
    { text: 'videolara', timestamp: [2.7, 3.4] },
    { text: 'sürətli', timestamp: [3.6, 4.2] },
    { text: 'altyazı', timestamp: [4.2, 4.8] },
    { text: 'əlavə', timestamp: [4.8, 5.3] },
    { text: 'edirik.', timestamp: [5.3, 5.9] },
    { text: 'Hər', timestamp: [6.2, 6.6] },
    { text: 'bir', timestamp: [6.6, 7.0] },
    { text: 'kəlmə', timestamp: [7.0, 7.6] },
    { text: 'canlı', timestamp: [7.8, 8.4] },
    { text: 'rənglə', timestamp: [8.4, 9.1] },
    { text: 'vurğulanır', timestamp: [9.1, 9.9] },
    { text: 'və', timestamp: [10.0, 10.3] },
    { text: 'hazırdır!', timestamp: [10.3, 11.4] },
  ];

  return chunksToCaptionBlocks(wordChunks, wordsPerGroup);
}

export function renderDemoVideoFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  currentTime: number
): void {
  // Rich dark editorial studio backdrop
  const grad = ctx.createLinearGradient(0, 0, width, height);
  grad.addColorStop(0, '#0F172A');
  grad.addColorStop(0.55, '#131C2E');
  grad.addColorStop(1, '#090D16');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Subtle architectural grid lines
  ctx.save();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
  ctx.lineWidth = 1;
  const step = Math.round(width / 12);
  for (let x = step; x < width; x += step) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }
  for (let y = step; y < height; y += step) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }
  ctx.restore();

  // Animated studio audio spectrum bars in upper-mid visual area
  const barCount = 32;
  const barAreaWidth = width * 0.56;
  const startX = (width - barAreaWidth) / 2;
  const centerY = height * 0.36;
  const barWidth = Math.max(4, (barAreaWidth / barCount) * 0.58);
  const gap = barAreaWidth / barCount;

  ctx.save();
  for (let i = 0; i < barCount; i++) {
    const wave =
      Math.sin(currentTime * 4.2 + i * 0.45) * 0.45 +
      Math.cos(currentTime * 2.7 - i * 0.28) * 0.35 +
      0.55;
    const envelope = Math.sin((i / (barCount - 1)) * Math.PI);
    const barH = Math.max(10, Math.round(wave * envelope * height * 0.22));
    const x = startX + i * gap;
    const y = centerY - barH / 2;

    ctx.fillStyle = i % 3 === 0 ? 'rgba(250, 204, 21, 0.78)' : 'rgba(226, 232, 240, 0.32)';
    ctx.beginPath();
    ctx.roundRect(x, y, barWidth, barH, barWidth / 2);
    ctx.fill();
  }
  ctx.restore();

  // Top subtle scene title
  ctx.save();
  ctx.fillStyle = 'rgba(241, 245, 249, 0.78)';
  ctx.font = `600 ${Math.round(height * 0.032)}px "Outfit", system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText('Bakı · Örnek Stüdyo Klibi', width / 2, height * 0.14);
  ctx.restore();
}
