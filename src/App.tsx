import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AuthModal } from './components/AuthModal.tsx';
import { ChatGPTMain } from './components/ChatGPTMain.tsx';
import { ChatGPTSidebar, type ActiveChatMode } from './components/ChatGPTSidebar.tsx';
import { SharedChatView } from './components/SharedChatView.tsx';
import { StartupSplash } from './components/StartupSplash.tsx';
import { OfflineIndicator } from './components/PWAInstallButton.tsx';
import {
  LibraryModal,
  PricingModal,
  SearchModal,
  SettingsModal,
} from './components/Modals.tsx';
import {
  googleSignIn,
  googleSignOut,
  initAuth,
  type GoogleAccountInfo,
} from './lib/auth.ts';
import {
  deleteConversationFromCloud,
  ensureUserProfile,
  loadConversationMessages,
  loadSharedChat,
  logAnalyticsEvent,
  migrateLocalConversationsToCloud,
  renameConversationInCloud,
  saveConversationToCloud,
  subscribeUserConversations,
  togglePinConversationInCloud,
} from './lib/firestore.ts';
import {
  clearAllLocalData,
  getDefaultProfile,
  loadConversations,
  loadProfile,
  loadStoredFiles,
  saveConversations,
  saveProfile,
  saveStoredFiles,
} from './lib/storage.ts';
import type {
  ChatMessage,
  Conversation,
  StoredFileRecord,
  SubscriptionPlanId,
  UserProfile,
} from './types/tdbg.ts';

type ActiveModal = 'none' | 'search' | 'library' | 'settings' | 'pricing' | 'auth';

export default function App() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [splashDone, setSplashDone] = useState(false);
  const autoCloseTimerRef = useRef<number | null>(null);
  const hasPeekedSidebarRef = useRef(false);
  const [modal, setModal] = useState<ActiveModal>('none');
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const [googleUser, setGoogleUser] = useState<GoogleAccountInfo | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [profile, setProfile] = useState<UserProfile>(() => loadProfile());
  const [conversations, setConversations] = useState<Conversation[]>(() => loadConversations());
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [activeMode, setActiveMode] = useState<ActiveChatMode>('auto');
  const [storedFiles, setStoredFiles] = useState<StoredFileRecord[]>(() => loadStoredFiles());
  const [sharedIdParam, setSharedIdParam] = useState<string | null>(() => {
    try {
      return new URLSearchParams(window.location.search).get('share');
    } catch {
      return null;
    }
  });
  const [sharedChat, setSharedChat] = useState<Conversation | null>(null);
  const [sharedLoading, setSharedLoading] = useState(false);
  const [sharedError, setSharedError] = useState<string | null>(null);

  // Track cloud-synced conversation IDs, loaded messages, and known cloud message IDs per user session
  const cloudConvIdsRef = useRef<Set<string>>(new Set());
  const loadedMsgMapRef = useRef<Map<string, ChatMessage[]>>(new Map());
  const syncedMsgIdsRef = useRef<Map<string, Set<string>>>(new Map());
  const migratedForUidRef = useRef<string | null>(null);
  const activeUidRef = useRef<string | null>(null);
  const conversationsRef = useRef<Conversation[]>(conversations);
  const activeConversationIdRef = useRef<string | null>(activeConversationId);

  conversationsRef.current = conversations;
  activeConversationIdRef.current = activeConversationId;

  // Listen to Firebase Google Auth state
  useEffect(() => {
    const unsubscribe = initAuth((account) => {
      setGoogleUser(account);
      setAuthReady(true);
      if (account) {
        setProfile((prev) => ({
          ...prev,
          name: account.displayName,
          email: account.email,
          signedIn: true,
        }));
      } else {
        setProfile((prev) => ({
          ...prev,
          name: '',
          email: '',
          signedIn: false,
        }));
      }
    });
    return unsubscribe;
  }, []);

  // Sync dark/light class
  useEffect(() => {
    document.documentElement.classList.toggle('dark', profile.theme === 'dark');
  }, [profile.theme]);

  // Show sidebar automatically for 5 seconds when the app opens, then close it
  useEffect(() => {
    if (!splashDone || sharedIdParam || hasPeekedSidebarRef.current) return;

    const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
    if (isMobile) {
      setMobileOpen(true);
    } else {
      setSidebarCollapsed(false);
    }

    autoCloseTimerRef.current = window.setTimeout(() => {
      hasPeekedSidebarRef.current = true;
      if (isMobile) {
        setMobileOpen(false);
      } else {
        setSidebarCollapsed(true);
      }
      autoCloseTimerRef.current = null;
    }, 1000);

    return () => {
      if (autoCloseTimerRef.current !== null) {
        window.clearTimeout(autoCloseTimerRef.current);
        autoCloseTimerRef.current = null;
      }
    };
  }, [splashDone, sharedIdParam]);

  // Sync ?share= query param on browser back/forward navigation
  useEffect(() => {
    const syncShareParam = () => {
      try {
        setSharedIdParam(new URLSearchParams(window.location.search).get('share'));
      } catch {
        setSharedIdParam(null);
      }
    };
    window.addEventListener('popstate', syncShareParam);
    return () => window.removeEventListener('popstate', syncShareParam);
  }, []);

  // Load shared conversation when opened via /?share=<id>
  useEffect(() => {
    if (!sharedIdParam) return;
    let active = true;
    setSharedLoading(true);
    setSharedError(null);
    loadSharedChat(sharedIdParam)
      .then((conv) => {
        if (!active) return;
        if (conv) setSharedChat(conv);
        else setSharedError('Ce lien de partage est introuvable ou a été supprimé.');
      })
      .catch(() => {
        if (active) setSharedError('Impossible de charger la conversation partagée.');
      })
      .finally(() => {
        if (active) setSharedLoading(false);
      });
    return () => {
      active = false;
    };
  }, [sharedIdParam]);

  // Log app_open once per session when signed in
  const appOpenLoggedForRef = useRef<string | null>(null);
  useEffect(() => {
    if (!googleUser?.uid || appOpenLoggedForRef.current === googleUser.uid) return;
    appOpenLoggedForRef.current = googleUser.uid;
    void logAnalyticsEvent(googleUser.uid, 'app_open', activeMode);
  }, [googleUser?.uid, activeMode]);

  // Debounced local persistence (only when signed out so accounts stay strictly isolated)
  useEffect(() => {
    const t = setTimeout(() => saveProfile(profile), 300);
    return () => clearTimeout(t);
  }, [profile]);

  useEffect(() => {
    if (!authReady || googleUser) return;
    const t = setTimeout(() => saveConversations(conversations), 300);
    return () => clearTimeout(t);
  }, [authReady, googleUser, conversations]);

  useEffect(() => {
    const t = setTimeout(() => saveStoredFiles(storedFiles), 300);
    return () => clearTimeout(t);
  }, [storedFiles]);

  // Cloud Firestore real-time sync strictly scoped to the signed-in user account
  const uid = googleUser?.uid ?? null;
  useEffect(() => {
    activeUidRef.current = uid;
    if (!authReady) return;

    if (!uid || !googleUser) {
      cloudConvIdsRef.current.clear();
      loadedMsgMapRef.current.clear();
      syncedMsgIdsRef.current.clear();
      migratedForUidRef.current = null;
      return;
    }

    let cancelled = false;
    void ensureUserProfile(googleUser).catch(() => {});

    const unsubscribe = subscribeUserConversations(
      uid,
      (cloudItems) => {
        if (cancelled || activeUidRef.current !== uid) return;

        // Track cloud conversation IDs
        const nextCloudIds = new Set(cloudItems.map((c) => c.id));
        cloudConvIdsRef.current = nextCloudIds;

        // One-time migration of any pre-existing local anonymous chats on first login
        if (migratedForUidRef.current !== uid) {
          migratedForUidRef.current = uid;
          const localDrafts = loadConversations();
          if (localDrafts.length > 0) {
            void migrateLocalConversationsToCloud(uid, localDrafts, nextCloudIds).then(() => {
              saveConversations([]);
            });
          }
        }

        // Preserve already-loaded message arrays in memory so sidebar refreshes stay instant
        const merged = cloudItems.map((item) => {
          const cachedMsgs = loadedMsgMapRef.current.get(item.id);
          return cachedMsgs ? { ...item, messages: cachedMsgs } : item;
        });

        // Keep brand-new local chats not yet echoed by the Firestore snapshot so they never flicker out
        setConversations((prev) => {
          const pendingLocal = prev.filter(
            (c) => !nextCloudIds.has(c.id) && loadedMsgMapRef.current.has(c.id)
          );
          return pendingLocal.length > 0 ? [...pendingLocal, ...merged] : merged;
        });
        setActiveConversationId((curr) => {
          if (curr && nextCloudIds.has(curr)) return curr;
          if (curr && loadedMsgMapRef.current.has(curr)) return curr;
          return null;
        });
      },
      () => {
        // Structured error already logged by firestore helper
      }
    );

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [authReady, uid, googleUser]);

  // Lazy-load messages for the currently selected cloud conversation
  useEffect(() => {
    if (!uid || !activeConversationId) return;
    if (loadedMsgMapRef.current.has(activeConversationId)) return;
    if (!cloudConvIdsRef.current.has(activeConversationId)) return;

    let cancelled = false;
    const convId = activeConversationId;

    void loadConversationMessages(uid, convId)
      .then((msgs) => {
        if (cancelled || activeUidRef.current !== uid) return;
        loadedMsgMapRef.current.set(convId, msgs);
        syncedMsgIdsRef.current.set(convId, new Set(msgs.map((m) => m.id)));
        setConversations((prev) =>
          prev.map((c) => (c.id === convId ? { ...c, messages: msgs } : c))
        );
      })
      .catch(() => {
        // Logged by handleFirestoreError
      });

    return () => {
      cancelled = true;
    };
  }, [uid, activeConversationId, conversations.length]);

  // Cmd/Ctrl+K search shortcut
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setModal((m) => (m === 'search' ? 'none' : 'search'));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const handleOpenAuth = useCallback((mode: 'login' | 'signup') => {
    setAuthMode(mode);
    setAuthError(null);
    setModal('auth');
  }, []);

  const handleGoogleContinue = useCallback(async () => {
    setIsLoggingIn(true);
    setAuthError(null);
    try {
      const { account } = await googleSignIn();
      setGoogleUser(account);
      setProfile((prev) => ({
        ...prev,
        name: account.displayName,
        email: account.email,
        signedIn: true,
      }));
      setModal('none');
    } catch {
      setAuthError(
        'Connexion annulée ou fenêtre bloquée. Autorisez les pop-ups et réessayez.'
      );
    } finally {
      setIsLoggingIn(false);
    }
  }, []);

  const handleSignOut = useCallback(async () => {
    await googleSignOut();
    cloudConvIdsRef.current.clear();
    loadedMsgMapRef.current.clear();
    syncedMsgIdsRef.current.clear();
    migratedForUidRef.current = null;
    setGoogleUser(null);
    setConversations([]);
    setActiveConversationId(null);
    setProfile((prev) => ({ ...prev, name: '', email: '', signedIn: false }));
  }, []);

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeConversationId) || null,
    [conversations, activeConversationId]
  );

  const handleSaveConversation = useCallback(
    (updated: Conversation) => {
      loadedMsgMapRef.current.set(updated.id, updated.messages);
      setActiveConversationId(updated.id);
      const existingSync = conversationsRef.current.find((c) => c.id === updated.id);
      const mergedToSave: Conversation = existingSync
        ? { ...updated, pinned: updated.pinned ?? existingSync.pinned }
        : updated;
      setConversations((prev) => {
        const exists = prev.some((c) => c.id === updated.id);
        return exists
          ? prev.map((c) => (c.id === updated.id ? mergedToSave : c))
          : [mergedToSave, ...prev];
      });

      const currentUid = activeUidRef.current;
      if (currentUid) {
        const alreadyInCloud = cloudConvIdsRef.current.has(updated.id);
        const knownMsgIds = syncedMsgIdsRef.current.get(updated.id) || new Set<string>();
        cloudConvIdsRef.current.add(updated.id);

        void saveConversationToCloud(currentUid, mergedToSave, alreadyInCloud, knownMsgIds)
          .then((savedMsgIds) => {
            if (activeUidRef.current === currentUid) {
              syncedMsgIdsRef.current.set(updated.id, savedMsgIds);
            }
          })
          .catch(() => {
            if (!alreadyInCloud) {
              cloudConvIdsRef.current.delete(updated.id);
            }
          });
      }
    },
    []
  );

  const handleRenameConversation = useCallback((id: string, title: string) => {
    setConversations((prev) => prev.map((c) => (c.id === id ? { ...c, title } : c)));
    const currentUid = activeUidRef.current;
    if (currentUid && cloudConvIdsRef.current.has(id)) {
      void renameConversationInCloud(currentUid, id, title).catch(() => {});
    }
  }, []);

  const handleTogglePinConversation = useCallback((id: string) => {
    const target = conversationsRef.current.find((c) => c.id === id);
    if (!target) return;
    const nextPinned = !Boolean(target.pinned);
    setConversations((prev) =>
      prev.map((c) => (c.id === id ? { ...c, pinned: nextPinned } : c))
    );
    const currentUid = activeUidRef.current;
    if (currentUid && cloudConvIdsRef.current.has(id)) {
      void togglePinConversationInCloud(currentUid, id, nextPinned).catch(() => {});
    }
  }, []);

  const handleDeleteConversation = useCallback((id: string) => {
    loadedMsgMapRef.current.delete(id);
    syncedMsgIdsRef.current.delete(id);
    const wasInCloud = cloudConvIdsRef.current.delete(id);

    const next = conversationsRef.current.filter((c) => c.id !== id);
    setConversations(next);
    if (activeConversationIdRef.current === id) {
      setActiveConversationId(next[0]?.id ?? null);
    }

    const currentUid = activeUidRef.current;
    if (currentUid && wasInCloud) {
      void deleteConversationFromCloud(currentUid, id).catch(() => {});
    }
  }, []);

  const handleNewChat = useCallback((mode?: ActiveChatMode) => {
    setActiveConversationId(null);
    if (mode) setActiveMode(mode);
  }, []);

  const handleNewAutoChat = useCallback(() => {
    setActiveConversationId(null);
    setActiveMode('auto');
  }, []);

  const handleUpdateProfile = useCallback((patch: Partial<UserProfile>) => {
    setProfile((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleToggleTheme = useCallback(() => {
    setProfile((prev) => ({ ...prev, theme: prev.theme === 'dark' ? 'light' : 'dark' }));
  }, []);

  const handleSelectConversation = useCallback((id: string) => {
    setActiveConversationId(id);
    const found = conversationsRef.current.find((c) => c.id === id);
    if (found?.isFusion) setActiveMode('fusion');
    else if (found?.mode) setActiveMode(found.mode);
  }, []);

  const handleRecordFile = useCallback((rec: StoredFileRecord) => {
    setStoredFiles((prev) => [rec, ...prev.filter((f) => f.id !== rec.id)].slice(0, 40));
  }, []);

  const cancelSidebarAutoClose = useCallback(() => {
    hasPeekedSidebarRef.current = true;
    if (autoCloseTimerRef.current !== null) {
      window.clearTimeout(autoCloseTimerRef.current);
      autoCloseTimerRef.current = null;
    }
  }, []);

  const handleSplashDone = useCallback(() => setSplashDone(true), []);
  const handleCloseMobile = useCallback(() => {
    cancelSidebarAutoClose();
    setMobileOpen(false);
  }, [cancelSidebarAutoClose]);
  const handleOpenMobileSidebar = useCallback(() => {
    cancelSidebarAutoClose();
    setMobileOpen(true);
  }, [cancelSidebarAutoClose]);
  const handleToggleCollapse = useCallback(() => {
    cancelSidebarAutoClose();
    setSidebarCollapsed((c) => !c);
  }, [cancelSidebarAutoClose]);
  const handleExpandSidebar = useCallback(() => {
    cancelSidebarAutoClose();
    setSidebarCollapsed(false);
  }, [cancelSidebarAutoClose]);
  const handleOpenSearch = useCallback(() => setModal('search'), []);
  const handleOpenLibrary = useCallback(() => setModal('library'), []);
  const handleOpenSettings = useCallback(() => setModal('settings'), []);
  const handleOpenPricing = useCallback(() => setModal('pricing'), []);

  const handleClearAllData = useCallback(() => {
    const currentUid = activeUidRef.current;
    if (currentUid) {
      for (const convId of Array.from(cloudConvIdsRef.current)) {
        void deleteConversationFromCloud(currentUid, convId).catch(() => {});
      }
      cloudConvIdsRef.current.clear();
      loadedMsgMapRef.current.clear();
      syncedMsgIdsRef.current.clear();
    }
    clearAllLocalData();
    setConversations([]);
    setActiveConversationId(null);
    setStoredFiles([]);
    setProfile(getDefaultProfile());
    setActiveMode('auto');
  }, []);

  const handleClearSharedParam = useCallback(() => {
    setSharedIdParam(null);
    setSharedChat(null);
    setSharedError(null);
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('share');
      window.history.replaceState({}, '', url.pathname + url.search + url.hash);
    } catch {
      // ignore history errors
    }
  }, []);

  const handleContinueSharedChat = useCallback(
    (conv: Conversation) => {
      const now = Date.now();
      const cloned: Conversation = {
        ...conv,
        id: `c_${now}_${Math.random().toString(36).slice(2, 6)}`,
        createdAt: now,
        updatedAt: now,
        messages: conv.messages.map((m, idx) => ({
          ...m,
          id: m.id || `m_${now}_${idx}`,
        })),
      };
      handleSaveConversation(cloned);
      setActiveConversationId(cloned.id);
      if (cloned.isFusion) setActiveMode('fusion');
      else if (cloned.mode) setActiveMode(cloned.mode);
      handleClearSharedParam();
    },
    [handleSaveConversation, handleClearSharedParam]
  );

  if (sharedIdParam) {
    return (
      <>
        <StartupSplash />
        <SharedChatView
          conversation={sharedChat}
          loading={sharedLoading}
          error={sharedError}
          language={profile.language}
          onContinue={handleContinueSharedChat}
          onGoHome={handleClearSharedParam}
        />
      </>
    );
  }

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-white text-[#0D0D0D] dark:bg-[#212121] dark:text-[#ECECEC]">
      <StartupSplash onDone={handleSplashDone} />
      <OfflineIndicator />
      <ChatGPTSidebar
        mobileOpen={mobileOpen}
        collapsed={sidebarCollapsed}
        onCloseMobile={handleCloseMobile}
        onToggleCollapse={handleToggleCollapse}
        conversations={conversations}
        activeConversationId={activeConversationId}
        activeMode={activeMode}
        onSelectConversation={handleSelectConversation}
        onRenameConversation={handleRenameConversation}
        onTogglePinConversation={handleTogglePinConversation}
        onDeleteConversation={handleDeleteConversation}
        onNewChat={handleNewChat}
        onOpenSearch={handleOpenSearch}
        onOpenLibrary={handleOpenLibrary}
        onOpenSettings={handleOpenSettings}
        onOpenPricing={handleOpenPricing}
        onOpenAuth={handleOpenAuth}
        onSignOut={handleSignOut}
        googleUser={googleUser}
        profile={profile}
        onToggleTheme={handleToggleTheme}
      />

      <ChatGPTMain
        conversation={activeConversation}
        activeMode={activeMode}
        onChangeMode={setActiveMode}
        sidebarCollapsed={sidebarCollapsed}
        onExpandSidebar={handleExpandSidebar}
        onOpenMobileSidebar={handleOpenMobileSidebar}
        onNewChat={handleNewAutoChat}
        onSaveConversation={handleSaveConversation}
        onRecordFile={handleRecordFile}
        googleUser={googleUser}
        onOpenAuth={handleOpenAuth}
        profile={profile}
      />

      {modal === 'auth' && (
        <AuthModal
          mode={authMode}
          isLoading={isLoggingIn}
          error={authError}
          onGoogleContinue={handleGoogleContinue}
          onSwitchMode={(next) => {
            setAuthMode(next);
            setAuthError(null);
          }}
          onClose={() => setModal('none')}
        />
      )}

      {modal === 'search' && (
        <SearchModal
          conversations={conversations}
          onClose={() => setModal('none')}
          onSelectConversation={handleSelectConversation}
        />
      )}

      {modal === 'library' && (
        <LibraryModal
          storedFiles={storedFiles}
          onDeleteFile={(id) => setStoredFiles((prev) => prev.filter((f) => f.id !== id))}
          onClose={() => setModal('none')}
        />
      )}

      {modal === 'settings' && (
        <SettingsModal
          profile={profile}
          conversations={conversations}
          storedFiles={storedFiles}
          onUpdateProfile={handleUpdateProfile}
          onClearAllData={handleClearAllData}
          onClose={() => setModal('none')}
        />
      )}

      {modal === 'pricing' && (
        <PricingModal
          currentPlan={profile.plan}
          onSelectPlan={(plan: SubscriptionPlanId) => handleUpdateProfile({ plan })}
          onClose={() => setModal('none')}
        />
      )}
    </div>
  );
}
