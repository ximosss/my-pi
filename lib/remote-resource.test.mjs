import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { alias: { "@": process.cwd() } });
const {
  parseRemoteSessionId,
  remoteSessionId,
  remoteSessionInfo,
  transformRemoteSessionReferences,
  unwrapRemoteSessionReferences,
} = await jiti.import("./remote-resource.ts");
const { listSshConfigHosts } = await jiti.import("./ssh-config-hosts.ts");
const connectionId = "123e4567-e89b-42d3-a456-426614174000";
const sessionId = "123e4567-e89b-42d3-a456-426614174001";

test("remote session ids preserve their connection origin", () => {
  const encoded = remoteSessionId(connectionId, sessionId);
  assert.deepEqual(parseRemoteSessionId(encoded), { connectionId, sessionId });
  assert.equal(parseRemoteSessionId(sessionId), null);
  assert.deepEqual(
    transformRemoteSessionReferences({ newSessionId: sessionId, entryId: sessionId }, connectionId),
    {
      newSessionId: encoded,
      entryId: sessionId,
    },
  );
  assert.deepEqual(
    unwrapRemoteSessionReferences(
      {
        parentSessionId: encoded,
        sessionIds: [encoded, "unchanged"],
        task: encoded,
        foreignSessionId: remoteSessionId("123e4567-e89b-42d3-a456-426614174099", sessionId),
      },
      connectionId,
    ),
    {
      parentSessionId: sessionId,
      sessionIds: [sessionId, "unchanged"],
      task: encoded,
      foreignSessionId: remoteSessionId("123e4567-e89b-42d3-a456-426614174099", sessionId),
    },
  );
});

test("remote sessions attach to the explicit local Project link", () => {
  const mapped = remoteSessionInfo(
    {
      id: sessionId,
      path: "/home/example/.pi/session.jsonl",
      cwd: "/home/example/project",
      created: "2026-01-01T00:00:00.000Z",
      modified: "2026-01-01T00:00:00.000Z",
      messageCount: 1,
      firstMessage: "hello",
      projectId: "123e4567-e89b-42d3-a456-426614174002",
    },
    connectionId,
    "123e4567-e89b-42d3-a456-426614174003",
  );
  assert.equal(mapped.id, remoteSessionId(connectionId, sessionId));
  assert.equal(mapped.projectId, "123e4567-e89b-42d3-a456-426614174003");
});

test("remote relay normalizes the API prefix and JSON session references", async () => {
  const source = await readFile(
    new URL("../app/api/connections/[id]/proxy/[...path]/route.ts", import.meta.url),
    "utf8",
  );
  assert.match(source, /const apiPath = path\[0\] === "api" \? path\.slice\(1\) : path/);
  assert.match(source, /allowedPath\(apiPath\)/);
  assert.match(source, /segment === "\.\."/);
  assert.match(source, /isAllowedRemotePathname/);
  assert.match(source, /signal: req\.signal/);
  assert.match(source, /"content-security-policy"/);
  assert.match(source, /FALLBACK_ACTIVE_CONTENT_CSP/);
  assert.match(source, /qualifySessionDetailPayload/);
  assert.match(source, /`\/api\/\$\{apiPath\.map/);
  assert.match(source, /unwrapRemoteSessionReferences\(json, id\)/);
  assert.doesNotMatch(source, /isApiRequestAllowed/);
  assert.match(source, /proxy\.ts has already applied Host, Origin, and web-auth checks/);
});

test("remote subagent requests route by parent or child session origin", async () => {
  const proxySource = await readFile(new URL("../proxy.ts", import.meta.url), "utf8");
  const dialogSource = await readFile(
    new URL("../components/SubagentLaunchDialog.tsx", import.meta.url),
    "utf8",
  );
  assert.match(proxySource, /agent\|sessions\|subagents/);
  assert.match(dialogSource, /subagents\/profiles\?cwd=.*sessionId=/);
  assert.match(dialogSource, /fetch\(`\/api\/subagents\?sessionId=/);
});

test("SSH host picker lists concrete aliases only", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "my-pi-ssh-config-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const config = join(root, "config");
  await writeFile(
    config,
    "Host example-home-1 remote-gpu-1\nHost *.internal !blocked\nHost github-codex # comment\n",
  );
  assert.deepEqual(listSshConfigHosts(config), ["example-home-1", "github-codex", "remote-gpu-1"]);
});

test("remote proxy rejects dot-segment traversal and local-only prefixes", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "my-pi-proxy-route-"));
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = root;
  t.after(async () => {
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
    await rm(root, { recursive: true, force: true });
  });

  const { createConnection } = await jiti.import("./connections.ts");
  const { GET } = await jiti.import("../app/api/connections/[id]/proxy/[...path]/route.ts");
  const connection = createConnection({ name: "Test Box", host: "test-box", enabled: true });

  for (const path of [
    ["connections"],
    ["sessions", "..", "connections"],
    ["sessions", "..", "..", "history", "abc"],
    ["sessions", "."],
    ["sessions", "a/b"],
  ]) {
    const res = await GET(new Request("http://127.0.0.1:30141/api/connections/proxy"), {
      params: Promise.resolve({ id: connection.id, path }),
    });
    assert.equal(res.status, 403, `Expected 403 for path ${JSON.stringify(path)}`);
  }
});
