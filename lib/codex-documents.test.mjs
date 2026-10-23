import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";
import { importCodexDocuments } from "../bin/import-codex-documents.mjs";
import { runtimeInfo, createMacFontConfig } from "../bin/codex-document-runtime.mjs";
const jiti = createJiti(import.meta.url);
const { getCodexDocumentsInstallation, codexDocumentReadRoots, codexDocumentSkillOptions } = await jiti.import("./codex-documents.ts");
const { canReadPath, canWritePath } = await jiti.import("./sandbox/path-policy.ts");
const { buildSeatbeltProfile } = await jiti.import("./sandbox/mac-seatbelt.ts");
const { buildBubblewrapArgs } = await jiti.import("./sandbox/linux-bwrap.ts");

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "pi-codex-import-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, "plugins");
  const runtime = join(root, "runtime");
  const destination = join(root, "private-import");
  const version = "test-1";
  await mkdir(runtime, { recursive: true });
  await writeFile(join(runtime, "runtime.json"), JSON.stringify({ bundleVersion: version, targetPlatform: process.platform, targetArch: process.arch }));
  const files = ["dependencies/node/bin/node", "dependencies/python/bin/python3", "dependencies/node/node_modules/@oai/artifact-tool/package.json"];
  if (process.platform === "win32") files.push("dependencies/node/bin/node.exe", "dependencies/python/python.exe");
  for (const relative of files) {
    const target = join(runtime, relative);
    await mkdir(resolve(target, ".."), { recursive: true });
    await writeFile(target, "{}");
  }
  await mkdir(join(runtime, "dependencies/bin/override"), { recursive: true });
  for (const kind of ["pdf", "documents", "spreadsheets"]) {
    const plugin = join(source, kind, version);
    await mkdir(join(plugin, ".codex-plugin"), { recursive: true });
    await mkdir(join(plugin, "skills", kind, "container_tools"), { recursive: true });
    await writeFile(join(plugin, ".codex-plugin/plugin.json"), JSON.stringify({ name: kind, version }));
    await writeFile(join(plugin, "skills", kind, "SKILL.md"), `---\nname: ${kind}\ndescription: Fixture only\n---\nOriginal fixture ${kind}\n`);
    await writeFile(join(plugin, "LICENSE.txt"), "Fixture license, retained unchanged");
  }
  return { root, source, runtime, destination, version };
}

test("explicit import preserves original resources/licenses and records source hashes", async (t) => {
  const f = await fixture(t);
  const result = await importCodexDocuments(f);
  assert.equal(result.version, f.version);
  for (const kind of ["pdf", "documents", "spreadsheets"]) {
    assert.equal(await readFile(join(f.destination, "plugins", kind, "LICENSE.txt"), "utf8"), "Fixture license, retained unchanged");
    const source = await readFile(join(f.source, kind, f.version, "skills", kind, "SKILL.md"), "utf8");
    assert.equal(await readFile(join(f.destination, "plugins", kind, "skills", kind, "SKILL.md"), "utf8"), source);
    const adapter = await readFile(join(f.destination, "skills", `codex-${kind}`, "SKILL.md"), "utf8");
    assert.match(adapter, /Read the COMPLETE original skill/);
    assert.match(adapter, /All commands still run through my-pi/);
    assert.match(adapter, /Never run uploaded macros/);
  }
  const installation = JSON.parse(await readFile(join(f.destination, "installation.json"), "utf8"));
  assert.equal(installation.sources.length, 3);
  assert.ok(installation.sources.every((source) => source.files.every((file) => /^[0-9a-f]{64}$/.test(file.sha256))));
  assert.equal(getCodexDocumentsInstallation(f.destination).skillPaths.length, 3);
  await assert.rejects(importCodexDocuments(f), /already exists/);
});

test("macOS font config is task-private, XML-safe and does not change vendor files", { skip: process.platform !== "darwin" }, async (t) => {
  const f = await fixture(t);
  const runtimeRoot = join(f.root, "runtime & fonts");
  await mkdir(join(runtimeRoot, "dependencies/native/poppler/poppler/fonts"), { recursive: true });
  const config = await createMacFontConfig({ runtimeRoot }, f.root);
  assert.ok(config.directory.startsWith(f.root));
  const xml = await readFile(config.environment.FONTCONFIG_FILE, "utf8");
  assert.match(xml, /runtime &amp; fonts/);
  assert.match(xml, /<dir>\/System\/Library\/Fonts<\/dir>/);
  assert.match(xml, /<cachedir>/);
  assert.equal(config.environment.FONTCONFIG_PATH, config.directory);
  assert.ok(!xml.includes("<include>"), "Do not reload the relocated problematic alias rules");
});

test("runtime version drift and partial installations fail closed", async (t) => {
  const f = await fixture(t);
  assert.equal(getCodexDocumentsInstallation(f.destination), null);
  await importCodexDocuments(f);
  assert.equal((await runtimeInfo(f.destination)).version, f.version);
  await writeFile(join(f.runtime, "runtime.json"), JSON.stringify({ bundleVersion: "different", targetPlatform: process.platform, targetArch: process.arch }));
  assert.equal(getCodexDocumentsInstallation(f.destination), null);
  await assert.rejects(runtimeInfo(f.destination), /runtime changed/);
});

test("import rejects symlinks and mismatched plugin versions without publishing partial resources", async (t) => {
  const f = await fixture(t);
  await symlink(join(f.runtime, "runtime.json"), join(f.source, "pdf", f.version, "outside-link"));
  await assert.rejects(importCodexDocuments(f), /symbolic link/);
  assert.equal(getCodexDocumentsInstallation(f.destination), null);
});

test("sandbox reads only explicit plugin/runtime roots and denies writes even inside a writable project", async (t) => {
  const f = await fixture(t);
  await importCodexDocuments(f);
  const previous = process.env.MY_PI_CODEX_DOCUMENTS_DIR;
  process.env.MY_PI_CODEX_DOCUMENTS_DIR = f.destination;
  t.after(() => { if (previous === undefined) delete process.env.MY_PI_CODEX_DOCUMENTS_DIR; else process.env.MY_PI_CODEX_DOCUMENTS_DIR = previous; });
  const policy = { mode: "workspace-write", projectRoot: f.root, network: false };
  assert.equal(codexDocumentSkillOptions().additionalSkillPaths.length, 3);
  const roots = codexDocumentReadRoots();
  assert.equal(roots.length, 3);
  const narrowPolicy = { ...policy, projectRoot: join(f.root, "another-workspace") };
  await mkdir(narrowPolicy.projectRoot);
  assert.equal(canReadPath(narrowPolicy, join(f.runtime, "private.json")), false);
  for (const root of roots) {
    const manifest = root.endsWith("runtime.json");
    const target = manifest ? root : join(root, "file");
    assert.equal(canReadPath(narrowPolicy, target), true);
    assert.equal(canWritePath(policy, target), false);
    assert.ok(buildSeatbeltProfile(policy, join(f.root, "scratch")).includes(`(deny file-write* (${manifest ? "literal" : "subpath"} ${JSON.stringify(root)}))`));
    const args = buildBubblewrapArgs("true", [], policy, () => true);
    assert.ok(args.some((value, i) => value === "--ro-bind" && args[i + 1] === root));
  }
  assert.ok(!roots.some((root) => root.endsWith(".codex")));
});
