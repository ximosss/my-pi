import { randomUUID } from "node:crypto";
import { existsSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { getAgentDir } from "./pi-sdk/env";
import { getKernel } from "./kernel";
import { JsonRepository } from "./storage";
import { projectIdentityKey } from "./project-identity";
import { resolveProject } from "./worktree";
import { NEW_PROJECT_SANDBOX_SETTINGS, parseSandboxProjectSettings } from "./sandbox/policy";
import type { SandboxProjectSettings } from "./sandbox/types";

export interface MyPiProject {
  id: string;
  name: string;
  primaryRoot: string;
  additionalRoots: string[];
  sandbox: SandboxProjectSettings;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

interface ProjectRegistry {
  version: 1;
  projects: MyPiProject[];
}

const PROJECT_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_PROJECT_NAME_LENGTH = 120;

export function getProjectsPath(agentDir = getAgentDir()): string {
  return join(agentDir, "pi-web", "projects.json");
}

export function isProjectId(value: unknown): value is string {
  return typeof value === "string" && PROJECT_ID_PATTERN.test(value);
}

function validateName(value: unknown): string {
  if (typeof value !== "string") throw new Error("Project name must be a string");
  const name = value.trim();
  if (!name) throw new Error("Project name cannot be empty");
  if (name.length > MAX_PROJECT_NAME_LENGTH)
    throw new Error(`Project name cannot exceed ${MAX_PROJECT_NAME_LENGTH} characters`);
  if (/\p{Cc}/u.test(name)) throw new Error("Project name cannot contain control characters");
  return name;
}

export function canonicalProjectRoot(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) throw new Error("Project folder is required");
  const candidate = resolve(value.trim());
  if (!existsSync(candidate) || !statSync(candidate).isDirectory()) {
    throw new Error("Project folder does not exist or is not a directory");
  }
  return realpathSync(candidate);
}

function parseStoredRoot(value: unknown): string {
  if (typeof value !== "string" || !value || !isAbsolute(value))
    throw new Error("Invalid project folder in registry");
  return resolve(value);
}

function parseProject(value: unknown): MyPiProject {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid project registry entry");
  const raw = value as Record<string, unknown>;
  if (!isProjectId(raw.id)) throw new Error("Invalid project id in registry");
  const primaryRoot = parseStoredRoot(raw.primaryRoot);
  const additionalRoots = Array.isArray(raw.additionalRoots)
    ? raw.additionalRoots.map(parseStoredRoot)
    : [];
  if (
    typeof raw.pinned !== "boolean" ||
    typeof raw.createdAt !== "string" ||
    typeof raw.updatedAt !== "string"
  ) {
    throw new Error("Invalid project metadata in registry");
  }
  if (Number.isNaN(Date.parse(raw.createdAt)) || Number.isNaN(Date.parse(raw.updatedAt))) {
    throw new Error("Invalid project timestamp in registry");
  }
  return {
    id: raw.id,
    name: validateName(raw.name),
    primaryRoot,
    additionalRoots,
    sandbox:
      raw.sandbox === undefined
        ? { ...NEW_PROJECT_SANDBOX_SETTINGS }
        : parseSandboxProjectSettings(raw.sandbox),
    pinned: raw.pinned,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

const projectRegistryRepo = new JsonRepository<ProjectRegistry>({
  filePath: () => getProjectsPath(),
  defaultValue: () => ({ version: 1, projects: [] }),
  failClosed: true,
  dirMode: 0o700,
  parse(parsed) {
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      throw new Error("Invalid project registry: expected an object");
    const raw = parsed as Record<string, unknown>;
    if (raw.version !== 1 || !Array.isArray(raw.projects))
      throw new Error("Unsupported or invalid project registry format");
    const projects = raw.projects.map(parseProject);
    const ids = new Set<string>();
    const roots = new Set<string>();
    for (const project of projects) {
      const rootKey = projectIdentityKey(project.primaryRoot);
      if (ids.has(project.id)) throw new Error("Duplicate project id in registry");
      if (roots.has(rootKey)) throw new Error("Duplicate project folder in registry");
      ids.add(project.id);
      roots.add(rootKey);
    }
    return { version: 1, projects };
  },
});

export function readProjectRegistry(registryPath = getProjectsPath()): ProjectRegistry {
  return projectRegistryRepo.read(registryPath);
}

function writeRegistry(registry: ProjectRegistry, registryPath: string): void {
  projectRegistryRepo.write(registry, registryPath);
}

export function listProjects(registryPath = getProjectsPath()): MyPiProject[] {
  return readProjectRegistry(registryPath).projects;
}

export function getProject(id: string, registryPath = getProjectsPath()): MyPiProject | undefined {
  return listProjects(registryPath).find((project) => project.id === id);
}

export function createProject(
  input: { name: unknown; primaryRoot: unknown; sandbox?: unknown },
  registryPath = getProjectsPath(),
): MyPiProject {
  const registry = readProjectRegistry(registryPath);
  const primaryRoot = canonicalProjectRoot(input.primaryRoot);
  if (
    registry.projects.some(
      (project) => projectIdentityKey(project.primaryRoot) === projectIdentityKey(primaryRoot),
    )
  ) {
    throw new Error("This folder is already registered as a project");
  }
  const now = new Date().toISOString();
  const project: MyPiProject = {
    id: randomUUID(),
    name: validateName(input.name),
    primaryRoot,
    additionalRoots: [],
    sandbox:
      input.sandbox === undefined
        ? { ...NEW_PROJECT_SANDBOX_SETTINGS }
        : parseSandboxProjectSettings(input.sandbox),
    pinned: false,
    createdAt: now,
    updatedAt: now,
  };
  registry.projects.push(project);
  writeRegistry(registry, registryPath);
  return project;
}

export function updateProject(
  id: string,
  input: { name?: unknown; pinned?: unknown; primaryRoot?: unknown; sandbox?: unknown },
  registryPath = getProjectsPath(),
): MyPiProject | null {
  const registry = readProjectRegistry(registryPath);
  const index = registry.projects.findIndex((project) => project.id === id);
  if (index < 0) return null;
  const current = registry.projects[index];
  const primaryRoot =
    input.primaryRoot === undefined ? current.primaryRoot : canonicalProjectRoot(input.primaryRoot);
  if (
    registry.projects.some(
      (project, projectIndex) =>
        projectIndex !== index &&
        projectIdentityKey(project.primaryRoot) === projectIdentityKey(primaryRoot),
    )
  )
    throw new Error("This folder is already registered as a project");
  if (input.pinned !== undefined && typeof input.pinned !== "boolean")
    throw new Error("Project pinned must be a boolean");
  const project: MyPiProject = {
    ...current,
    ...(input.name === undefined ? {} : { name: validateName(input.name) }),
    ...(input.pinned === undefined ? {} : { pinned: input.pinned }),
    ...(input.sandbox === undefined ? {} : { sandbox: parseSandboxProjectSettings(input.sandbox) }),
    primaryRoot,
    updatedAt: new Date().toISOString(),
  };
  registry.projects[index] = project;
  writeRegistry(registry, registryPath);
  return project;
}

export function deleteProject(id: string, registryPath = getProjectsPath()): MyPiProject | null {
  const registry = readProjectRegistry(registryPath);
  const project = registry.projects.find((item) => item.id === id);
  if (!project) return null;
  registry.projects = registry.projects.filter((item) => item.id !== id);
  writeRegistry(registry, registryPath);
  return project;
}

export async function isPathInProject(path: string, project: MyPiProject): Promise<boolean> {
  const candidate = canonicalProjectRoot(path);
  const roots = [project.primaryRoot, ...project.additionalRoots];
  if (
    roots.some((root) => {
      const rel = relative(root, candidate);
      return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`));
    })
  )
    return true;

  // Linked Git worktrees may live beside, rather than below, the primary root.
  const candidateProject = await resolveProject(candidate);
  return roots.some(
    (root) => projectIdentityKey(candidateProject.projectRoot) === projectIdentityKey(root),
  );
}

export function registerProjectsKernelPort(): void {
  getKernel().registerProjectRegistry({
    listProjects,
    getProject,
    isPathInProject: (target, project) => isPathInProject(target, project as MyPiProject),
  });
}

registerProjectsKernelPort();
