import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  linkWithPopup,
  linkWithRedirect,
  onAuthStateChanged,
  signInAnonymously,
  signInWithCredential,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const SCOPES = [
  'https://www.googleapis.com/auth/userinfo.profile',
  'https://www.googleapis.com/auth/userinfo.email',
];

const resolvedFirebaseConfig =
  typeof window !== 'undefined' && window.location.hostname === 'tdbgai.vercel.app'
    ? { ...firebaseConfig, authDomain: 'tdbgai.vercel.app' }
    : firebaseConfig;

const app = getApps().length > 0 ? getApp() : initializeApp(resolvedFirebaseConfig);
export const auth = getAuth(app);

const provider = new GoogleAuthProvider();
provider.setCustomParameters({ prompt: 'select_account' });
for (const scope of SCOPES) {
  provider.addScope(scope);
}

// Keep access token strictly in memory (never in localStorage/sessionStorage)
let cachedAccessToken: string | null = null;
let isSigningIn = false;
let anonymousDisabled = false;
let pendingAnonPromise: Promise<GoogleAccountInfo | null> | null = null;

export const ADMIN_EMAIL = 'tdbgpaules@gmail.com';

export interface GoogleAccountInfo {
  uid: string;
  displayName: string;
  email: string;
  photoURL: string | null;
  isAnonymous?: boolean;
  emailVerified?: boolean;
}

export function isAdminAccount(account: GoogleAccountInfo | null | undefined): boolean {
  if (!account || account.isAnonymous || !account.emailVerified) return false;
  return account.email.trim().toLowerCase() === ADMIN_EMAIL;
}

export function getAuthErrorMessage(err: unknown): string {
  const code = String((err as any)?.code || '');
  switch (code) {
    case 'auth/popup-closed-by-user':
      return 'La fenêtre de connexion Google a été fermée avant la fin. Réessayez.';
    case 'auth/cancelled-popup-request':
      return 'Une fenêtre de connexion est déjà ouverte. Fermez-la puis réessayez.';
    case 'auth/popup-blocked':
      return 'Votre navigateur a bloqué la fenêtre Google. Autorisez les pop-ups pour ce site puis réessayez.';
    case 'auth/unauthorized-domain':
      return 'Ce domaine n’est pas encore autorisé pour la connexion Google. Ajoutez-le dans la console Firebase.';
    case 'auth/network-request-failed':
      return 'Problème de connexion réseau. Vérifiez votre connexion Internet et réessayez.';
    case 'auth/operation-not-allowed':
      return 'La connexion Google est désactivée dans la configuration Firebase.';
    case 'auth/account-exists-with-different-credential':
      return 'Ce compte existe déjà avec une autre méthode de connexion.';
    case 'auth/user-disabled':
      return 'Ce compte a été désactivé.';
    case 'auth/internal-error':
    case 'auth/web-storage-unsupported':
      return 'Erreur interne du navigateur lors de la connexion Google. Essayez hors navigation privée ou dans Chrome/Safari.';
    default:
      return code
        ? `Connexion Google impossible (${code}). Réessayez dans un instant.`
        : 'Connexion annulée ou fenêtre bloquée. Autorisez les pop-ups et réessayez.';
  }
}

export function userToAccountInfo(user: User): GoogleAccountInfo {
  if (user.isAnonymous) {
    return {
      uid: user.uid,
      displayName: 'Invité',
      email: '',
      photoURL: null,
      isAnonymous: true,
      emailVerified: false,
    };
  }
  return {
    uid: user.uid,
    displayName: user.displayName || user.email?.split('@')[0] || 'Utilisateur',
    email: user.email || '',
    photoURL: user.photoURL || null,
    isAnonymous: false,
    emailVerified: Boolean(user.emailVerified),
  };
}

export async function ensureAnonymousSession(): Promise<GoogleAccountInfo | null> {
  if (auth.currentUser) {
    return userToAccountInfo(auth.currentUser);
  }
  if (anonymousDisabled || isSigningIn) return null;
  if (pendingAnonPromise) return pendingAnonPromise;

  pendingAnonPromise = signInAnonymously(auth)
    .then((cred) => userToAccountInfo(cred.user))
    .catch((err: any) => {
      const code = String(err?.code || '');
      if (
        code === 'auth/operation-not-allowed' ||
        code === 'auth/admin-restricted-operation'
      ) {
        anonymousDisabled = true;
      }
      return null;
    })
    .finally(() => {
      pendingAnonPromise = null;
    });

  return pendingAnonPromise;
}

export function initAuth(
  onUserChange: (account: GoogleAccountInfo | null) => void
): () => void {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      onUserChange(userToAccountInfo(user));
    } else {
      cachedAccessToken = null;
      onUserChange(null);
    }
  });
}

function canUseRedirectFallback(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    // Only use redirect on the standalone production domain where /__/auth/* is proxied same-origin
    // (never inside the AI Studio preview iframe).
    return (
      window.location.hostname === 'tdbgai.vercel.app' &&
      window.self === window.top
    );
  } catch {
    return false;
  }
}

export async function resolveGoogleRedirectResult(): Promise<{
  account: GoogleAccountInfo;
  accessToken: string | null;
} | null> {
  if (!canUseRedirectFallback()) return null;
  try {
    const result = await getRedirectResult(auth);
    if (!result?.user) return null;
    const credential = GoogleAuthProvider.credentialFromResult(result);
    cachedAccessToken = credential?.accessToken ?? null;
    return {
      account: userToAccountInfo(result.user),
      accessToken: cachedAccessToken,
    };
  } catch (err: any) {
    const code = String(err?.code || '');
    if (
      code === 'auth/credential-already-in-use' ||
      code === 'auth/email-already-in-use'
    ) {
      const pendingCred = GoogleAuthProvider.credentialFromError(err);
      if (pendingCred) {
        const result = await signInWithCredential(auth, pendingCred);
        const credential = GoogleAuthProvider.credentialFromResult(result);
        cachedAccessToken = credential?.accessToken ?? null;
        return {
          account: userToAccountInfo(result.user),
          accessToken: cachedAccessToken,
        };
      }
    }
    throw err;
  }
}

export async function googleSignIn(opts?: {
  onBeforeRedirect?: () => void;
}): Promise<{
  account?: GoogleAccountInfo;
  accessToken?: string | null;
  redirecting?: boolean;
}> {
  const startRedirect = async (): Promise<{ redirecting: true }> => {
    opts?.onBeforeRedirect?.();
    if (auth.currentUser?.isAnonymous) {
      await linkWithRedirect(auth.currentUser, provider);
    } else {
      await signInWithRedirect(auth, provider);
    }
    return { redirecting: true };
  };

  try {
    isSigningIn = true;
    let result;
    if (auth.currentUser?.isAnonymous) {
      try {
        // Keep the guest's existing UID & saved conversations when upgrading a brand-new account
        result = await linkWithPopup(auth.currentUser, provider);
      } catch (linkErr: any) {
        const code = String(linkErr?.code || '');
        if (
          code === 'auth/credential-already-in-use' ||
          code === 'auth/email-already-in-use'
        ) {
          // Reuse the Google OAuth credential directly — avoids opening a 2nd popup that browsers block!
          const pendingCred = GoogleAuthProvider.credentialFromError(linkErr);
          if (pendingCred) {
            result = await signInWithCredential(auth, pendingCred);
          } else {
            result = await signInWithPopup(auth, provider);
          }
        } else if (
          code === 'auth/provider-already-linked' ||
          code === 'auth/user-mismatch' ||
          code === 'auth/invalid-user-token' ||
          code === 'auth/user-token-expired'
        ) {
          result = await signInWithPopup(auth, provider);
        } else {
          throw linkErr;
        }
      }
    } else {
      result = await signInWithPopup(auth, provider);
    }
    const credential = GoogleAuthProvider.credentialFromResult(result);
    cachedAccessToken = credential?.accessToken ?? null;
    return {
      account: userToAccountInfo(result.user),
      accessToken: cachedAccessToken,
    };
  } catch (err: any) {
    const code = String(err?.code || '');
    const isPopupFailure =
      code === 'auth/popup-blocked' ||
      code === 'auth/operation-not-supported-in-this-environment';
    if (isPopupFailure && canUseRedirectFallback()) {
      return await startRedirect();
    }
    throw err;
  } finally {
    isSigningIn = false;
  }
}

export function getInMemoryAccessToken(): string | null {
  return isSigningIn ? null : cachedAccessToken;
}

export async function googleSignOut(): Promise<void> {
  await signOut(auth);
  cachedAccessToken = null;
}
