import {
  applicationDefault,
  cert,
  getApps,
  initializeApp,
} from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import type { DecodedIdToken } from "firebase-admin/auth";
import type { FirebaseIdTokenVerifier } from "./firebaseAuth.js";

const FIREBASE_APP_NAME = "dastarkhwan-ai-auth";

export const verifyFirebaseIdToken: FirebaseIdTokenVerifier = async (
  token
): Promise<DecodedIdToken> => {
  const projectId = process.env.FIREBASE_PROJECT_ID?.trim();

  if (!projectId) {
    throw new Error("FIREBASE_PROJECT_ID is required.");
  }

  const existing = getApps().find(
    (app) => app.name === FIREBASE_APP_NAME
  );

  let app = existing;

  if (!app) {
    const serviceAccountJson =
      process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();

    const credential = serviceAccountJson
      ? (() => {
          const account = JSON.parse(serviceAccountJson);

          if (
            account.project_id !== projectId ||
            !account.client_email ||
            !account.private_key
          ) {
            throw new Error(
              "Invalid Firebase service account configuration."
            );
          }

          return cert({
            projectId: account.project_id,
            clientEmail: account.client_email,
            privateKey: account.private_key.replace(/\\n/g, "\n"),
          });
        })()
      : applicationDefault();

    app = initializeApp(
      {
        credential,
        projectId,
      },
      FIREBASE_APP_NAME
    );
  }

  if (app.options.projectId !== projectId) {
    throw new Error("Firebase Admin project configuration mismatch.");
  }

  return getAuth(app).verifyIdToken(token);
};
