import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";

const sourceRoot = new URL("../src/", import.meta.url).pathname;

async function loadApi() {
  const result = await build({
    entryPoints: [`${sourceRoot}services/api.ts`],
    bundle: true,
    format: "esm",
    platform: "node",
    write: false,
  });
  return import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`);
}

test("protected API requests await a current ID token and preserve request options", async () => {
  const api = await loadApi();
  let tokenRequests = 0;
  let captured;
  api.configureApiIdTokenProvider(async () => {
    tokenRequests += 1;
    return "test-id-token";
  });
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    captured = init;
    return new Response(JSON.stringify({ count: 0, data: [] }), { status: 200 });
  };
  const controller = new AbortController();
  try {
    assert.deepEqual(await api.fetchCustomers(controller.signal), []);
  } finally {
    globalThis.fetch = previousFetch;
  }
  assert.equal(tokenRequests, 1);
  assert.equal(new Headers(captured.headers).get("Authorization"), "Bearer test-id-token");
  assert.equal(captured.signal, controller.signal);
});

test("API requests fail closed if Firebase token integration is not initialized", async () => {
  const api = await loadApi();
  api.configureApiIdTokenProvider(null);
  const previousFetch = globalThis.fetch;
  let requested = false;
  globalThis.fetch = async () => {
    requested = true;
    return new Response("{}", { status: 200 });
  };
  try {
    await assert.rejects(api.fetchCustomers(), /Firebase Authentication is not initialized/);
  } finally {
    globalThis.fetch = previousFetch;
  }
  assert.equal(requested, false);
});

test("application gates workspace on Firebase auth state and uses Google popup sign-in", async () => {
  const app = await readFile(new URL("../src/App.tsx", import.meta.url), "utf8");
  const firebase = await readFile(new URL("../src/services/firebase.ts", import.meta.url), "utf8");
  assert.match(firebase, /signInWithPopup\(auth, googleProvider\)/);
  assert.match(firebase, /onAuthStateChanged\(auth, onUser, onError\)/);
  assert.match(firebase, /currentUser\.getIdToken\(\)/);
  assert.match(app, /if \(authLoading\) return <AuthLoading \/>/);
  assert.match(app, /if \(!user\)[\s\S]*?<SignInScreen/);
  assert.match(app, /<WorkspaceProvider>[\s\S]*?<AppShell user=/);
});
