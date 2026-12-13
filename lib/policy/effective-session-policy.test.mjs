import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { resolveEffectiveSessionPolicy } = await jiti.import("./effective-session-policy.ts");
const { SUBAGENT_CONTROL_TOOL_NAMES } = await jiti.import("../subagents.ts");
const { SIDE_RELATION_TYPE } = await jiti.import("../session-side.ts");

function withTempWorkspace(fn) {
  const dir = mkdtempSync(join(tmpdir(), "my-pi-policy-test-"));
  const agentDir = mkdtempSync(join(tmpdir(), "my-pi-agent-test-"));
  return Promise.resolve(fn(dir, agentDir)).finally(() => {
    rmSync(dir, { recursive: true, force: true });
    rmSync(agentDir, { recursive: true, force: true });
  });
}

test("main session with zero requested tools never triggers chatOnly resource unloading (ADR-0009)", async () => {
  await withTempWorkspace(async (cwd, agentDir) => {
    const policy = await resolveEffectiveSessionPolicy({
      cwd,
      agentDir,
      entries: [],
      isNewSession: true,
      hasSessionFile: false,
      requestedToolNames: [],
    });

    assert.equal(policy.kind, "main");
    assert.equal(policy.chatOnly, false);
    assert.equal(policy.loadExtensions, true);
    assert.equal(policy.loadSkills, true);
    assert.deepEqual(policy.selectedToolNames, []);
    assert.equal(policy.shouldPersistToolSelection, true);
    assert.deepEqual(policy.excludedTools, []);
    assert.equal(policy.suppressCompletionNotifications, false);
  });
});

test("persisted session tool selection takes precedence over requestedToolNames", async () => {
  await withTempWorkspace(async (cwd, agentDir) => {
    const entries = [
      {
        type: "custom",
        customType: "my-pi:tool-selection",
        data: { version: 1, tools: ["read", "bash"] },
      },
    ];
    const policy = await resolveEffectiveSessionPolicy({
      cwd,
      agentDir,
      entries,
      isNewSession: false,
      hasSessionFile: true,
      requestedToolNames: ["read"],
    });

    assert.deepEqual(policy.selectedToolNames, ["read", "bash"]);
    assert.equal(policy.shouldPersistToolSelection, false);
  });
});

test("side conversation excludes all subagent control tools and suppresses completion notifications", async () => {
  await withTempWorkspace(async (cwd, agentDir) => {
    const entries = [
      {
        type: "custom",
        customType: SIDE_RELATION_TYPE,
        data: {
          version: 1,
          role: "side",
          sourceSessionId: "parent-1",
          createdAt: "2026-12-14T00:00:00.000Z",
        },
      },
    ];
    const policy = await resolveEffectiveSessionPolicy({
      cwd,
      agentDir,
      entries,
      isNewSession: false,
      hasSessionFile: true,
    });

    assert.equal(policy.kind, "side");
    assert.equal(policy.chatOnly, false);
    assert.deepEqual(policy.excludedTools, [...SUBAGENT_CONTROL_TOOL_NAMES]);
    assert.equal(policy.suppressCompletionNotifications, true);
  });
});

test("subagent with zero tools and no skills/extensions activates chatOnly isolation", async () => {
  await withTempWorkspace(async (cwd, agentDir) => {
    const entries = [
      {
        type: "custom",
        customType: "pi-web:subagent",
        data: {
          version: 1,
          parentSessionId: "parent-1",
          parentSessionPath: "/tmp/parent.jsonl",
          profile: "pure-chat",
          description: "Pure reasoning",
          resourceSnapshot: {
            version: 1,
            tools: [],
            loadExtensions: false,
            loadSkills: false,
            appendSystemPrompt: ["Think concisely."],
          },
        },
      },
    ];
    const policy = await resolveEffectiveSessionPolicy({
      cwd,
      agentDir,
      entries,
      isNewSession: false,
      hasSessionFile: true,
      requestedToolNames: ["bash"],
    });

    assert.equal(policy.kind, "subagent");
    assert.equal(policy.chatOnly, true);
    assert.equal(policy.loadExtensions, false);
    assert.equal(policy.loadSkills, false);
    assert.equal(policy.trustReloadOptions, undefined);
    assert.deepEqual(policy.selectedToolNames, []);
    assert.equal(policy.shouldPersistToolSelection, false);
    assert.deepEqual(policy.excludedTools, [...SUBAGENT_CONTROL_TOOL_NAMES]);
    assert.equal(policy.suppressCompletionNotifications, true);
  });
});

test("subagent with loadSkills disables chatOnly while preserving profile tool allowlist", async () => {
  await withTempWorkspace(async (cwd, agentDir) => {
    const entries = [
      {
        type: "custom",
        customType: "pi-web:subagent",
        data: {
          version: 1,
          parentSessionId: "parent-1",
          parentSessionPath: "/tmp/parent.jsonl",
          profile: "reader",
          description: "Read-only skill agent",
          resourceSnapshot: {
            version: 1,
            tools: ["read"],
            loadExtensions: false,
            loadSkills: true,
            appendSystemPrompt: [],
          },
        },
      },
    ];
    const policy = await resolveEffectiveSessionPolicy({
      cwd,
      agentDir,
      entries,
      isNewSession: false,
      hasSessionFile: true,
    });

    assert.equal(policy.kind, "subagent");
    assert.equal(policy.chatOnly, false);
    assert.equal(policy.loadExtensions, false);
    assert.equal(policy.loadSkills, true);
    assert.deepEqual(policy.selectedToolNames, ["read"]);
    assert.deepEqual(policy.excludedTools, [...SUBAGENT_CONTROL_TOOL_NAMES]);
    assert.equal(policy.suppressCompletionNotifications, true);
  });
});
