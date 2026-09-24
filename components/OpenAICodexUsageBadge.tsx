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
  const [usageOpen, setUsageOpen] = useState(false);
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetDone, setResetDone] = useState(false);
  const [usageVerified, setUsageVerified] = useState(false);
  const queryingRef = useRef(false);
  const resettingRef = useRef(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const usageVersionRef = useRef(0);
  const resetAttemptKeyRef = useRef<string | null>(null);
  const resetDoneTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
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
      window.clearInterval(refreshInterval);
      window.removeEventListener(PROVIDER_USAGE_CACHE_EVENT, onCacheUpdate);
      window.removeEventListener("storage", onCacheUpdate);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [query]);

  useEffect(() => {
    if (!usageOpen) return;
    const closeOnOutsideClick = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setConfirmingReset(false);
        setUsageOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (confirmingReset) setConfirmingReset(false);
      else setUsageOpen(false);
    };
    document.addEventListener("mousedown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("mousedown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [confirmingReset, usageOpen]);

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

  const consumeReset = async () => {
    if (resetCount <= 0 || resetting || !usageVerified) return;
    setConfirmingReset(false);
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

  const handleUsageClick = () => {
    const opening = !usageOpen;
    setUsageOpen(opening);
    if (opening) void query();
    else setConfirmingReset(false);
  };

  return (
    <div ref={rootRef} style={{ display: "flex", alignItems: "center", flexShrink: 0, position: "relative" }}>
      <ToolbarTextButton
        disabled={false}
        title={usageTitle}
        onClick={handleUsageClick}
        expanded={usageOpen}
      >
        {t("providerUsage.usageRemaining")}
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ marginLeft: 5, transform: usageOpen ? "rotate(180deg)" : undefined, transition: "transform 0.12s" }}>
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </ToolbarTextButton>
      {usageOpen && (
        <div
          role="dialog"
          aria-label={t("providerUsage.usageRemaining")}
          style={{
            position: "absolute",
            right: 0,
            bottom: "calc(100% + 6px)",
            zIndex: 120,
            boxSizing: "border-box",
            width: 292,
            maxWidth: "calc(100vw - 16px)",
            padding: 10,
            border: "1px solid var(--border)",
            borderRadius: 10,
            background: "var(--bg)",
            boxShadow: "0 -6px 20px rgba(0,0,0,0.14)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 8 }}>
            <strong style={{ color: "var(--text)", fontSize: 12 }}>{t("providerUsage.usageRemaining")}</strong>
            <button
              type="button"
              disabled={querying}
              title={t(querying ? "providerUsage.refreshing" : "providerUsage.refresh")}
              aria-label={t(querying ? "providerUsage.refreshing" : "providerUsage.refresh")}
              onClick={() => void query()}
              style={{ padding: 0, border: "none", background: "none", color: "var(--text-muted)", cursor: querying ? "default" : "pointer", fontSize: 11 }}
            >
              {querying ? t("providerUsage.refreshing") : t("i18n.refresh")}
            </button>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", columnGap: 16, rowGap: 8, alignItems: "baseline", fontSize: 12 }}>
            <UsageDetail label={t("providerUsage.weeklyRemaining")} value={formatRemaining(windows.weekly)} />
            <UsageDetail label={t("providerUsage.weeklyReset")} value={formatResetTime(windows.weekly?.resetsAt)} />
            <UsageDetail label={t("providerUsage.fiveHourRemaining")} value={formatRemaining(windows.fiveHour)} />
            <UsageDetail label={t("providerUsage.fiveHourReset")} value={formatResetTime(windows.fiveHour?.resetsAt)} />
          </div>
          <div style={{ height: 1, margin: "10px 0", background: "var(--border)" }} />
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ color: "var(--text-muted)", fontSize: 11 }}>{t("providerUsage.resetCredits")}</div>
              <div style={{ marginTop: 2, color: "var(--text)", fontFamily: "var(--font-mono)", fontSize: 12 }}>{resetCount}</div>
            </div>
            <button
              type="button"
              disabled={resetCount <= 0 || resetting || !usageVerified}
              title={resetError ?? t(resetCount > 0 ? "providerUsage.resetAvailable" : "providerUsage.resetUnavailable", { count: resetCount })}
              onClick={() => {
                setResetError(null);
                setConfirmingReset(true);
              }}
              style={{
                height: 30,
                padding: "0 10px",
                border: "1px solid var(--border)",
                borderRadius: 7,
                background: resetDone ? "color-mix(in srgb, var(--accent) 12%, transparent)" : "var(--bg-panel)",
                color: resetError ? "#ef4444" : resetDone ? "var(--accent)" : "var(--text)",
                cursor: resetCount <= 0 || resetting || !usageVerified ? "not-allowed" : "pointer",
                opacity: resetCount <= 0 || resetting || !usageVerified ? 0.55 : 1,
                fontSize: 11,
                fontWeight: 600,
                whiteSpace: "nowrap",
              }}
            >
              {resetting ? t("providerUsage.resetting") : resetDone ? t("providerUsage.resetDone") : t("providerUsage.resetLimits")}
            </button>
          </div>
          {resetError && <div role="alert" style={{ marginTop: 8, color: "#ef4444", fontSize: 11, lineHeight: 1.4 }}>{resetError}</div>}
          {snapshot && <div style={{ marginTop: 9, color: "var(--text-dim)", fontSize: 10, textAlign: "right" }}>{t("providerUsage.updated", { time: formatUpdated(snapshot.report.capturedAt) })}</div>}
          {confirmingReset && (
            <div
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="usage-reset-confirm-title"
              aria-describedby="usage-reset-confirm-description"
              style={{
                position: "absolute",
                inset: 0,
                zIndex: 2,
                display: "flex",
                flexDirection: "column",
                justifyContent: "center",
                padding: 16,
                borderRadius: 10,
                background: "var(--bg)",
              }}
            >
              <strong id="usage-reset-confirm-title" style={{ color: "var(--text)", fontSize: 13 }}>{t("providerUsage.resetDialogTitle")}</strong>
              <p id="usage-reset-confirm-description" style={{ margin: "8px 0 14px", color: "var(--text-muted)", fontSize: 11, lineHeight: 1.5 }}>{t("providerUsage.resetDialogBody")}</p>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                <button
                  type="button"
                  autoFocus
                  onClick={() => setConfirmingReset(false)}
                  style={{ height: 30, padding: "0 11px", border: "1px solid var(--border)", borderRadius: 7, background: "var(--bg-panel)", color: "var(--text)", cursor: "pointer", fontSize: 11 }}
                >
                  {t("i18n.cancel")}
                </button>
                <button
                  type="button"
                  onClick={() => void consumeReset()}
                  style={{ height: 30, padding: "0 11px", border: "none", borderRadius: 7, background: "#dc2626", color: "#fff", cursor: "pointer", fontSize: 11, fontWeight: 600 }}
                >
                  {t("providerUsage.resetConfirm")}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ToolbarTextButton({
  children,
  disabled,
  onClick,
  title,
  tone = "default",
  expanded,
}: {
  children: ReactNode;
  disabled: boolean;
  onClick: () => void;
  title: string;
  tone?: "default" | "error" | "success";
  expanded?: boolean;
}) {
  const color = tone === "error" ? "#ef4444" : tone === "success" ? "var(--accent)" : "var(--text-muted)";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={title}
      aria-expanded={expanded}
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

function UsageDetail({ label, value }: { label: string; value: string }) {
  return (
    <>
      <span style={{ color: "var(--text-muted)", whiteSpace: "nowrap" }}>{label}</span>
      <span style={{ color: "var(--text)", fontFamily: "var(--font-mono)", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap", textAlign: "right" }}>{value}</span>
    </>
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

export function formatResetTime(seconds: number | undefined): string {
  if (seconds === undefined) return "—";
  return new Date(seconds * 1_000).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatUpdated(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}
