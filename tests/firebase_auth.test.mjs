import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createRequire } from "node:module";
import { createApp } from "../backend/dist/app.js";
import { createFirebaseAuthMiddleware } from "../backend/dist/auth/firebaseAuth.js";

const require = createRequire(new URL("../backend/package.json", import.meta.url));
const express = require("express");

const validUser = {
  uid: "firebase-user-1",
  aud: "gdp-event-fts7a2",
  iss: "https://securetoken.google.com/gdp-event-fts7a2",
  sub: "firebase-user-1",
  iat: 1,
  exp: 9999999999,
  auth_time: 1,
};

async function withServer(app, callback) {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await callback(base);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function protectedTestApp(verifyIdToken) {
  const app = express();
  app.use(createFirebaseAuthMiddleware(verifyIdToken));
  app.get("/protected", (req, res) => res.json({ uid: req.firebaseUser?.uid }));
  return app;
}

test("missing and malformed bearer headers return 401 without verifying a token", async () => {
  let verifyCalls = 0;
  const app = protectedTestApp(async () => {
    verifyCalls += 1;
    return validUser;
  });
  await withServer(app, async (base) => {
    for (const authorization of [undefined, "Basic abc", "Bearer", "Bearer token extra"]) {
      const headers = authorization ? { Authorization: authorization } : {};
      const response = await fetch(`${base}/protected`, { headers });
      assert.equal(response.status, 401);
      assert.equal((await response.json()).error.code, "UNAUTHENTICATED");
    }
  });
  assert.equal(verifyCalls, 0);
});

test("invalid, expired, and wrong-project tokens are rejected without exposing verifier details", async () => {
  const app = protectedTestApp(async (token) => {
    if (["invalid", "expired", "wrong-project"].includes(token)) {
      throw new Error(`private verification detail for ${token}`);
    }
    return validUser;
  });
  await withServer(app, async (base) => {
    for (const token of ["invalid", "expired", "wrong-project"]) {
      const response = await fetch(`${base}/protected`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(response.status, 401);
      const body = await response.json();
      assert.match(body.error.message, /invalid or expired/);
      assert.doesNotMatch(JSON.stringify(body), /private verification detail|wrong-project/);
    }
  });
});

test("valid token attaches verified user information to the Express request", async () => {
  const app = protectedTestApp(async (token) => {
    assert.equal(token, "valid-token");
    return validUser;
  });
  await withServer(app, async (base) => {
    const response = await fetch(`${base}/protected`, {
      headers: { Authorization: "Bearer valid-token" },
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { uid: "firebase-user-1" });
  });
});

test("health remains public while data and agent routes require a valid token", async () => {
  const app = createApp({
    verifyIdToken: async (token) => {
      if (token !== "valid-token") throw new Error("invalid token");
      return validUser;
    },
  });
  await withServer(app, async (base) => {
    const health = await fetch(`${base}/api/health`);
    assert.equal(health.status, 200);

    const customers = await fetch(`${base}/api/customers`);
    assert.equal(customers.status, 401);

    const agent = await fetch(`${base}/api/agent/query`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: "This must not reach Gemini." }),
    });
    assert.equal(agent.status, 401);
  });
});

test("CORS preflight for authenticated requests is answered before authentication", async () => {
  const app = createApp({
    verifyIdToken: async () => {
      throw new Error("preflight must not verify a token");
    },
  });
  await withServer(app, async (base) => {
    const response = await fetch(`${base}/api/agent/query`, {
      method: "OPTIONS",
      headers: {
        Origin: "http://localhost:5173",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "authorization,content-type",
      },
    });
    assert.equal(response.status, 204);
    assert.match(response.headers.get("access-control-allow-headers") ?? "", /authorization/i);
  });
});
