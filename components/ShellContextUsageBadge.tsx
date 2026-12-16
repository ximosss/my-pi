"use client";

import { useActiveSessionStore, type ContextUsageSnapshot } from "@/lib/client";

function formatCompactTokens(n: number): string {
  return n >= 1_000_000
    ? `${(n / 1_000_000).toFixed(1)}M`
    : n >= 1000
      ? `${(n / 1000).toFixed(0)}k`
      : String(n);
}

/**
 * Isolated Zustand leaf badge for context usage percentage.
 * Subscribes directly to `contextUsage` so streaming token updates never
 * trigger full `AppShell` re-renders.
 */
export function ShellContextUsageBadge() {
  const contextUsage = useActiveSessionStore((s) => s.contextUsage);
  if (contextUsage?.percent == null) return null;
  return (
    <span className="chat-workbench-context">
      {contextUsage.percent > 0 && contextUsage.percent < 1
        ? "<1%"
        : `${contextUsage.percent.toFixed(0)}%`}
    </span>
  );
}

/**
 * Isolated Zustand leaf row for the Session Stats popover's Context metric.
 * Mounts only while the popover is open so live `contextUsage` updates stay
 * reactive without re-rendering `AppShell`.
 */
export function ShellContextUsageStatsRow({
  label,
  fallback,
}: {
  label: string;
  fallback?: ContextUsageSnapshot | null;
}) {
  const liveContextUsage = useActiveSessionStore((s) => s.contextUsage);
  const ctx = liveContextUsage ?? fallback;
  if (!ctx?.contextWindow) return null;
  const value = `${ctx.percent !== null ? `${ctx.percent.toFixed(1)}%` : "?"} / ${formatCompactTokens(ctx.contextWindow)}`;
  return (
    <div style={{ display: "contents" }}>
      <div style={{ color: "var(--text-dim)", whiteSpace: "nowrap" }}>{label}</div>
      <div
        style={{
          color: "var(--text-muted)",
          minWidth: 0,
          overflowWrap: "normal",
          textAlign: "right",
          whiteSpace: "nowrap",
        }}
      >
        {value}
      </div>
    </div>
  );
}
