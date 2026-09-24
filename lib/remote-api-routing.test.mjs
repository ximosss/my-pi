import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const page = await readFile(new URL("../app/remote/[id]/page.tsx", import.meta.url), "utf8");
const proxyRoute = await readFile(new URL("../app/api/connections/[id]/proxy/[...path]/route.ts", import.meta.url), "utf8");

test("remote AppShell scopes fetch and EventSource requests to one connection", () => {
  assert.match(page, /window\.fetch=/);
  assert.match(page, /window\.EventSource=class extends E/);
  assert.ok(page.includes('closest("a[href]")'));
  assert.match(page, /\/api\/connections\/\$\{id\}\/proxy/);
  assert.match(page, /<form method="get" action="\/">/);
});

test("remote API relay blocks local control-plane endpoints and streams response bodies", () => {
  assert.match(proxyRoute, /"connections",\s*\n\s*"remote",\s*\n\s*"web-auth"/);
  assert.match(proxyRoute, /response\.body/);
  assert.match(proxyRoute, /"last-event-id"/);
  assert.match(proxyRoute, /isApiRequestAllowed/);
  assert.match(proxyRoute, /normalizeLegacyProjects/);
  assert.match(proxyRoute, /legacySandboxResponse/);
});
