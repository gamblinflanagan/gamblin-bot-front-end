import { describe, expect, it } from "vitest";
import nextConfig from "@/next.config";

describe("Next.js response headers", () => {
  it("sets baseline security headers and private no-store API caching", async () => {
    if (!nextConfig.headers) throw new Error("Next.js headers are not configured");
    const rules = await nextConfig.headers();
    const global = rules.find((rule) => rule.source === "/:path*");
    const api = rules.find((rule) => rule.source === "/api/:path*");
    const home = rules.find((rule) => rule.source === "/");

    expect(global?.headers).toEqual(
      expect.arrayContaining([
        { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Content-Security-Policy", value: "default-src 'self'; frame-ancestors 'none'" },
      ]),
    );
    expect(api?.headers).toContainEqual({ key: "Cache-Control", value: "private, no-store" });
    expect(home?.headers).toContainEqual({ key: "Cache-Control", value: "private, no-store" });
  });
});
