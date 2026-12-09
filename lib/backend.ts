import "server-only";

import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { boardResponseSchema, recordResponseSchema, statusResponseSchema } from "@/lib/board/backend-schemas";
import { getServerSession } from "@/lib/session";

const responseSchemas = {
  "/data": boardResponseSchema,
  "/record": recordResponseSchema,
  "/status": statusResponseSchema,
};
type BackendPath = keyof typeof responseSchemas;

function error(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers: { "Cache-Control": "private, no-store" } });
}

function configuredBackendUrl(path: BackendPath, development: boolean): URL | null {
  const configured = process.env.BACKEND_API_URL?.trim();
  const base = configured || (development ? "http://127.0.0.1:8000" : "");
  if (!base) return null;

  try {
    const url = new URL(base);
    const localHttp =
      development &&
      url.protocol === "http:" &&
      (url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]");
    if (url.protocol !== "https:" && !localHttp) return null;
    if (url.username || url.password || url.search || url.hash) return null;

    url.pathname = `${url.pathname.replace(/\/+$/, "")}${path}`;
    return url;
  } catch {
    return null;
  }
}

export async function proxyBackendRequest(path: BackendPath) {
  const development = process.env.NODE_ENV === "development";
  if (!development && !(await getServerSession())) {
    return error("Authentication required.", 401);
  }

  const schema = responseSchemas[path];
  if (!schema) return error("Backend request failed.", 502);

  const url = configuredBackendUrl(path, development);
  const apiKey = process.env.BACKEND_API_KEY?.trim();
  if (!url || (!development && !apiKey)) {
    return error("Backend is not configured correctly.", 502);
  }

  try {
    const response = await fetch(url, {
      method: "GET",
      headers: {
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        "X-Request-ID": randomUUID(),
      },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return error("Backend request failed.", 502);

    let data: unknown;
    try {
      data = await response.json();
    } catch {
      return error("Backend returned invalid data.", 502);
    }
    const parsed = schema.safeParse(data);
    if (!parsed.success) {
      console.error("Backend response schema validation failed.", {
        backend: path,
        issues: parsed.error.issues.map((issue) => ({ path: issue.path, code: issue.code })),
      });
      return error("Backend returned invalid data.", 502);
    }

    return NextResponse.json(parsed.data, { headers: { "Cache-Control": "private, no-store" } });
  } catch (cause) {
    if (cause instanceof Error && (cause.name === "TimeoutError" || cause.name === "AbortError")) {
      return error("Backend request timed out.", 504);
    }
    return error("Could not connect to the backend.", 502);
  }
}
