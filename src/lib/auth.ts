import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  linkWithPopup,
  onAuthStateChanged,
  signInAnonymously,
  signInWithPopup,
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
for (const scope of SCOPES) {
  provider.addScope(scope);
}

// Keep access token strictly in memory (never in localStorage/sessionStorage)
let cachedAccessToken: string | null = null;
let isSigningIn = false;
let anonymousDisabled = false;
let pendingAnonPromise: Promise<GoogleAccountInfo | null> | null = null;

export interface GoogleAccountInfo {
  uid: string;
  displayName: string;
  email: string;
  photoURL: string | null;
  isAnonymous?: boolean;
}

export function userToAccountInfo(user: User): GoogleAccountInfo {
  if (user.isAnonymous) {
    return {
      uid: user.uid,
      displayName: 'Invité',
      email: '',
      photoURL: null,
      isAnonymous: true,
    };
  }
  return {
    uid: user.uid,
    displayName: user.displayName || user.email?.split('@')[0] || 'Utilisateur',
    email: user.email || '',
    photoURL: user.photoURL || null,
    isAnonymous: false,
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

export async function googleSignIn(): Promise<{
  account: GoogleAccountInfo;
  accessToken: string | null;
}> {
  try {
    isSigningIn = true;
    let result;
    if (auth.currentUser?.isAnonymous) {
      try {
        // Keep the guest's existing UID & saved conversations when upgrading to Google
        result = await linkWithPopup(auth.currentUser, provider);
      } catch (linkErr: any) {
        const code = String(linkErr?.code || '');
        if (
          code === 'auth/credential-already-in-use' ||
          code === 'auth/email-already-in-use'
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
