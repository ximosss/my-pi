import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const {
  SESSION_GOAL_TYPE,
  appendInheritedSessionGoal,
  appendSessionGoal,
  clearSessionGoal,
  createSessionGoal,
  inheritSessionGoal,
  injectSessionGoalContext,
  readSessionGoal,
} = await createJiti(import.meta.url).import("./session-goal.ts");

function entry(data) {
  return { type: "custom", customType: SESSION_GOAL_TYPE, id: crypto.randomUUID(), parentId: null, timestamp: data.updatedAt, data };
}

test("goal events restore the latest valid snapshot and clear it", () => {
  const first = { ...createSessionGoal("Ship the feature", "2026-01-01T00:00:00.000Z"), goalId: "goal-1" };
  const paused = { ...first, status: "paused", updatedAt: "2026-01-02T00:00:00.000Z" };
  const entries = [
    entry({ ...first, action: "set" }),
    entry({ ...paused, action: "pause" }),
  ];
  assert.deepEqual(readSessionGoal(entries), paused);

  entries.push(entry({ version: 1, action: "clear", goalId: first.goalId, updatedAt: "2026-01-03T00:00:00.000Z" }));
  assert.equal(readSessionGoal(entries), null);
});

test("goal append helpers persist versioned snapshots", () => {
  const calls = [];
  const manager = { appendCustomEntry: (...args) => calls.push(args) };
  const goal = { ...createSessionGoal("Test objective", "2026-01-01T00:00:00.000Z"), goalId: "goal-2" };
  appendSessionGoal(manager, "set", goal);
  clearSessionGoal(manager, goal.goalId, "2026-01-02T00:00:00.000Z");
  assert.deepEqual(calls[0], [SESSION_GOAL_TYPE, { ...goal, action: "set" }]);
  assert.deepEqual(calls[1], [SESSION_GOAL_TYPE, { version: 1, action: "clear", goalId: "goal-2", updatedAt: "2026-01-02T00:00:00.000Z" }]);
});

test("handoff inheritance creates an independent goal identity", () => {
  const source = { ...createSessionGoal("Continue work", "2026-01-01T00:00:00.000Z"), goalId: "source-goal" };
  const inherited = inheritSessionGoal(source, "source-session", "2026-01-02T00:00:00.000Z");
  assert.notEqual(inherited.goalId, source.goalId);
  assert.equal(inherited.objective, source.objective);
  assert.equal(inherited.inheritedFromSessionId, "source-session");
});

test("completed goals are not inherited by related sessions", () => {
  const calls = [];
  const manager = { appendCustomEntry: (...args) => calls.push(args) };
  const goal = { ...createSessionGoal("Done", "2026-01-01T00:00:00.000Z"), goalId: "goal-4", status: "completed", completedAt: "2026-01-02T00:00:00.000Z", updatedAt: "2026-01-02T00:00:00.000Z" };
  assert.equal(appendInheritedSessionGoal(manager, [entry({ ...goal, action: "complete" })], "source"), null);
  assert.deepEqual(calls, []);
});

test("only active goals are injected into model context", () => {
  const goal = { ...createSessionGoal("Keep tests green", "2026-01-01T00:00:00.000Z"), goalId: "goal-3" };
  const messages = [{ role: "user", content: "Continue", timestamp: 1 }];
  const injected = injectSessionGoalContext(messages, goal);
  assert.equal(injected.length, 2);
  assert.equal(injected[0].role, "custom");
  assert.match(injected[0].content, /Keep tests green/);
  assert.deepEqual(injectSessionGoalContext(messages, { ...goal, status: "paused" }), messages);
  assert.deepEqual(injectSessionGoalContext(messages, null), messages);
});
