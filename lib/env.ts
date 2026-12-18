import "server-only";

import { z } from "zod";

const postgresUrlSchema = z.url().refine((value) => {
  try {
    const protocol = new URL(value).protocol;
    return protocol === "postgres:" || protocol === "postgresql:";
  } catch {
    return false;
  }
});

const databaseEnvironmentSchema = z.object({
  databaseUrl: postgresUrlSchema,
  databaseUrlUnpooled: postgresUrlSchema.optional(),
});

const authEnvironmentSchema = z.object({
  databaseUrl: postgresUrlSchema,
  secret: z.string().min(32),
  baseUrl: z.url(),
  trustedOrigins: z.array(z.url()).min(1),
});

export interface AuthEnvironment {
  databaseUrl: string;
  secret: string;
  baseUrl: string;
  trustedOrigins: string[];
  useSecureCookies: boolean;
}

function validHttpOrigin(value: string, production: boolean): boolean {
  const url = new URL(value);
  if (url.origin !== value.replace(/\/$/, "")) return false;
  if (url.protocol === "https:") return true;

  const localHost = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
  return !production && url.protocol === "http:" && localHost;
}

export function getDatabaseEnvironment(env: Record<string, string | undefined> = process.env): { databaseUrl: string } | null {
  const values = {
    databaseUrl: env.DATABASE_URL?.trim() || "",
    databaseUrlUnpooled: env.DATABASE_URL_UNPOOLED?.trim() || undefined,
  };

  if (!values.databaseUrl && !values.databaseUrlUnpooled) return null;

  const parsed = databaseEnvironmentSchema.safeParse(values);
  if (!parsed.success) return null;

  return {
    databaseUrl: env.NODE_ENV === "production"
      ? parsed.data.databaseUrl
      : parsed.data.databaseUrlUnpooled ?? parsed.data.databaseUrl,
  };
}

export function getAuthEnvironment(env: Record<string, string | undefined> = process.env): AuthEnvironment | null {
  const values = {
    databaseUrl: env.DATABASE_URL?.trim() || "",
    secret: env.BETTER_AUTH_SECRET?.trim() || "",
    baseUrl: env.BETTER_AUTH_URL?.trim() || "",
    trustedOrigins: (env.BETTER_AUTH_TRUSTED_ORIGINS || "")
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
  };

  if (!values.databaseUrl && !values.secret && !values.baseUrl && values.trustedOrigins.length === 0) {
    return null;
  }

  const parsed = authEnvironmentSchema.safeParse(values);
  if (!parsed.success) return null;

  const production = env.NODE_ENV === "production";
  const origins = [parsed.data.baseUrl, ...parsed.data.trustedOrigins];
  if (!origins.every((origin) => validHttpOrigin(origin, production))) return null;

  return {
    ...parsed.data,
    useSecureCookies: production,
  };
}

export function isTrustedRequestOrigin(origin: string | null, env: Record<string, string | undefined> = process.env): boolean {
  if (!origin) return false;
  const production = env.NODE_ENV === "production";
  const configured = [
    env.BETTER_AUTH_URL?.trim() || "",
    ...(env.BETTER_AUTH_TRUSTED_ORIGINS || "").split(",").map((value) => value.trim()).filter(Boolean),
  ].filter(Boolean);

  try {
    const requestOrigin = new URL(origin);
    if (requestOrigin.origin !== origin || !validHttpOrigin(origin, production)) return false;
    return configured.some((value) => {
      try {
        return validHttpOrigin(value, production) && new URL(value).origin === requestOrigin.origin;
      } catch {
        return false;
      }
    });
  } catch {
    return false;
  }
}

export function isAuthConfigured(): boolean {
  return getAuthEnvironment() !== null;
}
