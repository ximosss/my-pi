import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const {
  KernelEventBus,
  PolicyTransitionError,
  createStateSlot,
  getKernel,
  resetKernelForTest,
  runPolicyTransition,
} = await jiti.import("./index.ts");
const { getFileIndexCache, registerFileIndexCacheKernelHandlers } =
  await jiti.import("../file-index-cache.ts");
const { getModelsCacheGeneration, registerModelsCacheKernelHandlers } =
  await jiti.import("../models-cache.ts");
const { getCachedAllowedFileRoots, registerAllowedRootsKernelHandlers, setCachedAllowedFileRoots } =
  await jiti.import("../allowed-roots.ts");

test("KernelEventBus delivers events in order and isolates listener errors", async () => {
  const bus = new KernelEventBus();
  const seen = [];

  bus.subscribe("project.sandbox.changed", async (event) => {
    seen.push(`first:${event.projectId}`);
  });
  bus.subscribe(
    "project.sandbox.changed",
    () => {
      throw new Error("boom");
    },
    "failing-listener",
  );
  bus.subscribe("project.sandbox.changed", async (event) => {
    seen.push(`third:${event.affectedRoots.join(",")}`);
  });

  const errors = await bus.emitAsync({
    type: "project.sandbox.changed",
    projectId: "proj-1",
    affectedRoots: ["/repo"],
  });

  assert.deepEqual(seen, ["first:proj-1", "third:/repo"]);
  assert.equal(errors.length, 1);
  assert.equal(errors[0].eventType, "project.sandbox.changed");
  assert.equal(errors[0].listenerKey, "failing-listener");
});

test("MyPiKernel.subscribeOnce replaces prior handler cleanly across HMR reloads", async () => {
  resetKernelForTest();
  const kernel = getKernel();
  const calls = [];

  kernel.subscribeOnce("project.trust.changed", "reloaded-handler", () => {
    calls.push("v1");
  });
  kernel.subscribeOnce("project.trust.changed", "reloaded-handler", () => {
    calls.push("v2");
  });

  assert.equal(kernel.eventBus.listenerCount("project.trust.changed"), 1);
  await kernel.eventBus.emitAsync({ type: "project.trust.changed", cwd: "/repo" });
  assert.deepEqual(calls, ["v2"]);

  resetKernelForTest();
});

test("MyPiKernel ports default safely and reset cleanly for tests", () => {
  resetKernelForTest();
  const kernel = getKernel();

  assert.equal(kernel.runtimeGuard.hasBusySessionForCwd("/repo"), false);
  assert.equal(kernel.runtimeGuard.hasBusySessionForProject("proj-1"), false);
  assert.equal(kernel.sessionSnapshots.getLiveSessionPolicy("sess-1"), undefined);

  kernel.registerRuntimeGuard({
    hasBusySessionForCwd: (cwd) => cwd === "/busy",
    hasBusySessionForProject: (id) => id === "proj-busy",
  });
  assert.equal(kernel.runtimeGuard.hasBusySessionForCwd("/busy"), true);
  assert.equal(kernel.runtimeGuard.hasBusySessionForProject("proj-busy"), true);

  resetKernelForTest();
  assert.equal(kernel.runtimeGuard.hasBusySessionForCwd("/busy"), false);
});

test("unregistered sessionStore and projectRegistry ports fail closed", async () => {
  resetKernelForTest();
  const kernel = getKernel();

  assert.throws(() => kernel.projectRegistry.listProjects(), /ProjectRegistryPort\.listProjects/);
  assert.throws(() => kernel.projectRegistry.getProject("p1"), /ProjectRegistryPort\.getProject/);
  assert.throws(
    () => kernel.projectRegistry.readSessionProjectMembership([]),
    /ProjectRegistryPort\.readSessionProjectMembership/,
  );
  await assert.rejects(
    kernel.sessionStore.resolveSessionPath("s1"),
    /SessionStorePort\.resolveSessionPath/,
  );
  await assert.rejects(kernel.sessionStore.listAllSessions(), /SessionStorePort\.listAllSessions/);
  assert.throws(
    () => kernel.sessionStore.getSessionEntries("/tmp/x.jsonl"),
    /SessionStorePort\.getSessionEntries/,
  );
});

test("domain events invalidate file-index, allowed-roots, and models caches via subscribers", async () => {
  resetKernelForTest();
  registerFileIndexCacheKernelHandlers();
  registerModelsCacheKernelHandlers();
  registerAllowedRootsKernelHandlers();

  const kernel = getKernel();

  const fileCache = getFileIndexCache();
  fileCache.set("/repo", {
    listing: { files: ["a.ts"], hardTruncated: false },
    expiresAt: Date.now() + 60_000,
  });
  setCachedAllowedFileRoots({ roots: new Set(["/repo"]), expiresAt: Date.now() + 60_000 });
  const beforeGen = getModelsCacheGeneration();

  await kernel.eventBus.emitAsync({
    type: "project.sandbox.changed",
    projectId: "proj-1",
    affectedRoots: ["/repo"],
  });
  assert.equal(fileCache.size, 0);
  assert.equal(getCachedAllowedFileRoots(), undefined);

  await kernel.eventBus.emitAsync({ type: "project.trust.changed", cwd: "/repo" });
  assert.equal(getModelsCacheGeneration(), beforeGen + 1);

  resetKernelForTest();
});

test("createStateSlot provides typed process state with disposal on kernel reset", () => {
  resetKernelForTest();
  const disposed = [];
  const slot = createStateSlot("test-typed-slot");

  assert.equal(slot.peek(), undefined);
  const value = slot.get(
    () => ({ count: 1 }),
    (v) => disposed.push(v.count),
  );
  assert.deepEqual(value, { count: 1 });
  assert.strictEqual(slot.peek(), value);

  slot.set({ count: 2 }, (v) => disposed.push(v.count));
  assert.deepEqual(disposed, [1]);

  resetKernelForTest();
  assert.deepEqual(disposed, [1, 2]);
  assert.equal(slot.peek(), undefined);
});

test("runPolicyTransition enforces preconditions, runs commit/notify/teardown in order, and surfaces teardown errors", async () => {
  const trace = [];
  const committed = await runPolicyTransition({
    assertPreconditions: () => {
      trace.push("precondition");
    },
    commit: () => {
      trace.push("commit");
      return "saved";
    },
    notify: (res) => {
      trace.push(`notify:${res}`);
    },
    teardown: async (res) => {
      trace.push(`teardown:${res}`);
      return [];
    },
  });
  assert.equal(committed, "saved");
  assert.deepEqual(trace, ["precondition", "commit", "notify:saved", "teardown:saved"]);

  await assert.rejects(
    runPolicyTransition({
      commit: () => "saved",
      teardown: async () => [
        { eventType: "project.sandbox.changed", error: new Error("teardown failed") },
      ],
    }),
    (error) =>
      error instanceof PolicyTransitionError &&
      error.phase === "teardown" &&
      /teardown failed/.test(error.message),
  );
});
