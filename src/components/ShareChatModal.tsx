import { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, Link2, Loader2, LogIn, Share2, X } from 'lucide-react';
import { copyPromptText, sharePromptText } from '../lib/promptActions.ts';

interface ShareChatModalProps {
  open: boolean;
  title: string;
  messageCount: number;
  signedIn: boolean;
  shareUrl: string | null;
  loading: boolean;
  error: string | null;
  onCreateLink: () => void;
  onOpenAuth: () => void;
  onCopyTextFallback: () => Promise<void>;
  onClose: () => void;
}

export function ShareChatModal({
  open,
  title,
  messageCount,
  signedIn,
  shareUrl,
  loading,
  error,
  onCreateLink,
  onOpenAuth,
  onCopyTextFallback,
  onClose,
}: ShareChatModalProps) {
  const [copied, setCopied] = useState(false);
  const [copiedText, setCopiedText] = useState(false);

  useEffect(() => {
    if (!open) {
      setCopied(false);
      setCopiedText(false);
    }
  }, [open]);

  if (!open) return null;

  const handleCopyLink = async () => {
    if (!shareUrl) return;
    const ok = await copyPromptText(shareUrl);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleNativeShare = async () => {
    if (!shareUrl) return;
    await sharePromptText(`${title}\n${shareUrl}`, title);
  };

  const handleCopyConversation = async () => {
    await onCopyTextFallback();
    setCopiedText(true);
    window.setTimeout(() => setCopiedText(false), 2000);
  };

  return (
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-chat-title"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-md rounded-3xl border border-black/10 bg-white p-6 shadow-2xl dark:border-white/10 dark:bg-[#2F2F2F]"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Fermer"
          className="absolute right-4 top-4 inline-flex h-8 w-8 items-center justify-center rounded-full text-[#8E8E8E] transition-colors hover:bg-black/5 hover:text-[#0D0D0D] dark:hover:bg-white/10 dark:hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-black/6 text-[#0D0D0D] dark:bg-white/10 dark:text-[#ECECEC]">
          <Link2 className="h-5 w-5" />
        </div>

        <h2
          id="share-chat-title"
          className="text-[18px] font-semibold text-[#0D0D0D] dark:text-white"
        >
          Partager le lien de ce chat
        </h2>
        <p className="mt-1 text-[13.5px] leading-relaxed text-[#5D5D5D] dark:text-[#B4B4B4]">
          Toute personne disposant de ce lien pourra consulter cette conversation ({messageCount}{' '}
          {messageCount > 1 ? 'messages' : 'message'}) sans modifier votre original.
        </p>

        <div className="mt-4 rounded-2xl border border-black/8 bg-[#F7F7F8] px-3.5 py-2.5 text-[13px] font-medium text-[#0D0D0D] dark:border-white/10 dark:bg-[#212121] dark:text-[#ECECEC]">
          <p className="truncate">{title || 'Conversation TDBG AI'}</p>
        </div>

        {error && (
          <p className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-[12.5px] text-red-700 dark:bg-red-500/10 dark:text-red-300">
            {error}
          </p>
        )}

        {!signedIn ? (
          <div className="mt-5 flex flex-col gap-2">
            <button
              type="button"
              onClick={onOpenAuth}
              className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#0D0D0D] px-5 py-2.5 text-[14px] font-semibold text-white hover:opacity-90 dark:bg-white dark:text-[#0D0D0D]"
            >
              <LogIn className="h-4 w-4" />
              Se connecter pour créer un lien
            </button>
            <button
              type="button"
              onClick={handleCopyConversation}
              className="inline-flex w-full items-center justify-center gap-2 rounded-full border border-black/12 px-5 py-2.5 text-[13.5px] font-medium text-[#0D0D0D] hover:bg-black/5 dark:border-white/15 dark:text-white dark:hover:bg-white/10"
            >
              {copiedText ? <Check className="h-4 w-4 text-[#0D0D0D] dark:text-[#ECECEC]" /> : <Copy className="h-4 w-4" />}
              {copiedText ? 'Texte copié !' : 'Copier le texte du chat'}
            </button>
          </div>
        ) : shareUrl ? (
          <div className="mt-4 space-y-3">
            <div className="flex items-center gap-2 rounded-2xl border border-black/10 bg-white px-3 py-2 dark:border-white/15 dark:bg-[#212121]">
              <a
                href={shareUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="min-w-0 flex-1 truncate text-[13px] font-medium text-[#0D0D0D] underline decoration-black/25 underline-offset-2 hover:decoration-black dark:text-[#ECECEC] dark:decoration-white/25 dark:hover:decoration-white"
              >
                {(() => {
                  try {
                    const u = new URL(shareUrl);
                    const id = u.searchParams.get('share');
                    return id ? `TDBG-AI.com/?share=${id}` : 'TDBG-AI.com';
                  } catch {
                    return 'TDBG-AI.com';
                  }
                })()}
              </a>
              <button
                type="button"
                onClick={handleCopyLink}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#0D0D0D] px-3.5 py-1.5 text-[12.5px] font-medium text-white hover:opacity-90 dark:bg-white dark:text-[#0D0D0D]"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? 'Copié' : 'Copier'}
              </button>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleNativeShare}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full border border-black/12 px-4 py-2 text-[13px] font-medium text-[#0D0D0D] hover:bg-black/5 dark:border-white/15 dark:text-white dark:hover:bg-white/10"
              >
                <Share2 className="h-3.5 w-3.5" />
                Partager
              </button>
              <a
                href={shareUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full border border-black/12 px-4 py-2 text-[13px] font-medium text-[#0D0D0D] hover:bg-black/5 dark:border-white/15 dark:text-white dark:hover:bg-white/10"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Ouvrir le lien
              </a>
            </div>
          </div>
        ) : (
          <div className="mt-5">
            {loading ? (
              <div className="flex items-center justify-center gap-2 rounded-2xl border border-black/10 bg-[#F7F7F8] px-4 py-3 text-[14px] font-medium text-[#0D0D0D] dark:border-white/10 dark:bg-[#212121] dark:text-[#ECECEC]">
                <Loader2 className="h-4 w-4 animate-spin text-[#5D5D5D] dark:text-[#B4B4B4]" />
                <span>Création du lien de ce chat…</span>
              </div>
            ) : (
              <button
                type="button"
                onClick={onCreateLink}
                className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#0D0D0D] px-5 py-3 text-[14px] font-semibold text-white hover:opacity-90 dark:bg-white dark:text-[#0D0D0D]"
              >
                <Link2 className="h-4 w-4" />
                {error ? 'Réessayer de créer le lien' : 'Créer le lien public'}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
