import assert from "node:assert/strict";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const {
  createProject,
  deleteProject,
  isPathInProject,
  listProjects,
  readProjectRegistry,
  updateProject,
} = await createJiti(import.meta.url).import("./projects.ts");

async function fixture(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "my-pi-projects-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const first = join(root, "first");
  const second = join(root, "second");
  mkdirSync(first);
  mkdirSync(second);
  return { root, first, second, registry: join(root, "agent", "pi-web", "projects.json") };
}

test("project registry creates, updates, lists, and removes projects", async (t) => {
  const f = await fixture(t);
  const project = createProject({ name: "  First  ", primaryRoot: f.first }, f.registry);
  assert.equal(project.name, "First");
  assert.equal(project.primaryRoot, f.first);
  assert.deepEqual(project.sandbox, { mode: "workspace-write", network: false });
  assert.deepEqual(listProjects(f.registry), [project]);

  const updated = updateProject(project.id, {
    name: "Renamed",
    pinned: true,
    primaryRoot: f.second,
    sandbox: { mode: "workspace-write", network: true },
  }, f.registry);
  assert.equal(updated.name, "Renamed");
  assert.equal(updated.pinned, true);
  assert.equal(updated.primaryRoot, f.second);
  assert.deepEqual(updated.sandbox, { mode: "workspace-write", network: true });
  assert.equal(deleteProject(project.id, f.registry)?.id, project.id);
  assert.deepEqual(listProjects(f.registry), []);
});

test("project registry rejects duplicates and malformed data without overwriting it", async (t) => {
  const f = await fixture(t);
  createProject({ name: "First", primaryRoot: f.first }, f.registry);
  assert.throws(() => createProject({ name: "Duplicate", primaryRoot: f.first }, f.registry), /already registered/);
  const previous = readFileSync(f.registry, "utf8");
  writeFileSync(f.registry, "{broken", "utf8");
  assert.throws(() => readProjectRegistry(f.registry));
  assert.equal(readFileSync(f.registry, "utf8"), "{broken");
  writeFileSync(f.registry, previous, "utf8");
});

test("legacy projects default Sandbox to workspace-write and malformed settings fail closed", async (t) => {
  const f = await fixture(t);
  const now = new Date().toISOString();
  const project = createProject({ name: "First", primaryRoot: f.first }, f.registry);
  const registry = JSON.parse(readFileSync(f.registry, "utf8"));
  delete registry.projects[0].sandbox;
  writeFileSync(f.registry, JSON.stringify(registry), "utf8");
  assert.deepEqual(readProjectRegistry(f.registry).projects[0].sandbox, { mode: "workspace-write", network: false });

  registry.projects[0].sandbox = { mode: "container", network: false, changedAt: now };
  writeFileSync(f.registry, JSON.stringify(registry), "utf8");
  assert.throws(() => readProjectRegistry(f.registry), /Invalid Sandbox settings/);
  assert.equal(project.id, registry.projects[0].id);
});

test("registry files are private and missing project folders remain readable", async (t) => {
  if (process.platform === "win32") t.skip("POSIX permissions");
  const f = await fixture(t);
  const project = createProject({ name: "First", primaryRoot: f.first }, f.registry);
  assert.equal(statSync(f.registry).mode & 0o777, 0o600);
  assert.equal(statSync(join(f.root, "agent", "pi-web")).mode & 0o777, 0o700);
  await rm(f.first, { recursive: true });
  assert.equal(readProjectRegistry(f.registry).projects[0].id, project.id);
});

test("project path checks accept descendants but reject unrelated folders", async (t) => {
  const f = await fixture(t);
  const child = join(f.first, "src");
  mkdirSync(child);
  const project = createProject({ name: "First", primaryRoot: f.first }, f.registry);
  assert.equal(await isPathInProject(child, project), true);
  assert.equal(await isPathInProject(f.second, project), false);
});
