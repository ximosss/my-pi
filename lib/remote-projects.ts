import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { getAgentDir } from "./pi-sdk/env";
import { JsonRepository } from "./storage";
import { getConnection, getConnectionsPath } from "./connections";

export interface RemoteProjectLink {
  id: string;
  connectionId: string;
  remoteProjectId: string;
  name: string;
  primaryRoot: string;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

interface Registry {
  version: 1;
  projects: RemoteProjectLink[];
}
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function getRemoteProjectsPath(agentDir = getAgentDir()): string {
  return join(agentDir, "pi-web", "remote-projects.json");
}

function parse(value: unknown): RemoteProjectLink {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid remote project entry");
  const item = value as Record<string, unknown>;
  for (const field of ["id", "connectionId", "remoteProjectId"] as const) {
    if (typeof item[field] !== "string" || !ID.test(item[field]))
      throw new Error(`Invalid remote project ${field}`);
  }
  if (
    typeof item.name !== "string" ||
    !item.name.trim() ||
    typeof item.primaryRoot !== "string" ||
    !item.primaryRoot.startsWith("/")
  ) {
    throw new Error("Invalid remote project identity");
  }
  if (
    typeof item.pinned !== "boolean" ||
    typeof item.createdAt !== "string" ||
    typeof item.updatedAt !== "string"
  ) {
    throw new Error("Invalid remote project metadata");
  }
  return {
    id: item.id as string,
    connectionId: item.connectionId as string,
    remoteProjectId: item.remoteProjectId as string,
    name: item.name.trim(),
    primaryRoot: item.primaryRoot,
    pinned: item.pinned,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}

const remoteProjectsRepo = new JsonRepository<Registry>({
  filePath: () => getRemoteProjectsPath(),
  defaultValue: () => ({ version: 1, projects: [] }),
  failClosed: true,
  dirMode: 0o700,
  parse(raw) {
    const data = raw as { version?: unknown; projects?: unknown };
    if (!data || typeof data !== "object" || data.version !== 1 || !Array.isArray(data.projects)) {
      throw new Error("Invalid remote project registry");
    }
    return { version: 1, projects: data.projects.map(parse) };
  },
});

function read(path = getRemoteProjectsPath()): Registry {
  return remoteProjectsRepo.read(path);
}

function write(registry: Registry, path: string): void {
  remoteProjectsRepo.write(registry, path);
}

export function listRemoteProjects(path = getRemoteProjectsPath()): RemoteProjectLink[] {
  return read(path).projects;
}
export function getRemoteProject(
  id: string,
  path = getRemoteProjectsPath(),
): RemoteProjectLink | undefined {
  return listRemoteProjects(path).find((item) => item.id === id);
}

export function linkRemoteProject(
  input: Omit<RemoteProjectLink, "id" | "pinned" | "createdAt" | "updatedAt">,
  path = getRemoteProjectsPath(),
  connectionRegistryPath = getConnectionsPath(),
): RemoteProjectLink {
  if (!getConnection(input.connectionId, connectionRegistryPath))
    throw new Error("Connection not found");
  const registry = read(path);
  const existing = registry.projects.find(
    (item) =>
      item.connectionId === input.connectionId && item.remoteProjectId === input.remoteProjectId,
  );
  if (existing) return existing;
  const now = new Date().toISOString();
  const project = parse({
    ...input,
    id: randomUUID(),
    pinned: false,
    createdAt: now,
    updatedAt: now,
  });
  registry.projects.push(project);
  write(registry, path);
  return project;
}

export function updateRemoteProject(
  id: string,
  changes: { name?: unknown; pinned?: unknown },
  path = getRemoteProjectsPath(),
): RemoteProjectLink | null {
  const registry = read(path);
  const index = registry.projects.findIndex((item) => item.id === id);
  if (index < 0) return null;
  const current = registry.projects[index];
  const name = changes.name === undefined ? current.name : String(changes.name).trim();
  if (!name || name.length > 120 || /\p{Cc}/u.test(name))
    throw new Error("Invalid remote project name");
  if (changes.pinned !== undefined && typeof changes.pinned !== "boolean")
    throw new Error("Project pinned must be a boolean");
  const project = {
    ...current,
    name,
    ...(changes.pinned === undefined ? {} : { pinned: changes.pinned }),
    updatedAt: new Date().toISOString(),
  };
  registry.projects[index] = project;
  write(registry, path);
  return project;
}

export function unlinkRemoteProject(
  id: string,
  path = getRemoteProjectsPath(),
): RemoteProjectLink | null {
  const registry = read(path);
  const found = registry.projects.find((item) => item.id === id);
  if (!found) return null;
  registry.projects = registry.projects.filter((item) => item.id !== id);
  write(registry, path);
  return found;
}

export function unlinkRemoteProjectsForConnection(
  connectionId: string,
  path = getRemoteProjectsPath(),
): RemoteProjectLink[] {
  const registry = read(path);
  const removed = registry.projects.filter((item) => item.connectionId === connectionId);
  if (removed.length === 0) return [];
  registry.projects = registry.projects.filter((item) => item.connectionId !== connectionId);
  write(registry, path);
  return removed;
}
