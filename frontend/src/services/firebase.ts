import { getApp, getApps, initializeApp } from "firebase/app";
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from "firebase/auth";
import { configureApiIdTokenProvider } from "./api";

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

const requiredConfig = [
  ["VITE_FIREBASE_API_KEY", firebaseConfig.apiKey],
  ["VITE_FIREBASE_AUTH_DOMAIN", firebaseConfig.authDomain],
  ["VITE_FIREBASE_PROJECT_ID", firebaseConfig.projectId],
  ["VITE_FIREBASE_APP_ID", firebaseConfig.appId],
] as const;

export const missingFirebaseConfig = requiredConfig
  .filter(([, value]) => !value)
  .map(([name]) => name);

export const auth = missingFirebaseConfig.length
  ? null
  : getAuth(getApps().length ? getApp() : initializeApp(firebaseConfig));

const googleProvider = new GoogleAuthProvider();

export async function signInWithGoogle(): Promise<User> {
  if (!auth) throw new Error("Firebase Authentication is not configured.");
  return (await signInWithPopup(auth, googleProvider)).user;
}

export async function signOutCurrentUser(): Promise<void> {
  if (auth) await signOut(auth);
}

export function subscribeToAuthState(
  onUser: (user: User | null) => void,
  onError: (error: Error) => void
): () => void {
  if (!auth) {
    onUser(null);
    return () => undefined;
  }
  return onAuthStateChanged(auth, onUser, onError);
}

configureApiIdTokenProvider(async () => {
  if (!auth?.currentUser) {
    throw new Error("Sign in to Dastarkhwan AI before requesting business data.");
  }
  return auth.currentUser.getIdToken();
});
