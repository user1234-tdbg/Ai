import { useEffect, useState } from 'react';
import {
  AudioLines,
  Calculator,
  Check,
  ChevronDown,
  FileDown,
  FileEdit,
  FileText,
  Globe,
  ImagePlus,
  LineChart,
  PenSquare,
  SlidersHorizontal,
  Telescope,
} from 'lucide-react';

interface HeaderToolsMenuProps {
  onOpenPlotter: (tab: 'plot' | 'calc') => void;
  webSearch: boolean;
  onToggleWebSearch: () => void;
  deepAnalysis: boolean;
  onToggleDeepAnalysis: () => void;
  imageMode: boolean;
  onToggleImageMode: () => void;
  onOpenVoice: () => void;
  onNewChat: () => void;
  hasAssistantReply: boolean;
  onOpenCanvas: () => void;
  onExportPdf: () => void;
  onExportWord: () => void;
}

/**
 * ChatGPT-style unified header Tools popover combining TDBG AI's math tools
 * (graph plotter & scientific calculator) with ChatGPT core chat actions.
 */
export function HeaderToolsMenu({
  onOpenPlotter,
  webSearch,
  onToggleWebSearch,
  deepAnalysis,
  onToggleDeepAnalysis,
  imageMode,
  onToggleImageMode,
  onOpenVoice,
  onNewChat,
  hasAssistantReply,
  onOpenCanvas,
  onExportPdf,
  onExportWord,
}: HeaderToolsMenuProps) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  const close = () => setOpen(false);

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        title="Outils (Traceur, Calculatrice, Recherche, Canvas, Vocal, Export…)"
        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-[13px] font-medium transition-colors whitespace-nowrap ${
          open
            ? 'border-black/20 bg-black/8 text-[#0D0D0D] dark:border-white/25 dark:bg-[#2F2F2F] dark:text-white'
            : 'border-black/10 text-[#0D0D0D] hover:bg-black/5 dark:border-white/12 dark:text-[#ECECEC] dark:hover:bg-[#2F2F2F]'
        }`}
      >
        <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
        <span className="hidden sm:inline">Outils</span>
        <ChevronDown
          className={`hidden h-3 w-3 shrink-0 text-[#8E8E8E] transition-transform sm:inline ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={close} />
          <div
            role="menu"
            aria-label="Menu des outils"
            className="absolute right-0 top-full z-40 mt-1.5 w-64 max-w-[calc(100vw-24px)] rounded-2xl border border-black/10 bg-white p-1.5 shadow-2xl dark:border-white/10 dark:bg-[#2F2F2F]"
          >
            {/* Maths & Sciences tools */}
            <p className="px-3 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#8E8E8E]">
              Maths &amp; Sciences
            </p>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onOpenPlotter('plot');
                close();
              }}
              className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-[13.5px] text-[#0D0D0D] transition-colors hover:bg-black/6 dark:text-[#ECECEC] dark:hover:bg-white/10"
            >
              <LineChart className="h-4 w-4 shrink-0 text-[#5D5D5D] dark:text-[#B4B4B4]" />
              <span>Traceur de courbes</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onOpenPlotter('calc');
                close();
              }}
              className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-[13.5px] text-[#0D0D0D] transition-colors hover:bg-black/6 dark:text-[#ECECEC] dark:hover:bg-white/10"
            >
              <Calculator className="h-4 w-4 shrink-0 text-[#5D5D5D] dark:text-[#B4B4B4]" />
              <span>Calculatrice scientifique</span>
            </button>

            <div className="my-1.5 border-t border-black/8 dark:border-white/10" />

            {/* Core ChatGPT capabilities */}
            <p className="px-3 pb-1 pt-0.5 text-[11px] font-semibold uppercase tracking-wide text-[#8E8E8E]">
              Modes &amp; Création
            </p>
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={webSearch}
              onClick={() => {
                onToggleWebSearch();
                close();
              }}
              className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-[13.5px] text-[#0D0D0D] transition-colors hover:bg-black/6 dark:text-[#ECECEC] dark:hover:bg-white/10"
            >
              <span className="flex items-center gap-3">
                <Globe className="h-4 w-4 shrink-0 text-[#5D5D5D] dark:text-[#B4B4B4]" />
                <span>Recherche web</span>
              </span>
              {webSearch && <Check className="h-4 w-4 shrink-0 text-[#0D0D0D] dark:text-white" />}
            </button>
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={deepAnalysis}
              onClick={() => {
                onToggleDeepAnalysis();
                close();
              }}
              className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-[13.5px] text-[#0D0D0D] transition-colors hover:bg-black/6 dark:text-[#ECECEC] dark:hover:bg-white/10"
            >
              <span className="flex items-center gap-3">
                <Telescope className="h-4 w-4 shrink-0 text-[#5D5D5D] dark:text-[#B4B4B4]" />
                <span>Analyse approfondie</span>
              </span>
              {deepAnalysis && <Check className="h-4 w-4 shrink-0 text-[#0D0D0D] dark:text-white" />}
            </button>
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={imageMode}
              onClick={() => {
                onToggleImageMode();
                close();
              }}
              className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-[13.5px] text-[#0D0D0D] transition-colors hover:bg-black/6 dark:text-[#ECECEC] dark:hover:bg-white/10"
            >
              <span className="flex items-center gap-3">
                <ImagePlus className="h-4 w-4 shrink-0 text-[#5D5D5D] dark:text-[#B4B4B4]" />
                <span>Créer une image</span>
              </span>
              {imageMode && <Check className="h-4 w-4 shrink-0 text-[#0D0D0D] dark:text-white" />}
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onOpenVoice();
                close();
              }}
              className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-[13.5px] text-[#0D0D0D] transition-colors hover:bg-black/6 dark:text-[#ECECEC] dark:hover:bg-white/10"
            >
              <AudioLines className="h-4 w-4 shrink-0 text-[#5D5D5D] dark:text-[#B4B4B4]" />
              <span>Mode vocal en direct</span>
            </button>

            <div className="my-1.5 border-t border-black/8 dark:border-white/10" />

            {/* Workspace / Conversation actions */}
            <p className="px-3 pb-1 pt-0.5 text-[11px] font-semibold uppercase tracking-wide text-[#8E8E8E]">
              Discussion
            </p>
            {hasAssistantReply && (
              <>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onOpenCanvas();
                    close();
                  }}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-[13.5px] text-[#0D0D0D] transition-colors hover:bg-black/6 dark:text-[#ECECEC] dark:hover:bg-white/10"
                >
                  <FileEdit className="h-4 w-4 shrink-0 text-[#5D5D5D] dark:text-[#B4B4B4]" />
                  <span>Ouvrir dans Canvas</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onExportPdf();
                    close();
                  }}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-[13.5px] text-[#0D0D0D] transition-colors hover:bg-black/6 dark:text-[#ECECEC] dark:hover:bg-white/10"
                >
                  <FileDown className="h-4 w-4 shrink-0 text-[#5D5D5D] dark:text-[#B4B4B4]" />
                  <span>Exporter en PDF</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onExportWord();
                    close();
                  }}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-[13.5px] text-[#0D0D0D] transition-colors hover:bg-black/6 dark:text-[#ECECEC] dark:hover:bg-white/10"
                >
                  <FileText className="h-4 w-4 shrink-0 text-[#5D5D5D] dark:text-[#B4B4B4]" />
                  <span>Exporter en Word</span>
                </button>
              </>
            )}
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onNewChat();
                close();
              }}
              className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-[13.5px] text-[#0D0D0D] transition-colors hover:bg-black/6 dark:text-[#ECECEC] dark:hover:bg-white/10"
            >
              <PenSquare className="h-4 w-4 shrink-0 text-[#5D5D5D] dark:text-[#B4B4B4]" />
              <span>Nouvelle discussion</span>
            </button>
          </div>
        </>
      )}
    </div>
  );
}
