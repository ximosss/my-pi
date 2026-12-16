import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const {
  LOCAL_HOST_CAPABILITIES,
  LocalExecutionHost,
  SSH_HOST_CAPABILITIES,
  SshExecutionHost,
  aggregateHostRunningSnapshots,
  aggregateHostSessions,
  collectRemoteRunningSnapshots,
  collectRemoteSessions,
  formatRemoteSessionId,
  getRemoteHostForConnection,
  getRemoteHostForProject,
  isPathWithinRemoteProject,
  listAllRemoteProjectViews,
  listLinkedRemoteHosts,
  qualifyCreateSessionPayload,
  qualifySessionDetailPayload,
  qualifySessionInfo,
} = await jiti.import("./index.ts");

const CONN_A = "11111111-1111-4111-8111-111111111111";
const CONN_B = "22222222-2222-4222-8222-222222222222";
const SESS_1 = "33333333-3333-4333-8333-333333333333";
const SESS_2 = "44444444-4444-4444-8444-444444444444";

const LINK_A = {
  id: "local-proj-a",
  connectionId: CONN_A,
  remoteProjectId: "remote-proj-a",
  name: "Remote A",
  primaryRoot: "/srv/proj-a",
};

const LINK_B = {
  id: "local-proj-b",
  connectionId: CONN_B,
  remoteProjectId: "remote-proj-b",
  name: "Remote B",
  primaryRoot: "/srv/proj-b",
};

test("isPathWithinRemoteProject enforces strict remote root boundaries", () => {
  assert.equal(isPathWithinRemoteProject("/srv/proj-a", "/srv/proj-a"), true);
  assert.equal(isPathWithinRemoteProject("/srv/proj-a/sub/dir", "/srv/proj-a"), true);
  assert.equal(isPathWithinRemoteProject("/srv/proj-a-other", "/srv/proj-a"), false);
  assert.equal(isPathWithinRemoteProject("/etc/passwd", "/srv/proj-a"), false);
  assert.equal(isPathWithinRemoteProject(null, "/srv/proj-a"), false);
});

test("SshExecutionHost rejects out-of-project createSession and qualifies returned session IDs", async () => {
  const calls = [];
  const host = new SshExecutionHost(CONN_A, async (connectionId, path, init) => {
    calls.push({
      connectionId,
      path,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    return Response.json({ sessionId: SESS_1, ok: true }, { status: 201 });
  });

  assert.deepEqual(host.capabilities, SSH_HOST_CAPABILITIES);
  assert.equal(host.capabilities.canEditSandbox, false);

  const rejected = await host.createSession(LINK_A, "/outside", { type: "prompt" });
  assert.equal(rejected.status, 400);
  assert.equal(calls.length, 0);

  const created = await host.createSession(LINK_A, "/srv/proj-a/app", { type: "prompt" });
  assert.equal(created.status, 201);
  const payload = await created.json();
  assert.equal(payload.sessionId, `ssh:${CONN_A}:${SESS_1}`);
  assert.equal(calls[0].body.projectId, "remote-proj-a");
});

test("collectRemoteSessions isolates unreachable hosts while qualifying healthy remote sessions", async () => {
  const healthyHost = new SshExecutionHost(CONN_A, async () =>
    Response.json({
      sessions: [
        {
          id: SESS_1,
          path: "/remote/s1.jsonl",
          cwd: "/srv/proj-a",
          projectId: "remote-proj-a",
          created: "2026-01-01T00:00:00.000Z",
          modified: "2026-01-01T00:00:00.000Z",
          messageCount: 1,
          firstMessage: "hi",
        },
        {
          id: SESS_2,
          path: "/remote/unlinked.jsonl",
          cwd: "/srv/other",
          projectId: "unlinked-remote",
          created: "2026-01-01T00:00:00.000Z",
          modified: "2026-01-01T00:00:00.000Z",
          messageCount: 1,
          firstMessage: "hidden",
        },
      ],
      runningSessionIds: [SESS_1, SESS_2],
      completionNotificationSuppressedSessionIds: [SESS_1],
    }),
  );
  const failingHost = new SshExecutionHost(CONN_B, async () => {
    throw new Error("SSH tunnel offline");
  });

  const result = await collectRemoteSessions(
    { force: true },
    {
      listLinks: () => [LINK_A, LINK_B],
      createHost: (id) => (id === CONN_A ? healthyHost : failingHost),
    },
  );

  assert.equal(result.sessions.length, 1);
  assert.equal(result.sessions[0].id, `ssh:${CONN_A}:${SESS_1}`);
  assert.equal(result.sessions[0].projectId, "local-proj-a");
  assert.deepEqual(result.runningSessionIds, [`ssh:${CONN_A}:${SESS_1}`]);
  assert.deepEqual(result.completionNotificationSuppressedSessionIds, [`ssh:${CONN_A}:${SESS_1}`]);
});

test("collectRemoteRunningSnapshots, getRemoteHostForProject, and listAllRemoteProjectViews aggregate cleanly", async () => {
  const running = await collectRemoteRunningSnapshots({
    listLinks: () => [LINK_A, LINK_B],
    createHost: (id) =>
      id === CONN_A
        ? new SshExecutionHost(CONN_A, async () =>
            Response.json({
              runningSessionIds: [SESS_1],
              completionNotificationSuppressedSessionIds: [SESS_2],
            }),
          )
        : new SshExecutionHost(CONN_B, async () => Response.json({}, { status: 503 })),
  });
  assert.deepEqual(running.runningSessionIds, [`ssh:${CONN_A}:${SESS_1}`]);
  assert.deepEqual(running.completionNotificationSuppressedSessionIds, [`ssh:${CONN_A}:${SESS_2}`]);

  const target = getRemoteHostForProject("local-proj-a", {
    getLink: (id) => (id === "local-proj-a" ? LINK_A : undefined),
  });
  assert.equal(target?.host.hostId, CONN_A);
  assert.equal(getRemoteHostForProject("missing", { getLink: () => undefined }), null);

  const views = listAllRemoteProjectViews({
    listLinks: () => [LINK_A],
    getConnectionStatus: (id) => ({ id, state: "connected" }),
  });
  assert.equal(views.length, 1);
  assert.equal(views[0].remote, true);
  assert.deepEqual(views[0].sandbox, { mode: "off", network: false });
  assert.equal(views[0].connectionStatus.state, "connected");
});

test("isPathWithinRemoteProject blocks POSIX traversal and handles root/trailing slashes", () => {
  assert.equal(isPathWithinRemoteProject("/srv/proj-a/../../etc", "/srv/proj-a"), false);
  assert.equal(isPathWithinRemoteProject("/srv/proj-a/sub", "/srv/proj-a/"), true);
  assert.equal(isPathWithinRemoteProject("/etc/hosts", "/"), true);
  assert.equal(isPathWithinRemoteProject("relative/path", "/srv/proj-a"), false);
});

test("SshExecutionHost.createSession preserves validated cwd and handles non-JSON responses", async () => {
  let forwardedBody;
  const host = new SshExecutionHost(CONN_A, async (_connId, _path, init) => {
    forwardedBody = JSON.parse(String(init?.body ?? "{}"));
    return new Response("Authentication required", { status: 401 });
  });
  const res = await host.createSession(LINK_A, "/srv/proj-a/sub", {
    type: "prompt",
    cwd: "/etc",
    message: "hi",
  });
  assert.equal(forwardedBody.cwd, "/srv/proj-a/sub");
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { error: "Authentication required" });
});

test("LocalExecutionHost + aggregateHostSessions/RunningSnapshots propagate local failures and isolate remote failures", async () => {
  const localHost = new LocalExecutionHost({
    async listSessions() {
      return {
        sessions: [
          {
            id: SESS_1,
            path: "/local/s1.jsonl",
            cwd: "/local/repo",
            created: "2026-01-01T00:00:00.000Z",
            modified: "2026-01-01T00:00:00.000Z",
            messageCount: 1,
            firstMessage: "local",
          },
        ],
        runningSessionIds: [SESS_1],
        completionNotificationSuppressedSessionIds: [],
      };
    },
    getRunningSnapshot() {
      return {
        runningSessionIds: [SESS_1],
        completionNotificationSuppressedSessionIds: [],
      };
    },
  });
  assert.deepEqual(localHost.capabilities, LOCAL_HOST_CAPABILITIES);

  const remoteOk = new SshExecutionHost(
    CONN_A,
    async () =>
      Response.json({
        sessions: [
          {
            id: SESS_2,
            path: "/remote/s2.jsonl",
            cwd: "/srv/proj-a",
            projectId: "remote-proj-a",
            created: "2026-01-01T00:00:00.000Z",
            modified: "2026-01-01T00:00:00.000Z",
            messageCount: 1,
            firstMessage: "remote",
          },
        ],
        runningSessionIds: [SESS_2],
        completionNotificationSuppressedSessionIds: [SESS_2],
      }),
    [LINK_A],
  );
  const remoteDown = new SshExecutionHost(CONN_B, async () => {
    throw new Error("tunnel offline");
  }, [LINK_B]);

  const aggregated = await aggregateHostSessions([localHost, remoteOk, remoteDown], {
    force: true,
  });
  assert.deepEqual(
    aggregated.sessions.map((s) => s.id),
    [SESS_1, `ssh:${CONN_A}:${SESS_2}`],
  );
  assert.deepEqual(aggregated.runningSessionIds, [SESS_1, `ssh:${CONN_A}:${SESS_2}`]);
  assert.deepEqual(aggregated.completionNotificationSuppressedSessionIds, [
    `ssh:${CONN_A}:${SESS_2}`,
  ]);

  const runningSnap = await aggregateHostRunningSnapshots([localHost, remoteOk, remoteDown]);
  assert.deepEqual(runningSnap.runningSessionIds, [SESS_1, `ssh:${CONN_A}:${SESS_2}`]);

  const failingLocal = new LocalExecutionHost({
    async listSessions() {
      throw new Error("local disk failure");
    },
    getRunningSnapshot() {
      throw new Error("local runtime failure");
    },
  });
  await assert.rejects(aggregateHostSessions([failingLocal, remoteOk]), /local disk failure/);
  await assert.rejects(
    aggregateHostRunningSnapshots([failingLocal, remoteOk]),
    /local runtime failure/,
  );

  const linkedHosts = listLinkedRemoteHosts({ listLinks: () => [LINK_A, LINK_B] });
  assert.deepEqual(
    linkedHosts.map((h) => h.hostId),
    [CONN_A, CONN_B],
  );
  assert.equal(getRemoteHostForConnection("missing", { hasConnection: () => false }), null);
  const connHost = getRemoteHostForConnection(CONN_A, {
    hasConnection: (id) => id === CONN_A,
    createHost: (id) => new SshExecutionHost(id, async () => Response.json({ ok: true })),
  });
  assert.ok(connHost);
  assert.deepEqual(await (await connHost.request("/api/projects")).json(), { ok: true });
});

test("explicit federation DTO adapters qualify known session IDs without mutating unrelated fields", () => {
  const created = qualifyCreateSessionPayload(
    {
      sessionId: SESS_1,
      state: { sessionId: SESS_1, model: { id: "m1" } },
      note: "user_session_id text should stay untouched",
      nested: { customSessionId: "keep-raw" },
    },
    CONN_A,
  );
  assert.equal(created.sessionId, `ssh:${CONN_A}:${SESS_1}`);
  assert.equal(created.state.sessionId, `ssh:${CONN_A}:${SESS_1}`);
  assert.equal(created.note, "user_session_id text should stay untouched");
  assert.equal(created.nested.customSessionId, "keep-raw");

  const qualified = qualifySessionInfo(
    {
      id: SESS_2,
      path: "/remote/s2.jsonl",
      cwd: "/srv/proj-a",
      created: "2026-01-01T00:00:00.000Z",
      modified: "2026-01-01T00:00:00.000Z",
      messageCount: 1,
      firstMessage: "hi",
      parentSessionId: SESS_1,
      relation: { kind: "side", sourceSessionId: SESS_1 },
    },
    CONN_A,
    "local-proj-a",
  );
  assert.equal(qualified.id, `ssh:${CONN_A}:${SESS_2}`);
  assert.equal(qualified.parentSessionId, `ssh:${CONN_A}:${SESS_1}`);
  assert.deepEqual(qualified.relation, {
    kind: "side",
    sourceSessionId: `ssh:${CONN_A}:${SESS_1}`,
  });

  // Never double-prefix already-qualified remote IDs or corrupt empty IDs.
  assert.equal(formatRemoteSessionId(CONN_A, ""), "");
  assert.equal(formatRemoteSessionId(CONN_A, `ssh:${CONN_B}:${SESS_1}`), `ssh:${CONN_B}:${SESS_1}`);
});

test("qualifySessionDetailPayload translates info.id, info.projectId, and deferred tool-result-image URLs", () => {
  const detail = qualifySessionDetailPayload(
    {
      info: {
        id: SESS_2,
        path: "/remote/s2.jsonl",
        cwd: "/srv/proj-a",
        projectId: "remote-proj-a",
        parentSessionId: SESS_1,
        relation: { kind: "handoff", sourceSessionId: SESS_1 },
        created: "2026-01-01T00:00:00.000Z",
        modified: "2026-01-01T00:00:00.000Z",
        messageCount: 2,
        firstMessage: "hi",
      },
      context: {
        messages: [
          {
            role: "toolResult",
            content: [
              {
                type: "image",
                source: {
                  type: "url",
                  media_type: "image/png",
                  url: `/api/sessions/${SESS_2}/entries/e1/tool-result-image?blockIndex=0`,
                },
              },
            ],
          },
        ],
      },
    },
    CONN_A,
    [LINK_A],
  );
  assert.equal(detail.info.id, `ssh:${CONN_A}:${SESS_2}`);
  assert.equal(detail.info.projectId, "local-proj-a");
  assert.equal(detail.info.parentSessionId, `ssh:${CONN_A}:${SESS_1}`);
  assert.deepEqual(detail.info.relation, {
    kind: "handoff",
    sourceSessionId: `ssh:${CONN_A}:${SESS_1}`,
  });
  assert.equal(
    detail.context.messages[0].content[0].source.url,
    `/api/sessions/${encodeURIComponent(`ssh:${CONN_A}:${SESS_2}`)}/entries/e1/tool-result-image?blockIndex=0`,
  );

  // Disabled / intentionally disconnected connections are skipped during background polling.
  const activeOnly = listLinkedRemoteHosts({
    listLinks: () => [LINK_A, LINK_B],
    shouldAutoConnect: (id) => id === CONN_A,
  });
  assert.deepEqual(
    activeOnly.map((h) => h.hostId),
    [CONN_A],
  );
});
