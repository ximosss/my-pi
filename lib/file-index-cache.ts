import { getKernel } from "./kernel";

const FILE_INDEX_CACHE_KEY = "file-index-cache";

export function getFileIndexCache<T = unknown>(): Map<string, T> {
  return getKernel().getState<Map<string, T>>(FILE_INDEX_CACHE_KEY, () => new Map());
}

export function invalidateFileIndexCache(): void {
  getKernel().peekState<Map<string, unknown>>(FILE_INDEX_CACHE_KEY)?.clear();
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
