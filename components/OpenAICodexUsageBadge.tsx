"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useI18n } from "@/hooks/useI18n";
import {
  PROVIDER_USAGE_CACHE_EVENT,
  PROVIDER_USAGE_REFRESH_INTERVAL_MS,
  readProviderUsageCache,
  writeProviderUsageCache,
  type CachedProviderUsage,
} from "@/lib/provider-usage-cache";
import type { UsageBucket } from "@/lib/provider-usage";

const PROVIDER_ID = "openai-codex" as const;

type UsageResponse = CachedProviderUsage | {
  providerId: typeof PROVIDER_ID;
  status: "auth-unavailable" | "query-failed";
  message?: string;
};

type ResetResponse = {
  outcome?: "reset" | "nothing_to_reset" | "no_credit" | "already_redeemed";
  usage?: UsageResponse;
  error?: string;
};

export function OpenAICodexUsageBadge() {
  const [snapshot, setSnapshot] = useState<CachedProviderUsage | null>(null);
  const [querying, setQuerying] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetDone, setResetDone] = useState(false);
  const [usageVerified, setUsageVerified] = useState(false);
  const queryingRef = useRef(false);
  const resettingRef = useRef(false);
  const usageVersionRef = useRef(0);
  const resetAttemptKeyRef = useRef<string | null>(null);
  const resetDoneTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resetConfirmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { t } = useI18n();

  const query = useCallback(async () => {
    if (queryingRef.current || resettingRef.current) return;
    const version = usageVersionRef.current;
    queryingRef.current = true;
    setQuerying(true);
    try {
      const response = await fetch("/api/provider-usage/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerId: PROVIDER_ID }),
      });
      const result = await response.json() as UsageResponse;
      if (response.ok && result.status === "ready" && version === usageVersionRef.current) {
        setSnapshot(result);
        setUsageVerified(true);
        writeProviderUsageCache(PROVIDER_ID, result);
      }
      // Keep the previous value on auth and network failures.
    } catch {
      // Usage is supplementary and must not disturb the composer.
    } finally {
      queryingRef.current = false;
      setQuerying(false);
    }
  }, []);

  useEffect(() => {
    const refreshIfStale = () => {
      const current = readProviderUsageCache(PROVIDER_ID);
      if (current) setSnapshot(current);
      if (!current || !current.report.resetCredits || Date.now() - current.report.capturedAt >= PROVIDER_USAGE_REFRESH_INTERVAL_MS) {
        void query();
      }
    };
    refreshIfStale();
    // Always verify cached data against the currently authenticated Codex account.
    void query();

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") refreshIfStale();
    };
    const onCacheUpdate = (event: Event) => {
      const providerId = (event as CustomEvent<{ providerId?: string }>).detail?.providerId;
      if (!providerId || providerId === PROVIDER_ID) {
        const updated = readProviderUsageCache(PROVIDER_ID);
        if (updated) setSnapshot(updated);
      }
    };
    const refreshInterval = window.setInterval(refreshIfStale, PROVIDER_USAGE_REFRESH_INTERVAL_MS);
    window.addEventListener(PROVIDER_USAGE_CACHE_EVENT, onCacheUpdate);
    window.addEventListener("storage", onCacheUpdate);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      if (resetDoneTimerRef.current) clearTimeout(resetDoneTimerRef.current);
      if (resetConfirmTimerRef.current) clearTimeout(resetConfirmTimerRef.current);
      window.clearInterval(refreshInterval);
      window.removeEventListener(PROVIDER_USAGE_CACHE_EVENT, onCacheUpdate);
      window.removeEventListener("storage", onCacheUpdate);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [query]);

  const windows = useMemo(() => {
    const buckets = snapshot?.report.buckets ?? [];
    return {
      weekly: buckets.find(isWeeklyWindow),
      fiveHour: buckets.find(isFiveHourWindow),
    };
  }, [snapshot]);

  const resetCount = snapshot?.report.resetCredits?.availableCount ?? 0;
  const usageTitle = snapshot
    ? `${t("providerUsage.updated", { time: formatUpdated(snapshot.report.capturedAt) })} · ${t(querying ? "providerUsage.refreshing" : "providerUsage.refresh")}`
    : t("providerUsage.refreshing");
  const resetTitle = resetError ?? t(resetCount > 0 ? "providerUsage.resetAvailable" : "providerUsage.resetUnavailable", { count: resetCount });

  const consumeReset = async () => {
    if (resetCount <= 0 || resetting || !usageVerified) return;
    setConfirmingReset(false);
    if (resetConfirmTimerRef.current) clearTimeout(resetConfirmTimerRef.current);
    resettingRef.current = true;
    usageVersionRef.current += 1;
    setResetting(true);
    setResetError(null);
    setResetDone(false);
    try {
      const response = await fetch("/api/provider-usage/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          providerId: PROVIDER_ID,
          idempotencyKey: resetAttemptKeyRef.current ?? (resetAttemptKeyRef.current = crypto.randomUUID()),
        }),
      });
      const result = await response.json() as ResetResponse;
      if (!response.ok) throw new Error(result.error ?? t("providerUsage.resetFailed"));
      if (result.usage?.status === "ready") {
        setSnapshot(result.usage);
        setUsageVerified(true);
        writeProviderUsageCache(PROVIDER_ID, result.usage);
      }
      if (result.outcome !== "reset" && result.outcome !== "already_redeemed") {
        resetAttemptKeyRef.current = null;
        throw new Error(t(`providerUsage.resetOutcome.${result.outcome ?? "unknown"}`));
      }
      resetAttemptKeyRef.current = null;
      if (result.usage?.status !== "ready") {
        setSnapshot((current) => {
          const updated = current ? optimisticResetSnapshot(current) : current;
          if (updated) writeProviderUsageCache(PROVIDER_ID, updated);
          return updated;
        });
      }
      setResetDone(true);
      window.setTimeout(() => void query(), 1_000);
      if (resetDoneTimerRef.current) clearTimeout(resetDoneTimerRef.current);
      resetDoneTimerRef.current = setTimeout(() => setResetDone(false), 2_000);
    } catch (caught) {
      setResetError(caught instanceof Error ? caught.message : t("providerUsage.resetFailed"));
    } finally {
      resettingRef.current = false;
      setResetting(false);
    }
  };

  const handleResetClick = () => {
    if (!confirmingReset) {
      setConfirmingReset(true);
      setResetError(null);
      if (resetConfirmTimerRef.current) clearTimeout(resetConfirmTimerRef.current);
      resetConfirmTimerRef.current = setTimeout(() => setConfirmingReset(false), 5_000);
      return;
    }
    void consumeReset();
  };

  return (
    <div style={{ display: "flex", alignItems: "center", flexShrink: 0 }}>
      <ToolbarTextButton
        disabled={querying}
        title={usageTitle}
        onClick={() => void query()}
      >
        Week: {formatRemaining(windows.weekly)}, 5h: {formatRemaining(windows.fiveHour)}
      </ToolbarTextButton>
      <ToolbarTextButton
        disabled={resetCount <= 0 || resetting || !usageVerified}
        title={resetTitle}
        onClick={handleResetClick}
        tone={resetError ? "error" : resetDone || confirmingReset ? "success" : "default"}
      >
        {resetting
          ? t("providerUsage.resetting")
          : resetDone
            ? t("providerUsage.resetDone")
            : confirmingReset
              ? t("providerUsage.resetConfirm")
              : t("providerUsage.resetCount", { count: resetCount })}
      </ToolbarTextButton>
    </div>
  );
}

function ToolbarTextButton({
  children,
  disabled,
  onClick,
  title,
  tone = "default",
}: {
  children: ReactNode;
  disabled: boolean;
  onClick: () => void;
  title: string;
  tone?: "default" | "error" | "success";
}) {
  const color = tone === "error" ? "#ef4444" : tone === "success" ? "var(--accent)" : "var(--text-muted)";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={title}
      style={{
        display: "flex",
        alignItems: "center",
        height: 32,
        padding: "8px 12px",
        border: "none",
        borderRadius: 9,
        background: "none",
        color,
        cursor: disabled ? "default" : "pointer",
        fontSize: 12,
        fontVariantNumeric: "tabular-nums",
        whiteSpace: "nowrap",
        transition: "background 0.12s, color 0.12s, opacity 0.12s",
        opacity: disabled && tone === "default" ? 0.65 : 1,
      }}
      onMouseEnter={(event) => {
        if (disabled) return;
        event.currentTarget.style.background = "var(--bg-hover)";
        event.currentTarget.style.color = tone === "error" ? "#ef4444" : "var(--text)";
      }}
      onMouseLeave={(event) => {
        event.currentTarget.style.background = "none";
        event.currentTarget.style.color = color;
      }}
    >
      {children}
    </button>
  );
}

function optimisticResetSnapshot(snapshot: CachedProviderUsage): CachedProviderUsage {
  return {
    ...snapshot,
    report: {
      ...snapshot.report,
      capturedAt: Date.now(),
      buckets: snapshot.report.buckets.map((bucket) => (
        isWeeklyWindow(bucket) || isFiveHourWindow(bucket)
          ? { ...bucket, used: 0, remaining: bucket.unit === "percent" ? 100 : bucket.limit }
          : bucket
      )),
      resetCredits: {
        availableCount: Math.max(0, (snapshot.report.resetCredits?.availableCount ?? 1) - 1),
      },
    },
  };
}

function isWeeklyWindow(bucket: UsageBucket): boolean {
  return bucket.windowMinutes !== undefined
    ? bucket.windowMinutes >= 7 * 24 * 60
    : bucket.label.toLowerCase().includes("week");
}

function isFiveHourWindow(bucket: UsageBucket): boolean {
  return bucket.windowMinutes !== undefined
    ? bucket.windowMinutes >= 4 * 60 && bucket.windowMinutes <= 6 * 60
    : bucket.label.toLowerCase() === "5h";
}

function formatRemaining(bucket: UsageBucket | undefined): string {
  if (!bucket || bucket.remaining === undefined) return "—";
  return bucket.unit === "percent" ? `${Math.round(bucket.remaining)}%` : String(bucket.remaining);
}

function formatUpdated(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}
