import { NextResponse, type NextRequest } from "next/server";
import { isApiRequestAllowed, isApiRequestHostAllowed } from "@/lib/request-security";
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
import { parseRemoteSessionId } from "@/lib/federation/session-id";

const REMOTE_PROXY_REWRITE_HEADER = "x-my-pi-remote-proxy-rewrite";
const CONNECTION_ID_PATTERN =
  "[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const INTERNAL_REMOTE_PROXY_PATH = new RegExp(
  `^/api/connections/(${CONNECTION_ID_PATTERN})/proxy(?:/|$)`,
  "i",
);

function internalRemoteProxyRewrite(request: NextRequest): boolean {
  const connectionId = INTERNAL_REMOTE_PROXY_PATH.exec(request.nextUrl.pathname)?.[1];
  const marker = request.headers.get(REMOTE_PROXY_REWRITE_HEADER);
  return Boolean(connectionId && marker && connectionId.toLowerCase() === marker.toLowerCase());
}

function rewriteRemoteSessionApi(
  request: NextRequest,
  url: URL,
  connectionId: string,
): NextResponse {
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set(REMOTE_PROXY_REWRITE_HEADER, connectionId);
  return NextResponse.rewrite(url, { request: { headers: requestHeaders } });
}

function remoteSessionApiRewrite(request: NextRequest): NextResponse | null {
  const queryOrigin = parseRemoteSessionId(request.nextUrl.searchParams.get("sessionId"));
  if (queryOrigin) {
    const url = request.nextUrl.clone();
    url.pathname = `/api/connections/${queryOrigin.connectionId}/proxy${request.nextUrl.pathname}`;
    url.searchParams.set("sessionId", queryOrigin.sessionId);
    return rewriteRemoteSessionApi(request, url, queryOrigin.connectionId);
  }
  const match = request.nextUrl.pathname.match(
    /^\/api\/(agent|sessions|subagents)\/([^/]+)(\/.*)?$/,
  );
  if (!match) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(match[2]);
  } catch {
    return null;
  }
  const origin = parseRemoteSessionId(decoded);
  if (!origin) return null;
  const url = request.nextUrl.clone();
  url.pathname = `/api/connections/${origin.connectionId}/proxy/api/${match[1]}/${origin.sessionId}${match[3] ?? ""}`;
  return rewriteRemoteSessionApi(request, url, origin.connectionId);
}

function nextApiResponse(request: NextRequest): NextResponse {
  const rewritten = remoteSessionApiRewrite(request);
  if (rewritten) return rewritten;
  if (request.headers.has(REMOTE_PROXY_REWRITE_HEADER)) {
    const requestHeaders = new Headers(request.headers);
    requestHeaders.delete(REMOTE_PROXY_REWRITE_HEADER);
    return NextResponse.next({ request: { headers: requestHeaders } });
  }
  return NextResponse.next();
}

function nextPageResponse(request: NextRequest): NextResponse {
  // History documents use the exporter's standalone scripts and security
  // headers, not the app shell's nonce-based CSP.
  if (/^\/history\/[^/]+$/.test(request.nextUrl.pathname)) return NextResponse.next();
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

  const isApiRequest =
    request.nextUrl.pathname === "/api" || request.nextUrl.pathname.startsWith("/api/");
  // A remote-session rewrite re-enters this middleware on the internal proxy
  // path. The public request already passed the full Origin check; repeat only
  // the Host check here because Next normalizes the internal authority while
  // retaining the browser's original Origin. The marker is connection-bound,
  // and browsers cannot add it cross-origin without a blocked CORS preflight.
  const isInternalRemoteRewrite = isApiRequest && internalRemoteProxyRewrite(request);
  const isTrustedRequest = isApiRequest
    ? isInternalRemoteRewrite
      ? isApiRequestHostAllowed(request)
      : isApiRequestAllowed(request)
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

  const authenticated =
    isValidWebSessionToken(request.cookies.get(PI_WEB_SESSION_COOKIE)?.value, password) ||
    (isApiRequest && isValidBasicAuthorization(request.headers.get("authorization"), password));
  if (request.nextUrl.pathname === "/login") {
    return authenticated
      ? NextResponse.redirect(new URL("/", request.url))
      : nextPageResponse(request);
  }
  if (request.nextUrl.pathname === "/api/web-auth") return NextResponse.next();

  if (!authenticated) {
    if (!isApiRequest) {
      const loginUrl = new URL("/login", request.url);
      if (request.nextUrl.search || request.nextUrl.pathname.startsWith("/history/")) {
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

export const config = {
  matcher: ["/", "/login", "/history/:path*", "/api/:path*", "/_next/image"],
};
