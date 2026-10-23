import { NextResponse } from "next/server";
import { remoteFetch } from "@/lib/connection-manager";
import { getConnection } from "@/lib/connections";
import { transformRemoteSessionReferences, unwrapRemoteSessionReferences } from "@/lib/remote-resource";

export const dynamic = "force-dynamic";

const LOCAL_ONLY_PREFIXES = [
  "connections",
  "remote",
  "web-auth",
  "push",
  "app-update",
  "local-file-actions",
];

function allowedPath(parts: string[]): boolean {
  return parts.length > 0 && !LOCAL_ONLY_PREFIXES.some((prefix) => parts[0] === prefix);
}

function normalizeLegacyProjects(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const data = value as Record<string, unknown>;
  const normalize = (project: unknown) => project && typeof project === "object" && !Array.isArray(project)
    ? { sandbox: { mode: "off", network: false }, ...project as Record<string, unknown> }
    : project;
  return {
    ...data,
    ...(Array.isArray(data.projects) ? { projects: data.projects.map(normalize) } : {}),
    ...(data.project ? { project: normalize(data.project) } : {}),
  };
}

async function legacySandboxResponse(connectionId: string, sessionId: string): Promise<NextResponse | null> {
  const sessionsResponse = await remoteFetch(connectionId, "/api/sessions");
  if (!sessionsResponse.ok) return null;
  const data = await sessionsResponse.json() as { sessions?: Array<{ id?: string; cwd?: string; projectRoot?: string }> };
  const session = data.sessions?.find((item) => item.id === sessionId);
  const projectRoot = session?.projectRoot ?? session?.cwd;
  if (!projectRoot) return null;
  return NextResponse.json({
    override: "inherit",
    effective: { mode: "off", projectRoot, network: false },
    legacy: true,
  }, { headers: { "Cache-Control": "no-store", "X-My-Pi-Remote-Connection": connectionId } });
}

async function proxyRequest(req: Request, params: Promise<{ id: string; path: string[] }>) {
  // proxy.ts has already applied Host, Origin, and web-auth checks to every
  // /api request before it reaches this route. Rechecking here is incorrect
  // after an internal rewrite because Next may normalize the request authority
  // while preserving the browser's original Origin, making a valid same-origin
  // request appear cross-origin.
  const { id, path } = await params;
  const apiPath = path[0] === "api" ? path.slice(1) : path;
  if (!getConnection(id)) return NextResponse.json({ error: "Connection not found" }, { status: 404 });
  if (!allowedPath(apiPath)) return NextResponse.json({ error: "Remote API path is not allowed" }, { status: 403 });

  try {
    const incoming = new URL(req.url);
    const remotePath = `/api/${apiPath.map(encodeURIComponent).join("/")}${incoming.search}`;
    const headers = new Headers();
    for (const name of ["accept", "content-type", "last-event-id", "range", "if-none-match", "if-modified-since"]) {
      const value = req.headers.get(name);
      if (value) headers.set(name, value);
    }
    const method = req.method.toUpperCase();
    let body: BodyInit | undefined;
    if (method !== "GET" && method !== "HEAD") {
      const rawBody = await req.arrayBuffer();
      if ((req.headers.get("content-type") ?? "").includes("application/json") && rawBody.byteLength > 0) {
        try {
          const json = JSON.parse(new TextDecoder().decode(rawBody));
          body = JSON.stringify(unwrapRemoteSessionReferences(json, id));
        } catch {
          body = rawBody;
        }
      } else {
        body = rawBody;
      }
    }
    const response = await remoteFetch(id, remotePath, {
      method,
      headers,
      body,
      redirect: "manual",
    });
    if (method === "GET" && response.status === 404 && apiPath.length === 3
      && apiPath[0] === "sessions" && apiPath[2] === "sandbox") {
      const fallback = await legacySandboxResponse(id, apiPath[1]);
      if (fallback) return fallback;
    }
    const isJson = (response.headers.get("content-type") ?? "").includes("application/json");
    if (response.ok && apiPath[0] === "projects" && isJson) {
      const data = normalizeLegacyProjects(await response.json());
      return NextResponse.json(data, {
        status: response.status,
        headers: { "Cache-Control": "no-store", "X-My-Pi-Remote-Connection": id },
      });
    }
    if (isJson) {
      const data = transformRemoteSessionReferences(await response.json(), id);
      return NextResponse.json(data, {
        status: response.status,
        headers: { "Cache-Control": "no-store", "X-My-Pi-Remote-Connection": id },
      });
    }
    const responseHeaders = new Headers();
    for (const name of ["content-type", "content-disposition", "cache-control", "etag", "last-modified", "accept-ranges", "content-range"]) {
      const value = response.headers.get(name);
      if (value) responseHeaders.set(name, value);
    }
    responseHeaders.set("X-My-Pi-Remote-Connection", id);
    return new Response(method === "HEAD" ? null : response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: responseHeaders,
    });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 502 });
  }
}

export const GET = (req: Request, context: { params: Promise<{ id: string; path: string[] }> }) => proxyRequest(req, context.params);
export const POST = (req: Request, context: { params: Promise<{ id: string; path: string[] }> }) => proxyRequest(req, context.params);
export const PUT = (req: Request, context: { params: Promise<{ id: string; path: string[] }> }) => proxyRequest(req, context.params);
export const PATCH = (req: Request, context: { params: Promise<{ id: string; path: string[] }> }) => proxyRequest(req, context.params);
export const DELETE = (req: Request, context: { params: Promise<{ id: string; path: string[] }> }) => proxyRequest(req, context.params);
export const HEAD = (req: Request, context: { params: Promise<{ id: string; path: string[] }> }) => proxyRequest(req, context.params);
