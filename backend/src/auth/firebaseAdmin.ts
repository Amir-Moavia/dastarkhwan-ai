import { applicationDefault, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import type { DecodedIdToken } from "firebase-admin/auth";
import type { FirebaseIdTokenVerifier } from "./firebaseAuth.js";

const FIREBASE_APP_NAME = "dastarkhwan-ai-auth";

export const verifyFirebaseIdToken: FirebaseIdTokenVerifier = async (token): Promise<DecodedIdToken> => {
  const projectId = process.env.FIREBASE_PROJECT_ID?.trim();
  if (!projectId) throw new Error("FIREBASE_PROJECT_ID is required.");

  const existing = getApps().find((app) => app.name === FIREBASE_APP_NAME);
  const app = existing ?? initializeApp(
    {
      credential: applicationDefault(),
      projectId,
    },
    FIREBASE_APP_NAME
  );
  if (app.options.projectId !== projectId) {
    throw new Error("Firebase Admin project configuration mismatch.");
  }

  return getAuth(app).verifyIdToken(token);
};
