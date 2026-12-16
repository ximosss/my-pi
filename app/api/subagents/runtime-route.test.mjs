import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, {
  alias: { "@": process.cwd() },
  interopDefault: true,
  moduleCache: false,
});
const { ensureKernelRegistered } = await jiti.import("../../../lib/bootstrap.ts");
ensureKernelRegistered();
const { GET, POST } = await jiti.import("./[id]/route.ts");
const { getKernel } = await jiti.import("../../../lib/kernel/index.ts");

const id = "subagent-route-test";
const context = { params: Promise.resolve({ id }) };

function request(body) {
  return new Request(`http://localhost/api/subagents/${id}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function installRunningSubagent(t) {
  const kernel = getKernel();
  const previousRegistry = kernel.peekState("rpc-sessions");
  const previousRuns = kernel.peekState("subagent-runs");
  let running = true;
  const steered = [];
  let aborts = 0;
  const entries = [
    {
      type: "custom",
      customType: "pi-web:subagent",
      id: "meta",
      parentId: null,
      timestamp: "2026-01-01T00:00:00.000Z",
      data: {
        version: 1,
        parentSessionId: "parent",
        parentSessionPath: "/tmp/parent.jsonl",
        parentToolCallId: "tool-call",
        profile: "Explore",
        description: "Inspect",
        task: "Inspect files",
        runInBackground: true,
        createdAt: "2026-01-01T00:00:00.000Z",
        parentGoalId: "goal-running",
      },
    },
  ];
  kernel.setState("subagent-runs", new Map());
  const parent = {
    isAlive: () => true,
    isRunning: () => false,
    waitUntilReady: async () => {},
    sessionFile: "/tmp/parent.jsonl",
    inner: { sessionManager: { getEntries: () => [] } },
  };
  const registry = new Map([
    ["parent", parent],
    [
      id,
      {
        isAlive: () => true,
        isRunning: () => running,
        sessionFile: `/tmp/${id}.jsonl`,
        inner: {
          sessionManager: { getEntries: () => entries },
          steer: async (message) => {
            steered.push(message);
          },
          abort: async () => {
            aborts += 1;
          },
        },
      },
    ],
  ]);
  kernel.setState("rpc-sessions", registry);
  t.after(() => {
    if (previousRegistry !== undefined) kernel.setState("rpc-sessions", previousRegistry);
    else kernel.deleteState("rpc-sessions");
    if (previousRuns !== undefined) kernel.setState("subagent-runs", previousRuns);
    else kernel.deleteState("subagent-runs");
  });
  return {
    registry,
    steered,
    get aborts() {
      return aborts;
    },
    stop() {
      running = false;
    },
  };
}

test("subagent route reads live state and accepts steer and abort actions", async (t) => {
  const state = installRunningSubagent(t);

  const getResponse = await GET(new Request(`http://localhost/api/subagents/${id}`), context);
  const getBody = await getResponse.json();
  assert.equal(getResponse.status, 200);
  assert.equal(getBody.run.status, "running");
  assert.equal(getBody.run.profile, "Explore");
  assert.equal(getBody.run.parentGoalId, "goal-running");

  const steerResponse = await POST(
    request({ action: "steer", parentSessionId: "parent", message: "  focus on tests  " }),
    context,
  );
  assert.equal(steerResponse.status, 200);
  assert.deepEqual(state.steered, ["focus on tests"]);

  const abortResponse = await POST(
    request({ action: "abort", parentSessionId: "parent" }),
    context,
  );
  assert.equal(abortResponse.status, 200);
  assert.equal(state.aborts, 1);
});

test("subagent route rejects side, subagent, and wrong-parent control attempts", async (t) => {
  const state = installRunningSubagent(t);
  const parentShape = (entries) => ({
    isAlive: () => true,
    isRunning: () => false,
    waitUntilReady: async () => {},
    sessionFile: "/tmp/control-parent.jsonl",
    inner: { sessionManager: { getEntries: () => entries } },
  });
  state.registry.set("wrong-parent", parentShape([]));
  state.registry.set(
    "side-parent",
    parentShape([
      {
        type: "custom",
        customType: "my-pi:side-relation",
        data: {
          version: 1,
          role: "side",
          sourceSessionId: "parent",
          createdAt: "2026-01-01T00:00:00.000Z",
        },
      },
    ]),
  );
  state.registry.set(
    "subagent-parent",
    parentShape([
      {
        type: "custom",
        customType: "pi-web:subagent",
        data: { version: 1, parentSessionId: "parent", parentSessionPath: "/tmp/parent.jsonl" },
      },
    ]),
  );

  const actions = [
    { action: "steer", message: "Do this" },
    { action: "abort" },
    { action: "resume", message: "Continue", runInBackground: true },
  ];
  for (const action of actions) {
    let response = await POST(request({ ...action, parentSessionId: "wrong-parent" }), context);
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /does not belong/);
    response = await POST(request({ ...action, parentSessionId: "side-parent" }), context);
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /side conversation/);
    response = await POST(request({ ...action, parentSessionId: "subagent-parent" }), context);
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /cannot control another subagent/);
  }
  assert.deepEqual(state.steered, []);
  assert.equal(state.aborts, 0);
});

test("subagent route validates actions and rejects commands after completion", async (t) => {
  const state = installRunningSubagent(t);

  for (const action of ["steer", "abort", "resume"]) {
    const missingParent = await POST(
      request({ action, message: "Continue", runInBackground: true }),
      context,
    );
    assert.equal(missingParent.status, 400);
    assert.match((await missingParent.json()).error, /parentSessionId/);
  }
  let response = await POST(
    request({ action: "steer", parentSessionId: "parent", message: "  " }),
    context,
  );
  assert.equal(response.status, 400);
  response = await POST(request({ action: "unknown" }), context);
  assert.equal(response.status, 400);

  state.stop();
  response = await POST(request({ action: "abort", parentSessionId: "parent" }), context);
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /not running/);
});

test("subagent GET returns 404 for an unknown session", async (t) => {
  const kernel = getKernel();
  const previousRegistry = kernel.peekState("rpc-sessions");
  const previousRuns = kernel.peekState("subagent-runs");
  kernel.setState("rpc-sessions", new Map());
  kernel.setState("subagent-runs", new Map());
  t.after(() => {
    if (previousRegistry !== undefined) kernel.setState("rpc-sessions", previousRegistry);
    else kernel.deleteState("rpc-sessions");
    if (previousRuns !== undefined) kernel.setState("subagent-runs", previousRuns);
    else kernel.deleteState("subagent-runs");
  });

  const missingId = `missing-subagent-${Date.now()}`;
  const response = await GET(new Request(`http://localhost/api/subagents/${missingId}`), {
    params: Promise.resolve({ id: missingId }),
  });
  assert.equal(response.status, 404);
});
