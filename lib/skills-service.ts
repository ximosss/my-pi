import { getAgentDir } from "./pi-sdk/env";
import { DefaultResourceLoader } from "./pi-sdk/runtime";
import type { SkillInfo, SkillsResponse } from "@/lib/api-types";
import { annotateSkillsWithInstallInfo } from "@/lib/skill-lock";
import { getProjectTrustStatus, projectTrustReloadOptions } from "@/lib/project-trust";
import { codexDocumentSkillOptions } from "@/lib/codex-documents";
import { resolveProject } from "./worktree";
import { readSkillPolicy, resolveSkillPolicy, skillPolicyKey } from "./skill-policy";

export async function loadSkillsWithInstallInfo(cwd: string): Promise<SkillsResponse> {
  const agentDir = getAgentDir();
  const loader = new DefaultResourceLoader({ cwd, agentDir, ...codexDocumentSkillOptions() });
  await loader.reload(projectTrustReloadOptions(cwd, agentDir));
  const { skills, diagnostics } = loader.getSkills();
  const { projectRoot } = await resolveProject(cwd);
  const policy = readSkillPolicy();
  return {
    projectRoot,
    // Management must keep disabled skills visible so they can be re-enabled.
    skills: annotateSkillsWithInstallInfo(skills as SkillInfo[], { cwd, agentDir }).map(
      (skill) => ({
        ...skill,
        policy: resolveSkillPolicy(policy, skillPolicyKey(skill, cwd, projectRoot), projectRoot),
      }),
    ),
    diagnostics,
    projectResourcesLoaded: getProjectTrustStatus(cwd, agentDir).trusted,
  };
}
