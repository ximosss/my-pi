import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const { buildScheduleHistoryContext, MAX_STORED_OUTPUT_CHARS } = await createJiti(import.meta.url).import("./history.ts");

const base = {
  taskId: "task", occurrenceId: "occurrence", targetId: "target", provider: "provider",
  modelId: "model", thinkingLevel: "high", scheduledFor: "2026-01-01T00:00:00.000Z",
  startedAt: "2026-01-01T00:00:00.000Z",
};

test("history includes only completed outputs in newest-first order", () => {
  const context = buildScheduleHistoryContext([
    { ...base, id: "old", status: "completed", finishedAt: "2026-01-01T01:00:00.000Z", output: "Old article" },
    { ...base, id: "failed", status: "failed", finishedAt: "2026-01-02T01:00:00.000Z", output: "Failed output" },
    { ...base, id: "new", status: "completed", finishedAt: "2026-01-03T01:00:00.000Z", output: "New article" },
  ]);
  assert.ok(context.indexOf("New article") < context.indexOf("Old article"));
  assert.doesNotMatch(context, /Failed output/);
});

test("history is absent without successful prior output and stored output is bounded", () => {
  assert.equal(buildScheduleHistoryContext([{ ...base, id: "run", status: "running" }]), null);
  assert.equal(MAX_STORED_OUTPUT_CHARS, 12_000);
});
