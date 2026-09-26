import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const {
  SandboxPathError,
  assertCanReadPath,
  assertCanWritePath,
  canReadPath,
  canWritePath,
} = await jiti.import("./path-policy.ts");
const {
  DEFAULT_SANDBOX_SETTINGS,
  narrowSandboxToWorktree,
  normalizeSandboxPolicy,
  parseSandboxProjectSettings,
  sandboxReadRoots,
  sandboxTemporaryRoots,
  sandboxWriteRoots,
} = await jiti.import("./policy.ts");

async function fixture(t) {
  const base = await realpath(await mkdtemp(join(tmpdir(), "pi-web-sandbox-policy-")));
  t.after(() => rm(base, { recursive: true, force: true }));
  const project = join(base, "project");
  const worktree = join(base, "worktree");
  const outside = join(base, "outside");
  mkdirSync(project);
  mkdirSync(worktree);
  mkdirSync(outside);
  return { base, project, worktree, outside };
}

function policy(f, mode = "workspace-write") {
  return { mode, projectRoot: f.project, worktreeRoot: f.worktree, network: false };
}

test("settings default off and malformed persisted values fail closed", () => {
  assert.deepEqual(parseSandboxProjectSettings(undefined), DEFAULT_SANDBOX_SETTINGS);
  assert.deepEqual(parseSandboxProjectSettings({ mode: "read-only", network: true }), {
    mode: "read-only",
    network: true,
  });
  assert.throws(() => parseSandboxProjectSettings({ mode: "workspace-write" }), /Invalid Sandbox settings/);
  assert.throws(() => parseSandboxProjectSettings({ mode: "container", network: false }), /Invalid Sandbox settings/);
});

test("normalization canonicalizes roots and rejects missing roots", async (t) => {
  const f = await fixture(t);
  const normalized = normalizeSandboxPolicy({
    mode: "read-only",
    projectRoot: join(f.project, "."),
    worktreeRoot: f.worktree,
    network: false,
  });
  assert.equal(normalized.projectRoot, f.project);
  assert.deepEqual([...sandboxReadRoots(normalized)], [f.project, f.worktree]);
  assert.deepEqual([...sandboxWriteRoots(normalized)], []);
  assert.throws(() => normalizeSandboxPolicy({
    mode: "read-only",
    projectRoot: join(f.base, "missing"),
    network: false,
  }), /does not exist/);
});

test("persistent temporary roots stay writable across sandbox modes", () => {
  const standalone = {
    mode: "read-only",
    projectRoot: process.platform === "win32" ? "C:\\workspace\\project" : "/workspace/project",
    network: false,
  };
  const temporaryRoots = [...sandboxTemporaryRoots(standalone)];
  if (process.platform === "win32") {
    assert.deepEqual(temporaryRoots, []);
    return;
  }
  assert.ok(temporaryRoots.length > 0);
  const scratchFile = join(temporaryRoots[0], "pi-web-persistent-scratch-test", "result.txt");
  assert.equal(canReadPath(standalone, scratchFile), true);
  assert.equal(canWritePath(standalone, scratchFile), true);
});

test("modes enforce workspace read and write permissions", async (t) => {
  const f = await fixture(t);
  const inside = join(f.project, "src", "new.ts");
  const linked = join(f.worktree, "README.md");
  const outside = join(f.outside, "secret.txt");

  assert.equal(canReadPath(policy(f, "read-only"), inside), true);
  assert.equal(canReadPath(policy(f, "read-only"), linked), true);
  assert.equal(canReadPath(policy(f, "read-only"), outside), false);
  assert.equal(canWritePath(policy(f, "read-only"), inside), false);
  assert.equal(canWritePath(policy(f), inside), true);
  assert.equal(canWritePath(policy(f), linked), true);
  assert.equal(canWritePath(policy(f), outside), false);
  assert.equal(canWritePath(policy(f), join(f.project, ".git", "config")), false);
  assert.equal(canWritePath(policy(f), join(f.project, ".git", "hooks", "pre-commit")), false);
  assert.equal(canWritePath(policy(f), join(f.project, ".pi", "settings.json")), false);
  assert.equal(canWritePath(policy(f), join(f.project, ".mcp.json")), false);
  assert.equal(canWritePath(policy(f), join(f.project, ".gitmodules")), true);
  assert.equal(canWritePath(policy(f), join(f.project, ".husky", "pre-commit")), true);
  assert.equal(canWritePath(policy(f), join(f.project, ".npmrc")), true);
  assert.equal(canWritePath(policy(f), join(f.project, ".vscode", "tasks.json")), true);
  assert.equal(canWritePath(policy(f), join(f.project, ".agent-x", "settings.json")), true);
  assert.equal(canReadPath(policy(f), join(f.project, ".pi", "settings.json")), true);
  assert.equal(canWritePath(policy(f, "off"), outside), true);

  assert.throws(() => assertCanReadPath(policy(f), outside), SandboxPathError);
  assert.throws(() => assertCanWritePath(policy(f, "read-only"), inside), /Sandbox denied write access/);
});

test("symlinked ancestors cannot escape for existing or prospective paths", async (t) => {
  const f = await fixture(t);
  writeFileSync(join(f.outside, "secret.txt"), "secret");
  const link = join(f.project, "escape");
  symlinkSync(f.outside, link, process.platform === "win32" ? "junction" : "dir");

  assert.equal(canReadPath(policy(f), join(link, "secret.txt")), false);
  assert.equal(canWritePath(policy(f), join(link, "new", "file.txt")), false);
});

test("isolated worktree policy does not retain writes to the original checkout", async (t) => {
  const f = await fixture(t);
  const narrowed = narrowSandboxToWorktree(policy(f), f.worktree);
  assert.equal(canWritePath(narrowed, join(f.worktree, "result.txt")), true);
  assert.equal(canWritePath(narrowed, join(f.project, "source.txt")), false);
  assert.equal(narrowed.network, false);
});

test("Windows path spelling uses case-insensitive boundary checks", () => {
  const windowsPolicy = {
    mode: "workspace-write",
    projectRoot: "C:\\Users\\Alice\\Project",
    network: false,
  };
  assert.equal(canReadPath(windowsPolicy, "c:\\users\\alice\\project\\src\\a.ts"), true);
  assert.equal(canWritePath(windowsPolicy, "C:\\Users\\Alice\\Project2\\a.ts"), false);
});
