import express from "express";
import cors from "cors";
import { createApiRouter } from "./routes/api.js";
import { createAgentRouter } from "./routes/agent.js";
import { loadDatasets } from "./services/dataService.js";
import { GoogleGeminiClient, type GeminiClient } from "./agent/geminiClient.js";
import { SessionStore } from "./agent/sessionStore.js";
import { sanitizeErrorMessage } from "./agent/executionTrace.js";
import type { DatasetBundle } from "./types/data.js";
import { createFirebaseAuthMiddleware, type FirebaseIdTokenVerifier } from "./auth/firebaseAuth.js";
import { verifyFirebaseIdToken } from "./auth/firebaseAdmin.js";

export interface CreateAppOptions {
  dataDir?: string;
  geminiClient?: GeminiClient;
  sessionStore?: SessionStore;
  now?: () => number;
  verifyIdToken?: FirebaseIdTokenVerifier;
}

export function createApp(optionsOrDataDir?: string | CreateAppOptions) {
  const options: CreateAppOptions =
    typeof optionsOrDataDir === "string"
      ? { dataDir: optionsOrDataDir }
      : optionsOrDataDir ?? {};

  const app = express();
  const allowedOrigins = (process.env.CORS_ORIGIN || "http://localhost:5173")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || allowedOrigins.includes(origin)) {
          callback(null, true);
        } else {
          callback(new Error("CORS origin not allowed"));
        }
      },
    })
  );
  app.use(express.json({ limit: "256kb" }));

  let cachedData: DatasetBundle | null = null;
  const getData = (): DatasetBundle => {
    if (!cachedData) {
      cachedData = loadDatasets(options.dataDir);
    }
    return cachedData;
  };

  const geminiClient = options.geminiClient ?? new GoogleGeminiClient();
  const sessionStore = options.sessionStore ?? new SessionStore();
  const authenticate = createFirebaseAuthMiddleware(options.verifyIdToken ?? verifyFirebaseIdToken);

  app.use("/api", createApiRouter(getData, authenticate));
  app.use(
    "/api/agent",
    createAgentRouter({
      getData,
      geminiClient,
      sessionStore,
      now: options.now,
    })
  );

  app.use((err: Error & { type?: string; status?: number }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = err.type === "entity.parse.failed" ? 400 : err.status ?? 500;
    const message =
      err.type === "entity.parse.failed"
        ? "Malformed JSON request body"
        : sanitizeErrorMessage(err.message || "Internal server error");
    res.status(status).json({ error: message });
  });

  return app;
}
