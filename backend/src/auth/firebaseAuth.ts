import type { DecodedIdToken } from "firebase-admin/auth";
import type { RequestHandler } from "express";

export type FirebaseIdTokenVerifier = (token: string) => Promise<DecodedIdToken>;

declare global {
  namespace Express {
    interface Request {
      firebaseUser?: DecodedIdToken;
    }
  }
}

function unauthorized(res: Parameters<RequestHandler>[1], message: string) {
  return res.status(401).json({
    error: {
      code: "UNAUTHENTICATED",
      message,
    },
  });
}

export function createFirebaseAuthMiddleware(
  verifyIdToken: FirebaseIdTokenVerifier
): RequestHandler {
  return async (req, res, next) => {
    const authorization = req.get("authorization");
    if (!authorization) return unauthorized(res, "A Firebase Bearer token is required.");

    const match = /^Bearer ([^\s]+)$/i.exec(authorization);
    if (!match) return unauthorized(res, "A valid Authorization Bearer header is required.");

    try {
      req.firebaseUser = await verifyIdToken(match[1]);
      next();
    } catch {
      return unauthorized(res, "The Firebase ID token is invalid or expired.");
    }
  };
}
