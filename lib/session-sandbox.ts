import type { SessionManager } from "./pi-sdk/types";
import { posix } from "node:path";
import { isWindowsAbsolutePath } from "./paths";
import { isSandboxMode } from "./sandbox/policy";
import type { SandboxOverride, SandboxPolicy } from "./sandbox/types";
import { TranscriptMetaCodec } from "./storage";
import type { SessionEntry } from "./types";

export const SESSION_SANDBOX_TYPE = "pi-web:sandbox";

export interface SessionSandboxData {
  version: 1;
  override: SandboxOverride;
  effective: SandboxPolicy;
}

type SandboxSessionManager = Pick<SessionManager, "appendCustomEntry">;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[] = [],
): boolean {
  const keys = Object.keys(value);
  const allowed = new Set([...required, ...optional]);
  return (
    required.every((key) => Object.hasOwn(value, key)) && keys.every((key) => allowed.has(key))
  );
}

/** Accept either platform's absolute path spelling, independent of the host OS. */
export function isAbsoluteSessionSandboxPath(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    (posix.isAbsolute(value) || isWindowsAbsolutePath(value))
  );
}

export function isSandboxOverride(value: unknown): value is SandboxOverride {
  return value === "inherit" || isSandboxMode(value);
}

/** Parse the persisted v1 schema without accepting partial or extended records. */
export function parseSessionSandboxData(value: unknown): SessionSandboxData | undefined {
  if (!isRecord(value) || !hasExactKeys(value, ["version", "override", "effective"]))
    return undefined;
  if (value.version !== 1 || !isSandboxOverride(value.override) || !isRecord(value.effective))
    return undefined;

  const effective = value.effective;
  if (!hasExactKeys(effective, ["mode", "projectRoot", "network"], ["worktreeRoot"]))
    return undefined;
  if (
    !isSandboxMode(effective.mode) ||
    !isAbsoluteSessionSandboxPath(effective.projectRoot) ||
    typeof effective.network !== "boolean" ||
    (Object.hasOwn(effective, "worktreeRoot") &&
      !isAbsoluteSessionSandboxPath(effective.worktreeRoot))
  )
    return undefined;

  return {
    version: 1,
    override: value.override,
    effective: {
      mode: effective.mode,
      projectRoot: effective.projectRoot,
      ...(Object.hasOwn(effective, "worktreeRoot")
        ? { worktreeRoot: effective.worktreeRoot as string }
        : {}),
      network: effective.network,
    },
  };
}

export function validateSessionSandboxData(value: unknown): SessionSandboxData {
  const parsed = parseSessionSandboxData(value);
  if (!parsed) throw new Error("Invalid session Sandbox entry");
  return parsed;
}

const sessionSandboxCodec = new TranscriptMetaCodec<SessionSandboxData>({
  customType: SESSION_SANDBOX_TYPE,
  version: 1,
  parse: (data) => parseSessionSandboxData(data),
  serialize: (data) => data as unknown as Record<string, unknown>,
});

/** Return the newest valid entry; malformed or unsupported newer versions are ignored. */
export function readSessionSandbox(
  entries: readonly SessionEntry[],
): SessionSandboxData | undefined {
  return sessionSandboxCodec.read(entries);
}

export function appendSessionSandbox(
  sessionManager: SandboxSessionManager,
  override: SandboxOverride,
  effective: SandboxPolicy,
): void {
  const data = validateSessionSandboxData({ version: 1, override, effective });
  sessionSandboxCodec.append(sessionManager, data);
}
