import React, { useState } from 'react';
import {
  ArrowRight,
  Award,
  Check,
  Code2,
  Copy,
  ExternalLink,
  GitMerge,
  Globe,
  Layers,
  Lock,
  MessageCircle,
  Mic,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { ASSETS } from '../lib/constants.ts';
import { copyPromptText } from '../lib/promptActions.ts';
import { TdbgCompanion } from './TdbgCompanion.tsx';

interface AboutTdbgGroupViewProps {
  onStartChat: () => void;
}

const APP_PUBLIC_URL = 'https://ais-pre-qngm24veu7dldhep5c3e6i-944423250438.europe-west2.run.app';
const WHATSAPP_DISPLAY = '+226 05 99 14 88';
const WHATSAPP_URL = 'https://wa.me/22605991488';

const ECOSYSTEM_ITEMS = [
  {
    icon: Sparkles,
    title: 'TDBG AI',
    description:
      'Assistant universel textuel, explicatif, rédactionnel et illustratif pour répondre clairement à chaque besoin du quotidien.',
  },
  {
    icon: GitMerge,
    title: 'TDBG ASTRA.2.0',
    description:
      'Accompagnement pédagogique complet avec résolution étape par étape, équations LaTeX impeccables, quiz et fiches de révision.',
  },
  {
    icon: Layers,
    title: 'TDBG OMNI',
    description:
      'Création rapide d’images et schémas visuels enregistrables directement dans la galerie, modifiables et partageables en un clic.',
  },
  {
    icon: Code2,
    title: 'TDBG Code',
    description:
      'Génération et explication de code HTML, React, TypeScript et Python avec aperçu interactif en direct.',
  },
  {
    icon: Globe,
    title: 'Recherche web en direct',
    description:
      'Synthèse rapide et sourcée à partir d’articles récents et de références vérifiables.',
  },
  {
    icon: Mic,
    title: 'Voix & lecture audio',
    description:
      'Mode vocal bidirectionnel en temps réel, dictée instantanée et lecture vocale réactive des réponses.',
  },
];

export const AboutTdbgGroupView = React.memo(function AboutTdbgGroupView({
  onStartChat,
}: AboutTdbgGroupViewProps) {
  const [copied, setCopied] = useState(false);
  const [copiedWa, setCopiedWa] = useState(false);

  const handleCopyUrl = async () => {
    const ok = await copyPromptText(APP_PUBLIC_URL);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleCopyWhatsApp = async () => {
    const ok = await copyPromptText('+226 05991488');
    if (ok) {
      setCopiedWa(true);
      window.setTimeout(() => setCopiedWa(false), 1800);
    }
  };

  return (
    <div className="relative flex-1 overflow-y-auto px-4 pb-16 pt-6 sm:px-6">
      {/* Subtle animated ambient glows */}
      <div
        aria-hidden="true"
        className="tdbg-ambient-orb pointer-events-none fixed left-[15%] top-[18%] h-72 w-72 rounded-full bg-emerald-500/10 blur-3xl dark:bg-emerald-500/12"
      />
      <div
        aria-hidden="true"
        className="tdbg-ambient-orb-alt pointer-events-none fixed bottom-[12%] right-[10%] h-80 w-80 rounded-full bg-sky-500/10 blur-3xl dark:bg-sky-500/12"
      />

      <div className="relative mx-auto max-w-[768px] space-y-8">
        {/* Hero with animated TDBG alpha */}
        <section className="relative overflow-hidden rounded-3xl border border-black/10 bg-[#020806] text-white shadow-xl dark:border-white/10">
          <img
            src={ASSETS.emblem}
            alt="TDBG GROUP"
            className="splash-ken-burns h-60 w-full object-cover object-center opacity-75 sm:h-72"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#020806] via-[#020806]/58 to-transparent" />
          <div className="absolute right-4 top-4 sm:right-6 sm:top-6">
            <TdbgCompanion size="md" labelText="TDBG alpha" />
          </div>
          <div className="absolute inset-x-0 bottom-0 p-6 sm:p-8">
            <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-[#38BDF8]">
              À propos de TDBG GROUP
            </p>
            <h1 className="mt-1.5 text-[28px] font-semibold leading-tight tracking-[-0.02em] sm:text-[34px]">
              TDBG AI · Bien plus qu’une IA
            </h1>
            <p className="mt-2 max-w-xl text-[15px] leading-relaxed text-white/85">
              Imaginer l’impossible, explorer le possible.
            </p>
          </div>
        </section>

        {/* Founder Attribution Card */}
        <section className="relative overflow-hidden rounded-3xl border border-emerald-500/25 bg-gradient-to-br from-emerald-500/10 via-sky-500/8 to-amber-500/10 p-6 dark:border-emerald-400/25 dark:from-emerald-500/14 dark:via-sky-500/10 dark:to-amber-500/12">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
            <div className="shrink-0">
              <TdbgCompanion active size="md" labelText="Fondation" />
            </div>
            <div className="space-y-2.5">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-white/80 px-3 py-1 text-[11.5px] font-semibold uppercase tracking-wide text-emerald-700 dark:bg-white/10 dark:text-emerald-300">
                <Award className="h-3.5 w-3.5" />
                Fondation &amp; Origine
              </div>
              <h2 className="text-[21px] font-semibold tracking-[-0.015em] text-[#0D0D0D] dark:text-[#ECECEC]">
                Fondé par TDBG FOUNDATION
              </h2>
              <p className="text-[15.5px] leading-[1.7] text-[#2D2D2D] dark:text-[#E2E2E2]">
                <strong>TDBG AI</strong> a été fondé par <strong>TDBG FOUNDATION</strong>, dont le
                PDG est <strong>M. TIENDREBEOGO</strong>. La plateforme a été créée en{' '}
                <strong>décembre 2026</strong> au <strong>Burkina Faso</strong>, alors qu’il avait
                seulement <strong>17 ans</strong>, avec la vision de rendre l’intelligence
                artificielle innovante, utile et accessible à tous.
              </p>
              <div className="flex flex-wrap gap-2 pt-1 text-[12.5px] font-medium">
                <span className="rounded-full bg-white/75 px-3 py-1 text-[#0D0D0D] dark:bg-white/10 dark:text-white">
                  PDG : M. TIENDREBEOGO
                </span>
                <span className="rounded-full bg-white/75 px-3 py-1 text-[#0D0D0D] dark:bg-white/10 dark:text-white">
                  Créé en décembre 2026
                </span>
                <span className="rounded-full bg-white/75 px-3 py-1 text-[#0D0D0D] dark:bg-white/10 dark:text-white">
                  Créé au Burkina Faso
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* Mission */}
        <section className="space-y-3">
          <h2 className="text-[20px] font-semibold tracking-[-0.015em] text-[#0D0D0D] dark:text-[#ECECEC]">
            Notre vision
          </h2>
          <p className="text-[16px] leading-[1.75] text-[#3D3D3D] dark:text-[#D4D4D4]">
            <strong>TDBG GROUP</strong> et <strong>TDBG FOUNDATION</strong> conçoivent des outils
            d’intelligence artificielle rapides, intuitifs et élégants pour accompagner les
            étudiants, créateurs, développeurs et professionnels. Aux côtés de notre robot animé{' '}
            <strong>TDBG ALPHA</strong>, notre ambition est de réunir dans une expérience fluide la compréhension de documents, la recherche d’informations récentes, la création
            visuelle et l’apprentissage interactif.
          </p>
        </section>

        {/* Ecosystem */}
        <section className="space-y-4">
          <h2 className="text-[20px] font-semibold tracking-[-0.015em] text-[#0D0D0D] dark:text-[#ECECEC]">
            L’écosystème TDBG
          </h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {ECOSYSTEM_ITEMS.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.title}
                  className="group rounded-2xl border border-black/10 bg-[#F9F9F9]/90 p-4 transition-all hover:-translate-y-0.5 hover:border-emerald-500/35 hover:shadow-md dark:border-white/10 dark:bg-[#171717]/90"
                >
                  <div className="mb-2.5 flex h-9 w-9 items-center justify-center rounded-xl bg-[#0D0D0D] text-white transition-transform group-hover:scale-105 dark:bg-white dark:text-[#0D0D0D]">
                    <Icon className="h-[18px] w-[18px]" />
                  </div>
                  <h3 className="text-[15.5px] font-semibold text-[#0D0D0D] dark:text-[#ECECEC]">
                    {item.title}
                  </h3>
                  <p className="mt-1 text-[14px] leading-relaxed text-[#5D5D5D] dark:text-[#B4B4B4]">
                    {item.description}
                  </p>
                </div>
              );
            })}
          </div>
        </section>

        {/* Confidentiality & Contact Foundation */}
        <section className="rounded-2xl border border-black/10 bg-[#F9F9F9]/90 p-5 dark:border-white/10 dark:bg-[#171717]/90">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div className="space-y-1.5">
              <h2 className="flex items-center gap-1.5 text-[16px] font-semibold text-[#0D0D0D] dark:text-[#ECECEC]">
                Technologie propriétaire &amp; contact
                <Lock className="h-3.5 w-3.5 text-[#8E8E8E]" />
              </h2>
              <p className="text-[14px] leading-relaxed text-[#5D5D5D] dark:text-[#B4B4B4]">
                L’architecture interne et le code source de <strong>TDBG AI</strong> appartiennent
                exclusivement à <strong>TDBG FOUNDATION</strong> et ne sont pas publics. Vous
                souhaitez savoir comment créer ce genre d’application ou collaborer avec{' '}
                <strong>TDBG GROUP</strong> ? Contactez-nous directement sur WhatsApp :
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-2">
                <a
                  href={WHATSAPP_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 rounded-full bg-[#25D366] px-4 py-2 text-[13px] font-semibold text-white shadow-sm transition-transform hover:scale-[1.02] hover:bg-[#1EBE5D]"
                >
                  <MessageCircle className="h-4 w-4" />
                  <span>WhatsApp · {WHATSAPP_DISPLAY}</span>
                </a>
                <button
                  type="button"
                  onClick={handleCopyWhatsApp}
                  className="inline-flex items-center gap-1.5 rounded-full border border-black/15 px-3.5 py-2 text-[12.5px] font-medium text-[#0D0D0D] transition-colors hover:bg-black/5 dark:border-white/15 dark:text-[#ECECEC] dark:hover:bg-white/10"
                >
                  {copiedWa ? <Check className="h-3.5 w-3.5 text-[#10A37F]" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>{copiedWa ? 'Numéro copié' : 'Copier le numéro'}</span>
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Direct Access URL */}
        <section className="rounded-2xl border border-black/10 bg-[#F9F9F9]/90 p-5 dark:border-white/10 dark:bg-[#171717]/90">
          <h2 className="text-[16px] font-semibold text-[#0D0D0D] dark:text-[#ECECEC]">
            Accéder à TDBG AI depuis n’importe quel navigateur
          </h2>
          <p className="mt-1 text-[14px] text-[#5D5D5D] dark:text-[#B4B4B4]">
            Copiez ou ouvrez directement l’adresse officielle ci-dessous :
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-black/10 bg-white px-3 py-2 dark:border-white/10 dark:bg-[#212121]">
            <a
              href={APP_PUBLIC_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="min-w-0 flex-1 truncate text-[13.5px] font-medium text-[#0D0D0D] underline decoration-black/25 underline-offset-2 hover:decoration-black dark:text-[#ECECEC] dark:decoration-white/25 dark:hover:decoration-white"
            >
              {APP_PUBLIC_URL}
            </a>
            <button
              type="button"
              onClick={handleCopyUrl}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#0D0D0D] px-3 py-1.5 text-[12.5px] font-medium text-white transition-opacity hover:opacity-90 dark:bg-white dark:text-[#0D0D0D]"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copied ? 'Copié' : 'Copier'}</span>
            </button>
            <a
              href={APP_PUBLIC_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-black/15 px-3 py-1.5 text-[12.5px] font-medium text-[#0D0D0D] transition-colors hover:bg-black/5 dark:border-white/15 dark:text-[#ECECEC] dark:hover:bg-white/10"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>Ouvrir</span>
            </a>
          </div>
        </section>

        {/* CTA */}
        <div className="flex justify-center pt-2">
          <button
            type="button"
            onClick={onStartChat}
            className="inline-flex items-center gap-2 rounded-full bg-[#0D0D0D] px-6 py-3 text-[14px] font-semibold text-white transition-transform hover:scale-[1.02] hover:opacity-95 dark:bg-white dark:text-[#0D0D0D]"
          >
            <span>Démarrer un nouveau chat avec TDBG alpha</span>
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
});
