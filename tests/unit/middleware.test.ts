import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { config, middleware } from "@/middleware";

describe("middleware", () => {
  it("redirects a request without a session cookie with private security headers", () => {
    const response = middleware(new NextRequest("http://localhost/"));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("http://localhost/login");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
  });

  it("uses cookie presence only as an optimistic pass-through", () => {
    const request = new NextRequest("http://localhost/", {
      headers: { cookie: "better-auth.session_token=fabricated" },
    });
    const response = middleware(request);
    expect(response.status).toBe(200);
  });

  it("generates a fresh production nonce without unsafe scripts", () => {
    const login = middleware(new NextRequest("http://localhost/login"));
    const other = middleware(new NextRequest("http://localhost/login"));
    const policy = login.headers.get("content-security-policy");
    const otherPolicy = other.headers.get("content-security-policy");

    expect(policy).toContain("script-src 'self' 'nonce-");
    expect(policy).toContain("'strict-dynamic'");
    expect(policy).not.toContain("unsafe-inline");
    expect(policy).not.toContain("unsafe-eval");
    expect(otherPolicy).not.toBe(policy);
  });

  it("matches rendered pages while excluding APIs and static assets", () => {
    expect(config.matcher).toHaveLength(1);
    expect(config.matcher[0].source).toContain("?!api|_next/static|_next/image");
  });
});
