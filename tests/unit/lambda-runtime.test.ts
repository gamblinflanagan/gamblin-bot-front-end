import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";

type Environment = Record<string, string | undefined>;
type MockSsmClient = { send: ReturnType<typeof vi.fn> };
interface LambdaRuntime {
  parseHttpEndpoint(value?: string): { host: string; port: string };
  assertRequiredProductionEnvironment(env: Environment): void;
  loadParameterStoreSecrets(env: Environment, client?: MockSsmClient): Promise<void>;
}

const runtime = createRequire(import.meta.url)("../../lambda-runtime.cjs") as LambdaRuntime;
const prefix = "/gamblinbot/test/";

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
      "DATABASE_URL, BETTER_AUTH_SECRET, BETTER_AUTH_URL, BETTER_AUTH_TRUSTED_ORIGINS, BACKEND_API_URL, BACKEND_API_KEY",
    );
  });

  it("allows unconfigured non-production startup", () => {
    expect(() => runtime.assertRequiredProductionEnvironment({ NODE_ENV: "development" })).not.toThrow();
  });
});

describe("SSM secret loader", () => {
  it("does nothing without a parameter prefix", async () => {
    const client = { send: vi.fn() };
    await runtime.loadParameterStoreSecrets({}, client);
    expect(client.send).not.toHaveBeenCalled();
  });

  it("loads decrypted allowed parameters with a timeout", async () => {
    const env: Environment = { SECRETS_PARAMETER_PREFIX: prefix };
    const client = {
      send: vi.fn().mockResolvedValue({
        Parameters: [
          { Name: `${prefix}DATABASE_URL`, Value: "test-database" },
          { Name: `${prefix}BETTER_AUTH_SECRET`, Value: "test-auth-secret" },
          { Name: `${prefix}BACKEND_API_KEY`, Value: "test-backend-key" },
        ],
      }),
    };

    await runtime.loadParameterStoreSecrets(env, client);
    expect(env).toMatchObject({
      DATABASE_URL: "test-database",
      BETTER_AUTH_SECRET: "test-auth-secret",
      BACKEND_API_KEY: "test-backend-key",
    });
    expect(client.send.mock.calls[0][0].input).toEqual({
      Path: prefix,
      Recursive: true,
      WithDecryption: true,
      MaxResults: 10,
      NextToken: undefined,
    });
    expect(client.send.mock.calls[0][1].abortSignal).toBeInstanceOf(AbortSignal);
  });

  it("follows every pagination token", async () => {
    const env: Environment = { SECRETS_PARAMETER_PREFIX: prefix };
    const client = {
      send: vi
        .fn()
        .mockResolvedValueOnce({
          Parameters: [{ Name: `${prefix}DATABASE_URL`, Value: "test-database" }],
          NextToken: "next-page",
        })
        .mockResolvedValueOnce({
          Parameters: [
            { Name: `${prefix}BETTER_AUTH_SECRET`, Value: "test-auth-secret" },
            { Name: `${prefix}BACKEND_API_KEY`, Value: "test-backend-key" },
          ],
        }),
    };

    await runtime.loadParameterStoreSecrets(env, client);
    expect(client.send).toHaveBeenCalledTimes(2);
    expect(client.send.mock.calls[1][0].input.NextToken).toBe("next-page");
  });

  it("rejects missing SSM secrets without falling back to environment copies", async () => {
    const env: Environment = {
      SECRETS_PARAMETER_PREFIX: prefix,
      DATABASE_URL: "stale-environment-value",
    };
    const client = {
      send: vi.fn().mockResolvedValue({
        Parameters: [{ Name: `${prefix}BETTER_AUTH_SECRET`, Value: "test-auth-secret" }],
      }),
    };

    await expect(runtime.loadParameterStoreSecrets(env, client)).rejects.toThrow(
      "SSM Parameter Store did not provide required secrets: DATABASE_URL, BACKEND_API_KEY",
    );
  });

  it("fails startup when the backend key is the only missing SSM secret", async () => {
    const client = {
      send: vi.fn().mockResolvedValue({
        Parameters: [
          { Name: `${prefix}DATABASE_URL`, Value: "test-database" },
          { Name: `${prefix}BETTER_AUTH_SECRET`, Value: "test-auth-secret" },
        ],
      }),
    };

    await expect(runtime.loadParameterStoreSecrets({ SECRETS_PARAMETER_PREFIX: prefix }, client)).rejects.toThrow(
      "SSM Parameter Store did not provide required secrets: BACKEND_API_KEY",
    );
  });

  it("maps SSM failures to a generic error without exposing details", async () => {
    const client = { send: vi.fn().mockRejectedValue(new Error("sensitive SDK details")) };
    await expect(
      runtime.loadParameterStoreSecrets({ SECRETS_PARAMETER_PREFIX: prefix }, client),
    ).rejects.toThrow(/^Unable to load secrets from SSM Parameter Store\.$/);
  });

  it("warns about and ignores unexpected parameter names", async () => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const env: Environment = { SECRETS_PARAMETER_PREFIX: prefix };
    const client = {
      send: vi.fn().mockResolvedValue({
        Parameters: [
          { Name: `${prefix}DATABASE_URL`, Value: "test-database" },
          { Name: `${prefix}BETTER_AUTH_SECRET`, Value: "test-auth-secret" },
          { Name: `${prefix}BACKEND_API_KEY`, Value: "test-backend-key" },
          { Name: `${prefix}UNEXPECTED`, Value: "do-not-load" },
        ],
      }),
    };

    await runtime.loadParameterStoreSecrets(env, client);
    expect(warning).toHaveBeenCalledWith(`Ignoring unexpected SSM parameter: ${prefix}UNEXPECTED`);
    expect(env.UNEXPECTED).toBeUndefined();
  });
});
