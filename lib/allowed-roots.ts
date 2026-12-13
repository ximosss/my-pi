import { getKernel } from "./kernel";
import { toSlashPath } from "./paths";

export interface AllowedRootsCacheEntry {
  roots: Set<string>;
  expiresAt: number;
}

const ALLOWED_ROOTS_CACHE_KEY = "allowed-roots-cache";
const ADDITIONAL_ALLOWED_ROOTS_KEY = "additional-allowed-roots";

/**
 * Allowed roots are internal bookkeeping keys that are never displayed, so they
 * are stored slash-normalized for consistent Set membership. Correctness does
 * not depend on it — isPathWithinRoots() re-normalizes whatever it is given.
 */
export function normalizeSlashes(filePath: string): string {
  return toSlashPath(filePath);
}

export function getAdditionalAllowedRoots(): Set<string> {
  return getKernel().getState<Set<string>>(ADDITIONAL_ALLOWED_ROOTS_KEY, () => new Set());
}

export function getCachedAllowedFileRoots(): AllowedRootsCacheEntry | undefined {
  return getKernel().peekState<AllowedRootsCacheEntry>(ALLOWED_ROOTS_CACHE_KEY);
}

export function setCachedAllowedFileRoots(entry: AllowedRootsCacheEntry): void {
  getKernel().setState(ALLOWED_ROOTS_CACHE_KEY, entry);
}

export function invalidateAllowedFileRootsCache(): void {
  getKernel().deleteState(ALLOWED_ROOTS_CACHE_KEY);
}

export function allowFileRoot(root: string): void {
  if (!root) return;
  const normalizedRoot = normalizeSlashes(root);
  getAdditionalAllowedRoots().add(normalizedRoot);
  getCachedAllowedFileRoots()?.roots.add(normalizedRoot);
}

export function registerAllowedRootsKernelHandlers(): void {
  const kernel = getKernel();
  kernel.subscribeOnce("project.roots.changed", "allowed-roots", () => {
    invalidateAllowedFileRootsCache();
  });
  kernel.subscribeOnce("project.sandbox.changed", "allowed-roots", () => {
    invalidateAllowedFileRootsCache();
  });
}

registerAllowedRootsKernelHandlers();
