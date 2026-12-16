import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { getAgentDir } from "./pi-sdk/env";
import { JsonRepository } from "./storage";

export interface SshConnection {
  id: string;
  name: string;
  host: string;
  user?: string;
  port: number;
  identityFile?: string;
  remotePort: number;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

interface ConnectionRegistry {
  version: 1;
  connections: SshConnection[];
}

const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HOST_PATTERN = /^[A-Za-z0-9._-]{1,253}$/;
const USER_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
const MAX_NAME_LENGTH = 120;

export function getConnectionsPath(agentDir = getAgentDir()): string {
  return join(agentDir, "pi-web", "connections.json");
}

function text(value: unknown, label: string, max: number): string {
  if (typeof value !== "string") throw new Error(`${label} must be a string`);
  const result = value.trim();
  if (!result) throw new Error(`${label} cannot be empty`);
  if (result.length > max || /\p{Cc}/u.test(result))
    throw new Error(`Invalid ${label.toLowerCase()}`);
  return result;
}

function host(value: unknown): string {
  const result = text(value, "SSH host", 253);
  if (!HOST_PATTERN.test(result) || result.startsWith("-"))
    throw new Error("Invalid SSH host or config alias");
  return result;
}

function user(value: unknown): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const result = text(value, "SSH user", 64);
  if (!USER_PATTERN.test(result) || result.startsWith("-")) throw new Error("Invalid SSH user");
  return result;
}

function port(value: unknown, label: string, fallback: number): number {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || Number(value) < 1 || Number(value) > 65535) {
    throw new Error(`${label} must be between 1 and 65535`);
  }
  return Number(value);
}

function identityFile(value: unknown): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string" || !isAbsolute(value))
    throw new Error("Identity file must be an absolute path");
  const path = resolve(value);
  if (!existsSync(path)) throw new Error("Identity file does not exist");
  return path;
}

function parseConnection(value: unknown): SshConnection {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid SSH connection entry");
  const raw = value as Record<string, unknown>;
  if (typeof raw.id !== "string" || !ID_PATTERN.test(raw.id))
    throw new Error("Invalid SSH connection id");
  if (
    typeof raw.enabled !== "boolean" ||
    typeof raw.createdAt !== "string" ||
    typeof raw.updatedAt !== "string"
  ) {
    throw new Error("Invalid SSH connection metadata");
  }
  if (Number.isNaN(Date.parse(raw.createdAt)) || Number.isNaN(Date.parse(raw.updatedAt))) {
    throw new Error("Invalid SSH connection timestamp");
  }
  const parsedUser = user(raw.user);
  const parsedIdentityFile = identityFile(raw.identityFile);
  return {
    id: raw.id,
    name: text(raw.name, "Connection name", MAX_NAME_LENGTH),
    host: host(raw.host),
    ...(parsedUser ? { user: parsedUser } : {}),
    port: port(raw.port, "SSH port", 22),
    ...(parsedIdentityFile ? { identityFile: parsedIdentityFile } : {}),
    remotePort: port(raw.remotePort, "Remote My-Pi port", 30141),
    enabled: raw.enabled,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

const connectionRegistryRepo = new JsonRepository<ConnectionRegistry>({
  filePath: () => getConnectionsPath(),
  defaultValue: () => ({ version: 1, connections: [] }),
  failClosed: true,
  dirMode: 0o700,
  parse(parsed) {
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      throw new Error("Invalid connection registry");
    const raw = parsed as Record<string, unknown>;
    if (raw.version !== 1 || !Array.isArray(raw.connections))
      throw new Error("Unsupported connection registry format");
    const connections = raw.connections.map(parseConnection);
    if (new Set(connections.map((item) => item.id)).size !== connections.length)
      throw new Error("Duplicate SSH connection id");
    return { version: 1, connections };
  },
});

export function readConnectionRegistry(registryPath = getConnectionsPath()): ConnectionRegistry {
  return connectionRegistryRepo.read(registryPath);
}

function writeRegistry(registry: ConnectionRegistry, registryPath: string): void {
  connectionRegistryRepo.write(registry, registryPath);
}

export function listConnections(registryPath = getConnectionsPath()): SshConnection[] {
  return readConnectionRegistry(registryPath).connections;
}

export function getConnection(
  id: string,
  registryPath = getConnectionsPath(),
): SshConnection | undefined {
  return listConnections(registryPath).find((item) => item.id === id);
}

export function createConnection(
  input: Record<string, unknown>,
  registryPath = getConnectionsPath(),
): SshConnection {
  const registry = readConnectionRegistry(registryPath);
  const now = new Date().toISOString();
  const connection = parseConnection({
    id: randomUUID(),
    name: input.name,
    host: input.host,
    user: input.user,
    port: input.port ?? 22,
    identityFile: input.identityFile,
    remotePort: input.remotePort ?? 30141,
    enabled: input.enabled ?? true,
    createdAt: now,
    updatedAt: now,
  });
  registry.connections.push(connection);
  writeRegistry(registry, registryPath);
  return connection;
}

export function updateConnection(
  id: string,
  input: Record<string, unknown>,
  registryPath = getConnectionsPath(),
): SshConnection | null {
  const registry = readConnectionRegistry(registryPath);
  const index = registry.connections.findIndex((item) => item.id === id);
  if (index < 0) return null;
  const current = registry.connections[index];
  const updated = parseConnection({
    ...current,
    ...input,
    id,
    createdAt: current.createdAt,
    updatedAt: new Date().toISOString(),
  });
  registry.connections[index] = updated;
  writeRegistry(registry, registryPath);
  return updated;
}

export function deleteConnection(
  id: string,
  registryPath = getConnectionsPath(),
): SshConnection | null {
  const registry = readConnectionRegistry(registryPath);
  const found = registry.connections.find((item) => item.id === id);
  if (!found) return null;
  registry.connections = registry.connections.filter((item) => item.id !== id);
  writeRegistry(registry, registryPath);
  return found;
}
