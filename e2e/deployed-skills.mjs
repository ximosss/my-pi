import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { createJiti } from "jiti";
import { chromium } from "playwright";

// Opt-in live acceptance. No server starts/restarts, model calls, credential
// changes or existing Chat/Skill mutations. Only unique fixture keys are edited.
const base = process.env.MY_PI_TEST_BASE_URL ?? "http://127.0.0.1:30141";
const deployedRoot = process.env.MY_PI_DEPLOYED_ROOT ?? path.join(homedir(), "Library/Application Support/My pi/server");
const artifacts = path.resolve("test-results/deployed-skills");
await mkdir(artifacts, { recursive: true });
const tag = `scope-probe-${randomUUID().slice(0, 8)}`;
const names = { agents: `${tag}-agents`, pi: `${tag}-pi`, shared: `${tag}-shared` };
const report = { base, tag, started: new Date().toISOString(), checks: [], errors: [] };
const save = () => writeFile(path.join(artifacts, "result.json"), JSON.stringify(report, null, 2));
async function pass(name) { report.checks.push(name); console.log(`PASS: ${name}`); await save(); }
async function api(url, body, method = body === undefined ? "GET" : "POST", status = 200) {
  const res = await fetch(`${base}${url}`, {
    method, headers: { Origin: base, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(60_000),
  });
  const data = await res.json();
  assert.equal(res.status, status, `${method} ${url}: ${JSON.stringify(data)}`);
  return data;
}
const jiti = createJiti(import.meta.url);
const sdk = await jiti.import(path.join(deployedRoot, "node_modules/@earendil-works/pi-coding-agent/dist/index.js"));
const { skillPolicyKey, skillPolicyPath } = await jiti.import(path.join(deployedRoot, "lib/skill-policy.ts"));
const { writePrivateFileAtomicSync } = await jiti.import(path.join(deployedRoot, "lib/atomic-file.ts"));
const policyFile = skillPolicyPath();
const trust = new sdk.ProjectTrustStore(sdk.getAgentDir());
const sessions = [], workspaces = [], keys = new Set(), sources = new Map();
let browser, page, scratch;
const browserErrors = [];
async function createSkill(filePath, name) {
  await mkdir(path.dirname(filePath), { recursive: true });
  const content = `---\nname: ${name}\ndescription: Isolated deployed Skills acceptance fixture ${name}\n---\nThis is an inert acceptance fixture. No actions are required.\n`;
  await writeFile(filePath, content);
  sources.set(filePath, content);
}
async function catalog(cwd) {
  return api(`/api/skills?cwd=${encodeURIComponent(cwd)}`);
}
async function skill(cwd, name) {
  const result = await catalog(cwd);
  const found = result.skills.find((item) => item.name === name);
  assert.ok(found, `Management still lists ${name}`);
  keys.add(skillPolicyKey(found, cwd, result.projectRoot));
  return found;
}
const set = (cwd, filePath, scope, enabled) => api("/api/skills", { cwd, filePath, scope, enabled }, "PATCH");
async function createSession(cwd) {
  const result = await api("/api/agent/new", { cwd, projectId: null, type: "ensure_session", toolNames: ["read", "bash", "edit", "write"] });
  assert.ok(result.sessionId);
  sessions.push(result.sessionId);
  return result.sessionId;
}
const command = async (id, type, extra = {}) => (await api(`/api/agent/${id}`, { type, ...extra })).data;
const reload = (id) => command(id, "reload");
async function runtime(id, name, enabled) {
  const commands = await command(id, "get_commands");
  assert.equal(commands.commands.some((item) => item.name === `skill:${name}`), enabled, `${id}: command ${name}`);
  const state = await command(id, "get_state");
  assert.equal(state.systemPrompt.includes(`<name>${name}</name>`), enabled, `${id}: system prompt ${name}`);
}
try {
  assert.match(await readFile(path.join(deployedRoot, "lib/skill-policy.ts"), "utf8"), /export async function withSkillPolicy/);
  report.buildId = (await readFile(path.join(deployedRoot, ".next/BUILD_ID"), "utf8")).trim();
  assert.equal((await fetch(base, { signal: AbortSignal.timeout(15_000) })).status, 200);
  await pass("Existing production service and deployed adapter are available; no server restart");
  for (let i = 0; i < 2; i++) {
    const { cwd } = await api("/api/default-cwd", {});
    assert.ok(cwd.startsWith(path.join(homedir(), "pi-chats") + path.sep));
    workspaces.push(cwd);
  }
  const [a, b] = workspaces;
  report.workspaces = workspaces;
  scratch = await mkdtemp(path.join(tmpdir(), `${tag}-`));
  const agentsFile = path.join(a, ".agents/skills", names.agents, "SKILL.md");
  const piFile = path.join(a, ".pi/skills", names.pi, "SKILL.md");
  const sharedFile = path.join(scratch, "shared/SKILL.md");
  await createSkill(agentsFile, names.agents);
  await createSkill(path.join(b, ".agents/skills", names.agents, "SKILL.md"), names.agents);
  await createSkill(piFile, names.pi);
  await createSkill(sharedFile, names.shared);
  for (const cwd of workspaces) {
    await mkdir(path.join(cwd, ".pi"), { recursive: true });
    await writeFile(path.join(cwd, ".pi/settings.json"), JSON.stringify({ skills: [sharedFile] }));
    await api("/api/cwd/validate", { cwd });
    await api("/api/project-trust", { cwd });
  }
  const sa = await createSession(a), sb = await createSession(b);
  report.sessionIds = sessions;
  for (const name of Object.values(names)) await runtime(sa, name, true);
  await runtime(sb, names.agents, true);
  await runtime(sb, names.shared, true);
  for (const [cwd, name] of [[a, names.agents], [a, names.pi], [a, names.shared], [b, names.agents], [b, names.shared]]) await skill(cwd, name);
  await pass("Fresh production sessions discover real .agents, .pi and configured-path fixture skills");

  await set(a, agentsFile, "global", false);
  assert.equal((await skill(a, names.agents)).policy.effectiveEnabled, false);
  await runtime(sa, names.agents, true);
  await reload(sa);
  await runtime(sa, names.agents, false);
  await reload(sb);
  await runtime(sb, names.agents, true);
  const fresh = await createSession(a);
  await runtime(fresh, names.agents, false);
  await pass("P1 regression: .agents global disable removes commands AND prompt after reload and on new sessions; unrelated project is unchanged");
  await set(a, agentsFile, "project", true);
  await reload(sa);
  await runtime(sa, names.agents, true);
  await set(a, agentsFile, "global", true);
  await set(a, agentsFile, "project", false);
  await reload(sa);
  await runtime(sa, names.agents, false);
  await set(a, agentsFile, "project", "inherit");
  await reload(sa);
  await runtime(sa, names.agents, true);
  await pass(".agents project opt-in, project disable and restoring inheritance all affect live runtime correctly");

  for (const [name, filePath] of [[names.pi, piFile], [names.shared, sharedFile]]) {
    await set(a, filePath, "global", false);
    await reload(sa);
    await runtime(sa, name, false);
    await set(a, filePath, "project", true);
    await reload(sa);
    await runtime(sa, name, true);
    await set(a, filePath, "global", true);
    await set(a, filePath, "project", "inherit");
    await reload(sa);
    await runtime(sa, name, true);
  }
  await pass(".pi and custom settings paths honor the same global/project policy and enriched resource identity");
  await set(a, sharedFile, "global", false);
  await Promise.all([reload(sa), reload(sb)]);
  await runtime(sa, names.shared, false);
  await runtime(sb, names.shared, false);
  await set(a, sharedFile, "project", true);
  await Promise.all([reload(sa), reload(sb)]);
  await runtime(sa, names.shared, true);
  await runtime(sb, names.shared, false);
  await set(a, sharedFile, "global", true);
  await set(a, sharedFile, "project", "inherit");
  await Promise.all([reload(sa), reload(sb)]);
  await runtime(sa, names.shared, true);
  await runtime(sb, names.shared, true);
  await pass("Shared resource global defaults propagate to both projects; project opt-in affects only its own project");

  // Save only our fixture Chat, with a harmless local command and no model call.
  await command(sa, "bash", { command: "printf 'deployed Skills acceptance fixture\\n'" });
  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 980 }, locale: "en-US" });
  await context.addInitScript(() => localStorage.setItem("pi-locale", "en"));
  page = await context.newPage();
  page.setDefaultTimeout(60_000);
  page.on("pageerror", (error) => browserErrors.push(error.message));
  await page.route("**/api/skills", (route) => {
    const req = route.request();
    if (req.method() === "PATCH") {
      const body = req.postDataJSON();
      if (body.cwd !== a || body.filePath !== agentsFile) return route.fulfill({ status: 409, json: { error: "Acceptance test refuses to mutate a non-fixture Skill" } });
    }
    return route.continue();
  });
  async function openSkills() {
    await page.locator("fieldset textarea").waitFor({ state: "visible" });
    await page.getByRole("button", { name: "Skills", exact: true }).first().click();
    await page.getByRole("button", { name: "Skill settings scope", exact: true }).waitFor();
    await page.locator(".config-sidebar-item").filter({ hasText: names.agents }).click();
  }
  async function select(label, option) {
    await page.getByRole("button", { name: label, exact: true }).click();
    await page.getByRole("option", { name: option, exact: true }).click();
  }
  async function mutate(action) {
    const response = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/skills" && r.request().method() === "PATCH");
    await action();
    assert.equal((await response).status(), 200);
    await page.getByRole("button", { name: "Skill settings scope", exact: true }).waitFor();
  }
  await page.goto(`${base}/?session=${sa}`, { waitUntil: "domcontentloaded" });
  await openSkills();
  const globalSwitch = () => page.getByRole("switch", { name: "Enable skill globally", exact: true });
  assert.equal(await globalSwitch().getAttribute("aria-checked"), "true");
  await mutate(() => globalSwitch().click());
  assert.equal((await skill(a, names.agents)).policy.globalEnabled, false);
  await reload(sa);
  await runtime(sa, names.agents, false);
  await select("Skill settings scope", "Current project");
  await mutate(() => select("Project override", "Enabled"));
  assert.equal((await skill(a, names.agents)).policy.projectOverride, "enabled");
  await reload(sa);
  await runtime(sa, names.agents, true);
  await page.screenshot({ path: path.join(artifacts, "project-override.png") });
  await page.reload({ waitUntil: "networkidle" });
  await openSkills();
  await select("Skill settings scope", "Current project");
  assert.match(await page.getByRole("button", { name: "Project override", exact: true }).innerText(), /Enabled/);
  await mutate(() => select("Project override", "Inherit global"));
  await select("Skill settings scope", "Global defaults");
  await mutate(() => globalSwitch().click());
  await reload(sa);
  await runtime(sa, names.agents, true);
  assert.deepEqual((await skill(a, names.agents)).policy, { globalEnabled: true, projectOverride: "inherit", effectiveEnabled: true });
  assert.deepEqual(browserErrors, []);
  await page.screenshot({ path: path.join(artifacts, "global-restored.png") });
  await pass("Production browser scope switch, global toggle, project override, refresh persistence and restoring inheritance pass without JavaScript errors");
  for (const [filePath, content] of sources) assert.equal(await readFile(filePath, "utf8"), content);
  await pass("All source SKILL.md files are byte-for-byte unchanged; no model requests were sent");
  report.passed = true;
} catch (error) {
  report.passed = false;
  report.errors.push(error.stack ?? String(error));
  console.error(error);
  await page?.screenshot({ path: path.join(artifacts, "failure.png") }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser?.close();
  for (const id of sessions) await api(`/api/sessions/${id}`, undefined, "DELETE").catch((error) => report.errors.push(`Chat cleanup: ${error.message}`));
  // Preserve all unrelated/concurrent settings. Remove only exact unique keys
  // captured from the production management catalog, never restore a whole file.
  try {
    if (existsSync(policyFile) && keys.size) {
      const policy = JSON.parse(readFileSync(policyFile, "utf8"));
      for (const key of keys) {
        assert.ok(key.includes(tag) || (scratch && key.includes(path.basename(scratch))), "Refuse non-fixture key cleanup");
        delete policy.global[key];
        for (const cwd of workspaces) {
          const overrides = policy.projects[cwd];
          if (overrides) {
            delete overrides[key];
            if (!Object.keys(overrides).length) delete policy.projects[cwd];
          }
        }
      }
      writePrivateFileAtomicSync(policyFile, `${JSON.stringify(policy, null, 2)}\n`);
    }
    for (const cwd of workspaces) {
      trust.set(cwd, null);
      await rm(cwd, { recursive: true, force: true });
    }
    if (scratch) await rm(scratch, { recursive: true, force: true });
    report.cleaned = true;
  } catch (error) { report.errors.push(`Fixture cleanup: ${error.stack ?? error}`); process.exitCode = 1; }
  report.finished = new Date().toISOString();
  await save();
  console.log(`REPORT: ${path.join(artifacts, "result.json")}`);
}
