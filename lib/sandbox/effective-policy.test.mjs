import assert from "node:assert/strict";
import test from "node:test";
import { homedir } from "node:os";
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { ensureKernelRegistered } = await jiti.import("../bootstrap.ts");
ensureKernelRegistered();
const {
  applySandboxOverride,
  resolveSessionSandbox,
  resolveSessionSandboxOverride,
  resolveProjectSandboxForCwd,
} = await jiti.import("./effective-policy.ts");

const project = {
  id: "00000000-0000-4000-8000-000000000000",
  name: "Project",
  primaryRoot: "/workspace/project",
  additionalRoots: [],
  sandbox: { mode: "read-only", network: false },
  pinned: false,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

test("inherit uses the current Project defaults", () => {
  assert.deepEqual(applySandboxOverride(project, "inherit"), {
    mode: "read-only",
    projectRoot: project.primaryRoot,
    network: false,
  });
});

test("Chat mode overrides cannot alter roots or network", () => {
  assert.deepEqual(applySandboxOverride(project, "workspace-write", "/workspace/tree"), {
    mode: "workspace-write",
    projectRoot: project.primaryRoot,
    worktreeRoot: "/workspace/tree",
    network: false,
  });
  assert.equal(
    applySandboxOverride({ ...project, sandbox: { mode: "off", network: true } }, "off").network,
    true,
  );
});

const cwd = join(homedir(), "pi-chats", "12345678-1234-4123-8123-123456789abc");
const unassigned = [
  {
    type: "custom",
    customType: "my-pi:project-membership",
    data: { version: 1, projectId: null },
  },
];
const safePolicy = { mode: "workspace-write", projectRoot: cwd, network: false };

function snapshot(policy, override = "inherit") {
  return {
    type: "custom",
    customType: "pi-web:sandbox",
    data: { version: 1, override, effective: policy },
  };
}

test("new independent chats default to Sandbox off", async () => {
  assert.deepEqual(await resolveSessionSandbox(cwd, unassigned, { isNewSession: true }), {
    override: "inherit",
    policy: { ...safePolicy, mode: "off" },
    shouldPersist: true,
  });
});

test("reopening legacy chats does not enable sandboxing implicitly", async () => {
  assert.equal((await resolveSessionSandbox(cwd, unassigned)).policy.mode, "off");
  assert.equal((await resolveSessionSandbox(cwd, [])).policy.mode, "off");
  const oldCwd = join(homedir(), "pi-cwd-20261022");
  assert.equal(
    (await resolveSessionSandbox(oldCwd, unassigned, { isNewSession: true })).policy.mode,
    "off",
  );
});

test("persisted independent chat policies survive reload and are never overwritten by new defaults", async () => {
  for (const mode of ["off", "read-only", "workspace-write"]) {
    const policy = { ...safePolicy, mode };
    for (const isNewSession of [true, false]) {
      assert.deepEqual(
        await resolveSessionSandbox(cwd, [...unassigned, snapshot(policy, mode)], { isNewSession }),
        {
          override: mode,
          policy,
          shouldPersist: false,
        },
      );
    }
  }
});

test("independent Chat overrides preserve roots and network policy, and inherit restores Sandbox off", async () => {
  for (const override of ["inherit", "off", "read-only", "workspace-write"]) {
    const result = await resolveSessionSandboxOverride(
      cwd,
      [...unassigned, snapshot({ ...safePolicy, mode: "off" }, "off")],
      override,
    );
    assert.deepEqual(result.policy, {
      ...safePolicy,
      mode: override === "inherit" ? "off" : override,
    });
  }
});

test("unsent independent chats and nested file requests use the individual workspace boundary", async () => {
  assert.deepEqual(await resolveProjectSandboxForCwd(cwd), { ...safePolicy, mode: "off" });
  assert.deepEqual(await resolveProjectSandboxForCwd(join(cwd, "nested", "file.txt")), {
    ...safePolicy,
    mode: "off",
  });
});

test("runtime opts into new-chat defaults only on creation and persists before creating tools", async () => {
  const source = await readFile(new URL("../rpc-manager.ts", import.meta.url), "utf8");
  const policySource = await readFile(
    new URL("../policy/effective-session-policy.ts", import.meta.url),
    "utf8",
  );
  assert.match(policySource, /resolveSessionSandbox\(cwd, entries, \{\s*isNewSession,?\s*\}\)/);
  assert.match(source, /resolveEffectiveSessionPolicy\(\{[\s\S]*?isNewSession:\s*!sessionFile,/);
  assert.match(
    source,
    /if \(effectivePolicy\.shouldPersistSandbox\) \{\s*appendSessionSandbox\(\s*sessionManager,\s*effectivePolicy\.sandboxOverride,\s*effectivePolicy\.sandbox,?\s*\)/,
  );
  assert.ok(
    source.indexOf("appendSessionSandbox(") <
      source.indexOf(
        "customTools: createSandboxedFileToolDefinitions(sessionCwd, effectivePolicy.sandbox)",
      ),
  );
});
