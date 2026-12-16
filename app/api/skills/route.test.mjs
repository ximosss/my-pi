import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { createJiti } from "jiti";
import { DefaultResourceLoader, ProjectTrustStore } from "@earendil-works/pi-coding-agent";

const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
const root = mkdtempSync(join(tmpdir(), "pi-web-skill-route-"));
const agentDir = join(root, "agent");
const cwd = join(root, "project");
const otherCwd = join(root, "other-project");
const forbiddenCwd = join(root, "not-allowed");
const skillFile = join(agentDir, "skills", "scope-route-test", "SKILL.md");
mkdirSync(join(agentDir, "skills", "scope-route-test"), { recursive: true });
for (const dir of [cwd, otherCwd, forbiddenCwd]) mkdirSync(dir);
const original = "---\nname: scope-route-test\ndescription: Route test skill\n---\nInstructions\n";
writeFileSync(skillFile, original);
writeFileSync(join(agentDir, "settings.json"), '{"defaultProjectTrust":"never"}');
process.env.PI_CODING_AGENT_DIR = agentDir;
const jiti = createJiti(import.meta.url, { alias: { "@": process.cwd() }, moduleCache: false });
const { ensureKernelRegistered } = await jiti.import("../../../lib/bootstrap.ts");
ensureKernelRegistered();
const { allowFileRoot } = await jiti.import("../../../lib/allowed-roots.ts");
allowFileRoot(cwd);
allowFileRoot(otherCwd);
const { GET, PATCH } = await jiti.import("./route.ts");
const { withSkillPolicy } = await jiti.import("../../../lib/skill-policy.ts");
after(() => {
  if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
  rmSync(root, { recursive: true, force: true });
});
const patch = (body) =>
  PATCH(
    new Request("http://localhost/api/skills", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
async function state(project = cwd) {
  const response = await GET(
    new Request(`http://localhost/api/skills?cwd=${encodeURIComponent(project)}`),
  );
  assert.equal(response.status, 200);
  const catalog = await response.json();
  assert.equal(catalog.projectRoot, project);
  return catalog.skills.find((skill) => skill.filePath === skillFile).policy;
}

test("scoped API keeps disabled skills visible and does not edit SKILL.md", async () => {
  assert.equal((await state()).effectiveEnabled, true);
  let response = await patch({ cwd, filePath: skillFile, scope: "global", enabled: false });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).reloadRequired, true);
  assert.equal((await state()).effectiveEnabled, false);
  response = await patch({ cwd, filePath: skillFile, scope: "project", enabled: true });
  assert.equal(response.status, 200);
  assert.deepEqual(await state(), {
    globalEnabled: false,
    projectOverride: "enabled",
    effectiveEnabled: true,
  });
  assert.equal((await state(otherCwd)).effectiveEnabled, false);
  response = await patch({ cwd, filePath: skillFile, scope: "project", enabled: "inherit" });
  assert.equal(response.status, 200);
  assert.equal((await state()).effectiveEnabled, false);
  assert.equal(readFileSync(skillFile, "utf8"), original);
});

test("management API disable filters a real project .agents skill on runtime reload", async () => {
  const project = join(root, "trusted-project");
  const filePath = join(project, ".agents", "skills", "project-probe", "SKILL.md");
  mkdirSync(join(filePath, ".."), { recursive: true });
  const contents =
    "---\nname: project-probe\ndescription: Real project skill regression\n---\nInstructions\n";
  writeFileSync(filePath, contents);
  allowFileRoot(project);
  new ProjectTrustStore(agentDir).set(project, true);
  const runtime = await withSkillPolicy(
    new DefaultResourceLoader({
      cwd: project,
      agentDir,
      noExtensions: true,
      noPromptTemplates: true,
      noThemes: true,
      noContextFiles: true,
    }),
    project,
    agentDir,
  );
  const reload = () => runtime.reload({ resolveProjectTrust: async () => true });
  const isLoaded = () => runtime.getSkills().skills.some((skill) => skill.filePath === filePath);
  await reload();
  assert.equal(isLoaded(), true);
  for (const scope of ["global", "project"]) {
    const response = await patch({ cwd: project, filePath, scope, enabled: false });
    assert.equal(response.status, 200);
    // Management still lists the disabled skill with its enriched project origin.
    const catalog = await GET(
      new Request(`http://localhost/api/skills?cwd=${encodeURIComponent(project)}`),
    );
    const skill = (await catalog.json()).skills.find((item) => item.filePath === filePath);
    assert.equal(skill.sourceInfo.scope, "project");
    assert.equal(skill.policy.effectiveEnabled, false);
    assert.equal(isLoaded(), true, "saving cannot alter the loaded session before reload");
    await reload();
    assert.equal(isLoaded(), false, `${scope} disable applies to runtime's enriched skills`);
    assert.equal(
      (
        await patch({
          cwd: project,
          filePath,
          scope,
          enabled: scope === "project" ? "inherit" : true,
        })
      ).status,
      200,
    );
    await reload();
    assert.equal(isLoaded(), true);
  }
  assert.equal(readFileSync(filePath, "utf8"), contents);
});

test("scoped API validates input and rejects unauthorized cwd and undiscovered resources", async () => {
  for (const body of [
    { cwd, filePath: skillFile, scope: "global", enabled: "inherit" },
    { cwd, filePath: skillFile, scope: "project", enabled: "false" },
    { cwd, filePath: skillFile, scope: "unknown", enabled: false },
    { filePath: skillFile, scope: "project", enabled: false },
    { filePath: skillFile, disableModelInvocation: "false" },
  ])
    assert.equal((await patch(body)).status, 400);
  assert.equal(
    (await patch({ cwd: forbiddenCwd, filePath: skillFile, scope: "project", enabled: false }))
      .status,
    403,
  );
  assert.equal(
    (await patch({ cwd, filePath: join(cwd, "not-a-skill.md"), scope: "global", enabled: false }))
      .status,
    404,
  );
});
