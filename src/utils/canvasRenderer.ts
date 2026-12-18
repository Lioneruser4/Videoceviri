import type { CaptionBlock, SubtitleStyleConfig } from '../types/studio';
import { findActiveCaption } from './subtitles';

function toDisplayCase(text: string, uppercase: boolean): string {
  if (!uppercase) return text;
  try {
    return text.toLocaleUpperCase('az');
  } catch {
    return text.toUpperCase();
  }
}

export function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

export function renderSubtitleOverlay(
  ctx: CanvasRenderingContext2D,
  canvasWidth: number,
  canvasHeight: number,
  blocks: CaptionBlock[],
  currentTime: number,
  style: SubtitleStyleConfig
): void {
  const active = findActiveCaption(blocks, currentTime);
  if (!active || active.block.words.length === 0) return;

  const { block, activeWordIndex } = active;
  // Scale font proportionally to canvas resolution (baseline 720p height)
  const scaleFactor = Math.max(0.55, canvasHeight / 720);
  const baseFontSize = Math.round(style.fontSize * scaleFactor);
  const fontFamily = '"Outfit", "Plus Jakarta Sans", system-ui, sans-serif';

  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  const maxLineWidth = canvasWidth * 0.86;
  const wordGap = Math.round(baseFontSize * (style.showBox ? 0.48 : 0.34));

  interface MeasuredWord {
    text: string;
    isActive: boolean;
    width: number;
    scale: number;
  }

  ctx.font = `800 ${baseFontSize}px ${fontFamily}`;

  const measuredWords: MeasuredWord[] = block.words.map((w, idx) => {
    const isActive = idx === activeWordIndex;
    const displayText = toDisplayCase(w.text, style.uppercase);
    const scale = isActive ? style.popScale : 1;
    const width = ctx.measureText(displayText).width * scale;
    return {
      text: displayText,
      isActive,
      width,
      scale,
    };
  });

  // Wrap words into lines if total width exceeds maxLineWidth
  const lines: MeasuredWord[][] = [];
  let currentLine: MeasuredWord[] = [];
  let currentLineWidth = 0;

  for (const mw of measuredWords) {
    const nextWidth = currentLine.length === 0 ? mw.width : currentLineWidth + wordGap + mw.width;
    if (currentLine.length > 0 && nextWidth > maxLineWidth) {
      lines.push(currentLine);
      currentLine = [mw];
      currentLineWidth = mw.width;
    } else {
      currentLine.push(mw);
      currentLineWidth = nextWidth;
    }
  }
  if (currentLine.length > 0) {
    lines.push(currentLine);
  }

  const lineHeight = Math.round(baseFontSize * 1.38);
  const totalBlockHeight = lines.length * lineHeight;
  const anchorY = (style.yPosition / 100) * canvasHeight;
  const startY = Math.max(
    lineHeight * 0.65,
    Math.min(canvasHeight - totalBlockHeight + lineHeight * 0.35, anchorY - totalBlockHeight / 2 + lineHeight / 2)
  );

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx];
    const lineWidth =
      line.reduce((sum, w) => sum + w.width, 0) + Math.max(0, line.length - 1) * wordGap;
    let cursorX = (canvasWidth - lineWidth) / 2;
    const centerY = startY + lineIdx * lineHeight;

    for (const mw of line) {
      const wordCenterX = cursorX + mw.width / 2;

      ctx.save();
      ctx.translate(wordCenterX, centerY);
      ctx.scale(mw.scale, mw.scale);

      ctx.font = `800 ${baseFontSize}px ${fontFamily}`;
      const rawWidth = ctx.measureText(mw.text).width;

      // Optional pill/box backdrop behind active word (or subtle container)
      if (style.showBox && mw.isActive) {
        const padX = baseFontSize * 0.28;
        const padY = baseFontSize * 0.22;
        ctx.save();
        ctx.fillStyle = style.highlightColor;
        ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
        ctx.shadowBlur = 12 * scaleFactor;
        ctx.shadowOffsetY = 4 * scaleFactor;
        drawRoundedRect(
          ctx,
          -rawWidth / 2 - padX,
          -baseFontSize * 0.52 - padY * 0.5,
          rawWidth + padX * 2,
          baseFontSize * 1.04 + padY,
          baseFontSize * 0.22
        );
        ctx.fill();
        ctx.restore();
      } else if (style.showBox && !mw.isActive) {
        const padX = baseFontSize * 0.18;
        const padY = baseFontSize * 0.14;
        ctx.save();
        ctx.fillStyle = 'rgba(11, 13, 17, 0.72)';
        drawRoundedRect(
          ctx,
          -rawWidth / 2 - padX,
          -baseFontSize * 0.48 - padY * 0.4,
          rawWidth + padX * 2,
          baseFontSize * 0.96 + padY * 0.8,
          baseFontSize * 0.18
        );
        ctx.fill();
        ctx.restore();
      }

      ctx.textAlign = 'center';

      if (style.showBox && mw.isActive) {
        // High-contrast dark ink on bright highlight pill
        ctx.shadowColor = 'transparent';
        ctx.shadowBlur = 0;
        ctx.shadowOffsetY = 0;
        ctx.fillStyle = '#0B0D11';
        ctx.fillText(mw.text, 0, 0);
      } else {
        // Shadow & heavy outer stroke for readability over bright frames
        ctx.lineJoin = 'round';
        ctx.miterLimit = 2;
        ctx.strokeStyle = '#07090D';
        ctx.lineWidth = Math.max(3, style.strokeWidth * scaleFactor);

        ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
        ctx.shadowBlur = 10 * scaleFactor;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 4 * scaleFactor;

        ctx.strokeText(mw.text, 0, 0);

        // Clear shadow before fill so fill text stays razor sharp
        ctx.shadowColor = 'transparent';
        ctx.shadowBlur = 0;
        ctx.shadowOffsetY = 0;

        ctx.fillStyle = mw.isActive ? style.highlightColor : style.baseColor;
        ctx.fillText(mw.text, 0, 0);
      }

      ctx.restore();
      cursorX += mw.width + wordGap;
    }
  }

  ctx.restore();
}
