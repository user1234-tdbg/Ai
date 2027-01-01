import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AuthModal } from './components/AuthModal.tsx';
import { ChatGPTMain } from './components/ChatGPTMain.tsx';
import { ChatGPTSidebar, type ActiveChatMode } from './components/ChatGPTSidebar.tsx';
import { SharedChatView } from './components/SharedChatView.tsx';
import { StartupSplash } from './components/StartupSplash.tsx';
import { OfflineIndicator } from './components/PWAInstallButton.tsx';
import { ProjectModal } from './components/ProjectModal.tsx';
import {
  LibraryModal,
  PricingModal,
  SearchModal,
  SettingsModal,
} from './components/Modals.tsx';
import {
  ensureAnonymousSession,
  getAuthErrorMessage,
  googleSignIn,
  googleSignOut,
  initAuth,
  isAdminAccount,
  resolveGoogleRedirectResult,
  type GoogleAccountInfo,
} from './lib/auth.ts';
import {
  deleteConversationFromCloud,
  deleteStoredFileFromCloud,
  ensureUserProfile,
  isSubscriptionCurrentlyActive,
  loadConversationMessages,
  loadSharedChat,
  loadStoredFilesFromCloud,
  loadUserProfileFromCloud,
  logAnalyticsEvent,
  migrateLocalConversationsToCloud,
  recordBroadcastNotificationView,
  renameConversationInCloud,
  saveConversationToCloud,
  saveMessageFeedbackInCloud,
  saveStoredFileToCloud,
  subscribeBroadcastNotifications,
  subscribeUserConversations,
  subscribeUserSubscription,
  syncUserPreferencesToCloud,
  togglePinConversationInCloud,
} from './lib/firestore.ts';
import {
  dismissAllNotifications,
  dismissNotification,
  isNotificationsEnabled,
  loadDismissedNotificationIds,
  loadReadNotificationIds,
  loadToastedNotificationIds,
  loadViewedNotificationIds,
  markAllNotificationsRead,
  markAutoPromptNotificationsAttempted,
  markNotificationRead,
  markNotificationsPromptDeclined,
  markNotificationToasted,
  markNotificationViewedLocally,
  playSubtleNotificationChime,
  requestNotificationPermission,
  sendAppNotification,
  shouldAutoPromptNotifications,
} from './lib/notifications.ts';
import { syncDevicePushSubscription } from './lib/pushClient.ts';
import {
  NotificationPermissionPrompt,
  NotificationsModal,
  NotificationToast,
} from './components/NotificationsCenter.tsx';
import {
  clearAllLocalData,
  getDefaultProfile,
  loadConversations,
  loadProfile,
  loadProjects,
  loadStoredFiles,
  saveConversations,
  saveProfile,
  saveProjects,
  saveStoredFiles,
} from './lib/storage.ts';
import type {
  BroadcastNotification,
  ChatMessage,
  Conversation,
  ProjectFolder,
  StoredFileRecord,
  SubscriptionPlanId,
  SubscriptionRecord,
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
  const [activeMode, setActiveMode] = useState<ActiveChatMode>(() => profile.defaultModel || 'auto');
  const [storedFiles, setStoredFiles] = useState<StoredFileRecord[]>(() => loadStoredFiles());
  const [projects, setProjects] = useState<ProjectFolder[]>(() => loadProjects());
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [projectModalState, setProjectModalState] = useState<{ open: boolean; project: ProjectFolder | null }>({
    open: false,
    project: null,
  });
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
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [showNotifPrompt, setShowNotifPrompt] = useState(false);
  const [broadcastNotifs, setBroadcastNotifs] = useState<BroadcastNotification[]>([]);
  const [readNotifIds, setReadNotifIds] = useState<Set<string>>(() => loadReadNotificationIds());
  const [dismissedNotifIds, setDismissedNotifIds] = useState<Set<string>>(() =>
    loadDismissedNotificationIds()
  );
  const [toastNotif, setToastNotif] = useState<BroadcastNotification | null>(null);
  const [cloudSubscription, setCloudSubscription] = useState<SubscriptionRecord | null>(null);
  const [adminPlanChoice, setAdminPlanChoice] = useState<SubscriptionPlanId>('ultimate');

  // Track cloud-synced conversation IDs, loaded messages, known cloud message IDs, and write queues
  const cloudConvIdsRef = useRef<Set<string>>(new Set());
  const loadedMsgMapRef = useRef<Map<string, ChatMessage[]>>(new Map());
  const syncedMsgIdsRef = useRef<Map<string, Set<string>>>(new Map());
  const convWriteQueueRef = useRef<Map<string, Promise<void>>>(new Map());
  const profileReadyRef = useRef<Promise<void>>(Promise.resolve());
  const migratedForUidRef = useRef<string | null>(null);
  const prefsHydratedForUidRef = useRef<string | null>(null);
  const skipNextPrefSyncRef = useRef(false);
  const activeUidRef = useRef<string | null>(null);
  const googleUserRef = useRef<GoogleAccountInfo | null>(googleUser);
  const activeModeRef = useRef<ActiveChatMode>(activeMode);
  const activeProjectIdRef = useRef<string | null>(activeProjectId);
  const storedFilesRef = useRef<StoredFileRecord[]>(storedFiles);
  const profileRef = useRef<UserProfile>(profile);
  const conversationsRef = useRef<Conversation[]>(conversations);
  const activeConversationIdRef = useRef<string | null>(activeConversationId);
  const recordingViewIdsRef = useRef<Set<string>>(new Set());

  googleUserRef.current = googleUser;
  activeModeRef.current = activeMode;
  activeProjectIdRef.current = activeProjectId;
  storedFilesRef.current = storedFiles;
  profileRef.current = profile;
  conversationsRef.current = conversations;
  activeConversationIdRef.current = activeConversationId;

  const uid = googleUser?.uid ?? null;
  const isAnon = Boolean(googleUser?.isAnonymous);
  const isEmailVerified = Boolean(googleUser?.emailVerified);
  const userEmailLower = (googleUser?.email || '').trim().toLowerCase();
  const isAdmin = useMemo(() => isAdminAccount(googleUser), [googleUser?.email, googleUser?.emailVerified, googleUser?.isAnonymous]);

  // Listen to the verified user's real-time paid plan entitlement in Firestore
  useEffect(() => {
    const account = googleUserRef.current;
    if (!authReady || !uid || isAnon || !isEmailVerified || !userEmailLower || !account) {
      setCloudSubscription(null);
      return;
    }
    return subscribeUserSubscription(account, (sub) => {
      setCloudSubscription(sub);
    });
  }, [authReady, uid, isAnon, isEmailVerified, userEmailLower]);

  // Strict plan resolution: admin gets all tiers; others strictly require an active Firestore entitlement
  const effectivePlan: SubscriptionPlanId = useMemo(() => {
    if (isAdmin) return adminPlanChoice;
    if (isSubscriptionCurrentlyActive(cloudSubscription)) {
      return cloudSubscription!.plan;
    }
    return 'free';
  }, [isAdmin, adminPlanChoice, cloudSubscription]);

  const effectiveProfile = useMemo(
    () => (profile.plan === effectivePlan ? profile : { ...profile, plan: effectivePlan }),
    [profile, effectivePlan]
  );

  // Listen to Firebase Google Auth state and finish any pending redirect login
  useEffect(() => {
    void resolveGoogleRedirectResult()
      .then((res) => {
        if (res?.account) {
          setGoogleUser(res.account);
          setProfile((prev) => ({
            ...prev,
            name: res.account.displayName,
            email: res.account.email,
            signedIn: true,
          }));
          setModal('none');
        }
      })
      .catch((err: any) => {
        console.error('[TDBG Auth] Redirect error:', err?.code || '', err?.message || err);
        setAuthError(getAuthErrorMessage(err));
        setModal('auth');
      });

    const unsubscribe = initAuth((account) => {
      setGoogleUser(account);
      setAuthReady(true);
      if (account && !account.isAnonymous) {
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

  // Ensure even first-time / 1-time guests receive a real Firebase anonymous session on visit
  // so they can receive broadcast notifications immediately without having to send a message first.
  useEffect(() => {
    if (!authReady || uid || sharedIdParam) return;
    const timer = window.setTimeout(() => {
      void ensureAnonymousSession();
    }, 300);
    return () => window.clearTimeout(timer);
  }, [authReady, uid, sharedIdParam]);

  // Show a sleek, non-blocking custom notification prompt after the splash & sidebar peek settle
  useEffect(() => {
    if (!splashDone || sharedIdParam || !shouldAutoPromptNotifications()) return;
    const timer = window.setTimeout(() => {
      if (shouldAutoPromptNotifications()) {
        setShowNotifPrompt(true);
      }
    }, 1800);
    return () => window.clearTimeout(timer);
  }, [splashDone, sharedIdParam]);

  const handleAcceptNotifPrompt = useCallback(() => {
    setShowNotifPrompt(false);
    markAutoPromptNotificationsAttempted();
    void requestNotificationPermission().then(async (res) => {
      if (res !== 'granted') return;
      const account = googleUserRef.current?.uid
        ? googleUserRef.current
        : await ensureAnonymousSession();
      if (account?.uid) {
        void syncDevicePushSubscription(account);
      }
    });
  }, []);

  const handleDeclineNotifPrompt = useCallback(() => {
    setShowNotifPrompt(false);
    markNotificationsPromptDeclined();
  }, []);

  // Keep Web Push device subscription synced in Firestore whenever permission is granted
  useEffect(() => {
    if (!authReady || !uid || sharedIdParam) return;
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (Notification.permission !== 'granted') return;

    let subscribedThisCycle = false;
    const trySync = () => {
      if (subscribedThisCycle || !googleUserRef.current) return;
      void syncDevicePushSubscription(googleUserRef.current).then((status) => {
        if (status === 'subscribed') subscribedThisCycle = true;
      });
    };

    trySync();
    const onVisibleOrOnline = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        trySync();
      }
    };
    window.addEventListener('online', trySync);
    document.addEventListener('visibilitychange', onVisibleOrOnline);
    return () => {
      window.removeEventListener('online', trySync);
      document.removeEventListener('visibilitychange', onVisibleOrOnline);
    };
  }, [authReady, uid, isAnon, sharedIdParam]);

  const recordViewOnce = useCallback(
    (notifId: string, account: GoogleAccountInfo | null, adminFlag: boolean) => {
      if (!account?.uid || adminFlag) return;
      const viewedLocal = loadViewedNotificationIds();
      if (viewedLocal.has(notifId) || recordingViewIdsRef.current.has(notifId)) return;
      recordingViewIdsRef.current.add(notifId);
      void recordBroadcastNotificationView(notifId, account)
        .then((status) => {
          if (status === 'recorded' || status === 'already') {
            markNotificationViewedLocally(notifId);
          } else {
            recordingViewIdsRef.current.delete(notifId);
          }
        })
        .catch(() => {
          recordingViewIdsRef.current.delete(notifId);
        });
    },
    []
  );

  // Live broadcast notifications listener (active for both Google accounts and anonymous guests)
  useEffect(() => {
    const account = googleUserRef.current;
    if (!authReady || !uid || !account || sharedIdParam) {
      setBroadcastNotifs([]);
      return;
    }
    const unsub = subscribeBroadcastNotifications(
      account,
      isAdmin,
      (items) => {
        setBroadcastNotifs(items);
        const readSet = loadReadNotificationIds();
        const dismissedSet = loadDismissedNotificationIds();
        const toastedSet = loadToastedNotificationIds();
        const newestUnread = items.find(
          (n) =>
            n.active &&
            !readSet.has(n.id) &&
            !dismissedSet.has(n.id) &&
            !toastedSet.has(n.id)
        );
        if (newestUnread) {
          markNotificationToasted(newestUnread.id);
          setToastNotif(newestUnread);
          recordViewOnce(newestUnread.id, googleUserRef.current, isAdmin);
          // Push a native OS notification-bar alert like WhatsApp (merged by tag with Web Push so it never duplicates)
          const isBackground =
            typeof document !== 'undefined' && (document.hidden || !document.hasFocus());
          const createdAtMs = newestUnread.createdAt > 0 ? newestUnread.createdAt : Date.now();
          const isFreshBroadcast = Date.now() - createdAtMs < 2 * 60 * 1000;
          if (isNotificationsEnabled() && (isBackground || isFreshBroadcast)) {
            void sendAppNotification({
              title: newestUnread.title,
              body: newestUnread.body,
              tag: `tdbg-broadcast-${newestUnread.id}`,
              sound: Boolean(profileRef.current.notifySound),
              url: newestUnread.actionUrl || '/',
              renotify: isBackground,
            });
          } else if (profileRef.current.notifySound) {
            playSubtleNotificationChime();
          }
        }
      },
      () => {
        // Non-fatal: keep UI responsive if offline or rules still deploying
      }
    );
    return unsub;
  }, [authReady, uid, isAnon, isAdmin, sharedIdParam, recordViewOnce]);

  // Also count unique views for all active notifications displayed when the user opens the inbox
  useEffect(() => {
    if (!notificationsOpen || !uid || isAdmin) return;
    const account = googleUserRef.current;
    if (!account) return;
    for (const n of broadcastNotifs) {
      if (n.active) {
        recordViewOnce(n.id, account, isAdmin);
      }
    }
  }, [notificationsOpen, broadcastNotifs, uid, isAdmin, recordViewOnce]);

  const unreadNotifCount = useMemo(
    () =>
      broadcastNotifs.filter(
        (n) => n.active && !readNotifIds.has(n.id) && !dismissedNotifIds.has(n.id)
      ).length,
    [broadcastNotifs, readNotifIds, dismissedNotifIds]
  );

  const handleMarkNotifRead = useCallback((id: string) => {
    setReadNotifIds(markNotificationRead(id));
  }, []);

  const handleMarkAllNotifsRead = useCallback(() => {
    const activeIds = broadcastNotifs
      .filter((n) => n.active && !dismissedNotifIds.has(n.id))
      .map((n) => n.id);
    if (activeIds.length === 0) return;
    setReadNotifIds(markAllNotificationsRead(activeIds));
  }, [broadcastNotifs, dismissedNotifIds]);

  const handleDismissNotifFromInbox = useCallback((id: string) => {
    setDismissedNotifIds(dismissNotification(id));
    setReadNotifIds(markNotificationRead(id));
    setToastNotif((prev) => (prev?.id === id ? null : prev));
  }, []);

  const handleDismissAllNotifsFromInbox = useCallback(() => {
    const visibleIds = broadcastNotifs
      .filter((n) => n.active && !dismissedNotifIds.has(n.id))
      .map((n) => n.id);
    if (visibleIds.length === 0) return;
    setDismissedNotifIds(dismissAllNotifications(visibleIds));
    setReadNotifIds(markAllNotificationsRead(visibleIds));
    setToastNotif(null);
  }, [broadcastNotifs, dismissedNotifIds]);

  const handleDismissToast = useCallback((id: string) => {
    setToastNotif((prev) => (prev?.id === id ? null : prev));
    setReadNotifIds(markNotificationRead(id));
  }, []);

  // Sync dark/light/system class and browser theme-color
  useEffect(() => {
    const mode = profile.themeMode || 'system';
    const media = typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-color-scheme: dark)')
      : null;

    const applyTheme = () => {
      const isDark = mode === 'system' ? Boolean(media?.matches) : mode === 'dark';
      document.documentElement.classList.toggle('dark', isDark);
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) {
        meta.setAttribute('content', isDark ? '#212121' : '#FFFFFF');
      }
    };

    applyTheme();
    if (mode === 'system' && media) {
      media.addEventListener('change', applyTheme);
      return () => media.removeEventListener('change', applyTheme);
    }
  }, [profile.theme, profile.themeMode]);

  // Sync user-selected accent color, language, and code expansion globally via HTML attributes
  useEffect(() => {
    document.documentElement.dataset.accent = profile.accentColor || 'blue';
  }, [profile.accentColor]);

  useEffect(() => {
    document.documentElement.lang = profile.language || 'fr';
  }, [profile.language]);

  useEffect(() => {
    document.documentElement.dataset.alwaysShowCode = profile.alwaysShowCode ? 'true' : 'false';
  }, [profile.alwaysShowCode]);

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
    if (!uid || appOpenLoggedForRef.current === uid) return;
    appOpenLoggedForRef.current = uid;
    void logAnalyticsEvent(uid, 'app_open', activeModeRef.current);
  }, [uid]);

  // Debounced local persistence (only when signed out so accounts stay strictly isolated)
  useEffect(() => {
    const t = setTimeout(() => saveProfile(profile), 300);
    return () => clearTimeout(t);
  }, [profile]);

  useEffect(() => {
    if (!authReady || uid) return;
    const t = setTimeout(() => saveConversations(conversations), 300);
    return () => clearTimeout(t);
  }, [authReady, uid, conversations]);

  useEffect(() => {
    if (!authReady || uid) return;
    const t = setTimeout(() => saveStoredFiles(storedFiles), 300);
    return () => clearTimeout(t);
  }, [authReady, uid, storedFiles]);

  // Cloud Firestore real-time sync strictly scoped to the signed-in user account
  useEffect(() => {
    activeUidRef.current = uid;
    if (!authReady) return;

    const currentAccount = googleUserRef.current;
    if (!uid || !currentAccount) {
      cloudConvIdsRef.current.clear();
      loadedMsgMapRef.current.clear();
      syncedMsgIdsRef.current.clear();
      convWriteQueueRef.current.clear();
      profileReadyRef.current = Promise.resolve();
      migratedForUidRef.current = null;
      prefsHydratedForUidRef.current = null;
      skipNextPrefSyncRef.current = false;
      return;
    }

    let cancelled = false;
    const readyPromise = ensureUserProfile(currentAccount, profileRef.current)
      .then(async () => {
        if (cancelled || activeUidRef.current !== uid) return;
        const cloudPrefs = await loadUserProfileFromCloud(uid).catch(() => null);
        if (!cancelled && activeUidRef.current === uid && cloudPrefs) {
          skipNextPrefSyncRef.current = true;
          setProfile((prev) => ({
            ...prev,
            language: cloudPrefs.language ?? prev.language,
            theme:
              (prev.themeMode || 'system') === 'system'
                ? prev.theme
                : (cloudPrefs.theme ?? prev.theme),
            customInstructions: cloudPrefs.customInstructions ?? prev.customInstructions,
            memoryEnabled: cloudPrefs.memoryEnabled ?? prev.memoryEnabled,
            memoryFacts: cloudPrefs.memoryFacts ?? prev.memoryFacts,
          }));
        }
        prefsHydratedForUidRef.current = uid;

        // Hydrate uploaded file metadata from cloud and migrate any local-only records
        const localFiles = loadStoredFiles();
        const cloudFiles = await loadStoredFilesFromCloud(uid).catch(() => []);
        if (cancelled || activeUidRef.current !== uid) return;
        const cloudFileIds = new Set(cloudFiles.map((f) => f.id));
        const localOnly = localFiles.filter((f) => !cloudFileIds.has(f.id));
        if (localOnly.length > 0) {
          for (const rec of localOnly) {
            void saveStoredFileToCloud(uid, rec).catch(() => {});
          }
          saveStoredFiles([]);
        }
        const mergedFiles = [...localOnly, ...cloudFiles]
          .sort((a, b) => b.uploadedAt - a.uploadedAt)
          .slice(0, 100);
        setStoredFiles(mergedFiles);
      })
      .catch(() => {
        prefsHydratedForUidRef.current = uid;
      });
    profileReadyRef.current = readyPromise;

    const unsubscribe = subscribeUserConversations(
      uid,
      (cloudItems) => {
        if (cancelled || activeUidRef.current !== uid) return;

        // Track cloud conversation IDs (preserve any in-flight newly created IDs)
        const nextCloudIds = new Set(cloudItems.map((c) => c.id));
        cloudConvIdsRef.current = nextCloudIds;

        // One-time migration of all pre-existing local/in-memory guest chats on first auth session
        if (migratedForUidRef.current !== uid) {
          migratedForUidRef.current = uid;
          const byId = new Map<string, Conversation>();
          for (const c of loadConversations()) byId.set(c.id, c);
          for (const c of conversationsRef.current) {
            if (c.messages.length > 0) byId.set(c.id, c);
          }
          const localDrafts = Array.from(byId.values());
          if (localDrafts.length > 0) {
            void readyPromise.then(() =>
              migrateLocalConversationsToCloud(uid, localDrafts, nextCloudIds).then(() => {
                saveConversations([]);
              })
            );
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
  }, [authReady, uid, isAnon]);

  // Debounced sync of user preferences, custom instructions, memory facts, and last mode
  useEffect(() => {
    if (!uid || prefsHydratedForUidRef.current !== uid) return;
    if (skipNextPrefSyncRef.current) {
      skipNextPrefSyncRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      if (activeUidRef.current === uid) {
        void syncUserPreferencesToCloud(uid, profile, activeMode);
      }
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [
    uid,
    activeMode,
    profile.language,
    profile.theme,
    profile.customInstructions,
    profile.memoryEnabled,
    profile.memoryFacts,
  ]);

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
      const res = await googleSignIn({
        onBeforeRedirect: () => {
          // Preserve active guest conversations across the OAuth page redirect
          if (conversationsRef.current.length > 0) {
            saveConversations(conversationsRef.current);
          }
        },
      });
      if (res.redirecting) {
        return;
      }
      if (res.account) {
        setGoogleUser(res.account);
        setProfile((prev) => ({
          ...prev,
          name: res.account!.displayName,
          email: res.account!.email,
          signedIn: true,
        }));
        setModal('none');
      }
    } catch (err: any) {
      console.error('[TDBG Auth] Sign-in error:', err?.code || '', err?.message || err);
      setAuthError(getAuthErrorMessage(err));
    } finally {
      setIsLoggingIn(false);
    }
  }, []);

  const handleSignOut = useCallback(async () => {
    await googleSignOut();
    cloudConvIdsRef.current.clear();
    loadedMsgMapRef.current.clear();
    syncedMsgIdsRef.current.clear();
    convWriteQueueRef.current.clear();
    profileReadyRef.current = Promise.resolve();
    migratedForUidRef.current = null;
    prefsHydratedForUidRef.current = null;
    skipNextPrefSyncRef.current = false;
    setGoogleUser(null);
    setConversations([]);
    setStoredFiles([]);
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
        const convId = updated.id;
        const prevChain = convWriteQueueRef.current.get(convId) || Promise.resolve();
        const nextChain = prevChain
          .catch(() => {})
          .then(async () => {
            if (activeUidRef.current !== currentUid) return;
            await profileReadyRef.current;
            if (activeUidRef.current !== currentUid) return;
            const alreadyInCloud = cloudConvIdsRef.current.has(convId);
            const knownMsgIds = syncedMsgIdsRef.current.get(convId) || new Set<string>();
            const savedMsgIds = await saveConversationToCloud(
              currentUid,
              mergedToSave,
              alreadyInCloud,
              knownMsgIds
            );
            if (activeUidRef.current === currentUid) {
              cloudConvIdsRef.current.add(convId);
              syncedMsgIdsRef.current.set(convId, savedMsgIds);
            }
          })
          .catch(() => {});
        convWriteQueueRef.current.set(convId, nextChain);
      } else if (mergedToSave.messages.length > 0) {
        // Silently create an isolated anonymous Firebase session so guest chats are saved too
        void ensureAnonymousSession();
      }
    },
    []
  );

  const handleSaveMessageFeedback = useCallback(
    (convId: string, msgId: string, nextFeedback: 'up' | 'down' | null) => {
      const normalized = nextFeedback === 'up' || nextFeedback === 'down' ? nextFeedback : undefined;
      const cached = loadedMsgMapRef.current.get(convId);
      if (cached) {
        loadedMsgMapRef.current.set(
          convId,
          cached.map((m) => (m.id === msgId ? { ...m, feedback: normalized } : m))
        );
      }
      setConversations((prev) =>
        prev.map((c) =>
          c.id === convId
            ? {
                ...c,
                messages: c.messages.map((m) =>
                  m.id === msgId ? { ...m, feedback: normalized } : m
                ),
              }
            : c
        )
      );

      const currentUid = activeUidRef.current;
      if (currentUid) {
        const pending = convWriteQueueRef.current.get(convId) || Promise.resolve();
        void pending
          .catch(() => {})
          .then(() => {
            if (activeUidRef.current !== currentUid) return;
            return saveMessageFeedbackInCloud(currentUid, convId, msgId, nextFeedback);
          })
          .catch(() => {});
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
    setActiveMode(profileRef.current.defaultModel || 'auto');
  }, []);

  const handleUpdateProfile = useCallback((patch: Partial<UserProfile>) => {
    setProfile((prev) => ({ ...prev, ...patch }));
    if (patch.defaultModel && !activeConversationIdRef.current) {
      setActiveMode(patch.defaultModel);
    }
  }, []);

  const handleSetThemeMode = useCallback((mode: 'system' | 'light' | 'dark') => {
    setProfile((prev) => {
      const resolvedTheme: 'dark' | 'light' =
        mode === 'system'
          ? window.matchMedia?.('(prefers-color-scheme: dark)').matches
            ? 'dark'
            : 'light'
          : mode;
      return { ...prev, themeMode: mode, theme: resolvedTheme };
    });
  }, []);

  const handleToggleTheme = useCallback(() => {
    setProfile((prev) => {
      const current = prev.themeMode || 'system';
      const next: 'system' | 'light' | 'dark' =
        current === 'system' ? 'light' : current === 'light' ? 'dark' : 'system';
      const resolvedTheme: 'dark' | 'light' =
        next === 'system'
          ? window.matchMedia?.('(prefers-color-scheme: dark)').matches
            ? 'dark'
            : 'light'
          : next;
      return { ...prev, themeMode: next, theme: resolvedTheme };
    });
  }, []);

  const handleSelectConversation = useCallback((id: string) => {
    setActiveConversationId(id);
    const found = conversationsRef.current.find((c) => c.id === id);
    if (found?.isFusion) setActiveMode('fusion');
    else if (found?.mode) setActiveMode(found.mode);
    if (found?.projectId) setActiveProjectId(found.projectId);
  }, []);

  const handleSaveProject = useCallback((proj: ProjectFolder) => {
    setProjects((prev) => {
      const exists = prev.some((p) => p.id === proj.id);
      const next = exists ? prev.map((p) => (p.id === proj.id ? proj : p)) : [proj, ...prev];
      saveProjects(next);
      return next;
    });
    setActiveProjectId(proj.id);
  }, []);

  const handleDeleteProject = useCallback((projectId: string) => {
    setProjects((prev) => {
      const next = prev.filter((p) => p.id !== projectId);
      saveProjects(next);
      return next;
    });
    setConversations((prev) => {
      const next = prev.map((c) => (c.projectId === projectId ? { ...c, projectId: undefined } : c));
      saveConversations(next);
      return next;
    });
    setActiveProjectId((curr) => (curr === projectId ? null : curr));
  }, []);

  const handleMoveConversationToProject = useCallback((convId: string, projectId: string | undefined) => {
    setConversations((prev) => {
      const next = prev.map((c) => (c.id === convId ? { ...c, projectId } : c));
      saveConversations(next);
      return next;
    });
  }, []);

  const handleUpdateMessageContent = useCallback((convId: string, msgId: string, updatedContent: string) => {
    const cached = loadedMsgMapRef.current.get(convId);
    if (cached) {
      loadedMsgMapRef.current.set(
        convId,
        cached.map((m) => (m.id === msgId ? { ...m, content: updatedContent } : m))
      );
    }
    setConversations((prev) => {
      const next = prev.map((c) => {
        if (c.id !== convId) return c;
        return {
          ...c,
          updatedAt: Date.now(),
          messages: c.messages.map((m) => (m.id === msgId ? { ...m, content: updatedContent } : m)),
        };
      });
      if (!activeUidRef.current) {
        saveConversations(next);
      }
      return next;
    });
  }, []);

  const handleRecordFile = useCallback((rec: StoredFileRecord) => {
    setStoredFiles((prev) => [rec, ...prev.filter((f) => f.id !== rec.id)].slice(0, 100));
    const currentUid = activeUidRef.current;
    if (currentUid) {
      void profileReadyRef.current
        .then(() => {
          if (activeUidRef.current === currentUid) {
            return saveStoredFileToCloud(currentUid, rec);
          }
        })
        .catch(() => {});
    }
  }, []);

  const handleDeleteStoredFile = useCallback((id: string) => {
    setStoredFiles((prev) => prev.filter((f) => f.id !== id));
    const currentUid = activeUidRef.current;
    if (currentUid) {
      void deleteStoredFileFromCloud(currentUid, id).catch(() => {});
    }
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
  const handleOpenNotifications = useCallback(() => setNotificationsOpen(true), []);
  const handleCloseNotifications = useCallback(() => setNotificationsOpen(false), []);
  const handleSelectProject = useCallback((pid: string | null) => {
    setActiveProjectId(pid);
    setActiveConversationId(null);
  }, []);
  const handleCreateProject = useCallback(
    () => setProjectModalState({ open: true, project: null }),
    []
  );
  const handleEditProject = useCallback(
    (proj: ProjectFolder) => setProjectModalState({ open: true, project: proj }),
    []
  );
  const handleSaveConversationWithProject = useCallback(
    (conv: Conversation) => {
      const pid = activeProjectIdRef.current;
      handleSaveConversation(!conv.projectId && pid ? { ...conv, projectId: pid } : conv);
    },
    [handleSaveConversation]
  );

  const activeProject = useMemo(() => {
    const pid = activeConversation?.projectId ?? activeProjectId;
    if (!pid) return null;
    return projects.find((p) => p.id === pid) || null;
  }, [activeConversation?.projectId, activeProjectId, projects]);

  const handleClearAllData = useCallback(() => {
    const currentUid = activeUidRef.current;
    if (currentUid) {
      for (const convId of Array.from(cloudConvIdsRef.current)) {
        void deleteConversationFromCloud(currentUid, convId).catch(() => {});
      }
      for (const rec of storedFilesRef.current) {
        void deleteStoredFileFromCloud(currentUid, rec.id).catch(() => {});
      }
      cloudConvIdsRef.current.clear();
      loadedMsgMapRef.current.clear();
      syncedMsgIdsRef.current.clear();
      convWriteQueueRef.current.clear();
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
    <div className="flex h-dvh w-full max-w-full overflow-hidden overflow-x-hidden bg-white text-[#0D0D0D] dark:bg-[#212121] dark:text-[#ECECEC]">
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
        profile={effectiveProfile}
        onToggleTheme={handleToggleTheme}
        onSetThemeMode={handleSetThemeMode}
        projects={projects}
        activeProjectId={activeProjectId}
        onSelectProject={handleSelectProject}
        onCreateProject={handleCreateProject}
        onEditProject={handleEditProject}
        onMoveConversationToProject={handleMoveConversationToProject}
      />

      <ChatGPTMain
        conversation={activeConversation}
        activeMode={activeMode}
        onChangeMode={setActiveMode}
        sidebarCollapsed={sidebarCollapsed}
        onExpandSidebar={handleExpandSidebar}
        onOpenMobileSidebar={handleOpenMobileSidebar}
        onNewChat={handleNewAutoChat}
        onSaveConversation={handleSaveConversationWithProject}
        onSaveFeedback={handleSaveMessageFeedback}
        onUpdateMessageContent={handleUpdateMessageContent}
        onRecordFile={handleRecordFile}
        googleUser={googleUser}
        onOpenAuth={handleOpenAuth}
        profile={effectiveProfile}
        activeProject={activeProject}
        onEditProject={handleEditProject}
        unreadNotifCount={unreadNotifCount}
        onOpenNotifications={handleOpenNotifications}
      />

      <NotificationToast
        notification={notificationsOpen || showNotifPrompt ? null : toastNotif}
        onOpenInbox={handleOpenNotifications}
        onDismiss={handleDismissToast}
      />

      <NotificationPermissionPrompt
        open={showNotifPrompt && !notificationsOpen}
        onAllow={handleAcceptNotifPrompt}
        onDecline={handleDeclineNotifPrompt}
      />

      <NotificationsModal
        open={notificationsOpen}
        onClose={handleCloseNotifications}
        notifications={broadcastNotifs}
        readIds={readNotifIds}
        dismissedIds={dismissedNotifIds}
        onMarkRead={handleMarkNotifRead}
        onMarkAllRead={handleMarkAllNotifsRead}
        onDismissNotif={handleDismissNotifFromInbox}
        onDismissAllNotifs={handleDismissAllNotifsFromInbox}
        isAdmin={isAdmin}
        adminUid={googleUser?.uid}
        account={googleUser}
      />

      {projectModalState.open && (
        <ProjectModal
          project={projectModalState.project}
          onSave={handleSaveProject}
          onDelete={handleDeleteProject}
          onClose={() => setProjectModalState({ open: false, project: null })}
        />
      )}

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
          onDeleteFile={handleDeleteStoredFile}
          onClose={() => setModal('none')}
        />
      )}

      {modal === 'settings' && (
        <SettingsModal
          profile={effectiveProfile}
          conversations={conversations}
          storedFiles={storedFiles}
          googleUser={googleUser}
          onSignOut={handleSignOut}
          onOpenPricing={() => setModal('pricing')}
          onUpdateProfile={handleUpdateProfile}
          onClearAllData={handleClearAllData}
          onClose={() => setModal('none')}
        />
      )}

      {modal === 'pricing' && (
        <PricingModal
          currentPlan={effectivePlan}
          userEmail={googleUser?.email || profile.email}
          isAdmin={isAdmin}
          adminUid={googleUser?.uid}
          onSelectPlan={(plan: SubscriptionPlanId) => {
            if (isAdmin) {
              setAdminPlanChoice(plan);
              return;
            }
            if (plan === 'free') handleUpdateProfile({ plan: 'free' });
          }}
          onClose={() => setModal('none')}
        />
      )}
    </div>
  );
}
