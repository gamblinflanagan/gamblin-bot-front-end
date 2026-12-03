import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const packageDirectory = process.argv[2] ? path.resolve(process.argv[2]) : path.join(root, "lambda-package");
const endpoint = "127.0.0.1:3100";
const origin = `http://${endpoint}`;
const authSecret = "lambda-header-test-secret-0123456789abcdef";
const backendApiKey = "synthetic-packaged-backend-key";
const requiredHeaders = {
  "strict-transport-security": "max-age=63072000; includeSubDomains; preload",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "cache-control": "private, no-store",
};
const forbiddenFields = ["pin", "source", "phoneUrl", "phoneHost", "lan", "role", "why", "now", "pulledAt", "slipIds", "unknown", "nestedUnknown"];

if (!existsSync(path.join(packageDirectory, "index.js"))) {
  throw new Error("Lambda package is missing. Run pnpm test:lambda:headers to build and test it.");
}

function privateMarkers(scope) {
  return Object.fromEntries(forbiddenFields.map((name) => [name, `private-packaged-${scope}-${name}-marker`]));
}

function syntheticBoard() {
  const timestamp = new Date().toISOString();
  const bucket = { n: 1, w: 0, l: 0, p: 0, open: 1, openUsd: 25, staked: 25, pnl: 0, roi: null };
  const placement = {
    status: "placed",
    key: "packaged-placed",
    pick: "ALPHA -2.5",
    market: "Spread",
    kind: "single",
    book: "fanduel",
    league: "nba",
    match: "ALPHA v BETA",
    start: timestamp,
    price: -110,
    stake: 25,
    limited: false,
    line: -2.5,
    at: timestamp,
    result: null,
    score: null,
    pnl: null,
    locked: true,
  };
  return {
    ok: true,
    bets: [{
      key: "packaged-parlay",
      kind: "parlay",
      league: "nba",
      book: "fanduel",
      eventId: null,
      start: timestamp,
      ga: "ALPHA",
      gb: "BETA",
      fdName: null,
      market: "2-leg parlay",
      side: "ALPHA -2.5 + Over 100",
      line: null,
      price: 250,
      stake: 20,
      app: null,
      web: null,
      armed: true,
      note: null,
      legs: [{ side: "ALPHA -2.5", price: -110, ga: "ALPHA", gb: "BETA", market: "Spread", start: timestamp, ...privateMarkers("leg") }],
      ...privateMarkers("bet"),
    }],
    mine: { "packaged-placed": { ...placement, ...privateMarkers("mine") } },
    partner: { id: "synthetic", name: "Synthetic", bankroll: 1000, cap: 100, nflBankroll: 0, fifaBankroll: 0, state: "nj", ...privateMarkers("partner") },
    title: "Synthetic packaged board",
    checkedAt: timestamp,
    today: { ...bucket, ...privateMarkers("today") },
    split: false,
    live: true,
    addAll: null,
    alerts: "synthetic-public-ntfy-topic",
    alertsNote: null,
    ...privateMarkers("board"),
  };
}

function authCookies() {
  const token = "synthetic-packaged-session-token";
  const tokenSignature = createHmac("sha256", authSecret).update(token).digest("base64");
  const now = Date.now();
  const createdAt = new Date(now - 1_000).toISOString();
  const sessionData = {
    session: {
      id: "synthetic-session-id",
      userId: "synthetic-user-id",
      token,
      expiresAt: new Date(now + 3_600_000).toISOString(),
      createdAt,
      updatedAt: createdAt,
    },
    user: {
      id: "synthetic-user-id",
      email: "packaged@example.test",
      name: "Packaged Test",
      emailVerified: false,
      createdAt,
      updatedAt: createdAt,
    },
    updatedAt: now,
    version: "1",
  };
  const expiresAt = now + 300_000;
  const signature = createHmac("sha256", authSecret).update(JSON.stringify({ ...sessionData, expiresAt })).digest("base64url");
  const cache = Buffer.from(JSON.stringify({ session: sessionData, expiresAt, signature })).toString("base64url");
  return `__Secure-better-auth.session_token=${token}.${tokenSignature}; __Secure-better-auth.session_data=${cache}`;
}

function collectMarkerValues(value, found = []) {
  if (typeof value === "string") {
    if (value.includes("marker")) found.push(value);
  } else if (value && typeof value === "object") {
    for (const entry of Object.values(value)) collectMarkerValues(entry, found);
  }
  return found;
}

const temporary = await mkdtemp(path.join(tmpdir(), "gamblin-lambda-proxy-test-"));
const certificatePath = path.join(temporary, "certificate.pem");
const keyPath = path.join(temporary, "key.pem");
const backendRequests = [];
let backend;
let child;
let closed;
let serverOutput = "";
let spawnError;

function serverFailure(message) {
  return new Error(`${message}${serverOutput ? `\nPackaged server output:\n${serverOutput}` : ""}`);
}

async function waitForServer() {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (spawnError) throw serverFailure(`Unable to start packaged server: ${spawnError.message}`);
    if (child.exitCode !== null || child.signalCode !== null) {
      throw serverFailure("Packaged server exited before becoming ready.");
    }
    try {
      const response = await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(1_000) });
      if (response.status === 200) return;
    } catch {
    }
    await delay(100);
  }
  throw serverFailure("Timed out waiting for the packaged server.");
}

async function stopServer() {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  child.kill("SIGTERM");
  const stopped = await Promise.race([closed, delay(5_000).then(() => null)]);
  if (stopped === null) {
    child.kill("SIGKILL");
    await closed;
  }
}

async function stopBackend() {
  if (!backend?.listening) return;
  await new Promise((resolve, reject) => {
    backend.close((error) => error ? reject(error) : resolve());
    backend.closeAllConnections();
  });
}

try {
  const openssl = spawnSync("openssl", [
    "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-sha256", "-days", "1",
    "-subj", "/CN=localhost",
    "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1",
    "-keyout", keyPath,
    "-out", certificatePath,
  ], { stdio: ["ignore", "ignore", "pipe"] });
  if (openssl.error) throw openssl.error;
  if (openssl.status !== 0) throw new Error(`Unable to create the synthetic test certificate: ${openssl.stderr.toString()}`);

  const [key, cert] = await Promise.all([readFile(keyPath), readFile(certificatePath)]);
  const boardPayload = syntheticBoard();
  backend = createServer({ key, cert }, (request, response) => {
    backendRequests.push({ method: request.method, url: request.url, headers: request.headers });
    response.writeHead(200, {
      "Content-Type": "application/json",
      "X-Backend-Private": "private-packaged-backend-header-marker",
    });
    response.end(JSON.stringify(boardPayload));
  });
  await new Promise((resolve, reject) => {
    backend.once("error", reject);
    backend.listen(0, "127.0.0.1", resolve);
  });
  const backendAddress = backend.address();
  assert.ok(backendAddress && typeof backendAddress === "object");

  child = spawn(process.execPath, ["index.js"], {
    cwd: packageDirectory,
    env: {
      NODE_ENV: "production",
      AWS_LAMBDA_HTTP_ENDPOINT: endpoint,
      DATABASE_URL: "postgresql://lambda:test@127.0.0.1:1/lambda",
      BETTER_AUTH_SECRET: authSecret,
      BETTER_AUTH_URL: "https://example.test",
      BETTER_AUTH_TRUSTED_ORIGINS: "https://example.test",
      BACKEND_API_URL: `https://127.0.0.1:${backendAddress.port}`,
      BACKEND_API_KEY: backendApiKey,
      NODE_EXTRA_CA_CERTS: certificatePath,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  closed = new Promise((resolve) => {
    child.once("close", (code, signal) => resolve({ code, signal }));
  });
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding("utf8");
    stream.on("data", (chunk) => {
      serverOutput = `${serverOutput}${chunk}`.slice(-20_000);
    });
  }
  child.once("error", (error) => {
    spawnError = error;
  });

  await waitForServer();
  let loginHtml = "";

  for (const route of ["/api/health", "/login", "/api/auth/get-session"]) {
    const response = await fetch(`${origin}${route}`, {
      headers: { Host: "some-other-host.example" },
      signal: AbortSignal.timeout(10_000),
    });

    if (route === "/api/auth/get-session") {
      assert.ok(
        response.status === 200 || response.status === 500,
        `${route} returned unexpected status ${response.status}`,
      );
    } else {
      assert.equal(response.status, 200, `${route} status`);
    }

    for (const [name, expected] of Object.entries(requiredHeaders)) {
      assert.equal(response.headers.get(name), expected, `${route} ${name}`);
    }
    const policy = response.headers.get("content-security-policy");
    assert.ok(policy?.includes("default-src 'self'"), `${route} CSP default-src`);
    assert.ok(policy.includes("frame-ancestors 'none'"), `${route} CSP frame-ancestors`);

    if (route === "/login") loginHtml = await response.text();
    console.log(`PASS ${route}: status ${response.status}; required security and cache headers matched`);
  }

  const stylesheet = /<link[^>]+href="(\/_next\/static\/[^"]+\.css)"/.exec(loginHtml)?.[1];
  const script = /<script[^>]+src="(\/_next\/static\/[^"]+\.js)"/.exec(loginHtml)?.[1];
  assert.ok(stylesheet, "Login page does not reference a static CSS asset");
  assert.ok(script, "Login page does not reference a static JavaScript asset");

  for (const [kind, asset] of [
    ["CSS", stylesheet],
    ["JavaScript", script],
  ]) {
    const response = await fetch(`${origin}${asset}`, { signal: AbortSignal.timeout(10_000) });
    assert.equal(response.status, 200, `${kind} asset ${asset} status`);
    console.log(`PASS static ${kind}: status ${response.status}; ${asset}`);
  }

  const anonymous = await fetch(`${origin}/api/data`, { signal: AbortSignal.timeout(10_000) });
  assert.equal(anonymous.status, 401, "Anonymous /api/data status");
  assert.equal(anonymous.headers.get("cache-control"), "private, no-store");
  assert.equal(backendRequests.length, 0, "Anonymous request reached the backend");
  console.log("PASS /api/data anonymous: status 401; backend was not called");

  const cookie = authCookies();
  const response = await fetch(`${origin}/api/data?client_query=private-packaged-query-marker`, {
    headers: {
      Cookie: `${cookie}; synthetic_client_cookie=private-packaged-cookie-marker`,
      "X-Client-Private": "private-packaged-client-header-marker",
    },
    signal: AbortSignal.timeout(10_000),
  });
  assert.equal(response.status, 200, "Authenticated /api/data status");
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  const body = await response.text();
  const responseHeaders = JSON.stringify(Object.fromEntries(response.headers));
  for (const marker of [...collectMarkerValues(boardPayload), "private-packaged-query-marker", "private-packaged-cookie-marker", "private-packaged-client-header-marker", "private-packaged-backend-header-marker"]) {
    assert.ok(!body.includes(marker), `Proxy response body leaked ${marker}`);
    assert.ok(!responseHeaders.includes(marker), `Proxy response headers leaked ${marker}`);
  }
  for (const field of forbiddenFields) {
    assert.ok(!body.includes(`"${field}":`), `Proxy response retained forbidden field ${field}`);
  }
  const sanitized = JSON.parse(body);
  assert.equal(sanitized.alerts, "synthetic-public-ntfy-topic");
  assert.equal(sanitized.bets[0].key, "packaged-parlay");
  assert.equal(sanitized.mine["packaged-placed"].key, "packaged-placed");

  assert.equal(backendRequests.length, 1, "Authenticated proxy did not make exactly one backend request");
  const backendRequest = backendRequests[0];
  assert.equal(backendRequest.method, "GET");
  const backendUrl = new URL(backendRequest.url, "https://backend.example.test");
  assert.equal(backendUrl.pathname, "/data");
  assert.equal(backendUrl.search, "", "Client query string was forwarded");
  assert.equal(backendRequest.headers.authorization, `Bearer ${backendApiKey}`);
  assert.match(backendRequest.headers["x-request-id"], /^[0-9a-f-]{36}$/);
  assert.equal(backendRequest.headers.cookie, undefined, "Client cookies were forwarded");
  assert.equal(backendRequest.headers["x-client-private"], undefined, "Client headers were forwarded");
  console.log("PASS /api/data authenticated: deep allowlist removed every synthetic private marker");

  const rejected = await fetch(`${origin}/api/data`, {
    method: "POST",
    headers: { Cookie: cookie },
    signal: AbortSignal.timeout(10_000),
  });
  assert.equal(rejected.status, 405, "POST /api/data status");
  assert.equal(rejected.headers.get("cache-control"), "private, no-store");
  assert.equal(backendRequests.length, 1, "POST /api/data reached the backend");
  console.log("PASS /api/data POST: status 405; backend was not called");
} finally {
  await stopServer();
  await stopBackend();
  await rm(temporary, { recursive: true, force: true });
}
