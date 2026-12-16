"use client";

import { useCallback, useEffect, type RefObject } from "react";
import { BranchNavigator, hasSessionBranches } from "@/components/BranchNavigator";
import { useActiveSessionStore } from "@/lib/client";

export interface ShellBranchNavigatorProps {
  showChat: boolean;
  open: boolean;
  containerRef: RefObject<HTMLDivElement | null>;
  onToggle: () => void;
  onCloseIfEmpty: () => void;
}

/**
 * Isolated Zustand leaf wrapper for the top-bar `BranchNavigator`.
 * Subscribes directly to `branchTree` and `branchActiveLeafId` so tree updates
 * do not re-render the entire `AppShell`, and gates visibility on `showChat`.
 */
export function ShellBranchNavigator({
  showChat,
  open,
  containerRef,
  onToggle,
  onCloseIfEmpty,
}: ShellBranchNavigatorProps) {
  const branchTree = useActiveSessionStore((s) => s.branchTree);
  const branchActiveLeafId = useActiveSessionStore((s) => s.branchActiveLeafId);
  const sessionHasBranches = showChat && hasSessionBranches(branchTree);

  useEffect(() => {
    if (!sessionHasBranches) onCloseIfEmpty();
  }, [onCloseIfEmpty, sessionHasBranches]);

  const handleBranchLeafChange = useCallback((leafId: string | null) => {
    useActiveSessionStore.getState().invokeBranchLeafChange(leafId);
  }, []);

  if (!sessionHasBranches) return null;

  return (
    <BranchNavigator
      tree={branchTree}
      activeLeafId={branchActiveLeafId}
      onLeafChange={handleBranchLeafChange}
      inline
      compact
      containerRef={containerRef}
      open={open}
      onToggle={onToggle}
      hasSession={showChat}
    />
  );
}
