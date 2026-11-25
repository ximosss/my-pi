"use client";

import { useI18n } from "@/hooks/useI18n";

interface Props {
  branches: readonly string[];
  currentBranch: string | null;
  currentWorktreePath: string | null;
  worktrees: readonly { path: string; branch: string | null; isMain: boolean }[];
}

/** Read-only repository state. Git mutations are left to the agent. */
export function GitOverview({ branches, currentBranch, currentWorktreePath, worktrees }: Props) {
  const { t } = useI18n();
  const orderedBranches = [...branches.filter((branch) => branch === currentBranch), ...branches.filter((branch) => branch !== currentBranch)];
  const worktreeName = (worktree: Props["worktrees"][number]) => worktree.isMain
    ? t("sidebar.mainWorktree")
    : worktree.path.split(/[\\/]/).filter(Boolean).at(-1) ?? t("sidebar.linkedWorktree");
  return (
    <div role="region" aria-label={t("sidebar.gitOverview")} style={{ maxHeight: "min(60vh, 420px)", overflowY: "auto", padding: "6px 0" }}>
      <h3 style={{ padding: "4px 10px", margin: 0, color: "var(--text-dim)", fontSize: 10, fontWeight: 500 }}>
        {t("sidebar.localBranches")} · {branches.length}
      </h3>
      <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
        {orderedBranches.map((branch) => (
          <li key={branch} title={branch} style={{ display: "flex", alignItems: "center", gap: 7, padding: "6px 10px", fontSize: 11 }}>
            <span aria-hidden="true" style={{ width: 8, flexShrink: 0, color: "var(--accent)" }}>{branch === currentBranch ? "●" : ""}</span>
            <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontFamily: "var(--font-mono)", color: branch === currentBranch ? "var(--text)" : "var(--text-muted)" }}>{branch}</span>
            {branch === currentBranch && <span style={{ flexShrink: 0, color: "var(--text-dim)", fontSize: 10 }}>{t("sidebar.current")}</span>}
          </li>
        ))}
      </ul>
      {!currentBranch && <div style={{ padding: "6px 10px", color: "var(--text-muted)", fontSize: 11 }}>{t("sidebar.detachedHead")}</div>}
      <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 10px 4px", marginTop: 6, borderTop: "1px solid var(--border)" }}>
        <h3 style={{ margin: 0, flexShrink: 0, color: "var(--text-dim)", fontSize: 10, fontWeight: 500 }}>
          {t("sidebar.worktreeOverview")} · {worktrees.length}
        </h3>
        {worktrees.length === 1 && (
          <span title={worktrees[0].path} style={{ marginLeft: "auto", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "var(--text-muted)", fontSize: 11 }}>
            {worktreeName(worktrees[0])}
          </span>
        )}
      </div>
      {worktrees.length > 1 && (
        <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
          {worktrees.map((worktree) => (
            <li key={worktree.path} title={worktree.path} style={{ padding: "6px 10px", fontSize: 11 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6, color: "var(--text-muted)" }}>
                <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{worktreeName(worktree)}</span>
                {worktree.path === currentWorktreePath && <span style={{ flexShrink: 0, color: "var(--text-dim)", fontSize: 10 }}>{t("sidebar.current")}</span>}
              </div>
              <div title={worktree.branch ?? undefined} style={{ marginTop: 3, color: "var(--text-dim)", fontFamily: "var(--font-mono)", overflowWrap: "anywhere" }}>{worktree.branch ?? t("sidebar.detachedHead")}</div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
