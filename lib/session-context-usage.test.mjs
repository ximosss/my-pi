import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const {
  calculateContextTokens,
  computeSessionContextUsage,
  resolveSessionBranchModel,
  resolveSessionContextUsage,
} = await jiti.import("./session-context-usage.ts");

function makeAssistant(id, parentId, usage, extra = {}) {
  return {
    type: "message",
    id,
    parentId,
    timestamp: "2026-12-10T00:00:00.000Z",
    message: {
      role: "assistant",
      provider: "openai-codex",
      model: "gpt-6.1-sol",
      stopReason: "stop",
      content: [{ type: "text", text: "ok" }],
      usage,
      ...extra,
    },
  };
}

function makeUser(id, parentId, text) {
  return {
    type: "message",
    id,
    parentId,
    timestamp: "2026-12-10T00:00:00.000Z",
    message: {
      role: "user",
      content: text,
    },
  };
}

test("calculateContextTokens prefers totalTokens and otherwise sums token components", () => {
  assert.equal(
    calculateContextTokens({
      input: 100,
      output: 50,
      cacheRead: 200,
      cacheWrite: 0,
      totalTokens: 350,
    }),
    350,
  );
  assert.equal(
    calculateContextTokens({
      input: 100,
      output: 50,
      cacheRead: 200,
      cacheWrite: 25,
    }),
    375,
  );
  assert.equal(calculateContextTokens(null), 0);
});

test("computeSessionContextUsage computes usage for inactive/old sessions and trailing messages", () => {
  const entries = [
    {
      type: "model_change",
      id: "m1",
      parentId: null,
      timestamp: "2026-12-10T00:00:00.000Z",
      provider: "openai-codex",
      modelId: "gpt-6.1-sol",
    },
    makeUser("u1", "m1", "hello"),
    makeAssistant("a1", "u1", {
      input: 2000,
      output: 500,
      cacheRead: 22500,
      cacheWrite: 0,
      totalTokens: 25000,
    }),
    makeUser("u2", "a1", "12345678"), // 8 chars -> 2 estimated tokens
  ];

  const usage = computeSessionContextUsage(entries, "u2", 500_000);
  assert.deepEqual(usage, {
    tokens: 25002,
    contextWindow: 500_000,
    percent: (25002 / 500_000) * 100,
  });
});

test("computeSessionContextUsage follows the selected branch and skips aborted/error turns", () => {
  const entries = [
    makeUser("u1", null, "root"),
    makeAssistant("a1", "u1", { input: 10_000, output: 1_000, cacheRead: 0, cacheWrite: 0 }),
    makeUser("u2", "a1", "branch A"),
    makeAssistant("a2", "u2", { input: 50_000, output: 2_000, cacheRead: 0, cacheWrite: 0 }),
    makeUser("u3", "a1", "branch B"),
    makeAssistant(
      "a3",
      "u3",
      { input: 999, output: 1, cacheRead: 0, cacheWrite: 0 },
      { stopReason: "aborted", content: [{ type: "text", text: "1234" }] },
    ),
  ];

  const branchA = computeSessionContextUsage(entries, "a2", 200_000);
  assert.equal(branchA?.tokens, 52_000);
  assert.equal(branchA?.percent, 26);

  const branchB = computeSessionContextUsage(entries, "a3", 200_000);
  // Falls back to a1 (11_000) + trailing u3 (8 chars -> 2) + aborted a3 (4 chars -> 1)
  assert.equal(branchB?.tokens, 11_003);
});

test("computeSessionContextUsage respects compaction boundaries", () => {
  const base = [
    makeUser("u1", null, "old"),
    makeAssistant("a1", "u1", { input: 180_000, output: 2_000, cacheRead: 0, cacheWrite: 0 }),
    {
      type: "compaction",
      id: "c1",
      parentId: "a1",
      timestamp: "2026-12-10T00:05:00.000Z",
      summary: "condensed summary",
      firstKeptEntryId: "a1",
      tokensBefore: 182_000,
    },
  ];

  // Immediately after compaction (no post-compaction assistant usage yet): unknown tokens
  assert.deepEqual(computeSessionContextUsage(base, "c1", 200_000), {
    tokens: null,
    contextWindow: 200_000,
    percent: null,
  });

  // Once a post-compaction assistant reply arrives, usage resumes from it
  const after = [
    ...base,
    makeUser("u2", "c1", "continue"),
    makeAssistant("a2", "u2", { input: 20_000, output: 1_000, cacheRead: 0, cacheWrite: 0 }),
  ];
  assert.deepEqual(computeSessionContextUsage(after, "a2", 200_000), {
    tokens: 21_000,
    contextWindow: 200_000,
    percent: 10.5,
  });
});

test("computeSessionContextUsage returns null for empty sessions and resolves latest branch model", () => {
  const entries = [
    {
      type: "model_change",
      id: "m1",
      parentId: null,
      timestamp: "2026-12-10T00:00:00.000Z",
      provider: "anthropic",
      modelId: "claude-sonnet-4-6",
    },
  ];
  assert.equal(computeSessionContextUsage(entries, "m1", 200_000), null);
  assert.deepEqual(resolveSessionBranchModel(entries, "m1"), {
    provider: "anthropic",
    modelId: "claude-sonnet-4-6",
  });
});

test("resolveSessionContextUsage falls back to persisted entries when live usage reports 0 tokens", async () => {
  const entries = [
    makeUser("u1", null, "hello"),
    makeAssistant("a1", "u1", { input: 40_000, output: 1_000, cacheRead: 0, cacheWrite: 0 }),
  ];
  const resolved = await resolveSessionContextUsage(entries, "a1", {
    tokens: 0,
    contextWindow: 200_000,
    percent: 0,
  });
  assert.deepEqual(resolved, {
    tokens: 41_000,
    contextWindow: 200_000,
    percent: 20.5,
  });
});
