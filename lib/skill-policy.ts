import { realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { getAgentDir } from "./pi-sdk/env";
import type { ResourceLoader } from "./pi-sdk/types";
import { toSlashPath } from "./paths";
import { JsonRepository } from "./storage";
import { resolveProject } from "./worktree";

export type SkillProjectOverride = "inherit" | "enabled" | "disabled";
export interface SkillPolicyState {
  globalEnabled: boolean;
  projectOverride: SkillProjectOverride;
  effectiveEnabled: boolean;
}
interface SkillResource {
  filePath: string;
  sourceInfo?: { scope?: string; source?: string };
}
interface StoredPolicy {
  version: 1;
  global: Record<string, boolean>;
  projects: Record<string, Record<string, boolean>>;
}

export function skillPolicyPath(agentDir = getAgentDir()): string {
  return join(agentDir, "pi-web-skill-policy.json");
}

function canonical(filePath: string): string {
  let value = resolve(filePath);
  try {
    value = realpathSync(value);
  } catch {
    /* Keep identities for missing resources. */
  }
  value = toSlashPath(value);
  return process.platform === "win32" ? value.toLowerCase() : value;
}

/** Project-relative identities survive worktree changes; global symlinks share one identity.
 * Call only with SDK-enriched skills (ResourceLoader.getSkills), not skillsOverride inputs.
 */
export function skillPolicyKey(skill: SkillResource, cwd: string, projectRoot = cwd): string {
  const scope = skill.sourceInfo?.scope ?? skill.sourceInfo?.source;
  if (scope === "project") {
    const rel = toSlashPath(relative(resolve(cwd), resolve(skill.filePath)));
    if (rel && !isAbsolute(rel) && rel !== ".." && !rel.startsWith("../")) {
      return `project:${canonical(projectRoot)}:${process.platform === "win32" ? rel.toLowerCase() : rel}`;
    }
  }
  return `file:${canonical(skill.filePath)}`;
}

const skillPolicyRepo = new JsonRepository<StoredPolicy>({
  filePath: () => skillPolicyPath(),
  defaultValue: () => ({ version: 1, global: {}, projects: {} }),
  failClosed: true,
  parse(parsed) {
    const record = (v: unknown): v is Record<string, unknown> =>
      !!v && typeof v === "object" && !Array.isArray(v);
    if (
      !record(parsed) ||
      parsed.version !== 1 ||
      !record(parsed.global) ||
      !record(parsed.projects) ||
      !Object.values(parsed.global).every((v) => typeof v === "boolean") ||
      !Object.values(parsed.projects).every(
        (v) => record(v) && Object.values(v).every((x) => typeof x === "boolean"),
      )
    ) {
      throw new Error("Invalid skill policy configuration");
    }
    return parsed as unknown as StoredPolicy;
  },
});

export function readSkillPolicy(filePath = skillPolicyPath()): StoredPolicy {
  return skillPolicyRepo.read(filePath);
}

export function resolveSkillPolicy(
  policy: StoredPolicy,
  key: string,
  projectRoot: string,
): SkillPolicyState {
  const globalEnabled = policy.global[key] ?? true;
  const override = policy.projects[canonical(projectRoot)]?.[key];
  return {
    globalEnabled,
    projectOverride: override === undefined ? "inherit" : override ? "enabled" : "disabled",
    effectiveEnabled: override ?? globalEnabled,
  };
}

/** Synchronous read/modify/atomic-write avoids lost updates within the server process. */
export function writeSkillPolicy(
  key: string,
  projectRoot: string,
  scope: "global" | "project",
  value: boolean | "inherit",
  filePath = skillPolicyPath(),
): void {
  const policy = readSkillPolicy(filePath);
  if (scope === "global") {
    if (typeof value !== "boolean") throw new Error("Global enabled must be boolean");
    policy.global[key] = value;
  } else {
    const projectKey = canonical(projectRoot);
    const overrides = policy.projects[projectKey] ?? {};
    if (value === "inherit") delete overrides[key];
    else overrides[key] = value;
    if (Object.keys(overrides).length) policy.projects[projectKey] = overrides;
    else delete policy.projects[projectKey];
  }
  skillPolicyRepo.write(policy, filePath);
}

export async function withSkillPolicy(
  loader: ResourceLoader,
  cwd: string,
  agentDir = getAgentDir(),
): Promise<ResourceLoader> {
  const { projectRoot } = await resolveProject(cwd);
  let policy = readSkillPolicy(skillPolicyPath(agentDir));
  return {
    getSkills: () => {
      // skillsOverride runs BEFORE the SDK enriches sourceInfo. Filtering its
      // input produces different keys than the management catalog for .agents,
      // configured paths and package resources. getSkills is the enriched view
      // used by both management and runtime; preserve existing persisted keys.
      const base = loader.getSkills();
      return {
        ...base,
        skills: base.skills.filter(
          (skill) =>
            resolveSkillPolicy(policy, skillPolicyKey(skill, cwd, projectRoot), projectRoot)
              .effectiveEnabled,
        ),
      };
    },
    reload: async (options) => {
      // Snapshot only on creation/reload so a settings save cannot alter a live
      // session's skill commands halfway through a run. Reject invalid policy
      // before mutating the underlying loader.
      const nextPolicy = readSkillPolicy(skillPolicyPath(agentDir));
      await loader.reload(options);
      policy = nextPolicy;
    },
    // Keep resource discovery, project trust, extension-added resources and
    // noSkills in the SDK. This adapter only removes already discovered skills.
    getExtensions: () => loader.getExtensions(),
    getPrompts: () => loader.getPrompts(),
    getThemes: () => loader.getThemes(),
    getAgentsFiles: () => loader.getAgentsFiles(),
    getSystemPrompt: () => loader.getSystemPrompt(),
    getSystemPromptSource: () => loader.getSystemPromptSource(),
    getAppendSystemPrompt: () => loader.getAppendSystemPrompt(),
    getAppendSystemPromptSources: () => loader.getAppendSystemPromptSources(),
    extendResources: (paths) => loader.extendResources(paths),
  };
}
