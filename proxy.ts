import { NextResponse, type NextRequest } from "next/server";
import {
  isApiRequestAllowed,
  isApiRequestHostAllowed,
} from "@/lib/request-security";
import {
  isValidWebSessionToken,
  isValidBasicAuthorization,
  isWebPasswordEnabled,
  PI_WEB_SESSION_COOKIE,
} from "@/lib/web-auth";
import {
  applyPageSecurityHeaders,
  createRequestNonce,
  NONCE_REQUEST_HEADER,
} from "@/lib/response-security";

function remoteConnectionFromReferer(request: NextRequest): string | null {
  if (!request.nextUrl.pathname.startsWith("/api/")
    || ["/api/connections", "/api/remote", "/api/web-auth", "/api/push", "/api/app-update"].some((path) => (
      request.nextUrl.pathname === path || request.nextUrl.pathname.startsWith(`${path}/`)
    ))) return null;
  const referer = request.headers.get("referer");
  if (!referer) return null;
  try {
    const url = new URL(referer);
    if (url.origin !== request.nextUrl.origin) return null;
    return url.pathname.match(/^\/remote\/([0-9a-f-]+)(?:\/|$)/i)?.[1] ?? null;
  } catch {
    return null;
  }
}

function nextApiResponse(request: NextRequest): NextResponse {
  const connectionId = remoteConnectionFromReferer(request);
  if (!connectionId) return NextResponse.next();
  const url = request.nextUrl.clone();
  url.pathname = `/api/connections/${connectionId}/proxy${request.nextUrl.pathname}`;
  return NextResponse.rewrite(url);
}

function nextPageResponse(request: NextRequest): NextResponse {
  const nonce = createRequestNonce();
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set(NONCE_REQUEST_HEADER, nonce);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  applyPageSecurityHeaders(response.headers, nonce);
  return response;
}

export function proxy(request: NextRequest) {
  // Image optimization is deliberately disabled in next.config.ts. Block the
  // internal endpoint as defense in depth: image codecs do not belong on the
  // unauthenticated surface of an application that can execute shell commands.
  if (request.nextUrl.pathname === "/_next/image") {
    return new NextResponse("Not found", { status: 404 });
  }

  const isApiRequest = request.nextUrl.pathname === "/api"
    || request.nextUrl.pathname.startsWith("/api/");
  const isTrustedRequest = isApiRequest
    ? isApiRequestAllowed(request)
    : isApiRequestHostAllowed(request);

  if (!isTrustedRequest) {
    if (!isApiRequest) {
      return new NextResponse("Untrusted request", { status: 403 });
    }
    return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  }

  const password = process.env.PI_WEB_PASSWORD;
  if (!isWebPasswordEnabled(password)) {
    if (request.nextUrl.pathname === "/login") {
      return NextResponse.redirect(new URL("/", request.url));
    }
    return isApiRequest ? nextApiResponse(request) : nextPageResponse(request);
  }

  const authenticated = isValidWebSessionToken(request.cookies.get(PI_WEB_SESSION_COOKIE)?.value, password)
    || (isApiRequest && isValidBasicAuthorization(request.headers.get("authorization"), password));
  if (request.nextUrl.pathname === "/login") {
    return authenticated
      ? NextResponse.redirect(new URL("/", request.url))
      : nextPageResponse(request);
  }
  if (request.nextUrl.pathname === "/api/web-auth") return NextResponse.next();

  if (!authenticated) {
    if (!isApiRequest) {
      const loginUrl = new URL("/login", request.url);
      if (request.nextUrl.search) {
        loginUrl.searchParams.set("next", `${request.nextUrl.pathname}${request.nextUrl.search}`);
      }
      return NextResponse.redirect(loginUrl);
    }
    return new NextResponse("Authentication required", {
      status: 401,
      headers: {
        "Cache-Control": "no-store",
        "WWW-Authenticate": 'Basic realm="Pi Web", charset="UTF-8"',
      },
    });
  }

  return isApiRequest ? nextApiResponse(request) : nextPageResponse(request);
}

export const config = { matcher: ["/", "/remote/:path*", "/login", "/api/:path*", "/_next/image"] };
