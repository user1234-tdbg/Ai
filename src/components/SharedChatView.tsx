import { useEffect, useState } from 'react';
import { ArrowRight, Loader2, Volume2, VolumeX } from 'lucide-react';
import type { Conversation } from '../types/tdbg.ts';
import { formatResponseDateTime } from '../lib/date.ts';
import { speakFullText, stopSpeaking } from '../lib/ttsPlayer.ts';
import { ASSETS } from '../lib/constants.ts';
import { GeneratedImageCard } from './GeneratedImageCard.tsx';
import { MarkdownRenderer, MathText } from './MarkdownRenderer.tsx';
import { TdbgCompanion } from './TdbgCompanion.tsx';

interface SharedChatViewProps {
  conversation: Conversation | null;
  loading: boolean;
  error: string | null;
  language: string;
  onContinue: (conv: Conversation) => void;
  onGoHome: () => void;
}

export function SharedChatView({
  conversation,
  loading,
  error,
  language,
  onContinue,
  onGoHome,
}: SharedChatViewProps) {
  const [speakingId, setSpeakingId] = useState<string | null>(null);

  useEffect(() => {
    return () => stopSpeaking();
  }, []);

  const handleToggleSpeak = (id: string, text: string) => {
    if (speakingId === id) {
      stopSpeaking();
      setSpeakingId(null);
      return;
    }
    setSpeakingId(id);
    speakFullText(text, language, {
      onEnd: () => setSpeakingId(null),
      onError: () => setSpeakingId(null),
    });
  };

  return (
    <div className="flex min-h-dvh w-full max-w-full flex-col overflow-x-hidden bg-white text-[#0D0D0D] dark:bg-[#212121] dark:text-[#ECECEC]">
      <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-black/8 bg-white/90 px-4 backdrop-blur-sm dark:border-white/10 dark:bg-[#212121]/90">
        <button
          type="button"
          onClick={onGoHome}
          className="inline-flex items-center gap-2 text-[15px] font-semibold tracking-tight"
        >
          <img
            src={ASSETS.emblem}
            alt="TDBG AI"
            className="h-7 w-7 rounded-lg object-cover"
          />
          <span>TDBG AI</span>
        </button>

        {conversation ? (
          <button
            type="button"
            onClick={() => onContinue(conversation)}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#0D0D0D] px-4 py-1.5 text-[13px] font-medium text-white hover:opacity-90 dark:bg-white dark:text-[#0D0D0D]"
          >
            <span>Continuer ce chat</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        ) : (
          <button
            type="button"
            onClick={onGoHome}
            className="rounded-full border border-black/15 px-3.5 py-1.5 text-[13px] font-medium hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10"
          >
            Ouvrir TDBG AI
          </button>
        )}
      </header>

      <main className="mx-auto w-full min-w-0 max-w-[768px] flex-1 overflow-x-hidden px-4 py-8">
        {loading ? (
          <div className="flex flex-col items-center justify-center py-24 text-[#8E8E8E]">
            <Loader2 className="h-7 w-7 animate-spin text-[#10A37F]" />
            <p className="mt-3 text-sm">Chargement de la conversation partagée…</p>
          </div>
        ) : error || !conversation ? (
          <div className="mx-auto max-w-md rounded-3xl border border-black/10 bg-[#F7F7F8] p-8 text-center dark:border-white/10 dark:bg-[#2A2A2A]">
            <h1 className="text-lg font-semibold">Lien introuvable</h1>
            <p className="mt-2 text-sm text-[#5D5D5D] dark:text-[#B4B4B4]">
              {error || 'Cette conversation partagée n’existe plus ou le lien est invalide.'}
            </p>
            <button
              type="button"
              onClick={onGoHome}
              className="mt-5 rounded-full bg-[#0D0D0D] px-5 py-2.5 text-sm font-medium text-white hover:opacity-90 dark:bg-white dark:text-[#0D0D0D]"
            >
              Retour à TDBG AI
            </button>
          </div>
        ) : (
          <>
            <div className="mb-8 flex flex-wrap items-center justify-between gap-4 border-b border-black/8 pb-4 dark:border-white/10">
              <div>
                <p className="text-[12px] font-medium uppercase tracking-wide text-[#8E8E8E]">
                  Conversation partagée · TDBG FOUNDATION
                </p>
                <h1 className="mt-1 text-2xl font-semibold tracking-tight">
                  {conversation.title}
                </h1>
              </div>
              <TdbgCompanion size="sm" labelText="TDBG alpha" />
            </div>

            <div className="space-y-7">
              {conversation.messages.map((msg) => {
                const isUser = msg.role === 'user';
                return (
                  <article
                    key={msg.id}
                    className={`flex w-full min-w-0 max-w-full flex-col ${isUser ? 'items-end' : 'items-start'}`}
                  >
                    {isUser ? (
                      <div className="min-w-0 max-w-[85%] overflow-hidden rounded-[24px] bg-[#F4F4F4] px-5 py-2.5 text-[16px] leading-[1.5] dark:bg-[#303030]">
                        <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]"><MathText text={msg.content} /></p>
                      </div>
                    ) : (
                      <div className="w-full min-w-0 max-w-full">
                        {msg.imageDataUrl && (
                          <GeneratedImageCard
                            imageDataUrl={msg.imageDataUrl}
                            alt={msg.content || 'Image partagée TDBG AI'}
                            fileBaseName={`tdbg-shared-${msg.id}`}
                          />
                        )}
                        {(!msg.imageDataUrl ||
                          (msg.content.trim().length > 0 &&
                            !/^(?:TDBG OMNI|Image générée|Illustration)/i.test(
                              msg.content.trim()
                            ))) && <MarkdownRenderer content={msg.content} />}
                        <div className="mt-2 flex flex-wrap items-center gap-2 text-[11.5px] text-[#8E8E8E]">
                          <button
                            type="button"
                            onClick={() => handleToggleSpeak(msg.id, msg.content)}
                            title={speakingId === msg.id ? 'Arrêter la lecture' : 'Écouter la réponse'}
                            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 hover:bg-black/5 dark:hover:bg-white/10 ${
                              speakingId === msg.id ? 'text-[#10A37F]' : ''
                            }`}
                          >
                            {speakingId === msg.id ? (
                              <VolumeX className="h-3.5 w-3.5" />
                            ) : (
                              <Volume2 className="h-3.5 w-3.5" />
                            )}
                            <span>{speakingId === msg.id ? 'Arrêter' : 'Écouter'}</span>
                          </button>
                          <time dateTime={new Date(msg.createdAt).toISOString()}>
                            {formatResponseDateTime(msg.createdAt, language)}
                          </time>
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </>
        )}
      </main>

      <footer className="border-t border-black/6 py-4 text-center text-[12px] text-[#8E8E8E] dark:border-white/8">
        TDBG AI · Fondé par TDBG FOUNDATION (PDG : M. TIENDREBEOGO)
      </footer>
    </div>
  );
}
