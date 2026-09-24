import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const { applySandboxOverride } = await createJiti(import.meta.url).import("./effective-policy.ts");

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
  assert.equal(applySandboxOverride({ ...project, sandbox: { mode: "off", network: true } }, "off").network, true);
});
