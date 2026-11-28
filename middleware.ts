import { NextResponse, type NextRequest } from "next/server";

function pageSecurityHeaders(response: NextResponse, contentSecurityPolicy: string) {
  response.headers.set("Content-Security-Policy", contentSecurityPolicy);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export function middleware(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const development = process.env.NODE_ENV === "development";
  const contentSecurityPolicy = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ""}`,
    `style-src 'self' ${development ? "'unsafe-inline'" : `'nonce-${nonce}'`}`,
    "img-src 'self' blob: data:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", contentSecurityPolicy);

  // Optimistic routing only: the protected layout performs authoritative validation.
  const hasSessionCookie =
    request.cookies.has("better-auth.session_token") || request.cookies.has("__Secure-better-auth.session_token");
  if (request.nextUrl.pathname === "/" && !hasSessionCookie) {
    const publicOrigin = process.env.BETTER_AUTH_URL;
    if (!publicOrigin) throw new Error("BETTER_AUTH_URL is required for authentication redirects.");
    const loginUrl = new URL("/login", publicOrigin);
    if (process.env.NODE_ENV === "production" && loginUrl.protocol !== "https:") {
      throw new Error("BETTER_AUTH_URL must use HTTPS in production.");
    }
    return pageSecurityHeaders(NextResponse.redirect(loginUrl), contentSecurityPolicy);
  }

  return pageSecurityHeaders(
    NextResponse.next({ request: { headers: requestHeaders } }),
    contentSecurityPolicy,
  );
}

export const config = {
  matcher: [
    {
      source: "/((?!api|_next/static|_next/image|favicon.ico).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
