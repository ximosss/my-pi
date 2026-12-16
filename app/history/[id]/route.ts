import { GET as exportSession } from "@/app/api/sessions/[id]/export/route";
import { GET as proxyRemoteRequest } from "@/app/api/connections/[id]/proxy/[...path]/route";
import { parseRemoteSessionId } from "@/lib/federation/session-id";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * A read-only document destination, not a browser API request. Safari web apps
 * can omit Fetch Metadata or send an opaque Origin when opening new windows.
 * proxy.ts applies the same Host and login checks as other page navigations.
 * Reuse the exporter so its scripts and HTML security headers remain intact.
 */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const url = new URL(request.url);
  url.search = "?inline=1";
  const exportRequest = new Request(url, { headers: request.headers });
  const remote = parseRemoteSessionId(id);
  const response = remote
    ? await proxyRemoteRequest(exportRequest, {
        params: Promise.resolve({
          id: remote.connectionId,
          path: ["sessions", remote.sessionId, "export"],
        }),
      })
    : await exportSession(exportRequest, { params: Promise.resolve({ id }) });

  // The remote proxy forwards content headers but not the exporter's CSP.
  response.headers.set("Content-Security-Policy", "frame-ancestors 'none'");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set("Cache-Control", "no-store");
  return response;
}
