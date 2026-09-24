import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const {
  SESSION_SANDBOX_TYPE,
  appendSessionSandbox,
  isAbsoluteSessionSandboxPath,
  parseSessionSandboxData,
  readSessionSandbox,
  validateSessionSandboxData,
} = await createJiti(import.meta.url).import("./session-sandbox.ts");

function data(overrides = {}) {
  return {
    version: 1,
    override: "inherit",
    effective: {
      mode: "workspace-write",
      projectRoot: "/a/project/that/need/not/exist",
      worktreeRoot: "/a/worktree/that/need/not/exist",
      network: false,
    },
    ...overrides,
  };
}

function entry(entryData, customType = SESSION_SANDBOX_TYPE) {
  return {
    type: "custom",
    customType,
    data: entryData,
    id: Math.random().toString(16),
    parentId: null,
    timestamp: "2026-01-01T00:00:00.000Z",
  };
}

test("session Sandbox parser accepts the exact v1 schema and copies it", () => {
  const source = data();
  const parsed = parseSessionSandboxData(source);
  assert.deepEqual(parsed, source);
  assert.notEqual(parsed, source);
  assert.notEqual(parsed.effective, source.effective);
  assert.deepEqual(validateSessionSandboxData(source), source);

  const withoutWorktree = data({
    override: "off",
    effective: { mode: "off", projectRoot: "/missing/project", network: true },
  });
  assert.deepEqual(parseSessionSandboxData(withoutWorktree), withoutWorktree);
});

test("absolute Sandbox paths support Unix and Windows syntax without filesystem access", () => {
  assert.equal(isAbsoluteSessionSandboxPath("/definitely/missing/unix/path"), true);
  assert.equal(isAbsoluteSessionSandboxPath("C:\\definitely\\missing\\windows\\path"), true);
  assert.equal(isAbsoluteSessionSandboxPath("D:/also/missing"), true);
  assert.equal(isAbsoluteSessionSandboxPath("\\\\server\\share\\missing"), true);
  assert.equal(isAbsoluteSessionSandboxPath("relative/path"), false);
});

test("session Sandbox parser is strict", () => {
  const invalid = [
    null,
    { ...data(), version: 2 },
    { ...data(), override: "default" },
    { ...data(), extra: true },
    data({ effective: { ...data().effective, mode: "write" } }),
    data({ effective: { ...data().effective, network: "false" } }),
    data({ effective: { ...data().effective, projectRoot: "relative/project" } }),
    data({ effective: { ...data().effective, worktreeRoot: undefined } }),
    data({ effective: { ...data().effective, extra: true } }),
  ];
  for (const value of invalid) assert.equal(parseSessionSandboxData(value), undefined);
  assert.throws(() => validateSessionSandboxData(invalid[0]), /Invalid session Sandbox entry/);
});

test("the newest valid session Sandbox entry wins and invalid newer entries are ignored", () => {
  const oldest = data({ override: "read-only", effective: { mode: "read-only", projectRoot: "/old", network: false } });
  const newest = data({ override: "workspace-write", effective: { mode: "workspace-write", projectRoot: "C:\\new", network: true } });
  const entries = [
    entry(oldest),
    entry(data(), "another:type"),
    entry(newest),
    entry({ ...newest, version: 2 }),
    entry({ ...newest, effective: { ...newest.effective, projectRoot: "relative" } }),
  ];
  assert.deepEqual(readSessionSandbox(entries), newest);
  assert.equal(readSessionSandbox([entry(data(), "another:type")]), undefined);
});

test("appendSessionSandbox writes a validated versioned custom entry", () => {
  const calls = [];
  appendSessionSandbox(
    { appendCustomEntry: (...args) => calls.push(args) },
    "read-only",
    { mode: "read-only", projectRoot: "/missing", network: false },
  );
  assert.deepEqual(calls, [[SESSION_SANDBOX_TYPE, {
    version: 1,
    override: "read-only",
    effective: { mode: "read-only", projectRoot: "/missing", network: false },
  }]]);

  assert.throws(() => appendSessionSandbox(
    { appendCustomEntry() {} },
    "inherit",
    { mode: "off", projectRoot: "relative", network: false },
  ), /Invalid session Sandbox entry/);
});
