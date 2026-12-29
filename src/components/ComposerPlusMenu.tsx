import React, { useState } from 'react';
import {
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Code2,
  Globe,
  Image as ImageIcon,
  Layers,
  Paperclip,
  Plus,
  Puzzle,
  Sparkles,
  Telescope,
} from 'lucide-react';
import type { ActiveChatMode } from './ChatGPTSidebar.tsx';

interface ComposerPlusMenuProps {
  disabled?: boolean;
  onTriggerCamera: () => void;
  onTriggerPhotos: () => void;
  onTriggerFiles: () => void;
  webSearch: boolean;
  onToggleWebSearch: () => void;
  deepAnalysis: boolean;
  onToggleDeepAnalysis: () => void;
  activeMode: ActiveChatMode;
  onChangeMode: (mode: ActiveChatMode) => void;
  buttonSize?: 'sm' | 'md';
}

export function ComposerPlusMenu({
  disabled = false,
  onTriggerCamera,
  onTriggerPhotos,
  onTriggerFiles,
  webSearch,
  onToggleWebSearch,
  deepAnalysis,
  onToggleDeepAnalysis,
  activeMode,
  onChangeMode,
  buttonSize = 'md',
}: ComposerPlusMenuProps) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<'main' | 'plugins'>('main');

  const close = () => {
    setOpen(false);
    setView('main');
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => {
          setView('main');
          setOpen((v) => !v);
        }}
        disabled={disabled}
        title="Plus d’options"
        aria-label="Plus d’options"
        aria-expanded={open}
        className={`inline-flex items-center justify-center rounded-full text-[#3D3D3D] transition-all hover:bg-black/8 dark:text-[#ECECEC] dark:hover:bg-white/10 ${
          buttonSize === 'sm' ? 'h-8 w-8' : 'h-9 w-9'
        } ${open ? 'rotate-45 bg-black/10 dark:bg-white/15' : ''}`}
      >
        <Plus className={buttonSize === 'sm' ? 'h-[17px] w-[17px]' : 'h-[19px] w-[19px]'} />
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={close} />
          <div className="absolute bottom-full left-0 z-40 mb-2.5 w-64 rounded-2xl border border-black/10 bg-white p-1.5 shadow-2xl dark:border-white/10 dark:bg-[#2F2F2F]">
            {view === 'main' ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    onTriggerCamera();
                    close();
                  }}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[14px] text-[#0D0D0D] transition-colors hover:bg-black/6 dark:text-[#ECECEC] dark:hover:bg-white/10"
                >
                  <Camera className="h-[18px] w-[18px] shrink-0 text-[#5D5D5D] dark:text-[#B4B4B4]" />
                  <span>Appareil photo</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onTriggerPhotos();
                    close();
                  }}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[14px] text-[#0D0D0D] transition-colors hover:bg-black/6 dark:text-[#ECECEC] dark:hover:bg-white/10"
                >
                  <ImageIcon className="h-[18px] w-[18px] shrink-0 text-[#5D5D5D] dark:text-[#B4B4B4]" />
                  <span>Photos</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onTriggerFiles();
                    close();
                  }}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[14px] text-[#0D0D0D] transition-colors hover:bg-black/6 dark:text-[#ECECEC] dark:hover:bg-white/10"
                >
                  <Paperclip className="h-[18px] w-[18px] shrink-0 text-[#5D5D5D] dark:text-[#B4B4B4]" />
                  <span>Fichiers</span>
                </button>

                <div className="my-1.5 border-t border-black/8 dark:border-white/10" />

                <button
                  type="button"
                  onClick={() => setView('plugins')}
                  className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-[14px] text-[#0D0D0D] transition-colors hover:bg-black/6 dark:text-[#ECECEC] dark:hover:bg-white/10"
                >
                  <span className="flex items-center gap-3">
                    <Puzzle className="h-[18px] w-[18px] shrink-0 text-[#5D5D5D] dark:text-[#B4B4B4]" />
                    <span>Plugins</span>
                  </span>
                  <ChevronRight className="h-4 w-4 text-[#8E8E8E]" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onToggleDeepAnalysis();
                    close();
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-[14px] text-[#0D0D0D] transition-colors hover:bg-black/6 dark:text-[#ECECEC] dark:hover:bg-white/10"
                >
                  <span className="flex items-center gap-3">
                    <Telescope className="h-[18px] w-[18px] shrink-0 text-[#5D5D5D] dark:text-[#B4B4B4]" />
                    <span>Analyser en profondeur</span>
                  </span>
                  {deepAnalysis && <Check className="h-4 w-4 shrink-0 text-[#0D0D0D] dark:text-[#ECECEC]" />}
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setView('main')}
                  className="mb-1 flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-[13px] font-semibold text-[#5D5D5D] transition-colors hover:bg-black/6 dark:text-[#B4B4B4] dark:hover:bg-white/10"
                >
                  <ChevronLeft className="h-4 w-4" />
                  <span>Plugins</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onToggleWebSearch();
                    close();
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-[14px] text-[#0D0D0D] transition-colors hover:bg-black/6 dark:text-[#ECECEC] dark:hover:bg-white/10"
                >
                  <span className="flex items-center gap-3">
                    <Globe className="h-[18px] w-[18px] shrink-0 text-[#5D5D5D] dark:text-[#B4B4B4]" />
                    <span>Recherche web</span>
                  </span>
                  {webSearch && <Check className="h-4 w-4 text-[#0D0D0D] dark:text-[#ECECEC]" />}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onChangeMode('gauth');
                    close();
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-[14px] text-[#0D0D0D] transition-colors hover:bg-black/6 dark:text-[#ECECEC] dark:hover:bg-white/10"
                >
                  <span className="flex items-center gap-3">
                    <Layers className="h-[18px] w-[18px] shrink-0 text-[#5D5D5D] dark:text-[#B4B4B4]" />
                    <span>TDBG OMNI</span>
                  </span>
                  {activeMode === 'gauth' && <Check className="h-4 w-4 text-[#0D0D0D] dark:text-[#ECECEC]" />}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onChangeMode('developer');
                    close();
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-[14px] text-[#0D0D0D] transition-colors hover:bg-black/6 dark:text-[#ECECEC] dark:hover:bg-white/10"
                >
                  <span className="flex items-center gap-3">
                    <Code2 className="h-[18px] w-[18px] shrink-0 text-[#5D5D5D] dark:text-[#B4B4B4]" />
                    <span>TDBG Code</span>
                  </span>
                  {activeMode === 'developer' && <Check className="h-4 w-4 text-[#0D0D0D] dark:text-[#ECECEC]" />}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onChangeMode('fusion');
                    close();
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-[14px] text-[#0D0D0D] transition-colors hover:bg-black/6 dark:text-[#ECECEC] dark:hover:bg-white/10"
                >
                  <span className="flex items-center gap-3">
                    <Sparkles className="h-[18px] w-[18px] shrink-0 text-[#5D5D5D] dark:text-[#B4B4B4]" />
                    <span>TDBG ASTRA.2.0</span>
                  </span>
                  {activeMode === 'fusion' && <Check className="h-4 w-4 text-[#0D0D0D] dark:text-[#ECECEC]" />}
                </button>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
