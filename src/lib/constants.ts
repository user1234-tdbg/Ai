import type { SubscriptionPlanId } from '../types/tdbg.ts';
import tdbgAiLogo from '../assets/images/tdbg_ai_blue_logo_1798101648133.jpg';

export const ASSETS = {
  emblem: tdbgAiLogo,
  welcomeBanner: '/src/assets/images/welcome_workspace_banner_1798021511083.jpg',
  studentCard: '/src/assets/images/student_study_card_1798021509531.jpg',
  documentCard: '/src/assets/images/document_lab_card_1798021509757.jpg',
};

export interface PlanDefinition {
  id: SubscriptionPlanId;
  name: string;
  tagline: string;
  priceMonthly: string;
  dailyMessages: number;
  dailyFusion: string;
  maxFileSize: string;
  features: string[];
  highlighted?: boolean;
}

export const PLANS: PlanDefinition[] = [
  {
    id: 'free',
    name: 'Gratuit',
    tagline: 'Pour découvrir TDBG AI',
    priceMonthly: '0 €',
    dailyMessages: 25,
    dailyFusion: '3 / jour',
    maxFileSize: '5 Mo',
    features: [
      'Chat intelligent en streaming',
      'Accès Gemini Helium connecté',
      'Espace Étudiant (explications & quiz)',
      'Analyse PDF, images et texte',
    ],
  },
  {
    id: 'standard',
    name: 'Standard',
    tagline: 'Pour un usage quotidien',
    priceMonthly: '12 €',
    dailyMessages: 120,
    dailyFusion: '15 / jour',
    maxFileSize: '10 Mo',
    features: [
      'Tous les modes spécialisés TDBG',
      'Mode Recherche web avec citations',
      'Support Word, Excel et PowerPoint',
      'Mémoire et instructions personnalisées',
    ],
  },
  {
    id: 'premium',
    name: 'Premium',
    tagline: 'Pour créateurs et pros',
    priceMonthly: '24 €',
    dailyMessages: 400,
    dailyFusion: '50 / jour',
    maxFileSize: '25 Mo',
    highlighted: true,
    features: [
      'Raisonnement approfondi prioritaire',
      'Mode Développeur & analyse avancée',
      'Connecteurs OpenAI & Anthropic (si clés serveur)',
      'Historique et bibliothèque étendus',
    ],
  },
  {
    id: 'ultimate',
    name: 'Ultimate',
    tagline: 'Pour équipes intensives',
    priceMonthly: '49 €',
    dailyMessages: 1500,
    dailyFusion: 'Illimité (fair use)',
    maxFileSize: '50 Mo',
    features: [
      'TDBG ASTRA.2.0 haute priorité',
      'Studio Image & schémas vectoriels',
      'Exports complets & personnalisation avancée',
      'Support technique prioritaire',
    ],
  },
];

export const COMPARISON_ROWS: Array<{
  label: string;
  values: Record<SubscriptionPlanId, string>;
}> = [
  {
    label: 'Messages par jour',
    values: { free: '25', standard: '120', premium: '400', ultimate: '1 500' },
  },
  {
    label: 'Analyses TDBG ASTRA.2.0',
    values: { free: '3 / jour', standard: '15 / jour', premium: '50 / jour', ultimate: 'Illimité' },
  },
  {
    label: 'Recherche web avec sources',
    values: { free: 'Inclus', standard: 'Inclus', premium: 'Prioritaire', ultimate: 'Prioritaire' },
  },
  {
    label: 'Documents Office (.docx, .xlsx, .pptx)',
    values: { free: 'Basique', standard: 'Complet', premium: 'Complet', ultimate: 'Complet' },
  },
  {
    label: 'Taille maximale par fichier',
    values: { free: '5 Mo', standard: '10 Mo', premium: '25 Mo', ultimate: '50 Mo' },
  },
  {
    label: 'Espace Étudiant (Quiz & Fiches)',
    values: { free: 'Inclus', standard: 'Inclus', premium: 'Illimité', ultimate: 'Illimité' },
  },
  {
    label: 'Connecteurs multi-API externes',
    values: { free: 'Non', standard: 'Sur clé serveur', premium: 'Oui (si configuré)', ultimate: 'Oui (si configuré)' },
  },
];

export const STARTER_PROMPTS = [
  {
    title: 'Résoudre un exercice de maths',
    prompt: 'Explique étape par étape comment résoudre l’équation 2x² - 7x + 3 = 0 et vérifie les solutions.',
    mode: 'gauth' as const,
  },
  {
    title: 'Comparer les actualités tech',
    prompt: 'Quelles sont les grandes tendances récentes de l’IA multimodale en 2026 ? Cite tes sources.',
    mode: 'research' as const,
  },
  {
    title: 'Architecture de code propre',
    prompt: 'Écris un hook React TypeScript useDebounce propre avec gestion du nettoyage et exemple d’utilisation.',
    mode: 'developer' as const,
  },
  {
    title: 'Stratégie & rédaction pro',
    prompt: 'Rédige une note de synthèse exécutive pour lancer une plateforme SaaS éducative en Europe.',
    mode: 'auto' as const,
  },
];

export const STUDENT_SUBJECTS = [
  'Mathématiques',
  'Physique-Chimie',
  'Biologie / SVT',
  'Français',
  'Littérature',
  'Philosophie',
  'Histoire-Géographie',
  'Anglais',
  'Espagnol',
  'Allemand',
  'Économie',
  'Droit',
  'Informatique',
  'Arts',
];

export const STUDENT_LEVELS = [
  'Collège',
  'Seconde',
  'Première',
  'Terminale / Bac',
  'Université / Prépa',
];
