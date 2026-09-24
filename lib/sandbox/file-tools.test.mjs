import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const {
  createSandboxedEditOperations,
  createSandboxedReadOperations,
  createSandboxedWriteOperations,
} = await createJiti(import.meta.url).import("./file-tools.ts");

async function fixture(t, mode = "workspace-write") {
  const base = await mkdtemp(join(tmpdir(), "pi-web-file-tools-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const project = join(base, "project");
  const outside = join(base, "outside");
  await mkdir(project);
  await mkdir(outside);
  await writeFile(join(project, "inside.txt"), "inside");
  await writeFile(join(outside, "secret.txt"), "secret");
  return { project, outside, policy: { mode, projectRoot: project, network: false } };
}

test("sandboxed read operations enforce roots at each filesystem operation", async (t) => {
  const f = await fixture(t, "read-only");
  const operations = createSandboxedReadOperations(f.policy);
  assert.equal((await operations.readFile(join(f.project, "inside.txt"))).toString(), "inside");
  await assert.rejects(operations.access(join(f.outside, "secret.txt")), /Sandbox denied read access/);
  await assert.rejects(operations.readFile(join(f.outside, "secret.txt")), /Sandbox denied read access/);
});

test("sandboxed write and edit operations enforce mode and roots", async (t) => {
  const f = await fixture(t);
  const write = createSandboxedWriteOperations(f.policy);
  await write.mkdir(join(f.project, "src"));
  await write.writeFile(join(f.project, "src", "new.txt"), "new");
  assert.equal(await readFile(join(f.project, "src", "new.txt"), "utf8"), "new");
  await assert.rejects(write.writeFile(join(f.outside, "no.txt"), "no"), /Sandbox denied write access/);

  const edit = createSandboxedEditOperations(f.policy);
  await edit.access(join(f.project, "inside.txt"));
  await edit.writeFile(join(f.project, "inside.txt"), "edited");
  assert.equal(await readFile(join(f.project, "inside.txt"), "utf8"), "edited");

  const readOnlyWrite = createSandboxedWriteOperations({ ...f.policy, mode: "read-only" });
  await assert.rejects(readOnlyWrite.writeFile(join(f.project, "denied.txt"), "no"), /Sandbox denied write access/);
});

test("symlinked prospective write targets are rejected", async (t) => {
  const f = await fixture(t);
  const { symlink } = await import("node:fs/promises");
  await symlink(f.outside, join(f.project, "escape"), process.platform === "win32" ? "junction" : "dir");
  const operations = createSandboxedWriteOperations(f.policy);
  await assert.rejects(
    operations.writeFile(join(f.project, "escape", "new.txt"), "no"),
    /Sandbox denied write access/,
  );
});
