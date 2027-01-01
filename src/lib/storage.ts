import type {
  Conversation,
  ProjectFolder,
  StoredFileRecord,
  UserProfile,
} from '../types/tdbg.ts';

const KEYS = {
  conversations: 'tdbg_ai_conversations_v1',
  profile: 'tdbg_ai_profile_v1',
  files: 'tdbg_ai_files_v1',
  projects: 'tdbg_ai_projects_v1',
};

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export function resolveSystemTheme(): 'dark' | 'light' {
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

export function getDefaultProfile(): UserProfile {
  return {
    name: 'Utilisateur TDBG',
    email: '',
    role: 'Créateur / Étudiant',
    plan: 'free',
    language: 'fr',
    spokenLanguage: 'auto',
    theme: resolveSystemTheme(),
    themeMode: 'system',
    accentColor: 'blue',
    voiceName: 'Charon',
    voiceWebSearch: true,
    voiceCaptions: false,
    autoWebSearch: true,
    showFollowUps: true,
    alwaysShowCode: false,
    personalityTraits: [],
    allowModelImprovement: false,
    notifyResponses: true,
    notifyTasks: true,
    notifySound: false,
    customInstructions: '',
    memoryEnabled: true,
    memoryFacts: [],
    autoFallback: true,
    defaultModel: 'auto',
    defaultThinkingLevel: 'minimal',
    defaultStyle: 'detailed',
    messagesSentToday: 0,
    lastUsageDate: todayKey(),
    signedIn: false,
  };
}

export function loadProfile(): UserProfile {
  try {
    const raw = localStorage.getItem(KEYS.profile);
    if (!raw) return getDefaultProfile();
    const parsed = JSON.parse(raw) as Partial<UserProfile>;
    const merged: UserProfile = {
      ...getDefaultProfile(),
      ...parsed,
      memoryFacts: Array.isArray(parsed.memoryFacts) ? parsed.memoryFacts : [],
    };
    if (merged.lastUsageDate !== todayKey()) {
      merged.messagesSentToday = 0;
      merged.lastUsageDate = todayKey();
    }
    let migrated = false;
    const captionsMigrationKey = 'tdbg_voice_captions_default_off_v1';
    if (!localStorage.getItem(captionsMigrationKey)) {
      merged.voiceCaptions = false;
      localStorage.setItem(captionsMigrationKey, '1');
      migrated = true;
    }
    const deepAnswersMigrationKey = 'tdbg_deep_answers_default_v1';
    if (!localStorage.getItem(deepAnswersMigrationKey)) {
      merged.defaultStyle = 'detailed';
      localStorage.setItem(deepAnswersMigrationKey, '1');
      migrated = true;
    }
    const fastDeepMigrationKey = 'tdbg_fast_deep_default_v1';
    if (!localStorage.getItem(fastDeepMigrationKey)) {
      if (merged.defaultThinkingLevel === 'medium') {
        merged.defaultThinkingLevel = 'minimal';
      }
      merged.defaultStyle = 'detailed';
      localStorage.setItem(fastDeepMigrationKey, '1');
      migrated = true;
    }
    const systemThemeMigrationKey = 'tdbg_theme_system_default_v1';
    if (!localStorage.getItem(systemThemeMigrationKey)) {
      merged.themeMode = 'system';
      merged.theme = resolveSystemTheme();
      localStorage.setItem(systemThemeMigrationKey, '1');
      migrated = true;
    }
    const blueAccentMigrationKey = 'tdbg_accent_blue_default_v1';
    if (!localStorage.getItem(blueAccentMigrationKey)) {
      merged.accentColor = 'blue';
      localStorage.setItem(blueAccentMigrationKey, '1');
      migrated = true;
    }
    const resetPreBillingPlanKey = 'tdbg_reset_prebilling_plan_free_v1';
    if (!localStorage.getItem(resetPreBillingPlanKey)) {
      if (merged.plan !== 'free') {
        merged.plan = 'free';
      }
      localStorage.setItem(resetPreBillingPlanKey, '1');
      migrated = true;
    }
    const charonVoiceMigrationKey = 'tdbg_voice_default_charon_v1';
    if (!localStorage.getItem(charonVoiceMigrationKey)) {
      merged.voiceName = 'Charon';
      localStorage.setItem(charonVoiceMigrationKey, '1');
      migrated = true;
    }
    if (
      merged.plan !== 'free' &&
      merged.plan !== 'standard' &&
      merged.plan !== 'premium' &&
      merged.plan !== 'ultimate'
    ) {
      merged.plan = 'free';
      migrated = true;
    }
    if (migrated) {
      localStorage.setItem(KEYS.profile, JSON.stringify(merged));
    }
    return merged;
  } catch {
    return getDefaultProfile();
  }
}

export function saveProfile(profile: UserProfile): void {
  try {
    localStorage.setItem(KEYS.profile, JSON.stringify(profile));
  } catch {
    // Ignore storage quota issues gracefully
  }
}

export function loadProjects(): ProjectFolder[] {
  try {
    const raw = localStorage.getItem(KEYS.projects);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 40) : [];
  } catch {
    return [];
  }
}

export function saveProjects(projects: ProjectFolder[]): void {
  try {
    const lean = projects.slice(0, 40).map((p) => ({
      ...p,
      instructions: (p.instructions || '').slice(0, 4_000),
      referenceNotes: (p.referenceNotes || '').slice(0, 40_000),
    }));
    localStorage.setItem(KEYS.projects, JSON.stringify(lean));
  } catch {
    // Ignore storage quota issues gracefully
  }
}

export function loadConversations(): Conversation[] {
  try {
    const raw = localStorage.getItem(KEYS.conversations);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, 60);
  } catch {
    return [];
  }
}

export function saveConversations(conversations: Conversation[]): void {
  const buildLean = (keepPreviews: boolean, maxExtracted: number) =>
    conversations.slice(0, 60).map((c) => ({
      ...c,
      messages: c.messages.map((m) => ({
        ...m,
        isStreaming: false,
        attachments: m.attachments?.map((rawAtt) => {
          const { dataBase64: _b64, ...att } = rawAtt as Omit<
            typeof rawAtt,
            'dataBase64'
          > & { dataBase64?: string };
          return {
            ...att,
            previewUrl:
              keepPreviews && att.previewUrl && att.previewUrl.length <= 80_000
                ? att.previewUrl
                : undefined,
            extractedText:
              att.extractedText && att.extractedText.length > maxExtracted
                ? att.extractedText.slice(0, maxExtracted)
                : att.extractedText,
          };
        }),
      })),
    }));

  try {
    // Keep conversations lean (strip raw base64 payloads so localStorage never fills up after photos/PDFs)
    localStorage.setItem(KEYS.conversations, JSON.stringify(buildLean(true, 8_000)));
  } catch {
    try {
      // Fallback: strip preview thumbnails so conversation text history always persists
      localStorage.setItem(KEYS.conversations, JSON.stringify(buildLean(false, 2_000)));
    } catch {
      // Ignore unrecoverable quota errors
    }
  }
}

export function loadStoredFiles(): StoredFileRecord[] {
  try {
    const raw = localStorage.getItem(KEYS.files);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 40) : [];
  } catch {
    return [];
  }
}

export function saveStoredFiles(files: StoredFileRecord[]): void {
  const sliced = files.slice(0, 40);
  try {
    localStorage.setItem(KEYS.files, JSON.stringify(sliced));
  } catch {
    try {
      const lean = sliced.map(({ previewDataUrl: _p, ...rest }) => rest);
      localStorage.setItem(KEYS.files, JSON.stringify(lean));
    } catch {
      // Ignore quota errors
    }
  }
}

export function clearAllLocalData(): void {
  localStorage.removeItem(KEYS.conversations);
  localStorage.removeItem(KEYS.profile);
  localStorage.removeItem(KEYS.files);
}
