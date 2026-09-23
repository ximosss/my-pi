import type { ProviderUsageResult } from "./provider-usage";
import type { ProviderUsageId } from "./provider-usage-ids";

export const PROVIDER_USAGE_CACHE_PREFIX = "pi-web:provider-usage:";
export const PROVIDER_USAGE_CACHE_EVENT = "pi-web:provider-usage-updated";
export const PROVIDER_USAGE_REFRESH_INTERVAL_MS = 15 * 60 * 1000;

export type CachedProviderUsage = Extract<ProviderUsageResult, { status: "ready" }>;

export function readProviderUsageCache(providerId: ProviderUsageId): CachedProviderUsage | null {
  try {
    const raw = localStorage.getItem(`${PROVIDER_USAGE_CACHE_PREFIX}${providerId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedProviderUsage;
    if (
      parsed?.providerId !== providerId
      || parsed.status !== "ready"
      || !parsed.report
      || !Array.isArray(parsed.report.buckets)
      || !Array.isArray(parsed.report.metrics)
      || !Number.isFinite(parsed.report.capturedAt)
    ) {
      localStorage.removeItem(`${PROVIDER_USAGE_CACHE_PREFIX}${providerId}`);
      return null;
    }
    return parsed;
  } catch {
    try { localStorage.removeItem(`${PROVIDER_USAGE_CACHE_PREFIX}${providerId}`); } catch {}
    return null;
  }
}

export function writeProviderUsageCache(providerId: ProviderUsageId, value: CachedProviderUsage): void {
  try {
    localStorage.setItem(`${PROVIDER_USAGE_CACHE_PREFIX}${providerId}`, JSON.stringify(value));
  } catch {
    // The live result is still usable when browser storage is unavailable.
  }
  window.dispatchEvent(new CustomEvent(PROVIDER_USAGE_CACHE_EVENT, { detail: { providerId } }));
}
