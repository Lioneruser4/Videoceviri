import React from 'react';
import type { HighlightColorOption, SubtitleStyleConfig } from '../types/studio';

interface StyleControlsPanelProps {
  style: SubtitleStyleConfig;
  onChange: (next: SubtitleStyleConfig) => void;
  onRegroupWords: (wordsPerGroup: 2 | 3 | 4) => void;
}

const HIGHLIGHT_OPTIONS: Array<{ color: HighlightColorOption; label: string }> = [
  { color: '#FACC15', label: 'Sarı' },
  { color: '#39FF14', label: 'Neon Yeşil' },
  { color: '#38BDF8', label: 'Mavi' },
  { color: '#F472B6', label: 'Pembe' },
];

export const StyleControlsPanel: React.FC<StyleControlsPanelProps> = ({
  style,
  onChange,
  onRegroupWords,
}) => {
  return (
    <section
      aria-label="Altyazı Stil Kontrolleri"
      className="border-t border-[#222733] bg-[#12151C] px-4 py-2.5 space-y-2.5 shrink-0"
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1.5">
          <span className="block text-xs font-medium text-slate-400">Vurgu Rengi</span>
          <div className="flex items-center gap-2">
            {HIGHLIGHT_OPTIONS.map((opt) => {
              const selected = style.highlightColor === opt.color;
              return (
                <button
                  key={opt.color}
                  type="button"
                  onClick={() => onChange({ ...style, highlightColor: opt.color })}
                  aria-label={`Vurgu rengi: ${opt.label}`}
                  aria-pressed={selected}
                  className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    selected
                      ? 'bg-[#1B202C] border-slate-400 text-slate-100'
                      : 'bg-[#0E1117] border-[#252B38] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <span
                    className="w-3 h-3 rounded-full shrink-0"
                    style={{ backgroundColor: opt.color }}
                    aria-hidden="true"
                  />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-slate-400">Kelime Grubu</span>
            <div className="inline-flex items-center bg-[#0E1117] border border-[#252B38] rounded-md p-0.5">
              {([2, 3, 4] as const).map((count) => (
                <button
                  key={count}
                  type="button"
                  onClick={() => onRegroupWords(count)}
                  aria-pressed={style.wordsPerGroup === count}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    style.wordsPerGroup === count
                      ? 'bg-[#222836] text-slate-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {count} Kelime
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-slate-400">Görünüm</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onChange({ ...style, uppercase: !style.uppercase })}
                aria-pressed={style.uppercase}
                className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  style.uppercase
                    ? 'bg-amber-400/15 border-amber-400/60 text-amber-300'
                    : 'bg-[#0E1117] border-[#252B38] text-slate-400 hover:text-slate-200'
                }`}
              >
                Büyük Harf
              </button>

              <button
                type="button"
                onClick={() => onChange({ ...style, showBox: !style.showBox })}
                aria-pressed={style.showBox}
                className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  style.showBox
                    ? 'bg-amber-400/15 border-amber-400/60 text-amber-300'
                    : 'bg-[#0E1117] border-[#252B38] text-slate-400 hover:text-slate-200'
                }`}
              >
                Kelime Kutucuğu
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-1 border-t border-[#1D222E]">
        <label className="block space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-400 font-medium">Yazı Boyutu</span>
            <span className="font-mono tabular-nums text-slate-200">{style.fontSize}px</span>
          </div>
          <input
            type="range"
            min={28}
            max={76}
            step={2}
            value={style.fontSize}
            onChange={(e) => onChange({ ...style, fontSize: Number(e.target.value) })}
            className="studio-range w-full"
          />
        </label>

        <label className="block space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-400 font-medium">Dikey Konum (Y)</span>
            <span className="font-mono tabular-nums text-slate-200">%{style.yPosition}</span>
          </div>
          <input
            type="range"
            min={15}
            max={88}
            step={1}
            value={style.yPosition}
            onChange={(e) => onChange({ ...style, yPosition: Number(e.target.value) })}
            className="studio-range w-full"
          />
        </label>

        <label className="block space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-400 font-medium">Dış Kontur</span>
            <span className="font-mono tabular-nums text-slate-200">{style.strokeWidth}px</span>
          </div>
          <input
            type="range"
            min={4}
            max={14}
            step={1}
            value={style.strokeWidth}
            onChange={(e) => onChange({ ...style, strokeWidth: Number(e.target.value) })}
            className="studio-range w-full"
          />
        </label>
      </div>
    </section>
  );
};
