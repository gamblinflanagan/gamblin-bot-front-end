import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

interface LambdaRuntime {
  parseHttpEndpoint(value?: string): { host: string; port: string };
  assertRequiredProductionEnvironment(env: Record<string, string | undefined>): void;
}

const runtime = createRequire(import.meta.url)("../../lambda-runtime.cjs") as LambdaRuntime;

describe("Lambda runtime", () => {
  it("parses the local fallback, hostnames, and bracketed IPv6", () => {
    expect(runtime.parseHttpEndpoint()).toEqual({ host: "0.0.0.0", port: "3000" });
    expect(runtime.parseHttpEndpoint("example.com:8080")).toEqual({ host: "example.com", port: "8080" });
    expect(runtime.parseHttpEndpoint("[::1]:3100")).toEqual({ host: "::1", port: "3100" });
  });

  it.each(["", "localhost", "localhost:http", "::1:3000", "[::1]", "localhost:0", "localhost:65536"])(
    "rejects malformed endpoint %j",
    (endpoint) => {
      expect(() => runtime.parseHttpEndpoint(endpoint)).toThrow(/AWS_LAMBDA_HTTP_ENDPOINT/);
    },
  );

  it("names every missing production variable without exposing values", () => {
    expect(() => runtime.assertRequiredProductionEnvironment({ NODE_ENV: "production" })).toThrow(
      "DATABASE_URL, BETTER_AUTH_SECRET, BETTER_AUTH_URL, BETTER_AUTH_TRUSTED_ORIGINS, BACKEND_API_URL",
    );
  });

  it("allows unconfigured non-production startup", () => {
    expect(() => runtime.assertRequiredProductionEnvironment({ NODE_ENV: "development" })).not.toThrow();
  });
});
