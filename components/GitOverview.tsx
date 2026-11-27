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
  const orderedWorktrees = [...worktrees.filter(({ path }) => path === currentWorktreePath), ...worktrees.filter(({ path }) => path !== currentWorktreePath)];
  const worktreeName = (worktree: Props["worktrees"][number]) => {
    if (worktree.isMain) return t("sidebar.mainWorktree");
    const basename = worktree.path.split(/[\\/]/).filter(Boolean).at(-1);
    return basename?.replace(/-(?:[a-f0-9]{40}|[a-f0-9]{64})$/i, "") || t("sidebar.linkedWorktree");
  };
  const currentBadge = <span className="git-overview-current">{t("sidebar.current")}</span>;

  return (
    <div role="region" aria-label={t("sidebar.gitOverview")} className="git-overview">
      <section>
        <h3>{t("sidebar.localBranches")} · {branches.length}</h3>
        <ul>
          {orderedBranches.map((branch) => (
            <li key={branch} title={branch} className="git-overview-row" data-current={branch === currentBranch}>
              <span className="git-overview-branch">{branch}</span>
              {branch === currentBranch && currentBadge}
            </li>
          ))}
        </ul>
        {!currentBranch && <div className="git-overview-row">{t("sidebar.detachedHead")}</div>}
      </section>
      <section>
        <h3>{t("sidebar.worktreeOverview")} · {worktrees.length}</h3>
        {worktrees.length === 1 && (
          <div className="git-overview-row" title={worktrees[0].path}>
            <span className="git-overview-name">{worktreeName(worktrees[0])}</span>
          </div>
        )}
        {worktrees.length > 1 && (
          <ul>
            {orderedWorktrees.map((worktree) => {
              const current = worktree.path === currentWorktreePath;
              return (
                <li key={worktree.path} title={worktree.path} className="git-overview-row" data-current={current}>
                  <div className="git-overview-label">
                    <span className="git-overview-branch">{worktree.branch ?? t("sidebar.detachedHead")}</span>
                    <span className="git-overview-name">{worktreeName(worktree)}</span>
                  </div>
                  {current && currentBadge}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
