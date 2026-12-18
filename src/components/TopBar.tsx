import React from 'react';
import { Upload } from 'lucide-react';

export type StudioTab = 'studio' | 'live-translate';

interface TopBarProps {
  activeTab: StudioTab;
  onTabChange: (tab: StudioTab) => void;
  onTriggerVideoUpload: () => void;
  onTriggerSrtImport: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  activeTab,
  onTabChange,
  onTriggerVideoUpload,
  onTriggerSrtImport,
}) => {
  return (
    <header className="h-14 border-b border-[#222733] bg-[#0B0D11] px-3 sm:px-6 flex items-center justify-between gap-3 sm:gap-8 shrink-0">
      <a
        href="#studio"
        onClick={(e) => {
          e.preventDefault();
          onTabChange('studio');
        }}
        className="font-display text-base sm:text-lg font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-amber-400 rounded"
      >
        KlipSöz
      </a>

      <nav aria-label="Ana gezinme" className="flex items-center gap-3.5 sm:gap-7">
        <button
          type="button"
          onClick={() => onTabChange('studio')}
          aria-current={activeTab === 'studio' ? 'page' : undefined}
          className={`text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-amber-400 ${
            activeTab === 'studio'
              ? 'border-amber-400 text-slate-100'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <span className="sm:hidden">Stüdyo</span>
          <span className="hidden sm:inline">Altyazı Stüdyosu</span>
        </button>

        <button
          type="button"
          onClick={() => onTabChange('live-translate')}
          aria-current={activeTab === 'live-translate' ? 'page' : undefined}
          className={`text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-amber-400 ${
            activeTab === 'live-translate'
              ? 'border-amber-400 text-slate-100'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          Canlı Çeviri
        </button>

        <button
          type="button"
          onClick={onTriggerSrtImport}
          className="hidden md:inline-block text-sm font-medium whitespace-nowrap shrink-0 py-1 border-b-2 border-transparent text-slate-400 hover:text-slate-200 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-amber-400"
        >
          SRT İçe Aktar
        </button>
      </nav>

      <div className="shrink-0">
        <button
          type="button"
          onClick={onTriggerVideoUpload}
          className="inline-flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-1.5 sm:py-2 text-xs sm:text-sm font-semibold rounded-lg bg-amber-400 text-slate-950 hover:bg-amber-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
        >
          <Upload className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" aria-hidden="true" />
          <span>Video Seç</span>
        </button>
      </div>
    </header>
  );
};
