import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test, { after } from "node:test";
import ts from "typescript";

const source = await readFile(new URL("./route.ts", import.meta.url), "utf8");
const calls = [];
// Exercise the real handler with only its local/remote exporters substituted.
const key = Symbol.for("pi-web.history-route-test");
globalThis[key] = calls;
after(() => {
  delete globalThis[key];
});
const mockModule = (kind) =>
  `data:text/javascript,${encodeURIComponent(`
  export async function GET(request, context) {
    const params = await context.params;
    globalThis[Symbol.for("pi-web.history-route-test")].push({ kind: ${JSON.stringify(kind)}, url: request.url, params });
    if (params.id === "missing") return Response.json({ error: "Session not found" }, { status: 404 });
    return new Response("<!doctype html><script>historyReady = true</script>", {
      headers: { "Content-Type": "text/html; charset=utf-8", "Content-Disposition": "inline; filename=history.html" }
    });
  }
`)}`;
const sessionIdUrl = new URL("../../../lib/federation/session-id.ts", import.meta.url).href;
const javascript = ts
  .transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
  })
  .outputText.replace('"@/app/api/sessions/[id]/export/route"', JSON.stringify(mockModule("local")))
  .replace(
    '"@/app/api/connections/[id]/proxy/[...path]/route"',
    JSON.stringify(mockModule("remote")),
  )
  .replace('"@/lib/federation/session-id"', JSON.stringify(sessionIdUrl));
const { GET } = await import(`data:text/javascript,${encodeURIComponent(javascript)}`);
const request = (id) =>
  GET(
    new Request(`http://localhost/history/${encodeURIComponent(id)}?ignored=1`, {
      headers: { Origin: "null", "Sec-Fetch-Site": "cross-site" },
    }),
    { params: Promise.resolve({ id }) },
  );

test("serves local history inline through the existing exporter with document security headers", async () => {
  const response = await request("session-id");
  assert.equal(response.status, 200);
  assert.deepEqual(calls.at(-1), {
    kind: "local",
    url: "http://localhost/history/session-id?inline=1",
    params: { id: "session-id" },
  });
  assert.match(response.headers.get("content-type"), /text\/html/);
  assert.match(response.headers.get("content-disposition"), /^inline/);
  assert.equal(response.headers.get("content-security-policy"), "frame-ancestors 'none'");
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.match(await response.text(), /<script>historyReady = true<\/script>/);
});

test("forwards remote history to the connection's session export", async () => {
  const connection = "123e4567-e89b-42d3-a456-426614174000";
  const session = "123e4567-e89b-42d3-a456-426614174001";
  const response = await request(`ssh:${connection}:${session}`);
  assert.equal(response.status, 200);
  assert.equal(calls.at(-1).kind, "remote");
  assert.deepEqual(calls.at(-1).params, { id: connection, path: ["sessions", session, "export"] });
  assert.equal(new URL(calls.at(-1).url).search, "?inline=1");
  assert.equal(response.headers.get("x-frame-options"), "DENY");
});

test("preserves exporter errors instead of displaying them as successful HTML", async () => {
  const response = await request("missing");
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "Session not found" });
});

test("Full history navigates to the protected document, not the API", async () => {
  const appShell = await readFile(
    new URL("../../../components/AppShell.tsx", import.meta.url),
    "utf8",
  );
  const handler = appShell.match(
    /const handleViewFullHistory = useCallback\([\s\S]*?\}, \[selectedSession\]\);/,
  )?.[0];
  assert.ok(handler);
  assert.match(handler, /`\/history\/\$\{encodeURIComponent\(selectedSession.id\)\}`/);
  assert.match(handler, /noopener,noreferrer/);
  assert.doesNotMatch(handler, /\/api\//);
});
