export type ModelEngineId =
  | 'auto'
  | 'gemini'
  | 'openai'
  | 'anthropic'
  | 'gauth'
  | 'developer'
  | 'creative'
  | 'research'
  | 'document';

export type ThinkingLevel = 'minimal' | 'low' | 'medium' | 'high';
export type ResponseStyle = 'concise' | 'balanced' | 'detailed';
export type AppView =
  | 'chat'
  | 'fusion'
  | 'student'
  | 'documents'
  | 'image'
  | 'pricing'
  | 'account'
  | 'settings';

export type SubscriptionPlanId = 'free' | 'standard' | 'premium' | 'ultimate';

export interface ProviderStatus {
  id: ModelEngineId;
  name: string;
  vendor: string;
  description: string;
  connected: boolean;
  underlyingModel: string;
  supportsVision: boolean;
  supportsSearch: boolean;
  supportsStreaming: boolean;
  requiresOptionalKey?: string;
}

export interface Attachment {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  kind: 'image' | 'pdf' | 'document' | 'spreadsheet' | 'presentation' | 'text';
  /** Base64 string without data URL prefix (for images/PDFs sent natively to AI) */
  dataBase64?: string;
  /** Preview data URL (only kept in memory or small thumbnails, never persisted blindly) */
  previewUrl?: string;
  /** Extracted text from Office/text/CSV files */
  extractedText?: string;
  /** Metadata about sheets/pages/word count */
  summary?: string;
}

export interface CitationSource {
  url: string;
  title?: string;
}

export interface SupportingImage {
  url: string;
  title: string;
  sourceUrl?: string;
  credit?: string;
}

export interface FusionColumnResult {
  id: string;
  engineName: string;
  providerLabel: string;
  angle: string;
  content: string;
  status: 'loading' | 'done' | 'error';
  error?: string;
  durationMs?: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: number;
  modelId?: ModelEngineId;
  resolvedModelName?: string;
  providerLabel?: string;
  fallbackNotice?: string;
  thinkingLevel?: ThinkingLevel;
  sources?: CitationSource[];
  images?: SupportingImage[];
  attachments?: Omit<Attachment, 'dataBase64'>[];
  fusionColumns?: FusionColumnResult[];
  imageDataUrl?: string;
  isError?: boolean;
  isStreaming?: boolean;
  pendingOffline?: boolean;
  feedback?: 'up' | 'down';
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  mode: ModelEngineId;
  isFusion?: boolean;
  pinned?: boolean;
  projectId?: string;
  messages: ChatMessage[];
}

export interface ProjectFolder {
  id: string;
  name: string;
  color: string;
  instructions: string;
  referenceNotes: string;
  createdAt: number;
  updatedAt: number;
}

export interface MemoryFact {
  id: string;
  content: string;
  createdAt: number;
}

export type AccentColorId = 'default' | 'emerald' | 'blue' | 'purple' | 'slate';
export type VoiceId = 'Zephyr' | 'Kore' | 'Puck' | 'Charon' | 'Aoede' | 'Fenrir';

export interface UserProfile {
  name: string;
  email: string;
  role: string;
  plan: SubscriptionPlanId;
  language: 'fr' | 'en' | 'es';
  spokenLanguage?: 'auto' | 'fr' | 'en' | 'es';
  theme: 'dark' | 'light';
  themeMode?: 'system' | 'dark' | 'light';
  accentColor?: AccentColorId;
  voiceName?: VoiceId;
  voiceWebSearch?: boolean;
  voiceCaptions?: boolean;
  autoWebSearch?: boolean;
  showFollowUps?: boolean;
  alwaysShowCode?: boolean;
  personalityTraits?: string[];
  allowModelImprovement?: boolean;
  notifyResponses?: boolean;
  notifyTasks?: boolean;
  notifySound?: boolean;
  customInstructions: string;
  memoryEnabled: boolean;
  memoryFacts: MemoryFact[];
  autoFallback: boolean;
  defaultModel: ModelEngineId;
  defaultThinkingLevel: ThinkingLevel;
  defaultStyle: ResponseStyle;
  messagesSentToday: number;
  lastUsageDate: string;
  signedIn: boolean;
}

export interface StoredFileRecord {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  kind: Attachment['kind'];
  summary?: string;
  extractedPreview?: string;
  conversationId?: string;
  source?: 'uploaded' | 'generated';
  previewDataUrl?: string;
  uploadedAt: number;
}

export interface QuizQuestion {
  id: string;
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  formulaHint?: string;
}

export interface QuizPayload {
  title: string;
  subject: string;
  level: string;
  questions: QuizQuestion[];
}

export interface FlashcardItem {
  front: string;
  back: string;
  keyFormula?: string;
  tip?: string;
}

export interface FlashcardsPayload {
  title: string;
  subject: string;
  cards: FlashcardItem[];
}

export type BroadcastNotificationKind = 'info' | 'feature' | 'update' | 'alert';
export type BroadcastNotificationTarget = 'all' | 'guests' | 'signed_in';

export interface BroadcastNotification {
  id: string;
  createdBy: string;
  title: string;
  body: string;
  kind: BroadcastNotificationKind;
  target: BroadcastNotificationTarget;
  actionLabel?: string;
  actionUrl?: string;
  active: boolean;
  viewCount?: number;
  createdAt: number;
  updatedAt: number;
}

export interface SubscriptionRecord {
  id: string;
  email: string;
  plan: SubscriptionPlanId;
  active: boolean;
  paymentMethod?: string;
  note?: string;
  expiresAtMs?: number;
  grantedBy: string;
  createdAt: number;
  updatedAt: number;
}

