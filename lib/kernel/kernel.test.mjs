import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { KernelEventBus, getKernel, resetKernelForTest } = await jiti.import("./index.ts");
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
