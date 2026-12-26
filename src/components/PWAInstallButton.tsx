import React, { useState } from 'react';
import { Download, Smartphone, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall.ts';

export function PWAInstallButton() {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className="inline-flex items-center gap-1.5 rounded-full bg-[#2563EB] px-3 py-1.5 text-[12.5px] font-medium text-white transition-colors hover:bg-[#1D4ED8] whitespace-nowrap shrink-0"
      >
        <Download className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Installer l&apos;app</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="inline-flex items-center gap-1.5 rounded-full border border-[#2563EB]/40 px-3 py-1.5 text-[12.5px] font-medium text-[#2563EB] transition-colors hover:bg-[#2563EB]/10 dark:border-[#38BDF8]/40 dark:text-[#38BDF8] whitespace-nowrap shrink-0"
        >
          <Smartphone className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Installer</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
            <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-white p-6 shadow-2xl dark:bg-[#2F2F2F]">
              <div className="flex items-start justify-between gap-2">
                <h3 className="text-base font-semibold text-[#0D0D0D] dark:text-white">
                  Installer TDBG AI sur iPhone / iPad
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="rounded-lg p-1 text-[#8E8E8E] hover:bg-black/5 dark:hover:bg-white/10"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <ol className="mt-3 space-y-2 text-sm text-[#3D3D3D] dark:text-[#D4D4D4]">
                <li>1. Appuyez sur le bouton <strong>Partager</strong> dans Safari.</li>
                <li>2. Faites défiler et choisissez <strong>Sur l&apos;écran d&apos;accueil</strong>.</li>
                <li>3. Appuyez sur <strong>Ajouter</strong> : TDBG AI s&apos;ouvrira comme une app native.</li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 w-full rounded-full bg-[#2563EB] py-2 text-sm font-medium text-white hover:bg-[#1D4ED8]"
              >
                Compris
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-full bg-amber-500 px-3.5 py-1.5 text-xs font-medium text-white shadow-lg">
      <WifiOff className="h-3.5 w-3.5" />
      <span>Hors ligne — vos messages seront envoyés automatiquement dès la reconnexion.</span>
    </div>
  );
}
