import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const { claimScheduleOccurrence, updateScheduleRun } = await createJiti(import.meta.url).import(
  "./store.ts",
);

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "pi-scheduler-"));
  const path = join(dir, "schedules.json");
  const task = {
    id: "task-1",
    name: "Radar",
    prompt: "Research",
    projectId: "project-1",
    cwd: dir,
    targets: [
      { id: "a", provider: "one", modelId: "search-a", thinkingLevel: "medium" },
      { id: "b", provider: "two", modelId: "search-b", thinkingLevel: "high" },
    ],
    timing: { kind: "daily", time: "08:30", timezone: "UTC" },
    toolNames: ["read", "web_search"],
    status: "active",
    nextRunAt: "2026-03-01T08:30:00.000Z",
    createdAt: "2026-02-01T00:00:00.000Z",
    updatedAt: "2026-02-01T00:00:00.000Z",
  };
  writeFileSync(path, JSON.stringify({ version: 1, tasks: [task], runs: [] }));
  return { dir, path };
}

test("claiming one occurrence fans out one run per model and is idempotent", () => {
  const { dir, path } = fixture();
  try {
    const claimed = claimScheduleOccurrence("task-1", "2026-03-01T08:30:00.000Z", path);
    assert.equal(claimed.runs.length, 2);
    assert.deepEqual(
      claimed.runs.map((run) => run.modelId),
      ["search-a", "search-b"],
    );
    assert.equal(claimScheduleOccurrence("task-1", "2026-03-01T08:30:00.000Z", path), null);
    const state = JSON.parse(readFileSync(path, "utf8"));
    assert.equal(state.runs.length, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("run completion updates only the selected model run", () => {
  const { dir, path } = fixture();
  try {
    const claimed = claimScheduleOccurrence("task-1", "2026-03-01T08:30:00.000Z", path);
    updateScheduleRun(
      claimed.runs[0].id,
      { status: "completed", finishedAt: "2026-03-01T08:31:00.000Z" },
      path,
    );
    const state = JSON.parse(readFileSync(path, "utf8"));
    assert.equal(state.runs[0].status, "completed");
    assert.equal(state.runs[1].status, "running");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
