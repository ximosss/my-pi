export function invalidateFileIndexCache(): void {
  globalThis.__piFileIndexCache?.clear();
}
