import { getKernel } from "./kernel";

declare global {
  var __piFileIndexCache: Map<string, unknown> | undefined;
}

export function getFileIndexCache<T = unknown>(): Map<string, T> {
  if (!globalThis.__piFileIndexCache) {
    globalThis.__piFileIndexCache = new Map();
  }
  return globalThis.__piFileIndexCache as Map<string, T>;
}

export function invalidateFileIndexCache(): void {
  globalThis.__piFileIndexCache?.clear();
}

export function registerFileIndexCacheKernelHandlers(): void {
  const kernel = getKernel();
  kernel.subscribeOnce("project.sandbox.changed", "file-index-cache", () => {
    invalidateFileIndexCache();
  });
  kernel.subscribeOnce("session.sandbox.changed", "file-index-cache", () => {
    invalidateFileIndexCache();
  });
  kernel.subscribeOnce("files.index.changed", "file-index-cache", () => {
    invalidateFileIndexCache();
  });
}

registerFileIndexCacheKernelHandlers();
