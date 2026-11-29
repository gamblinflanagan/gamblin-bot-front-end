import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const packageDirectory = process.argv[2] ? path.resolve(process.argv[2]) : path.join(root, "lambda-package");
const endpoint = "127.0.0.1:3100";
const origin = `http://${endpoint}`;
const requiredHeaders = {
  "strict-transport-security": "max-age=63072000; includeSubDomains; preload",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "cache-control": "private, no-store",
};

if (!existsSync(path.join(packageDirectory, "index.js"))) {
  throw new Error("Lambda package is missing. Run pnpm test:lambda:headers to build and test it.");
}

const child = spawn(process.execPath, ["index.js"], {
  cwd: packageDirectory,
  env: {
    NODE_ENV: "production",
    AWS_LAMBDA_HTTP_ENDPOINT: endpoint,
    DATABASE_URL: "postgresql://lambda:test@127.0.0.1:1/lambda",
    BETTER_AUTH_SECRET: "lambda-header-test-secret-0123456789abcdef",
    BETTER_AUTH_URL: "https://example.test",
    BETTER_AUTH_TRUSTED_ORIGINS: "https://example.test",
    BACKEND_API_URL: "http://127.0.0.1:1",
    BACKEND_API_KEY: "",
  },
  stdio: ["ignore", "pipe", "pipe"],
});

let serverOutput = "";
let spawnError;
for (const stream of [child.stdout, child.stderr]) {
  stream.setEncoding("utf8");
  stream.on("data", (chunk) => {
    serverOutput = `${serverOutput}${chunk}`.slice(-20_000);
  });
}
child.once("error", (error) => {
  spawnError = error;
});
const closed = new Promise((resolve) => {
  child.once("close", (code, signal) => resolve({ code, signal }));
});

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
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill("SIGTERM");
  const stopped = await Promise.race([closed, delay(5_000).then(() => null)]);
  if (stopped === null) {
    child.kill("SIGKILL");
    await closed;
  }
}

try {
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
} finally {
  await stopServer();
}
