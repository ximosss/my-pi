import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const {
  MAX_NOTICES,
  SessionRunFsm,
  normalizeQueuedMessages,
  noticeReducer,
  readCompactResult,
  useActiveSessionStore,
} = await jiti.import("./index.ts");

test("SessionRunFsm enforces monotonic runId and rejects stale settlements", () => {
  const scheduled = [];
  const fsm = new SessionRunFsm({
    idleGraceMs: 30_000,
    scheduleTimer: (fn, ms) => {
      const handle = { fn, ms, cleared: false };
      scheduled.push(handle);
      return handle;
    },
    clearTimer: (handle) => {
      handle.cleared = true;
    },
  });

  const run1 = fsm.beginSubmission();
  assert.equal(run1, 1);
  assert.equal(fsm.currentState, "submitting");
  assert.equal(fsm.attachStreaming(run1), 1);
  assert.equal(fsm.currentState, "streaming");

  // Starting run 2 supersedes run 1.
  const run2 = fsm.beginSubmission();
  assert.equal(run2, 2);
  assert.equal(fsm.isCurrentRun(run1), false);
  assert.equal(fsm.beginReconcile(run1), false);
  assert.equal(fsm.settle(run1), false);

  // Settling current run arms grace close; attaching streaming cancels it.
  let closedCount = 0;
  assert.equal(
    fsm.settle(run2, () => {
      closedCount += 1;
    }),
    true,
  );
  assert.equal(fsm.currentState, "idle");
  assert.equal(fsm.snapshot().graceCloseArmed, true);
  assert.equal(scheduled.length, 1);

  const run3 = fsm.attachStreaming();
  assert.equal(run3, 3);
  assert.equal(scheduled[0].cleared, true);
  assert.equal(fsm.snapshot().graceCloseArmed, false);

  // Settling run 3 and firing grace timer invokes close callback once.
  assert.equal(
    fsm.settle(run3, () => {
      closedCount += 1;
    }),
    true,
  );
  scheduled[1].fn();
  assert.equal(closedCount, 1);
});

test("noticeReducer bounds visible items to MAX_NOTICES and promotes queued notices on removal", () => {
  let state = { visible: [], pending: [] };
  for (let i = 1; i <= MAX_NOTICES; i += 1) {
    state = noticeReducer(state, {
      type: "add",
      notice: { id: `n-${i}`, message: `msg ${i}`, type: "info" },
    });
  }
  assert.equal(state.visible.length, MAX_NOTICES);
  assert.equal(state.pending.length, 0);

  state = noticeReducer(state, {
    type: "add",
    notice: { id: "n-6", message: "overflow", type: "warning" },
  });
  assert.equal(state.visible[0].exiting, true);
  assert.equal(state.pending.length, 1);

  state = noticeReducer(state, { type: "remove", id: "n-1" });
  assert.equal(state.visible.length, MAX_NOTICES);
  assert.equal(state.visible.at(-1).id, "n-6");
  assert.equal(state.pending.length, 0);

  assert.deepEqual(readCompactResult({ tokensBefore: 1000, estimatedTokensAfter: 300 }, "manual"), {
    reason: "manual",
    tokensBefore: 1000,
    estimatedTokensAfter: 300,
  });
  assert.equal(readCompactResult({ tokensBefore: "bad" }, "manual"), null);
  assert.deepEqual(normalizeQueuedMessages({ steering: ["a"] }), {
    steering: ["a"],
    followUp: [],
  });
});

test("useActiveSessionStore bridges inspector telemetry and guards concurrent system info loads", async () => {
  useActiveSessionStore.getState().resetAll();

  const leafCalls = [];
  useActiveSessionStore
    .getState()
    .setBranchData(
      [{ id: "leaf-1", parentId: null, type: "message", children: [] }],
      "leaf-1",
      (id) => leafCalls.push(id),
    );
  assert.equal(useActiveSessionStore.getState().branchActiveLeafId, "leaf-1");
  useActiveSessionStore.getState().invokeBranchLeafChange("leaf-2");
  assert.deepEqual(leafCalls, ["leaf-2"]);

  // Race-safe loader: switching loaders invalidates an in-flight load's loading flag.
  let resolveFirst;
  useActiveSessionStore.getState().setSystemInfoLoader(
    () =>
      new Promise((resolve) => {
        resolveFirst = resolve;
      }),
  );
  const firstLoad = useActiveSessionStore.getState().requestSystemInfoLoad();
  assert.equal(useActiveSessionStore.getState().systemInfoLoading, true);

  // Re-registering a new loader cancels the loading indicator for the stale session.
  useActiveSessionStore.getState().setSystemInfoLoader(async () => {
    useActiveSessionStore.getState().setSystemPrompt("prompt-v2");
  });
  assert.equal(useActiveSessionStore.getState().systemInfoLoading, false);
  resolveFirst();
  await firstLoad;

  await useActiveSessionStore.getState().requestSystemInfoLoad();
  assert.equal(useActiveSessionStore.getState().systemPrompt, "prompt-v2");
  assert.equal(useActiveSessionStore.getState().systemInfoLoading, false);

  // Session stats name update applies only to matching sessionId.
  useActiveSessionStore.getState().setSessionStats({
    sessionId: "sess-1",
    sessionName: "Old",
  });
  useActiveSessionStore.getState().updateSessionStatsName("sess-1", "Renamed");
  assert.equal(useActiveSessionStore.getState().sessionStats.sessionName, "Renamed");
  useActiveSessionStore.getState().updateSessionStatsName("other", "Ignored");
  assert.equal(useActiveSessionStore.getState().sessionStats.sessionName, "Renamed");

  // Navigation reset clears branch/system state without dropping stats; resetAll clears everything.
  useActiveSessionStore.getState().resetNavigationPanels();
  assert.deepEqual(useActiveSessionStore.getState().branchTree, []);
  assert.equal(useActiveSessionStore.getState().systemPrompt, null);
  assert.equal(useActiveSessionStore.getState().sessionStats.sessionName, "Renamed");

  useActiveSessionStore.getState().resetAll();
  assert.equal(useActiveSessionStore.getState().sessionStats, null);
  assert.equal(useActiveSessionStore.getState().contextUsage, null);
});
