import { join } from "node:path";
import { getAgentDir } from "./pi-sdk/env";
import { JsonRepository } from "./storage";

export interface SubagentSettings {
  builtInEnabled: boolean;
  maxConcurrent: number;
}

type StoredSubagentSettings = Record<string, unknown> & {
  version?: unknown;
  builtInEnabled?: unknown;
  maxConcurrent?: unknown;
};

export const DEFAULT_SUBAGENT_MAX_CONCURRENT = 10;
export const MAX_SUBAGENT_MAX_CONCURRENT = 32;

function readMaxConcurrent(value: unknown): number {
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= MAX_SUBAGENT_MAX_CONCURRENT
    ? value
    : DEFAULT_SUBAGENT_MAX_CONCURRENT;
}

function settingsValue(builtInEnabled: boolean, maxConcurrent: number): SubagentSettings {
  return Object.defineProperty({ builtInEnabled }, "maxConcurrent", {
    value: maxConcurrent,
    enumerable: false,
    configurable: true,
  }) as SubagentSettings;
}

export function getSubagentSettingsPath(agentDir = getAgentDir()): string {
  return join(agentDir, "agents", "settings.json");
}

const subagentSettingsRepo = new JsonRepository<StoredSubagentSettings>({
  filePath: () => getSubagentSettingsPath(),
  defaultValue: () => ({}),
  failClosed: true,
  serialize: (value) => JSON.stringify(value, null, 2),
  parse(parsed) {
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Invalid subagent settings: expected an object");
    }
    return parsed as StoredSubagentSettings;
  },
});

function readStoredSettings(settingsPath: string): StoredSubagentSettings {
  return subagentSettingsRepo.read(settingsPath);
}

export function readSubagentSettings(settingsPath = getSubagentSettingsPath()): SubagentSettings {
  const stored = readStoredSettings(settingsPath);
  return settingsValue(stored.builtInEnabled === true, readMaxConcurrent(stored.maxConcurrent));
}

export function isBuiltInSubagentsEnabled(settingsPath = getSubagentSettingsPath()): boolean {
  try {
    return readSubagentSettings(settingsPath).builtInEnabled;
  } catch {
    return false;
  }
}

export function writeBuiltInSubagentsEnabled(
  enabled: boolean,
  settingsPath = getSubagentSettingsPath(),
): SubagentSettings {
  subagentSettingsRepo.update(
    (stored) => ({
      ...stored,
      version: 1,
      builtInEnabled: enabled,
    }),
    settingsPath,
  );
  return readSubagentSettings(settingsPath);
}

export function writeSubagentMaxConcurrent(
  maxConcurrent: number,
  settingsPath = getSubagentSettingsPath(),
): SubagentSettings {
  if (
    !Number.isInteger(maxConcurrent) ||
    maxConcurrent < 1 ||
    maxConcurrent > MAX_SUBAGENT_MAX_CONCURRENT
  ) {
    throw new Error(
      `maxConcurrent must be an integer between 1 and ${MAX_SUBAGENT_MAX_CONCURRENT}`,
    );
  }
  subagentSettingsRepo.update(
    (stored) => ({
      ...stored,
      version: 1,
      maxConcurrent,
    }),
    settingsPath,
  );
  return readSubagentSettings(settingsPath);
}
