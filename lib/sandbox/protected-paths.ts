import { isAbsolute, resolve } from "node:path";
import { isResolvedPathWithinRoots, resolvePathForContainment } from "../path-security";
import { sandboxReadRoots } from "./policy";
import { codexDocumentProtectedPaths } from "../codex-documents";
import type { SandboxPolicy } from "./types";

export interface SandboxProtectedPath {
  path: string;
  directory: boolean;
}

// Files that can change Pi's authority or arrange code execution outside the
// current tool call. Keep this list runtime-specific; do not add configuration
// belonging only to other coding agents.
const PROTECTED_DIRECTORIES = [
  ".git/hooks",
  ".pi",
] as const;

const PROTECTED_FILES = [
  ".git/config",
  ".mcp.json",
] as const;

export function sandboxProtectedRelativePaths(): SandboxProtectedPath[] {
  return [
    ...PROTECTED_DIRECTORIES.map((path) => ({ path, directory: true })),
    ...PROTECTED_FILES.map((path) => ({ path, directory: false })),
  ];
}

export function sandboxProtectedPaths(policy: SandboxPolicy): SandboxProtectedPath[] {
  return [
    ...[...sandboxReadRoots(policy)].flatMap((root) => (
      sandboxProtectedRelativePaths().map(({ path, directory }) => ({ path: resolve(root, path), directory }))
    )),
    ...codexDocumentProtectedPaths(),
  ];
}

function sameResolvedPath(left: string, right: string): boolean {
  const useWindowsRules = /^[a-z]:[\\/]/i.test(left) || /^[a-z]:[\\/]/i.test(right);
  const normalize = (value: string) => {
    const resolved = useWindowsRules ? value.replaceAll("/", "\\") : value;
    return useWindowsRules ? resolved.toLowerCase() : resolved;
  };
  return normalize(left) === normalize(right);
}

export function isSandboxProtectedPath(policy: SandboxPolicy, target: string): boolean {
  if (!isAbsolute(target)) target = resolve(target);
  const resolvedTarget = resolvePathForContainment(target);
  if (!resolvedTarget) return false;

  for (const protectedPath of sandboxProtectedPaths(policy)) {
    const resolvedProtected = resolvePathForContainment(protectedPath.path);
    if (!resolvedProtected) continue;
    if (protectedPath.directory) {
      if (isResolvedPathWithinRoots(resolvedTarget, new Set([resolvedProtected]))) return true;
    } else if (sameResolvedPath(resolvedTarget, resolvedProtected)) {
      return true;
    }
  }
  return false;
}

/** Existing protected paths that an OS backend can mount read-only. */
export function existingSandboxProtectedPaths(
  policy: SandboxPolicy,
  pathExists: (path: string) => boolean,
): SandboxProtectedPath[] {
  return sandboxProtectedPaths(policy).filter(({ path }) => pathExists(path));
}
