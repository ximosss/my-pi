import { existsSync, realpathSync } from "fs";
import path from "path";
import { isWindowsAbsolutePath } from "./paths";

/**
 * Lexical containment check. Accepts either canonical form on both sides: it
 * re-resolves through path.win32/path.posix and case-folds on Windows, so
 * separator style and drive-letter case never decide the answer.
 */
export function isPathWithinRoots(target: string, roots: Set<string>): boolean {
  for (const root of roots) {
    const useWindowsRules = isWindowsAbsolutePath(target) || isWindowsAbsolutePath(root);
    const resolver = useWindowsRules ? path.win32 : path;
    const sep = useWindowsRules ? "\\" : path.sep;
    const normalized = resolver.resolve(target);
    const normalizedRoot = resolver.resolve(root);
    const comparable = useWindowsRules ? normalized.toLowerCase() : normalized;
    const comparableRoot = useWindowsRules ? normalizedRoot.toLowerCase() : normalizedRoot;
    const rootWithSep = comparableRoot.endsWith(sep) ? comparableRoot : comparableRoot + sep;
    if (comparable === comparableRoot || comparable.startsWith(rootWithSep)) return true;
  }
  return false;
}

export function isExistingPathWithinRoots(target: string, roots: Set<string>): boolean {
  let realTarget: string;
  try {
    realTarget = realpathSync(target);
  } catch {
    return false;
  }

  const realRoots = new Set<string>();
  for (const root of roots) {
    try {
      realRoots.add(realpathSync(root));
    } catch {
      // Ignore stale roots derived from removed sessions or worktrees.
    }
  }
  return isPathWithinRoots(realTarget, realRoots);
}

/**
 * Resolve symlinks in a path that may not exist yet. The nearest existing
 * ancestor is resolved and missing suffixes are then reattached. This closes
 * the common `allowed/link/new-file` write escape without requiring the final
 * file to exist already.
 */
export function resolvePathForContainment(target: string): string | null {
  const useWindowsRules = isWindowsAbsolutePath(target);
  // Windows-shaped paths are useful to pure callers/tests on POSIX, but cannot
  // be inspected with POSIX filesystem APIs. They retain lexical semantics.
  if (useWindowsRules && process.platform !== "win32") return path.win32.resolve(target);

  const resolver = useWindowsRules ? path.win32 : path;
  let current = resolver.resolve(target);
  const suffix: string[] = [];
  while (!existsSync(current)) {
    const parent = resolver.dirname(current);
    if (parent === current) return null;
    suffix.unshift(resolver.basename(current));
    current = parent;
  }

  try {
    return resolver.join(realpathSync(current), ...suffix);
  } catch {
    return null;
  }
}

/** Authorize existing or prospective paths after resolving symlinked ancestors. */
export function isResolvedPathWithinRoots(target: string, roots: Set<string>): boolean {
  const resolvedTarget = resolvePathForContainment(target);
  if (!resolvedTarget) return false;
  const resolvedRoots = new Set<string>();
  for (const root of roots) {
    const resolvedRoot = resolvePathForContainment(root);
    if (resolvedRoot) resolvedRoots.add(resolvedRoot);
  }
  return isPathWithinRoots(resolvedTarget, resolvedRoots);
}
