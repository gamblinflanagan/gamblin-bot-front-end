import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/refresh/route";
import * as refreshRoute from "@/app/api/refresh/route";
import { proxyBackendRefresh } from "@/lib/backend";
import { getServerSession } from "@/lib/session";

vi.mock("@/lib/session", () => ({ getServerSession: vi.fn() }));

const apiKey = "synthetic-backend-key";
const origin = "https://app.example.test";

function request({
  requestOrigin = origin,
  query = "",
  body,
}: { requestOrigin?: string | null; query?: string; body?: string } = {}) {
  return new NextRequest(`https://app.example.test/api/refresh${query}`, {
    method: "POST",
    headers: {
      ...(requestOrigin ? { Origin: requestOrigin } : {}),
      Cookie: "private-client-cookie",
      "X-Client-Marker": "private-client-header-marker",
    },
    body,
  });
}

function accepted(payload: Record<string, unknown> = {}) {
  return Response.json({ accepted: true, requestedAt: "2026-12-18T12:00:00+00:00", ...payload }, { status: 202 });
}

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("BACKEND_API_URL", "https://backend.example.test/");
  vi.stubEnv("BACKEND_API_KEY", apiKey);
  vi.stubEnv("BETTER_AUTH_URL", origin);
  vi.stubEnv("BETTER_AUTH_TRUSTED_ORIGINS", "https://trusted.example.test");
  vi.mocked(getServerSession).mockResolvedValue({ user: {}, session: {} } as never);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("manual refresh backend proxy", () => {
  it("exports POST only", () => {
    expect(refreshRoute).toHaveProperty("POST", POST);
    expect(refreshRoute).not.toHaveProperty("GET");
  });

  it.each(["production", "test"])("rejects anonymous %s requests before calling Python", async (environment) => {
    vi.stubEnv("NODE_ENV", environment);
    vi.mocked(getServerSession).mockResolvedValue(null);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const response = await proxyBackendRefresh(request());
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Authentication required." });
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([null, "https://attacker.example.test", "not-an-origin"])("rejects missing or untrusted Origin %s", async (requestOrigin) => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const response = await proxyBackendRefresh(request({ requestOrigin }));
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "Request origin is not allowed." });
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects query parameters before calling Python", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const response = await proxyBackendRefresh(request({ query: "?force=true" }));
    expect(response.status).toBe(400);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("ignores the incoming body and forwards only the fixed bodyless POST and explicit headers", async () => {
    const fetchMock = vi.fn().mockResolvedValue(accepted({ private: "private-accepted-marker" }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await POST(request({ body: JSON.stringify({ private: "private-request-marker" }) }));
    const responseText = response.clone();
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ accepted: true, requestedAt: "2026-12-18T12:00:00+00:00" });
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await responseText.text()).not.toContain("private-accepted-marker");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url.href).toBe("https://backend.example.test/refresh");
    expect(url.search).toBe("");
    expect(init.method).toBe("POST");
    expect(init.body).toBeUndefined();
    expect(init.headers).toEqual({ Authorization: `Bearer ${apiKey}`, "X-Request-ID": expect.any(String) });
    expect(init.headers.Cookie).toBeUndefined();
    expect(init.headers["X-Client-Marker"]).toBeUndefined();
    expect(init.cache).toBe("no-store");
    expect(init.redirect).toBe("error");
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("sanitizes a 429 and preserves only its retry interval", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
      accepted: false,
      retryAfterSeconds: 65,
      private: "private-cooldown-marker",
    }, { status: 429 })));

    const response = await proxyBackendRefresh(request());
    const responseText = response.clone();
    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({ retryAfterSeconds: 65 });
    expect(response.headers.get("Retry-After")).toBe("65");
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await responseText.text()).not.toContain("private-cooldown-marker");
  });

  it.each([400, 401, 500, 503])("maps backend %s to a generic 502 without its body", async (status) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("private-backend-error-marker", { status })));

    const response = await proxyBackendRefresh(request());
    const responseText = response.clone();
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: "Backend request failed." });
    expect(await responseText.text()).not.toContain("private-backend-error-marker");
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  });

  it("maps malformed JSON and invalid 202/429 bodies to generic 502 responses", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response("{malformed", { status: 202 }))
      .mockResolvedValueOnce(accepted({ requestedAt: 42 }))
      .mockResolvedValueOnce(Response.json({ accepted: false, retryAfterSeconds: "65" }, { status: 429 }));
    vi.stubGlobal("fetch", fetchMock);

    for (let index = 0; index < 3; index += 1) {
      const response = await proxyBackendRefresh(request());
      expect(response.status).toBe(502);
      expect(await response.json()).toEqual({ error: "Backend returned invalid data." });
      expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    }
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("maps a timeout to 504 and never retries", async () => {
    const timeout = new Error("timeout");
    timeout.name = "TimeoutError";
    const fetchMock = vi.fn().mockRejectedValue(timeout);
    vi.stubGlobal("fetch", fetchMock);

    const response = await proxyBackendRefresh(request());
    expect(response.status).toBe(504);
    expect(await response.json()).toEqual({ error: "Backend request timed out." });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("maps connection failures to a generic 502", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("private-connection-marker")));

    const response = await proxyBackendRefresh(request());
    const responseText = response.clone();
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: "Could not connect to the backend." });
    expect(await responseText.text()).not.toContain("private-connection-marker");
  });

  it("retains only the exact development bypass and validates its local Origin", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("BACKEND_API_URL", "http://127.0.0.1:8000");
    vi.stubEnv("BACKEND_API_KEY", "");
    vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000");
    vi.stubEnv("BETTER_AUTH_TRUSTED_ORIGINS", "");
    vi.mocked(getServerSession).mockResolvedValue(null);
    const fetchMock = vi.fn().mockResolvedValue(accepted());
    vi.stubGlobal("fetch", fetchMock);

    const response = await proxyBackendRefresh(request({ requestOrigin: "http://localhost:3000" }));
    expect(response.status).toBe(202);
    expect(getServerSession).not.toHaveBeenCalled();
    expect(fetchMock.mock.calls[0][1].headers).toEqual({ "X-Request-ID": expect.any(String) });
  });

  it.each(["http://backend.example.test", "not-a-url"])("fails closed for production backend URL %s", async (backendUrl) => {
    vi.stubEnv("BACKEND_API_URL", backendUrl);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const response = await proxyBackendRefresh(request());
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: "Backend is not configured correctly." });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
