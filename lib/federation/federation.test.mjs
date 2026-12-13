import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const {
  SSH_HOST_CAPABILITIES,
  SshExecutionHost,
  collectRemoteRunningSnapshots,
  collectRemoteSessions,
  getRemoteHostForProject,
  isPathWithinRemoteProject,
  listAllRemoteProjectViews,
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
