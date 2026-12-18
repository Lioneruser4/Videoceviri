import React, { useMemo, useState } from 'react';
import { Download, FileUp, Plus, Search, Trash2 } from 'lucide-react';
import type { CaptionBlock } from '../types/studio';
import { formatDisplayTime } from '../utils/subtitles';

interface SubtitleEditorPanelProps {
  blocks: CaptionBlock[];
  currentTime: number;
  onSeek: (time: number) => void;
  onUpdateBlockText: (blockId: string, newText: string) => void;
  onDeleteBlock: (blockId: string) => void;
  onAddBlock: () => void;
  onExportSrt: () => void;
  onImportSrtClick: () => void;
}

export const SubtitleEditorPanel: React.FC<SubtitleEditorPanelProps> = ({
  blocks,
  currentTime,
  onSeek,
  onUpdateBlockText,
  onDeleteBlock,
  onAddBlock,
  onExportSrt,
  onImportSrtClick,
}) => {
  const [searchQuery, setSearchQuery] = useState('');

  const filteredBlocks = useMemo(() => {
    const q = searchQuery.trim().toLocaleLowerCase('az');
    if (!q) return blocks;
    return blocks.filter((b) => b.text.toLocaleLowerCase('az').includes(q));
  }, [blocks, searchQuery]);

  return (
    <aside
      aria-label="Altyazı Düzenleyici"
      className="w-full lg:w-[390px] xl:w-[420px] shrink-0 border-t lg:border-t-0 lg:border-l border-[#222733] bg-[#101319] flex flex-col min-h-[420px] lg:min-h-0"
    >
      <div className="px-4 py-3.5 border-b border-[#222733] flex items-center justify-between gap-3">
        <div className="flex items-baseline gap-2 min-w-0">
          <h2 className="font-display text-sm font-semibold text-slate-100 whitespace-nowrap">
            Altyazı Blokları
          </h2>
          <span className="text-xs text-slate-400 font-mono tabular-nums whitespace-nowrap">
            {blocks.length} satır
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onImportSrtClick}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-[#252B38] bg-[#161A23] text-slate-200 hover:bg-[#1E2430] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileUp className="w-3.5 h-3.5" aria-hidden="true" />
            <span>SRT Yükle</span>
          </button>

          <button
            type="button"
            onClick={onExportSrt}
            disabled={blocks.length === 0}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-[#252B38] bg-[#161A23] text-slate-200 hover:bg-[#1E2430] disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>SRT İndir</span>
          </button>
        </div>
      </div>

      <div className="px-4 py-2.5 border-b border-[#1B202B] flex items-center gap-2">
        <div className="relative flex-1">
          <Search
            className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Altyazı içinde ara..."
            aria-label="Altyazı içinde ara"
            className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#0B0D11] border border-[#252B38] rounded-md text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
          />
        </div>

        <button
          type="button"
          onClick={onAddBlock}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md bg-[#1B202C] text-slate-200 hover:bg-[#252C3B] border border-[#2B3242] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Ekle</span>
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-2" data-testid="subtitle-list">
        {blocks.length === 0 ? (
          <div className="py-14 px-4 text-center space-y-2">
            <p className="text-sm font-medium text-slate-300">Henüz altyazı bloğu yok</p>
            <p className="text-xs text-slate-500 leading-relaxed">
              Video yükleyip "Otomatik Altyazı Oluştur" düğmesine basın veya mevcut bir .srt dosyası içe aktarın.
            </p>
          </div>
        ) : filteredBlocks.length === 0 ? (
          <div className="py-10 px-4 text-center">
            <p className="text-xs text-slate-400">Aramanızla eşleşen altyazı bulunamadı.</p>
          </div>
        ) : (
          filteredBlocks.map((block, index) => {
            const isActive = currentTime >= block.start && currentTime <= block.end;
            return (
              <div
                key={block.id}
                data-testid={`subtitle-block-${index}`}
                className={`rounded-lg border p-2.5 transition-colors ${
                  isActive
                    ? 'bg-amber-400/[0.08] border-amber-400/50'
                    : 'bg-[#141821] border-[#212632] hover:border-[#2F3647]'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <button
                    type="button"
                    onClick={() => onSeek(block.start + 0.01)}
                    aria-label={`Zaman damgasına git: ${formatDisplayTime(block.start)}`}
                    className={`font-mono tabular-nums text-[11px] font-medium px-1.5 py-0.5 rounded transition-colors cursor-pointer ${
                      isActive
                        ? 'text-amber-300 bg-amber-400/15'
                        : 'text-slate-400 hover:text-slate-200 hover:bg-[#1E2432]'
                    }`}
                  >
                    {formatDisplayTime(block.start)} – {formatDisplayTime(block.end)}
                  </button>

                  <button
                    type="button"
                    onClick={() => onDeleteBlock(block.id)}
                    aria-label={`Altyazı bloğunu sil: ${block.text}`}
                    className="p-1 rounded text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>

                <textarea
                  rows={2}
                  value={block.text}
                  onFocus={() => onSeek(block.start + 0.01)}
                  onChange={(e) => onUpdateBlockText(block.id, e.target.value)}
                  aria-label={`Altyazı metni ${index + 1}`}
                  className="w-full resize-none bg-[#0B0D11] border border-[#252B38] rounded-md px-2.5 py-1.5 text-sm text-slate-100 leading-snug focus:outline-none focus:border-amber-400"
                />
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
};
