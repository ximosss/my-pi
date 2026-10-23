import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";
import { DefaultResourceLoader, SettingsManager } from "@earendil-works/pi-coding-agent";

const jiti = createJiti(import.meta.url);
const { readSkillPolicy, resolveSkillPolicy, skillPolicyKey, skillPolicyPath, writeSkillPolicy, withSkillPolicy } = await jiti.import("./skill-policy.ts");

function fixture(fn) {
  const root = mkdtempSync(join(tmpdir(), "pi-web-skill-policy-"));
  return Promise.resolve().then(() => fn(root)).finally(() => rmSync(root, { recursive: true, force: true }));
}
function makeSkill(filePath, scope = "user") {
  return { name: "test-scope", description: "Scope test", filePath, baseDir: dirname(filePath), sourceInfo: { scope }, disableModelInvocation: false };
}
function createSkill(filePath) {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, "---\nname: test-scope\ndescription: Scope test\ndisable-model-invocation: true\n---\nInstructions\n");
}

test("global defaults, project opt-in/opt-out and restoring inheritance are independent", () => fixture((root) => {
  const file = join(root, "policy.json");
  const a = join(root, "a");
  const b = join(root, "b");
  const key = "file:test";
  assert.deepEqual(resolveSkillPolicy(readSkillPolicy(file), key, a), {
    globalEnabled: true, projectOverride: "inherit", effectiveEnabled: true,
  });
  writeSkillPolicy(key, a, "project", false, file);
  assert.equal(resolveSkillPolicy(readSkillPolicy(file), key, a).effectiveEnabled, false);
  assert.equal(resolveSkillPolicy(readSkillPolicy(file), key, b).effectiveEnabled, true);
  writeSkillPolicy(key, a, "global", false, file);
  writeSkillPolicy(key, a, "project", true, file);
  assert.deepEqual(resolveSkillPolicy(readSkillPolicy(file), key, a), {
    globalEnabled: false, projectOverride: "enabled", effectiveEnabled: true,
  });
  assert.equal(resolveSkillPolicy(readSkillPolicy(file), key, b).effectiveEnabled, false);
  writeSkillPolicy(key, a, "project", "inherit", file);
  assert.equal(resolveSkillPolicy(readSkillPolicy(file), key, a).projectOverride, "inherit");
  assert.equal(resolveSkillPolicy(readSkillPolicy(file), key, a).effectiveEnabled, false);
  assert.deepEqual(readSkillPolicy(file).projects, {});
}));

test("malformed policy is reported rather than silently resetting or enabling skills", () => fixture((root) => {
  const file = join(root, "policy.json");
  for (const contents of ["oops", "null", '{"version":2,"global":{},"projects":{}}', '{"version":1,"global":{"x":"false"},"projects":{}}']) {
    writeFileSync(file, contents);
    assert.throws(() => readSkillPolicy(file));
    assert.throws(() => writeSkillPolicy("x", root, "global", true, file));
    assert.equal(readFileSync(file, "utf8"), contents);
  }
}));

test("identities distinguish same-name resources and normalize symlinks", () => fixture((root) => {
  const one = join(root, "one", "SKILL.md");
  const two = join(root, "two", "SKILL.md");
  createSkill(one);
  createSkill(two);
  assert.notEqual(skillPolicyKey(makeSkill(one), root), skillPolicyKey(makeSkill(two), root));
  const alias = join(root, "alias.md");
  symlinkSync(one, alias);
  assert.equal(skillPolicyKey(makeSkill(one), root), skillPolicyKey(makeSkill(alias), root));
  assert.equal(skillPolicyKey(makeSkill(join(root, "main", ".pi", "skills", "x", "SKILL.md"), "project"), join(root, "main")),
    skillPolicyKey(makeSkill(join(root, "worktree", ".pi", "skills", "x", "SKILL.md"), "project"), join(root, "worktree"), join(root, "main")));
  assert.notEqual(skillPolicyKey(makeSkill(join(root, "main", ".pi", "skills", "x", "SKILL.md"), "project"), join(root, "main")),
    skillPolicyKey(makeSkill(join(root, "other-project", ".pi", "skills", "x", "SKILL.md"), "project"), join(root, "other-project")));
}));

test("SDK reload applies policy filtering, preserves manual-only metadata and leaves source untouched", () => fixture(async (root) => {
  const cwd = join(root, "project");
  const agentDir = join(root, "agent");
  const filePath = join(root, "custom-skill", "SKILL.md");
  mkdirSync(cwd);
  createSkill(filePath);
  const original = readFileSync(filePath, "utf8");
  const loader = await withSkillPolicy(new DefaultResourceLoader({
    cwd, agentDir, settingsManager: SettingsManager.inMemory(),
    noSkills: true, additionalSkillPaths: [filePath], noExtensions: true,
    noPromptTemplates: true, noThemes: true, noContextFiles: true,
  }), cwd, agentDir);
  const reload = () => loader.reload({ resolveProjectTrust: async () => false });
  await reload();
  assert.equal(loader.getSkills().skills.length, 1);
  assert.equal(loader.getSkills().skills[0].disableModelInvocation, true);
  const key = skillPolicyKey(loader.getSkills().skills[0], cwd);
  const file = skillPolicyPath(agentDir);
  writeSkillPolicy(key, cwd, "global", false, file);
  // Changes do not mutate the already loaded session.
  assert.equal(loader.getSkills().skills.length, 1);
  await reload();
  assert.equal(loader.getSkills().skills.length, 0);
  writeSkillPolicy(key, cwd, "project", true, file);
  await reload();
  assert.equal(loader.getSkills().skills.length, 1);
  writeSkillPolicy(key, cwd, "project", "inherit", file);
  await reload();
  assert.equal(loader.getSkills().skills.length, 0);
  assert.equal(readFileSync(filePath, "utf8"), original);
}));

for (const location of [".agents/skills", ".pi/skills", "custom-skills"]) {
  test(`real SDK project ${location}: management disable survives runtime reload`, () => fixture(async (root) => {
    const cwd = join(root, "project");
    const agentDir = join(root, "agent");
    const filePath = join(cwd, location, "probe", "SKILL.md");
    createSkill(filePath);
    mkdirSync(agentDir, { recursive: true });
    if (location === "custom-skills") {
      mkdirSync(join(cwd, ".pi"), { recursive: true });
      writeFileSync(join(cwd, ".pi", "settings.json"), JSON.stringify({ skills: [join(cwd, "custom-skills")] }));
    }
    const options = {
      cwd, agentDir, noExtensions: true, noPromptTemplates: true,
      noThemes: true, noContextFiles: true,
    };
    const reload = (loader) => loader.reload({ resolveProjectTrust: async () => true });
    // Use the SDK's enriched catalog exactly as management does, not a synthetic skill.
    const management = new DefaultResourceLoader(options);
    await reload(management);
    const skill = management.getSkills().skills.find((item) => item.filePath === filePath);
    assert.ok(skill, "management discovers the project skill");
    assert.equal(skill.sourceInfo.scope, "project");
    const key = skillPolicyKey(skill, cwd);
    const file = skillPolicyPath(agentDir);
    const runtime = await withSkillPolicy(new DefaultResourceLoader(options), cwd, agentDir);
    const isLoaded = () => runtime.getSkills().skills.some((item) => item.filePath === filePath);
    await reload(runtime);
    assert.equal(isLoaded(), true);
    writeSkillPolicy(key, cwd, "global", false, file);
    await reload(runtime);
    assert.equal(isLoaded(), false, "global disable written from enriched management identity must apply at runtime");
    writeSkillPolicy(key, cwd, "project", true, file);
    await reload(runtime);
    assert.equal(isLoaded(), true, "project opt-in overrides global disable");
    writeSkillPolicy(key, cwd, "global", true, file);
    writeSkillPolicy(key, cwd, "project", false, file);
    await reload(runtime);
    assert.equal(isLoaded(), false, "project disable written from management must apply at runtime");
    writeSkillPolicy(key, cwd, "project", "inherit", file);
    await reload(runtime);
    assert.equal(isLoaded(), true, "restoring inheritance re-enables the skill");
    const untrusted = await withSkillPolicy(new DefaultResourceLoader(options), cwd, agentDir);
    await untrusted.reload({ resolveProjectTrust: async () => false });
    assert.equal(untrusted.getSkills().skills.some((item) => item.filePath === filePath), false);
  }));
}

test("linked worktrees share project overrides without lending them to other projects", () => fixture(async (root) => {
  const main = join(root, "main");
  const worktree = join(root, "worktree");
  const agentDir = join(root, "agent");
  mkdirSync(main);
  execFileSync("git", ["init", main], { stdio: "ignore" });
  execFileSync("git", ["-C", main, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--allow-empty", "-m", "init"], { stdio: "ignore" });
  execFileSync("git", ["-C", main, "worktree", "add", "-b", "scope-test", worktree], { stdio: "ignore" });
  const filePath = join(root, "global-skill", "SKILL.md");
  createSkill(filePath);
  const skill = makeSkill(filePath);
  const key = skillPolicyKey(skill, main);
  writeSkillPolicy(key, main, "project", false, skillPolicyPath(agentDir));
  const options = {
    agentDir, settingsManager: SettingsManager.inMemory(), noSkills: true,
    additionalSkillPaths: [filePath], noExtensions: true,
    noPromptTemplates: true, noThemes: true, noContextFiles: true,
  };
  const worktreeLoader = await withSkillPolicy(new DefaultResourceLoader({ ...options, cwd: worktree }), worktree, agentDir);
  await worktreeLoader.reload({ resolveProjectTrust: async () => false });
  assert.equal(worktreeLoader.getSkills().skills.length, 0);
  const unrelated = await withSkillPolicy(new DefaultResourceLoader({ ...options, cwd: root }), root, agentDir);
  await unrelated.reload({ resolveProjectTrust: async () => false });
  assert.equal(unrelated.getSkills().skills.length, 1);
}));
