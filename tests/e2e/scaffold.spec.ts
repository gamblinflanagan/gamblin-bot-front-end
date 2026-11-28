import { expect, test } from "@playwright/test";

test("standalone login is styled, safely unconfigured, and protected by nonce CSP", async ({ page, request }) => {
  const cspErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error" && message.text().includes("Content Security Policy")) cspErrors.push(message.text());
  });

  const response = await page.goto("/login");
  expect(response?.status()).toBe(200);
  expect(page.url()).toContain("/login");
  expect(response?.headers()["cache-control"]).toBe("private, no-store");
  expect(response?.headers()["strict-transport-security"]).toContain("max-age=");
  expect(response?.headers()["x-content-type-options"]).toBe("nosniff");
  expect(response?.headers()["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  const policy = response?.headers()["content-security-policy"];
  expect(policy).toContain("frame-ancestors 'none'");
  expect(policy).toContain("script-src 'self' 'nonce-");
  expect(policy).not.toContain("unsafe-inline");
  expect(policy).not.toContain("unsafe-eval");

  await expect(page.getByText("Authentication not configured")).toBeVisible();
  await expect(page.getByLabel("Email")).toBeVisible();
  await expect(page.getByLabel("Password")).toBeVisible();
  const button = page.getByRole("button", { name: "Sign in" });
  await expect(button).toBeDisabled();
  await expect(button).toHaveCSS("display", "inline-flex");
  await expect(page.locator("script[nonce]").first()).toBeAttached();

  const stylesheet = await page.locator('link[rel="stylesheet"]').first().getAttribute("href");
  expect(stylesheet).toContain("/_next/static/");
  const asset = await request.get(stylesheet!);
  expect(asset.status()).toBe(200);
  expect(asset.headers()["cache-control"]).toContain("immutable");
  const script = await page.locator('script[src^="/_next/static/"]').first().getAttribute("src");
  expect(script).toContain("/_next/static/");
  expect((await request.get(script!)).status()).toBe(200);
  expect(cspErrors).toEqual([]);

  const auth = await request.get("/api/auth/get-session");
  expect(auth.status()).toBe(503);
  expect(auth.headers()["cache-control"]).toBe("private, no-store");
  expect(await auth.json()).toEqual({ error: "Authentication is not configured." });
});

test("health is available without authentication or database configuration", async ({ request }) => {
  const response = await request.get("/api/health");
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toBe("private, no-store");
  expect(await response.json()).toEqual({ status: "ok" });
});

test("development home preview is unavailable in production", async ({ request }) => {
  const response = await request.get("/dev/home");
  expect(response.status()).toBe(404);
});

test("production data proxies reject anonymous requests", async ({ request }) => {
  for (const path of ["/api/data", "/api/status", "/api/record"]) {
    const response = await request.get(path);
    expect(response.status()).toBe(401);
    expect(response.headers()["cache-control"]).toBe("private, no-store");
    expect(await response.json()).toEqual({ error: "Authentication required." });
  }
});

test("protected home rejects missing and fabricated sessions", async ({ context, page, request }) => {
  const anonymous = await request.get("/", { maxRedirects: 0 });
  expect(anonymous.status()).toBe(307);
  expect(anonymous.headers()["cache-control"]).toBe("private, no-store");
  expect(anonymous.headers().location).toBe("https://example.test/login");

  await context.addCookies([
    { name: "better-auth.session_token", value: "fabricated", url: "http://127.0.0.1:3100" },
  ]);
  await page.goto("/");
  expect(page.url()).toContain("/login");
  await expect(page.getByText("Authentication not configured")).toBeVisible();
  await expect(page.getByText("Protected application shell")).toHaveCount(0);
});
