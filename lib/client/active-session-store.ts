import { create } from "zustand";
import type { SessionStatsInfo } from "../pi-types";
import type { ToolEntry } from "../tool-types";
import type { SessionTreeNode } from "../types";

export interface ContextUsageSnapshot {
  percent: number | null;
  contextWindow: number;
  tokens: number | null;
}

export interface ActiveSessionStoreState {
  branchTree: SessionTreeNode[];
  branchActiveLeafId: string | null;
  branchLeafHandler: ((leafId: string | null) => void) | null;
  systemPrompt: string | null;
  systemTools: ToolEntry[] | null;
  systemInfoLoading: boolean;
  systemInfoLoadId: number;
  systemInfoLoader: (() => Promise<void>) | null;
  systemToolsUpdater: ((toolNames: string[] | null) => Promise<void>) | null;
  sessionStats: SessionStatsInfo | null;
  contextUsage: ContextUsageSnapshot | null;

  setBranchData: (
    tree: SessionTreeNode[],
    activeLeafId: string | null,
    handler: ((leafId: string | null) => void) | null,
  ) => void;
  invokeBranchLeafChange: (leafId: string | null) => void;
  setSystemPrompt: (prompt: string | null) => void;
  setSystemTools: (tools: ToolEntry[] | null) => void;
  setSystemInfoLoader: (loader: (() => Promise<void>) | null) => void;
  setSystemToolsUpdater: (updater: ((toolNames: string[] | null) => Promise<void>) | null) => void;
  requestSystemInfoLoad: () => Promise<void>;
  updateTopPanelTools: (toolNames: string[] | null) => Promise<void>;
  setSessionStats: (stats: SessionStatsInfo | null) => void;
  updateSessionStatsName: (sessionId: string, title: string) => void;
  setContextUsage: (usage: ContextUsageSnapshot | null) => void;
  /** Clear branch & system inspector state on navigation/switch while preserving stats until replaced. */
  resetNavigationPanels: () => void;
  /** Full reset when starting a brand new session or unmounting the active chat. */
  resetAll: () => void;
}

const INITIAL_DATA = {
  branchTree: [] as SessionTreeNode[],
  branchActiveLeafId: null as string | null,
  branchLeafHandler: null as ((leafId: string | null) => void) | null,
  systemPrompt: null as string | null,
  systemTools: null as ToolEntry[] | null,
  systemInfoLoading: false,
  systemInfoLoadId: 0,
  systemInfoLoader: null as (() => Promise<void>) | null,
  systemToolsUpdater: null as ((toolNames: string[] | null) => Promise<void>) | null,
  sessionStats: null as SessionStatsInfo | null,
  contextUsage: null as ContextUsageSnapshot | null,
};

/**
 * External Zustand store bridging the active primary ChatWindow/useAgentSession
 * and AppShell's top-bar inspector panels (Branches, System Prompt, Tools,
 * Session Stats, Context Usage).
 *
 * Replaces 7 inverted prop-lifting callbacks (`onBranchDataChange`,
 * `onSystemPromptChange`, `onSystemToolsChange`, `onSystemInfoLoaderChange`,
 * `onSystemToolsUpdaterChange`, `onSessionStatsChange`, `onContextUsageChange`)
 * with fine-grained selector subscriptions.
 */
export const useActiveSessionStore = create<ActiveSessionStoreState>((set, get) => ({
  ...INITIAL_DATA,

  setBranchData(tree, activeLeafId, handler) {
    set({
      branchTree: tree,
      branchActiveLeafId: activeLeafId,
      branchLeafHandler: handler,
    });
  },

  invokeBranchLeafChange(leafId) {
    get().branchLeafHandler?.(leafId);
  },

  setSystemPrompt(prompt) {
    set({ systemPrompt: prompt, systemInfoLoading: false });
  },

  setSystemTools(tools) {
    set({ systemTools: tools });
  },

  setSystemInfoLoader(loader) {
    set((state) => ({
      systemInfoLoadId: state.systemInfoLoadId + 1,
      systemInfoLoader: loader,
      systemInfoLoading: false,
    }));
  },

  setSystemToolsUpdater(updater) {
    set({ systemToolsUpdater: updater });
  },

  async requestSystemInfoLoad() {
    const state = get();
    if (state.systemInfoLoading || !state.systemInfoLoader) return;
    const loadId = state.systemInfoLoadId + 1;
    const loader = state.systemInfoLoader;
    set({ systemInfoLoadId: loadId, systemInfoLoading: true });
    try {
      await loader();
    } catch (error) {
      console.error("Failed to load system information:", error);
    } finally {
      if (get().systemInfoLoadId === loadId) {
        set({ systemInfoLoading: false });
      }
    }
  },

  async updateTopPanelTools(toolNames) {
    await get().systemToolsUpdater?.(toolNames);
  },

  setSessionStats(stats) {
    set({ sessionStats: stats });
  },

  updateSessionStatsName(sessionId, title) {
    set((state) =>
      state.sessionStats?.sessionId === sessionId
        ? { sessionStats: { ...state.sessionStats, sessionName: title } }
        : state,
    );
  },

  setContextUsage(usage) {
    set({ contextUsage: usage });
  },

  resetNavigationPanels() {
    set((state) => ({
      branchTree: [],
      branchActiveLeafId: null,
      branchLeafHandler: null,
      systemPrompt: null,
      systemTools: null,
      systemInfoLoading: false,
      systemInfoLoadId: state.systemInfoLoadId + 1,
    }));
  },

  resetAll() {
    set((state) => ({
      ...INITIAL_DATA,
      systemInfoLoadId: state.systemInfoLoadId + 1,
    }));
  },
}));
