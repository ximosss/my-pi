"use client";

import { useState, useCallback, useRef, useEffect, useLayoutEffect, useMemo } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useGlobalKeyboardShortcuts } from "@/hooks/useKeyboardShortcuts";
import { SessionSidebar } from "./SessionSidebar";
import { ChatWindow } from "./ChatWindow";
import type { ChatScrollPosition } from "@/lib/chat-scroll-position";
import { FileViewer } from "./FileViewer";
import { TabBar, type Tab } from "./TabBar";
import { openFileTab, saveFileViewerState } from "./file-tab-state";
import { SettingsPanel } from "./SettingsPanel";
import { ProjectTrustDialog } from "./ProjectTrustDialog";
import { BranchNavigator, hasSessionBranches } from "./BranchNavigator";
import { SystemPromptPanel } from "./SystemPromptPanel";
import { ToolDefinitionsPanel } from "./ToolDefinitionsPanel";
import { AgentSessionPanel, type SubagentPanelAction } from "./AgentSessionPanel";
import { SubagentActionDialog, type SubagentDialogAction } from "./SubagentActionDialog";
import { SubagentLaunchDialog } from "./SubagentLaunchDialog";
import { SubagentSessionBar } from "./SubagentSessionBar";
import { TerminalPanel } from "./TerminalPanel";
import {
  newTerminalTab,
  resolveTerminalToggle,
  restoreTerminalTabs,
  TERMINAL_TABS_KEY,
  type TerminalTab,
} from "./terminal-tab-state";
import { useTheme } from "@/hooks/useTheme";
import { useI18n } from "@/hooks/useI18n";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useViewportHeight } from "@/hooks/useViewportHeight";
import { useResizablePanel } from "@/hooks/useResizablePanel";
import { useAudio } from "@/hooks/useAudio";
import { copyText } from "@/lib/clipboard";
import { sendAgentCommand } from "@/lib/agent-client";
import { getFileName } from "@/lib/file-paths";
import {
  buildAtMentionText,
  buildFileAtMentionsText,
  buildFileLineMentionText,
} from "@/lib/file-fuzzy";
import {
  claimExtensionAttentionNotification,
  shouldShowBrowserNotification,
  showBrowserNotification,
} from "@/lib/browser-notifications";
import { setupPushSubscription } from "@/lib/push-client";
import { getInitialNavigation } from "@/lib/initial-navigation";
import { rekeyDraft } from "@/lib/draft-store";
import {
  clearLastOpen,
  getLastOpenSession,
  setLastOpenSession,
  workspaceKeyOf,
} from "@/lib/workspace-memory";
import {
  getDefaultRightPanelWidth,
  getRightPanelMaxWidth,
  getSidebarMaxWidth,
  RIGHT_PANEL_FALLBACK_WIDTH,
  RIGHT_PANEL_MAX_WIDTH,
  RIGHT_PANEL_MIN_WIDTH,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
} from "@/lib/panel-layout";
import type { BlockingExtensionUiRequest, SessionInfo, SessionTreeNode } from "@/lib/types";
import type { ProjectTrustStatus } from "@/lib/api-types";
import type { ChatInputHandle } from "./ChatInput";
import type { SessionStatsInfo } from "@/lib/pi-types";
import type { FileViewerState } from "@/lib/file-viewer-state";
import type { ToolEntry } from "@/lib/tool-types";
import { getSessionFamily } from "@/lib/session-family";
import { getLastSettingsSection, type SettingsSection } from "@/lib/settings-navigation";

import { SessionSearch } from "./SessionSearch";
import { UiIcon } from "./UiIcon";
import { APP_NAME } from "@/lib/app-brand";

type SessionCopyField = "file" | "id" | "projectDir" | "gitBranch" | "gitWorktree";
type AutoNameStatus =
  { kind: "idle" } | { kind: "naming" } | { kind: "success" } | { kind: "error"; message: string };

const TOP_BAR_ICON_BUTTON_SIZE = 36;
const AGENT_PANEL_WIDTH = 420;

function parkedNewSessionDraftKey(cwd: string): string {
  return `parked-new:${cwd}`;
}

export function AppShell() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [initialNavigation] = useState(() => getInitialNavigation(searchParams));
  // Keep the system-theme subscription mounted for the lifetime of the app.
  useTheme();
  const { locale, t: translate } = useI18n();
  const isMobile = useIsMobile();
  useViewportHeight();

  // Once the user has granted notification permission, register a Web Push
  // subscription so the server can notify backgrounded PWAs (notably iOS,
  // which suspends page JS and never receives the SSE completion event).
  useEffect(() => {
    if (typeof window === "undefined" || !("Notification" in window)) return;
    if (Notification.permission !== "granted") return;
    void setupPushSubscription(locale);
  }, [locale]);
  // Audio ownership lives here (not in ChatWindow) so the completion tone can
  // also fire for tasks finishing in a non-active workspace whose ChatWindow
  // is not mounted. ChatWindow receives the audio callbacks as props.
  const { soundEnabled, onSoundToggle, playDoneSound, unlockAudio, soundEnabledRef } = useAudio();
  const [quoteSelectionEnabled, setQuoteSelectionEnabled] = useState(false);
  useEffect(() => {
    try {
      setQuoteSelectionEnabled(localStorage.getItem("pi-quote-selection-enabled") === "true");
    } catch {
      // Browser storage is best-effort.
    }
  }, []);
  const handleQuoteSelectionChange = useCallback((enabled: boolean) => {
    setQuoteSelectionEnabled(enabled);
    try {
      localStorage.setItem("pi-quote-selection-enabled", String(enabled));
    } catch {
      // Keep the current page usable when storage is unavailable.
    }
  }, []);
  const notifiedAttentionRequestIdsRef = useRef(new Set<string>());
  const handleBackgroundTaskDone = useCallback(() => {
    if (soundEnabledRef.current) playDoneSound();
  }, [playDoneSound, soundEnabledRef]);
  const [selectedSession, setSelectedSession] = useState<SessionInfo | null>(null);
  const [subagentLaunch, setSubagentLaunch] = useState<{
    parent: SessionInfo;
    args: string;
  } | null>(null);
  const [subagentActionDialog, setSubagentActionDialog] = useState<{
    action: SubagentDialogAction;
    session: SessionInfo;
    parentSessionId: string;
  } | null>(null);
  const [subagentActionError, setSubagentActionError] = useState<string | null>(null);
  const [subagentActionSuccess, setSubagentActionSuccess] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [projectPickerOpen, setProjectPickerOpen] = useState(false);
  const closeSearch = useCallback(() => setSearchOpen(false), []);
  const [sessionCatalog, setSessionCatalog] = useState<SessionInfo[]>([]);
  const handleSessionsChange = useCallback((sessions: SessionInfo[]) => {
    setSessionCatalog(sessions);
  }, []);
  const sessionsWithSelection = useMemo(() => {
    if (!selectedSession) return sessionCatalog;
    const catalogSelection = sessionCatalog.find((session) => session.id === selectedSession.id);
    return [
      ...sessionCatalog.filter((session) => session.id !== selectedSession.id),
      catalogSelection ? { ...selectedSession, ...catalogSelection } : selectedSession,
    ];
  }, [selectedSession, sessionCatalog]);
  const activeSessionFamily = useMemo(
    () => getSessionFamily(sessionsWithSelection, selectedSession?.id),
    [selectedSession?.id, sessionsWithSelection],
  );
  const hasAgentControlCenter = Boolean(
    activeSessionFamily && selectedSession && selectedSession.relation?.kind !== "side",
  );
  const [runningSessionIds, setRunningSessionIds] = useState<Set<string>>(() => new Set());
  const handleRunningSessionIdsChange = useCallback((ids: Set<string>) => {
    setRunningSessionIds((previous) => {
      if (previous.size === ids.size && [...ids].every((id) => previous.has(id))) return previous;
      return ids;
    });
  }, []);
  // The temporary id distinguishes consecutive fresh composers in one cwd.
  const [newSessionCwd, setNewSessionCwd] = useState<string | null>(null);
  const [newSessionProjectId, setNewSessionProjectId] = useState<string | null>(null);
  const [newSessionDraftId, setNewSessionDraftId] = useState("initial");
  const activeNewSessionDraftKeyRef = useRef<string | null>(null);
  const [initialCwdStatus, setInitialCwdStatus] = useState<
    "idle" | "validating" | "ready" | "error"
  >(() => (initialNavigation.requestedCwd ? "validating" : "idle"));
  const [initialCwdError, setInitialCwdError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [sessionKey, setSessionKey] = useState(0);
  const sessionScrollPositionsRef = useRef(new Map<string, ChatScrollPosition>());
  const handleSessionScrollPositionChange = useCallback(
    (sessionId: string, position: ChatScrollPosition) => {
      sessionScrollPositionsRef.current.set(sessionId, position);
    },
    [],
  );
  const [searchTarget, setSearchTarget] = useState<{
    sessionId: string;
    entryId: string;
    blockIndex?: number;
  } | null>(null);
  const handleSearchTargetHandled = useCallback(
    (target: { sessionId: string; entryId: string }) => {
      setSearchTarget((current) => (current === target ? null : current));
    },
    [],
  );
  const [explorerRefreshKey, setExplorerRefreshKey] = useState(0);
  const [settingsSection, setSettingsSection] = useState<SettingsSection | null>(null);
  const [modelsRefreshKey, setModelsRefreshKey] = useState(0);
  const [projectTrust, setProjectTrust] = useState<ProjectTrustStatus | null>(null);
  const [projectTrustDialogOpen, setProjectTrustDialogOpen] = useState(false);
  const [projectTrustBusy, setProjectTrustBusy] = useState(false);
  const [projectTrustError, setProjectTrustError] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(() => !initialNavigation.sidebarCollapsed);
  const [rightPanelOpen, setRightPanelOpen] = useState(false);
  const [mobileSidebarReady, setMobileSidebarReady] = useState(false);
  const sidebarWidthRef = useRef(SIDEBAR_DEFAULT_WIDTH);
  const rightPanelWidthRef = useRef(RIGHT_PANEL_FALLBACK_WIDTH);
  const getResponsiveRightPanelWidth = useCallback(
    () =>
      typeof window === "undefined"
        ? RIGHT_PANEL_FALLBACK_WIDTH
        : getDefaultRightPanelWidth(window.innerWidth),
    [],
  );
  const getResponsiveSidebarMaxWidth = useCallback(
    () =>
      typeof window === "undefined"
        ? SIDEBAR_MAX_WIDTH
        : getSidebarMaxWidth({
            viewportWidth: window.innerWidth,
            rightPanelOpen,
            rightPanelWidth: rightPanelWidthRef.current,
          }),
    [rightPanelOpen],
  );
  const getResponsiveRightPanelMaxWidth = useCallback(
    () =>
      typeof window === "undefined"
        ? RIGHT_PANEL_MAX_WIDTH
        : getRightPanelMaxWidth({
            viewportWidth: window.innerWidth,
            sidebarOpen,
            sidebarWidth: sidebarWidthRef.current,
          }),
    [sidebarOpen],
  );
  const sidebarResizer = useResizablePanel({
    ariaLabel: translate("layout.resizeSidebar"),
    cssVariable: "--sidebar-width",
    defaultWidth: SIDEBAR_DEFAULT_WIDTH,
    getMaxWidth: getResponsiveSidebarMaxWidth,
    growthDirection: "right",
    maxWidth: SIDEBAR_MAX_WIDTH,
    minWidth: SIDEBAR_MIN_WIDTH,
    storageKey: "pi-sidebar-width",
    widthRef: sidebarWidthRef,
  });
  const rightPanelResizer = useResizablePanel({
    ariaLabel: translate("layout.resizeFilePanel"),
    cssVariable: "--right-panel-width",
    defaultWidth: RIGHT_PANEL_FALLBACK_WIDTH,
    getDefaultWidth: getResponsiveRightPanelWidth,
    getMaxWidth: getResponsiveRightPanelMaxWidth,
    growthDirection: "left",
    maxWidth: RIGHT_PANEL_MAX_WIDTH,
    minWidth: RIGHT_PANEL_MIN_WIDTH,
    storageKey: "pi-right-panel-width",
    widthRef: rightPanelWidthRef,
  });
  const reclampSidebarWidth = sidebarResizer.reclampWidth;
  const reclampRightPanelWidth = rightPanelResizer.reclampWidth;
  // On mobile the sidebar is an overlay drawer; hide it by default so the chat
  // is visible on load. Runs once the breakpoint resolves after hydration.
  useEffect(() => {
    if (isMobile) setSidebarOpen(false);
  }, [isMobile]);
  useEffect(() => {
    setMobileSidebarReady(true);
  }, []);
  useEffect(() => {
    if (!rightPanelOpen) return;
    reclampSidebarWidth();
    reclampRightPanelWidth();
  }, [reclampRightPanelWidth, reclampSidebarWidth, rightPanelOpen]);
  const chatInputRef = useRef<ChatInputHandle | null>(null);
  const sideChatInputRef = useRef<ChatInputHandle | null>(null);
  const [pendingQuotePrompt, setPendingQuotePrompt] = useState<{
    sessionId: string;
    text: string;
  } | null>(null);
  const topBarRef = useRef<HTMLDivElement>(null);
  const sessionActionsRef = useRef<HTMLButtonElement>(null);
  const sessionActionsMenuRef = useRef<HTMLDivElement>(null);
  // Branch navigator state — populated by ChatWindow via onBranchDataChange
  const [branchTree, setBranchTree] = useState<SessionTreeNode[]>([]);
  const [branchActiveLeafId, setBranchActiveLeafId] = useState<string | null>(null);
  const branchLeafChangeFnRef = useRef<((leafId: string | null) => void) | null>(null);
  const sessionHasBranches = hasSessionBranches(branchTree);

  const handleBranchDataChange = useCallback(
    (
      tree: SessionTreeNode[],
      activeLeafId: string | null,
      onLeafChange: (leafId: string | null) => void,
    ) => {
      setBranchTree(tree);
      setBranchActiveLeafId(activeLeafId);
      branchLeafChangeFnRef.current = onLeafChange;
    },
    [],
  );

  const handleBranchLeafChange = useCallback((leafId: string | null) => {
    branchLeafChangeFnRef.current?.(leafId);
  }, []);

  const [systemPrompt, setSystemPrompt] = useState<string | null>(null);
  const [systemTools, setSystemTools] = useState<ToolEntry[] | null>(null);
  const [systemInfoLoading, setSystemInfoLoading] = useState(false);
  const systemInfoLoaderRef = useRef<(() => Promise<void>) | null>(null);
  const systemToolsUpdaterRef = useRef<((toolNames: string[] | null) => Promise<void>) | null>(
    null,
  );
  const systemInfoLoadIdRef = useRef(0);

  const handleSystemPromptChange = useCallback((prompt: string | null) => {
    setSystemPrompt(prompt);
    setSystemInfoLoading(false);
  }, []);

  const handleSystemToolsChange = useCallback((tools: ToolEntry[] | null) => {
    setSystemTools(tools);
  }, []);

  const handleSystemInfoLoaderChange = useCallback((loader: (() => Promise<void>) | null) => {
    systemInfoLoadIdRef.current += 1;
    systemInfoLoaderRef.current = loader;
    setSystemInfoLoading(false);
  }, []);

  const handleSystemToolsUpdaterChange = useCallback(
    (updater: ((toolNames: string[] | null) => Promise<void>) | null) => {
      systemToolsUpdaterRef.current = updater;
    },
    [],
  );

  const handleTopPanelToolsChange = useCallback(async (toolNames: string[] | null) => {
    await systemToolsUpdaterRef.current?.(toolNames);
  }, []);

  // Session stats (tokens + cost) — populated by ChatWindow, displayed in top bar
  const [sessionStats, setSessionStats] = useState<SessionStatsInfo | null>(null);
  const [autoNameStatus, setAutoNameStatus] = useState<AutoNameStatus>({ kind: "idle" });
  const autoNameTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeSessionIdRef = useRef<string | null>(selectedSession?.id ?? null);
  activeSessionIdRef.current = selectedSession?.id ?? null;
  const handleSessionStatsChange = useCallback((stats: SessionStatsInfo | null) => {
    setSessionStats(stats);
  }, []);
  const [copiedSessionField, setCopiedSessionField] = useState<SessionCopyField | null>(null);
  const sessionCopyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleCopySessionField = useCallback((field: SessionCopyField, value: string) => {
    void copyText(value).then(() => {
      if (sessionCopyTimerRef.current) clearTimeout(sessionCopyTimerRef.current);
      setCopiedSessionField(field);
      sessionCopyTimerRef.current = setTimeout(() => setCopiedSessionField(null), 1400);
    });
  }, []);

  useEffect(() => {
    return () => {
      if (sessionCopyTimerRef.current) clearTimeout(sessionCopyTimerRef.current);
      if (autoNameTimerRef.current) clearTimeout(autoNameTimerRef.current);
    };
  }, []);

  // Context usage — populated by ChatWindow, displayed in top bar
  const [contextUsage, setContextUsage] = useState<{
    percent: number | null;
    contextWindow: number;
    tokens: number | null;
  } | null>(null);
  const handleContextUsageChange = useCallback(
    (usage: { percent: number | null; contextWindow: number; tokens: number | null } | null) => {
      setContextUsage(usage);
    },
    [],
  );

  // Single active panel — only one dropdown open at a time
  const [activeTopPanel, setActiveTopPanel] = useState<
    "agents" | "branches" | "system" | "tools" | "session" | "actions" | null
  >(null);
  const [topPanelPos, setTopPanelPos] = useState<{
    top: number;
    left: number;
    width: number;
  } | null>(null);

  useEffect(() => {
    if (!sessionHasBranches) {
      setActiveTopPanel((panel) => (panel === "branches" ? null : panel));
    }
  }, [sessionHasBranches]);

  useEffect(() => {
    if (!hasAgentControlCenter) {
      setActiveTopPanel((panel) => (panel === "agents" ? null : panel));
    }
  }, [hasAgentControlCenter]);

  const toggleTopPanel = useCallback(
    (panel: NonNullable<typeof activeTopPanel>) => {
      if (isMobile) setSidebarOpen(false);
      setActiveTopPanel((cur) => (cur === panel ? null : panel));
    },
    [isMobile],
  );

  useEffect(() => {
    if (!activeTopPanel) return;
    const belongsToTopPanel = (event: Event) =>
      event
        .composedPath()
        .some(
          (target) =>
            target instanceof HTMLElement &&
            (target.hasAttribute("data-top-panel-trigger") ||
              target.hasAttribute("data-top-panel-popup")),
        );
    const handlePointerDown = (event: PointerEvent) => {
      if (!belongsToTopPanel(event)) setActiveTopPanel(null);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (["actions", "system", "tools"].includes(activeTopPanel))
        sessionActionsRef.current?.focus();
      setActiveTopPanel(null);
    };
    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [activeTopPanel]);

  const handleSystemInfoToggle = useCallback(
    (panel: "system" | "tools") => {
      const opening = activeTopPanel !== panel;
      toggleTopPanel(panel);
      if (!opening || systemInfoLoading) return;

      const load = systemInfoLoaderRef.current;
      if (!load) return;
      const loadId = ++systemInfoLoadIdRef.current;
      setSystemInfoLoading(true);
      void load()
        .catch((error) => {
          console.error("Failed to load system information:", error);
        })
        .finally(() => {
          if (systemInfoLoadIdRef.current === loadId) {
            setSystemInfoLoading(false);
          }
        });
    },
    [activeTopPanel, systemInfoLoading, toggleTopPanel],
  );

  const openSessionStatsPanel = useCallback(() => {
    if (isMobile) setSidebarOpen(false);
    setActiveTopPanel("session");
  }, [isMobile]);

  const handleSidebarToggle = useCallback(() => {
    if (isMobile) setActiveTopPanel(null);
    setSidebarOpen((open) => !open);
  }, [isMobile]);

  const handleRightPanelToggle = useCallback(() => {
    if (isMobile) {
      setSidebarOpen(false);
      setActiveTopPanel(null);
    }
    setRightPanelOpen((open) => !open);
  }, [isMobile]);

  useEffect(() => {
    setActiveTopPanel((panel) => (panel === "actions" ? null : panel));
  }, [selectedSession?.id, newSessionDraftId]);

  useLayoutEffect(() => {
    if (!activeTopPanel || !topBarRef.current) {
      setTopPanelPos(null);
      return;
    }
    const update = () => {
      const topBarRect = topBarRef.current!.getBoundingClientRect();
      if (activeTopPanel === "actions") {
        const width = Math.min(232, topBarRect.width - 12);
        setTopPanelPos({ top: topBarRect.bottom + 4, left: topBarRect.right - width - 6, width });
        return;
      }
      if (activeTopPanel === "agents") {
        setTopPanelPos({
          top: topBarRect.bottom,
          left: topBarRect.left,
          width: Math.min(AGENT_PANEL_WIDTH, topBarRect.width),
        });
        return;
      }
      setTopPanelPos({ top: topBarRect.bottom, left: topBarRect.left, width: topBarRect.width });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(topBarRef.current);
    return () => ro.disconnect();
  }, [activeTopPanel, isMobile]);

  const topPanelReady = topPanelPos !== null;
  useEffect(() => {
    if (activeTopPanel === "actions" && topPanelReady)
      sessionActionsMenuRef.current
        ?.querySelector<HTMLButtonElement>("button:not(:disabled)")
        ?.focus();
  }, [activeTopPanel, topPanelReady]);

  // Files unmount when inactive; workspace terminals stay mounted until closed.
  const [fileTabs, setFileTabs] = useState<Tab[]>([]);
  const [sideTabs, setSideTabs] = useState<Tab[]>([]);
  const dismissedSideSessionIdsRef = useRef(new Set<string>());
  const [activeFileTabId, setActiveFileTabId] = useState<string | null>(null);
  const [terminalTabs, setTerminalTabs] = useState<TerminalTab[]>([]);
  const [terminalsRestored, setTerminalsRestored] = useState(false);
  useEffect(() => {
    if (
      !selectedSession ||
      sideTabs.some(
        (tab) =>
          tab.session?.relation?.kind === "side" &&
          tab.session.relation.sourceSessionId === selectedSession.id,
      )
    )
      return;
    const side = sessionCatalog
      .filter(
        (candidate) =>
          candidate.relation?.kind === "side" &&
          candidate.relation.sourceSessionId === selectedSession.id,
      )
      .filter((candidate) => !dismissedSideSessionIdsRef.current.has(candidate.id))
      .sort((a, b) => b.modified.localeCompare(a.modified))[0];
    if (!side) return;
    const tab: Tab = {
      id: `side:${side.id}`,
      label: side.name?.replace(/^Side:\s*/, "") || translate("side.title"),
      filePath: "",
      kind: "side",
      session: side,
    };
    setSideTabs((tabs) => [...tabs, tab]);
    setActiveFileTabId(tab.id);
    setRightPanelOpen(true);
  }, [selectedSession, sessionCatalog, sideTabs, translate]);

  const visibleSideTabs = useMemo(
    () =>
      sideTabs.filter(
        (tab) =>
          tab.session?.relation?.kind === "side" &&
          tab.session.relation.sourceSessionId === selectedSession?.id,
      ),
    [selectedSession?.id, sideTabs],
  );

  const [activeCwd, setActiveCwd] = useState<string | null>(null);
  const activeWorkspaceCwd = selectedSession?.cwd ?? newSessionCwd ?? activeCwd;
  const activeWorkspaceRoot = selectedSession?.projectRoot ?? null;
  const visibleTerminalTabs = useMemo(
    () =>
      activeWorkspaceCwd
        ? terminalTabs.filter(
            (tab) =>
              tab.cwd === activeWorkspaceCwd ||
              (activeWorkspaceRoot !== null && tab.cwd === activeWorkspaceRoot),
          )
        : terminalTabs,
    [activeWorkspaceCwd, activeWorkspaceRoot, terminalTabs],
  );

  const panelTabs: Tab[] = useMemo(
    () => [
      ...fileTabs,
      ...visibleTerminalTabs.map((tab) => ({
        id: tab.id,
        label: getFileName(tab.cwd) || tab.cwd,
        filePath: tab.cwd,
        kind: "terminal" as const,
        closing: Boolean(tab.closing),
      })),
      ...visibleSideTabs,
    ],
    [fileTabs, visibleTerminalTabs, visibleSideTabs],
  );

  useEffect(() => {
    if (!activeFileTabId) return;
    if (panelTabs.some((tab) => tab.id === activeFileTabId)) return;
    const fallback = panelTabs.at(-1)?.id ?? null;
    setActiveFileTabId(fallback);
    if (!fallback) setRightPanelOpen(false);
  }, [activeFileTabId, panelTabs]);

  const sideSourceSessionIdRef = useRef(selectedSession?.id ?? null);
  useEffect(() => {
    const sourceSessionId = selectedSession?.id ?? null;
    if (sideSourceSessionIdRef.current === sourceSessionId) return;
    sideSourceSessionIdRef.current = sourceSessionId;
    const matchingSide = sideTabs.find(
      (tab) =>
        tab.session?.relation?.kind === "side" &&
        tab.session.relation.sourceSessionId === sourceSessionId,
    );
    if (matchingSide) {
      setActiveFileTabId(matchingSide.id);
      setRightPanelOpen(true);
      return;
    }
    if (sideTabs.some((tab) => tab.id === activeFileTabId)) {
      const fallback = visibleTerminalTabs.at(-1)?.id ?? fileTabs.at(-1)?.id ?? null;
      setActiveFileTabId(fallback);
      setRightPanelOpen(Boolean(fallback));
    }
  }, [activeFileTabId, fileTabs, selectedSession?.id, sideTabs, visibleTerminalTabs]);

  useEffect(() => {
    try {
      const saved = restoreTerminalTabs(window.sessionStorage.getItem(TERMINAL_TABS_KEY));
      setTerminalTabs(saved.tabs);
      if (saved.activeId) {
        setActiveFileTabId(saved.activeId);
        setRightPanelOpen(saved.open);
      }
    } catch {
      /* storage is optional */
    }
    setTerminalsRestored(true);
  }, []);

  useEffect(() => {
    if (!terminalsRestored) return;
    try {
      window.sessionStorage.setItem(
        TERMINAL_TABS_KEY,
        JSON.stringify({
          tabs: terminalTabs.map(({ id, cwd, sessionId }) => ({
            id,
            cwd,
            ...(sessionId ? { sessionId } : {}),
          })),
          activeId: activeFileTabId,
          open: rightPanelOpen,
        }),
      );
    } catch {
      /* storage is optional */
    }
  }, [terminalTabs, activeFileTabId, rightPanelOpen, terminalsRestored]);

  const handleFileViewerStateChange = useCallback(
    (tabId: string, viewerRevision: number, viewerState: FileViewerState) => {
      setFileTabs((prev) => saveFileViewerState(prev, tabId, viewerRevision, viewerState));
    },
    [],
  );

  // Same @mention format as the chat input's @ autocomplete, so the agent's
  // read tool resolves it the same way (it strips the @ prefix).
  const handleAtMention = useCallback(
    (relativePath: string, isDir: boolean) => {
      chatInputRef.current?.insertText(buildAtMentionText(relativePath, isDir));
      if (isMobile) {
        setRightPanelOpen(false);
        setSidebarOpen(false);
      }
    },
    [isMobile],
  );

  const handleAtMentions = useCallback(
    (relativePaths: string[]) => {
      const mentions = buildFileAtMentionsText(relativePaths);
      if (mentions) chatInputRef.current?.insertText(mentions);
      if (isMobile) {
        setRightPanelOpen(false);
        setSidebarOpen(false);
      }
    },
    [isMobile],
  );

  const handleFileLineMention = useCallback(
    (relativePath: string, startLine: number, endLine: number) => {
      chatInputRef.current?.insertText(buildFileLineMentionText(relativePath, startLine, endLine));
      if (isMobile) {
        setRightPanelOpen(false);
        setSidebarOpen(false);
      }
    },
    [isMobile],
  );

  const initialSessionId = initialNavigation.sessionId;
  const activeProjectKeyRef = useRef<string | null>(null);
  // True once the initial ?session= URL param has been resolved (or confirmed absent)
  const [initialSessionRestored, setInitialSessionRestored] = useState<boolean>(
    () => !initialSessionId,
  );
  // Suppresses sessionKey bump in handleCwdChange during the initial URL restore
  const suppressCwdBumpRef = useRef(false);
  // Guards the async workspace restore so a slow response from an earlier
  // switch cannot resurrect a session into a project the user already left.
  const workspaceRestoreTokenRef = useRef(0);

  const invalidateWorkspaceRestore = useCallback(() => {
    workspaceRestoreTokenRef.current += 1;
  }, []);

  // Persist every active-session transition, including new and forked sessions
  // that bypass the sidebar selection handler. Transient sessions do not yet
  // carry projectKey, so use the active project identity until hydration.
  useEffect(() => {
    if (!selectedSession) return;
    const projectKey =
      selectedSession.projectKey ?? activeProjectKeyRef.current ?? workspaceKeyOf(selectedSession);
    setLastOpenSession(projectKey, selectedSession.id);
  }, [selectedSession]);

  useEffect(() => {
    const requestedCwd = initialNavigation.requestedCwd;
    if (!requestedCwd) return;

    const controller = new AbortController();
    setInitialCwdStatus("validating");
    setInitialCwdError(null);

    void fetch("/api/cwd/validate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cwd: requestedCwd }),
      signal: controller.signal,
    })
      .then(async (response) => {
        const data = (await response.json().catch(() => ({}))) as { cwd?: string; error?: string };
        if (!response.ok || !data.cwd) {
          throw new Error(data.error ?? `HTTP ${response.status}`);
        }

        // The sidebar will notify us when it adopts this cwd. Avoid remounting
        // the just-created empty chat during that initial synchronization.
        suppressCwdBumpRef.current = true;
        const draftId = `initial:${requestedCwd}`;
        setNewSessionDraftId(draftId);
        activeNewSessionDraftKeyRef.current = `new:${draftId}:${data.cwd}`;
        setNewSessionCwd(data.cwd);
        setNewSessionProjectId(null);
        setInitialCwdStatus("ready");
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setInitialCwdError(error instanceof Error ? error.message : String(error));
        setInitialCwdStatus("error");
      });

    return () => controller.abort();
  }, [initialNavigation]);

  // Restore the workspace's last open session after switching to it. Called
  // from handleCwdChange once the outgoing context has been reset. The session
  // is looked up against the live list so a deleted or drifted session falls
  // back to the default welcome page instead of erroring.
  const restoreWorkspaceContext = useCallback(
    (projectKey: string, cwd: string) => {
      const token = ++workspaceRestoreTokenRef.current;
      const lastOpenSessionId = getLastOpenSession(projectKey);
      if (!lastOpenSessionId) return;
      void fetch("/api/sessions")
        .then((r) => (r.ok ? (r.json() as Promise<{ sessions: SessionInfo[] }>) : null))
        .then((d) => {
          if (token !== workspaceRestoreTokenRef.current) return; // stale switch
          const s = d?.sessions.find((x) => x.id === lastOpenSessionId);
          if (!s) {
            // The list loaded but the remembered session is gone — forget it.
            // When the list itself failed (d === null) keep the memory so a
            // later switch retries the restore.
            if (d) clearLastOpen(projectKey);
            return;
          }
          if (workspaceKeyOf(s) !== projectKey) {
            // Defensive: the remembered session drifted out of this workspace.
            clearLastOpen(projectKey);
            return;
          }
          // Keep the temporary composer's draft in its cwd, even when the
          // remembered session belongs to another worktree of this project.
          const activeDraftKey = activeNewSessionDraftKeyRef.current;
          if (activeDraftKey) {
            rekeyDraft(activeDraftKey, parkedNewSessionDraftKey(cwd));
          }
          activeNewSessionDraftKeyRef.current = null;
          // Selecting the session must remount the chat with the session
          // present: useAgentSession loads content in a mount-only effect, so
          // the null-session welcome mount from the switch would never load
          // the restored session's messages.
          setSelectedSession(s);
          setSessionKey((k) => k + 1);
          if (new URLSearchParams(window.location.search).get("session") !== s.id) {
            router.replace(`?session=${encodeURIComponent(s.id)}`, { scroll: false });
          }
        })
        .catch(() => {
          // Network hiccup: keep the remembered session for a later retry.
        });
    },
    [router],
  );

  const handleCwdChange = useCallback(
    (cwd: string | null, projectRoot?: string | null, projectKey?: string | null) => {
      invalidateWorkspaceRestore();
      const currentFreshCwd = newSessionCwd ?? activeCwd;
      setActiveCwd(cwd);
      // Skip if cwd is null (initial mount).
      if (!cwd) return;
      const newProject = projectKey ?? projectRoot ?? cwd;
      const currentProject =
        activeProjectKeyRef.current ?? (selectedSession ? workspaceKeyOf(selectedSession) : null);
      activeProjectKeyRef.current = newProject;

      // Keep the project identity in sync during the initial URL restore without
      // remounting the just-created or restored chat.
      if (suppressCwdBumpRef.current) {
        suppressCwdBumpRef.current = false;
        return;
      }
      // The server may hydrate a normalized key after a custom cwd is already
      // active. Updating identity for the exact same cwd is not a user switch.
      if (currentFreshCwd === cwd && currentProject !== newProject) return;
      // Existing sessions stay open when the worktree selector moves within the
      // same project. A fresh composer must remount when its effective cwd moves,
      // otherwise its already-created runtime would keep sending to the old cwd.
      if (currentProject === newProject && (selectedSession !== null || currentFreshCwd === cwd)) {
        return;
      }
      // Close any session that belongs to a different project — it no longer
      // matches the selected project directory.
      const previousDraftKey = activeNewSessionDraftKeyRef.current;
      if (previousDraftKey && currentFreshCwd) {
        rekeyDraft(previousDraftKey, parkedNewSessionDraftKey(currentFreshCwd));
      }
      const draftId =
        typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
      const draftKey = `new:${draftId}:${cwd}`;
      rekeyDraft(parkedNewSessionDraftKey(cwd), draftKey);
      setNewSessionDraftId(draftId);
      activeNewSessionDraftKeyRef.current = draftKey;
      setSelectedSession(null);
      setNewSessionCwd((prev) => {
        if (prev && prev !== cwd) return null;
        return prev;
      });
      setSessionKey((k) => k + 1);
      setBranchTree([]);
      setBranchActiveLeafId(null);
      setSystemPrompt(null);
      setSystemTools(null);
      setSystemInfoLoading(false);
      setActiveTopPanel(null);
      if (currentProject !== newProject) {
        // File tabs are keyed by absolute path, so tabs opened in the previous
        // project must not linger. Same-project worktree switches keep them.
        setNewSessionProjectId(null);
        setFileTabs([]);
        if (!activeFileTabId || activeFileTabId.startsWith("file:")) {
          setActiveFileTabId(null);
          setRightPanelOpen(false);
        }
        // Restore the workspace we switched to: its last open session, or keep
        // the default welcome page when none is remembered.
        restoreWorkspaceContext(newProject, cwd);
      }
      router.replace(typeof window !== "undefined" ? window.location.pathname : "/", {
        scroll: false,
      });
    },
    [
      activeCwd,
      activeFileTabId,
      invalidateWorkspaceRestore,
      newSessionCwd,
      router,
      selectedSession,
      restoreWorkspaceContext,
    ],
  );

  const handleSelectSession = useCallback(
    (session: SessionInfo, isRestore = false, entryId?: string, blockIndex?: number) => {
      setSearchTarget(entryId ? { sessionId: session.id, entryId, blockIndex } : null);
      invalidateWorkspaceRestore();
      const activeDraftKey = activeNewSessionDraftKeyRef.current;
      const activeDraftCwd = newSessionCwd ?? (selectedSession === null ? activeCwd : null);
      if (activeDraftKey && activeDraftCwd) {
        rekeyDraft(activeDraftKey, parkedNewSessionDraftKey(activeDraftCwd));
      }
      activeNewSessionDraftKeyRef.current = null;
      // Adopt an explicitly selected session before the sidebar reports its cwd.
      const projectKey = workspaceKeyOf(session);
      if (activeProjectKeyRef.current !== projectKey) {
        setFileTabs([]);
        if (!activeFileTabId || activeFileTabId.startsWith("file:")) {
          setActiveFileTabId(null);
          setRightPanelOpen(false);
        }
        setActiveTopPanel(null);
      }
      activeProjectKeyRef.current = projectKey;
      // Re-clicking the already-open session must not remount the chat and
      // re-run the full load/positioning cycle. Only skip when the effective
      // cwd context already matches — otherwise a pending cwd move still needs
      // the full re-select flow.
      if (!isRestore && selectedSession) {
        const sameProject = workspaceKeyOf(selectedSession) === workspaceKeyOf(session);
        if (selectedSession.id === session.id && sameProject) {
          if (isMobile) setSidebarOpen(false);
          return;
        }
      }
      setNewSessionCwd(null);
      setNewSessionProjectId(null);
      setSelectedSession(session);
      setSessionKey((k) => k + 1);
      setBranchTree([]);
      setBranchActiveLeafId(null);
      branchLeafChangeFnRef.current = null;
      setSystemPrompt(null);
      setSystemTools(null);
      setSystemInfoLoading(false);
      setInitialSessionRestored(true);
      // On mobile, collapse the overlay drawer so the chat is revealed after pick.
      if (isMobile && !isRestore) setSidebarOpen(false);
      if (isRestore) {
        // Suppress the redundant sessionKey bump that would come from the
        // onCwdChange effect firing after setSelectedCwd in the sidebar
        suppressCwdBumpRef.current = true;
      }
      // Skip router.replace when restoring from URL — the param is already correct
      // and calling replace in production Next.js triggers a Suspense remount loop
      if (!isRestore) {
        router.replace(`?session=${encodeURIComponent(session.id)}`, { scroll: false });
      }
    },
    [
      activeCwd,
      activeFileTabId,
      invalidateWorkspaceRestore,
      router,
      isMobile,
      newSessionCwd,
      selectedSession,
    ],
  );

  const handleNewSession = useCallback(
    (sessionId: string, cwd: string, projectId: string | null = null) => {
      invalidateWorkspaceRestore();
      const draftKey = `new:${sessionId}:${cwd}`;
      rekeyDraft(parkedNewSessionDraftKey(cwd), draftKey);
      activeNewSessionDraftKeyRef.current = draftKey;
      const previousProject =
        activeProjectKeyRef.current ?? (selectedSession ? workspaceKeyOf(selectedSession) : null);
      if (previousProject !== cwd) {
        setFileTabs([]);
        setActiveFileTabId(null);
        setRightPanelOpen(false);
      }
      activeProjectKeyRef.current = cwd;
      setActiveCwd(cwd);
      setNewSessionDraftId(sessionId);
      setSelectedSession(null);
      setNewSessionCwd(cwd);
      setNewSessionProjectId(projectId);
      setSessionKey((k) => k + 1);
      setBranchTree([]);
      setBranchActiveLeafId(null);
      setSystemPrompt(null);
      setSystemTools(null);
      setSystemInfoLoading(false);
      setSessionStats(null);
      setContextUsage(null);
      setActiveTopPanel(null);
      if (isMobile) setSidebarOpen(false);
      router.replace(typeof window !== "undefined" ? window.location.pathname : "/", {
        scroll: false,
      });
    },
    [invalidateWorkspaceRestore, router, isMobile, selectedSession],
  );

  // Client-built transient SessionInfo (new session / fork) lacks the
  // server-computed projectKey, which the same-project check in
  // handleCwdChange relies on. Hydrate it from the session list so switching
  // worktrees right after creating a session doesn't close the chat.
  const hydrateSelectedSession = useCallback((sessionId: string) => {
    void fetch("/api/sessions", { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<{ sessions: SessionInfo[] }>) : null))
      .then((d) => {
        const full = d?.sessions.find((s) => s.id === sessionId);
        if (!full) return;
        setSelectedSession((prev) =>
          prev?.id === sessionId ? { ...prev, ...full, transient: full.transient ?? false } : prev,
        );
      })
      .catch(() => {});
  }, []);

  const handleOpenSession = useCallback(
    async (sessionId: string) => {
      try {
        const response = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}`, {
          cache: "no-store",
        });
        const data = (await response.json()) as { info?: SessionInfo; error?: string };
        if (!response.ok || !data.info) throw new Error(data.error ?? `HTTP ${response.status}`);
        handleSelectSession(data.info);
      } catch (error) {
        console.error(
          "[pi-web] failed to open session:",
          error instanceof Error ? error.message : error,
        );
      }
    },
    [handleSelectSession],
  );

  const handleSubagentAction = useCallback(
    async (action: SubagentPanelAction, target: SessionInfo) => {
      const family = getSessionFamily(sessionsWithSelection, target.id);
      const parentSessionId =
        family?.root.id ??
        (target.relation?.kind === "subagent" ? target.relation.parentSessionId : "");
      setActiveTopPanel(null);
      setSubagentActionError(null);
      setSubagentActionSuccess(null);
      if (action === "open") {
        handleSelectSession(target);
        return;
      }
      if (action === "steer" || action === "resume") {
        setSubagentActionDialog({ action, session: target, parentSessionId });
        return;
      }
      try {
        if (action === "abort") {
          const response = await fetch(`/api/subagents/${encodeURIComponent(target.id)}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "abort", parentSessionId }),
          });
          const body = (await response.json()) as { error?: string };
          if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`);
        } else {
          const response = await fetch(`/api/subagents/${encodeURIComponent(target.id)}`, {
            cache: "no-store",
          });
          const body = (await response.json()) as { run?: { result?: string }; error?: string };
          if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`);
          if (!body.run?.result?.trim())
            throw new Error("This subagent has no result text to copy");
          await copyText(body.run.result);
          setSubagentActionSuccess("Subagent result copied");
        }
        setRefreshKey((key) => key + 1);
      } catch (error) {
        setSubagentActionError(error instanceof Error ? error.message : String(error));
      }
    },
    [handleSelectSession, sessionsWithSelection],
  );

  const handleSubagentActionById = useCallback(
    (action: SubagentPanelAction, sessionId: string) => {
      const target = sessionsWithSelection.find((session) => session.id === sessionId);
      if (target) {
        void handleSubagentAction(action, target);
        return;
      }
      void fetch(`/api/sessions/${encodeURIComponent(sessionId)}`, { cache: "no-store" })
        .then(async (response) => {
          const body = (await response.json()) as { info?: SessionInfo; error?: string };
          if (!response.ok || !body.info) throw new Error(body.error ?? `HTTP ${response.status}`);
          await handleSubagentAction(action, body.info);
        })
        .catch((error) =>
          setSubagentActionError(error instanceof Error ? error.message : String(error)),
        );
    },
    [handleSubagentAction, sessionsWithSelection],
  );

  const openSubagentLaunch = useCallback(
    (args = "") => {
      if (!activeSessionFamily || !selectedSession || selectedSession.relation?.kind === "side")
        return;
      if (selectedSession.relation?.kind === "subagent") return;
      setActiveTopPanel(null);
      setSubagentLaunch({ parent: activeSessionFamily.root, args });
    },
    [activeSessionFamily, selectedSession],
  );

  const handleSubagentStarted = useCallback(
    (run: { sessionId: string; runInBackground: boolean }) => {
      setRefreshKey((key) => key + 1);
      if (!run.runInBackground) void handleOpenSession(run.sessionId);
    },
    [handleOpenSession],
  );

  const handleManageAgentProfiles = useCallback(() => {
    setSubagentLaunch(null);
    setActiveTopPanel(null);
    setSettingsSection("agents");
  }, []);

  // Called by ChatWindow when a new session gets its real id from pi
  const handleSessionCreated = useCallback(
    (session: SessionInfo, sourceDraftKey: string) => {
      setRefreshKey((k) => k + 1);
      if (activeNewSessionDraftKeyRef.current !== sourceDraftKey) return;
      invalidateWorkspaceRestore();
      activeNewSessionDraftKeyRef.current = null;
      setNewSessionCwd(null);
      setNewSessionProjectId(null);
      setSelectedSession(session);
      hydrateSelectedSession(session.id);
      router.replace(`?session=${encodeURIComponent(session.id)}`, { scroll: false });
    },
    [invalidateWorkspaceRestore, router, hydrateSelectedSession],
  );

  const deliverSessionNotification = useCallback(
    ({
      targetSession,
      title,
      body,
      tag,
    }: {
      targetSession: SessionInfo | null;
      title: string;
      body: string;
      tag?: string;
    }) => {
      if (!("Notification" in window)) return;

      const fire = () => {
        const sessionUrl = targetSession
          ? `/?session=${encodeURIComponent(targetSession.id)}`
          : "/";
        void showBrowserNotification({
          title,
          body,
          sessionUrl,
          tag,
          onClick: () => {
            window.focus();
            if (targetSession) handleSelectSession(targetSession);
          },
        });
      };

      if (Notification.permission === "granted") {
        fire();
        void setupPushSubscription(locale);
      } else if (Notification.permission === "default") {
        void Notification.requestPermission().then((p) => {
          if (p === "granted") {
            fire();
            void setupPushSubscription(locale);
          }
        });
      }
    },
    [handleSelectSession, locale],
  );

  const handleAgentEnd = useCallback(() => {
    setRefreshKey((k) => k + 1);
    setExplorerRefreshKey((k) => k + 1);
    if (selectedSession) hydrateSelectedSession(selectedSession.id);

    if (selectedSession?.relation?.kind === "subagent") return;
    if (!shouldShowBrowserNotification()) return;
    const targetSession = selectedSession;
    deliverSessionNotification({
      targetSession,
      title: targetSession?.name ?? translate("i18n.sessionComplete"),
      body: translate("i18n.taskFinished"),
      tag: targetSession ? `pi-session-complete:${targetSession.id}` : "pi-session-complete",
    });
  }, [deliverSessionNotification, hydrateSelectedSession, selectedSession, translate]);

  const handleAttentionNeeded = useCallback(
    (request: BlockingExtensionUiRequest) => {
      if (selectedSession?.relation?.kind === "subagent") return;
      if (!shouldShowBrowserNotification()) return;
      if (!claimExtensionAttentionNotification(request, notifiedAttentionRequestIdsRef.current))
        return;

      deliverSessionNotification({
        targetSession: selectedSession,
        title: translate("i18n.attentionNeeded"),
        body: request.method === "custom" ? translate("i18n.extensionInputNeeded") : request.title,
        tag: `pi-extension-ui:${request.id}`,
      });
    },
    [deliverSessionNotification, selectedSession, translate],
  );

  const handleAutoName = useCallback(async () => {
    const sessionId = selectedSession?.id;
    if (!sessionId || autoNameStatus.kind === "naming") return;
    if (autoNameTimerRef.current) clearTimeout(autoNameTimerRef.current);
    setActiveTopPanel(null);
    setAutoNameStatus({ kind: "naming" });

    try {
      const response = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/auto-name`, {
        method: "POST",
      });
      const body = (await response.json().catch(() => ({}))) as { title?: string; error?: string };
      if (!response.ok || !body.title) {
        throw new Error(body.error || `HTTP ${response.status}`);
      }

      const title = body.title.trim();
      setRefreshKey((key) => key + 1);
      if (activeSessionIdRef.current !== sessionId) return;
      setSelectedSession((current) =>
        current?.id === sessionId ? { ...current, name: title } : current,
      );
      setSessionStats((current) =>
        current?.sessionId === sessionId ? { ...current, sessionName: title } : current,
      );
      setAutoNameStatus({ kind: "success" });
      autoNameTimerRef.current = setTimeout(() => setAutoNameStatus({ kind: "idle" }), 1800);
    } catch (error) {
      if (activeSessionIdRef.current !== sessionId) return;
      const message = error instanceof Error ? error.message : String(error);
      setAutoNameStatus({ kind: "error", message });
      autoNameTimerRef.current = setTimeout(() => setAutoNameStatus({ kind: "idle" }), 5000);
    }
  }, [autoNameStatus.kind, selectedSession?.id]);

  useEffect(() => {
    if (autoNameTimerRef.current) clearTimeout(autoNameTimerRef.current);
    setAutoNameStatus({ kind: "idle" });
  }, [selectedSession?.id]);

  const handleExplorerRefresh = useCallback(() => {
    setExplorerRefreshKey((k) => k + 1);
  }, []);

  const handleSessionForked = useCallback(
    (newSessionId: string) => {
      invalidateWorkspaceRestore();
      activeNewSessionDraftKeyRef.current = null;
      setRefreshKey((k) => k + 1);
      setSessionKey((k) => k + 1);
      setNewSessionCwd(null);
      setNewSessionProjectId(null);
      setSelectedSession((prev) => ({
        ...(prev ?? {
          path: "",
          cwd: "",
          created: "",
          modified: "",
          messageCount: 0,
          firstMessage: "",
        }),
        id: newSessionId,
        transient: false,
      }));
      hydrateSelectedSession(newSessionId);
      router.replace(`?session=${encodeURIComponent(newSessionId)}`, { scroll: false });
    },
    [invalidateWorkspaceRestore, router, hydrateSelectedSession],
  );

  const handleHandoffCreated = useCallback(() => {
    // Handoff successors start in the background. Keep the source chat open and
    // refresh the sidebar so its new sibling and running state appear there.
    setRefreshKey((key) => key + 1);
  }, []);

  const handleSideConversationRequested = useCallback(
    async (prompt: string, leafId: string | null) => {
      if (isMobile) throw new Error("Side conversations are currently available on desktop only");
      if (!selectedSession) throw new Error("No active session for a side conversation");
      const existing = sideTabs.find(
        (tab) =>
          tab.session?.relation?.kind === "side" &&
          tab.session.relation.sourceSessionId === selectedSession.id,
      );
      if (existing) {
        setActiveFileTabId(existing.id);
        setRightPanelOpen(true);
        throw new Error("A side conversation is already open");
      }
      const response = await fetch(`/api/sessions/${encodeURIComponent(selectedSession.id)}/side`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt, ...(leafId ? { leafId } : {}) }),
      });
      const data = (await response.json()) as { newSessionId?: string; error?: string };
      if (!response.ok || !data.newSessionId)
        throw new Error(data.error ?? `HTTP ${response.status}`);
      const sessionResponse = await fetch(
        `/api/sessions/${encodeURIComponent(data.newSessionId)}`,
        { cache: "no-store" },
      );
      const sessionData = (await sessionResponse.json()) as { info?: SessionInfo; error?: string };
      if (!sessionResponse.ok || !sessionData.info)
        throw new Error(sessionData.error ?? `HTTP ${sessionResponse.status}`);
      const tab: Tab = {
        id: `side:${data.newSessionId}`,
        label: prompt ? prompt.slice(0, 32) : translate("side.title"),
        filePath: "",
        kind: "side",
        session: sessionData.info,
      };
      setSideTabs((tabs) => [...tabs, tab]);
      if (activeSessionIdRef.current === selectedSession.id) {
        setActiveFileTabId(tab.id);
        setRightPanelOpen(true);
      }
      setRefreshKey((key) => key + 1);
    },
    [isMobile, selectedSession, sideTabs, translate],
  );

  const handleAskInNewChat = useCallback(
    async (prompt: string, sourceSessionId: string, sourceEntryId: string) => {
      const result = await sendAgentCommand<{ newSessionId?: string }>(sourceSessionId, {
        type: "fork_branch",
        entryId: sourceEntryId,
      });
      if (!result?.newSessionId) throw new Error(translate("chat.quoteForkFailed"));
      setPendingQuotePrompt({ sessionId: result.newSessionId, text: prompt });
      handleSessionForked(result.newSessionId);
    },
    [handleSessionForked, translate],
  );

  const handleInitialRestoreDone = useCallback(() => {
    setInitialSessionRestored(true);
  }, []);

  const handleSessionDeleted = useCallback(
    (sessionId: string) => {
      invalidateWorkspaceRestore();
      setRefreshKey((k) => k + 1);
      if (selectedSession?.id === sessionId) {
        const cwd = selectedSession.cwd;
        const draftId =
          typeof crypto.randomUUID === "function"
            ? crypto.randomUUID()
            : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
        setNewSessionDraftId(draftId);
        activeNewSessionDraftKeyRef.current = cwd ? `new:${draftId}:${cwd}` : null;
        setSelectedSession(null);
        setNewSessionCwd(cwd ?? null);
        setNewSessionProjectId(selectedSession.projectId ?? null);
        setSessionKey((k) => k + 1);
        setBranchTree([]);
        setBranchActiveLeafId(null);
        setSystemPrompt(null);
        setSystemTools(null);
        setSystemInfoLoading(false);
        setActiveTopPanel(null);
        router.replace(typeof window !== "undefined" ? window.location.pathname : "/", {
          scroll: false,
        });
      }
    },
    [invalidateWorkspaceRestore, selectedSession, router],
  );

  const handleOpenFile = useCallback(
    (
      filePath: string,
      fileName: string,
      options?: { sourceSessionId?: string | null; modeHint?: "diff" },
    ) => {
      const sourceSessionId =
        options?.sourceSessionId === undefined ? selectedSession?.id : options.sourceSessionId;
      const modeHint = options?.modeHint;
      const tabId = `file:${filePath}`;
      setFileTabs((prev) =>
        openFileTab(prev, {
          fileName,
          filePath,
          modeHint,
          sourceSessionId,
          tabId,
        }),
      );
      setActiveFileTabId(tabId);
      setRightPanelOpen(true);
      // On mobile the file panel is full-screen; close the drawer so it shows.
      if (isMobile) setSidebarOpen(false);
    },
    [isMobile, selectedSession?.id],
  );

  const handleOpenLinkedFile = useCallback(
    (filePath: string) => {
      handleOpenFile(filePath, getFileName(filePath), {
        sourceSessionId: selectedSession?.id ?? null,
      });
    },
    [handleOpenFile, selectedSession?.id],
  );

  const handleOpenTerminal = useCallback(
    (cwd: string) => {
      const existing = terminalTabs.find((tab) => tab.cwd === cwd);
      const tab = existing ?? newTerminalTab(cwd, selectedSession?.id);
      if (!existing) setTerminalTabs((tabs) => [...tabs, tab]);
      setActiveFileTabId(tab.id);
      setRightPanelOpen(true);
      if (isMobile) setSidebarOpen(false);
    },
    [terminalTabs, isMobile, selectedSession?.id],
  );

  const handleToggleTerminal = useCallback(() => {
    if (!activeWorkspaceCwd || isMobile) return;
    const toggle = resolveTerminalToggle(
      visibleTerminalTabs,
      activeWorkspaceCwd,
      activeFileTabId,
      rightPanelOpen,
    );
    if (toggle.action === "hide") {
      setRightPanelOpen(false);
      return;
    }
    handleOpenTerminal(activeWorkspaceCwd);
  }, [
    activeWorkspaceCwd,
    activeFileTabId,
    handleOpenTerminal,
    isMobile,
    rightPanelOpen,
    visibleTerminalTabs,
  ]);

  const createIndependentChat = useCallback(async () => {
    try {
      const response = await fetch("/api/default-cwd", { method: "POST" });
      const data = (await response.json()) as { cwd?: string };
      if (response.ok && data.cwd) handleNewSession(crypto.randomUUID(), data.cwd, null);
    } catch {
      // Keep the current chat intact if workspace allocation fails.
    }
  }, [handleNewSession]);
  const openSearch = useCallback(() => {
    setActiveTopPanel(null);
    setSearchOpen(true);
  }, []);

  useGlobalKeyboardShortcuts({
    onNewSession: createIndependentChat,
    onToggleTerminal: isMobile ? undefined : handleToggleTerminal,
    onOpenSearch: openSearch,
  });

  const handleTerminalClosed = (tab: TerminalTab) => {
    const replacement = tab.closing === "restart" ? newTerminalTab(tab.cwd, tab.sessionId) : null;
    const remainingVisible = visibleTerminalTabs.filter((item) => item.id !== tab.id);
    setTerminalTabs((tabs) =>
      tabs.flatMap((item) => (item.id !== tab.id ? [item] : replacement ? [replacement] : [])),
    );
    setActiveFileTabId((current) =>
      current !== tab.id
        ? current
        : (replacement?.id ?? remainingVisible.at(-1)?.id ?? fileTabs.at(-1)?.id ?? null),
    );
    if (!replacement && !remainingVisible.length && !fileTabs.length && !visibleSideTabs.length)
      setRightPanelOpen(false);
  };

  const handleCloseFileTab = useCallback(
    (tabId: string) => {
      if (terminalTabs.some((tab) => tab.id === tabId)) {
        setTerminalTabs((tabs) =>
          tabs.map((tab) =>
            tab.id === tabId && !tab.closing ? { ...tab, closing: "close" } : tab,
          ),
        );
        return;
      }
      const sideTab = sideTabs.find((tab) => tab.id === tabId);
      if (sideTab?.session) {
        dismissedSideSessionIdsRef.current.add(sideTab.session.id);
        setSideTabs((tabs) => tabs.filter((tab) => tab.id !== tabId));
        void fetch(`/api/sessions/${encodeURIComponent(sideTab.session.id)}/side`, {
          method: "DELETE",
        }).finally(() => setRefreshKey((key) => key + 1));
      } else {
        setFileTabs((prev) => prev.filter((tab) => tab.id !== tabId));
      }
      setActiveFileTabId((cur) => {
        if (cur !== tabId) return cur;
        const remaining = panelTabs.filter((tab) => tab.id !== tabId);
        return remaining.at(-1)?.id ?? null;
      });
      if (panelTabs.length <= 1) setRightPanelOpen(false);
    },
    [panelTabs, sideTabs, terminalTabs],
  );

  const handleViewFullHistory = useCallback(() => {
    if (!selectedSession) return;
    window.open(
      `/history/${encodeURIComponent(selectedSession.id)}`,
      "_blank",
      "noopener,noreferrer",
    );
  }, [selectedSession]);

  // Show chat area if a session is selected, or if we have a cwd to start a new session in
  const effectiveNewSessionCwd =
    newSessionCwd ?? (selectedSession === null && activeCwd ? activeCwd : null);
  const newSessionDraftKey =
    selectedSession === null && effectiveNewSessionCwd
      ? `new:${newSessionDraftId}:${effectiveNewSessionCwd}`
      : null;
  useLayoutEffect(() => {
    activeNewSessionDraftKeyRef.current = newSessionDraftKey;
  }, [newSessionDraftKey]);
  const showChat = selectedSession !== null || effectiveNewSessionCwd !== null;
  const projectTrustCwd = selectedSession?.cwd ?? effectiveNewSessionCwd;
  // While restoring initial session from URL, don't show the placeholder
  const showPlaceholder = initialSessionRestored && !showChat;

  useEffect(() => {
    setProjectTrust(null);
    setProjectTrustDialogOpen(false);
    setProjectTrustError(null);
    if (!projectTrustCwd) return;

    const controller = new AbortController();
    fetch(`/api/project-trust?cwd=${encodeURIComponent(projectTrustCwd)}`, {
      signal: controller.signal,
    })
      .then(async (response) => {
        const data = (await response.json()) as ProjectTrustStatus & { error?: string };
        if (!response.ok || data.error) throw new Error(data.error ?? `HTTP ${response.status}`);
        setProjectTrust(data);
      })
      .catch((error) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        console.error("Failed to load project trust:", error);
      });
    return () => controller.abort();
  }, [projectTrustCwd]);

  const handleTrustProject = useCallback(async () => {
    if (!projectTrustCwd || projectTrustBusy) return;
    setProjectTrustBusy(true);
    setProjectTrustError(null);
    try {
      const response = await fetch("/api/project-trust", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cwd: projectTrustCwd }),
      });
      const data = (await response.json()) as ProjectTrustStatus & { error?: string };
      if (!response.ok || data.error) throw new Error(data.error ?? `HTTP ${response.status}`);
      setProjectTrust(data);
      setProjectTrustDialogOpen(false);
      setModelsRefreshKey((key) => key + 1);
      setSessionKey((key) => key + 1);
    } catch (error) {
      setProjectTrustError(error instanceof Error ? error.message : String(error));
    } finally {
      setProjectTrustBusy(false);
    }
  }, [projectTrustBusy, projectTrustCwd]);

  const activeFileTab = fileTabs.find((tab) => tab.id === activeFileTabId) ?? null;
  const activeSideTab = visibleSideTabs.find((tab) => tab.id === activeFileTabId) ?? null;
  const activeCwdName = activeCwd ? getFileName(activeCwd) || activeCwd : null;
  const windowTitle = activeCwdName ? `${activeCwdName} - ${APP_NAME}` : APP_NAME;

  useEffect(() => {
    const syncWindowTitle = () => {
      if (document.title !== windowTitle) document.title = windowTitle;
    };

    syncWindowTitle();
    const observer = new MutationObserver(syncWindowTitle);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [windowTitle]);

  const sidebarContent = (
    <>
      <SessionSidebar
        headerAction={
          <button
            type="button"
            onClick={() => setSettingsSection(getLastSettingsSection(projectTrustCwd))}
            title={translate("common.settings")}
            aria-label={translate("common.settings")}
            className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-text-muted hover:bg-bg-hover hover:text-text focus-visible:outline-2 focus-visible:outline-accent"
          >
            <UiIcon name="settings" size={16} />
          </button>
        }
        onOpenSearch={openSearch}
        searchOpen={searchOpen}
        projectPickerOpen={projectPickerOpen}
        onProjectPickerChange={setProjectPickerOpen}
        selectedSessionId={selectedSession?.id ?? null}
        onSelectSession={handleSelectSession}
        onNewSession={handleNewSession}
        initialSessionId={initialSessionId}
        skipInitialProjectSelection={initialNavigation.requestedCwd !== null}
        onInitialRestoreDone={handleInitialRestoreDone}
        refreshKey={refreshKey}
        onSessionDeleted={handleSessionDeleted}
        selectedCwd={selectedSession?.cwd ?? newSessionCwd ?? null}
        onCwdChange={handleCwdChange}
        onOpenFile={handleOpenFile}
        onOpenTerminal={handleOpenTerminal}
        explorerRefreshKey={explorerRefreshKey}
        onExplorerRefresh={handleExplorerRefresh}
        onAtMention={handleAtMention}
        onAtMentions={handleAtMentions}
        onBackgroundTaskDone={handleBackgroundTaskDone}
        onRunningSessionIdsChange={handleRunningSessionIdsChange}
        onSessionsChange={handleSessionsChange}
      />
    </>
  );

  const renderProjectTrustWarning = () => {
    if (!showChat || !projectTrust?.requiresTrust || projectTrust.trusted) return null;
    return (
      <button
        type="button"
        onClick={() => {
          setProjectTrustError(null);
          setProjectTrustDialogOpen(true);
        }}
        title={translate("trust.resourcesNotLoaded")}
        aria-label={translate("trust.resourcesNotLoaded")}
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "flex-start",
          gap: 6,
          width: "100%",
          minHeight: 32,
          padding: "6px 12px",
          background: "color-mix(in srgb, #d97706 8%, var(--bg-panel))",
          border: "none",
          borderBottom: "1px solid var(--border)",
          color: "#d97706",
          cursor: "pointer",
          flexShrink: 0,
          fontSize: 11,
          lineHeight: 1.35,
          textAlign: "left",
        }}
        data-chat-trust-banner="true"
      >
        <svg
          width="13"
          height="13"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          style={{ flexShrink: 0 }}
        >
          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" />
          <path d="M12 8v4" />
          <path d="M12 16h.01" />
        </svg>
        <span>{translate("trust.resourcesNotLoaded")}</span>
      </button>
    );
  };

  const chatTitle = selectedSession
    ? selectedSession.name || selectedSession.firstMessage || translate("session.title")
    : translate("sidebar.new");
  const runningSubagents =
    activeSessionFamily?.subagents.filter((agent) => runningSessionIds.has(agent.id)).length ?? 0;
  const hasMessages = Boolean(
    selectedSession && ((sessionStats?.userMessages ?? 0) > 0 || selectedSession.messageCount > 0),
  );
  const autoNameLabel =
    autoNameStatus.kind === "naming"
      ? translate("title.generating")
      : autoNameStatus.kind === "success"
        ? translate("title.updated")
        : autoNameStatus.kind === "error"
          ? translate("title.failed")
          : translate("title.generate");

  const renderMainFileToggle = (mobile: boolean) => {
    return (
      <button
        type="button"
        onClick={handleRightPanelToggle}
        aria-controls="file-panel"
        aria-expanded={rightPanelOpen}
        title={rightPanelOpen ? translate("files.hidePanel") : translate("files.showPanel")}
        aria-label={rightPanelOpen ? translate("files.hidePanel") : translate("files.showPanel")}
        data-mobile-toolbar-file={mobile ? "true" : undefined}
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          width: TOP_BAR_ICON_BUTTON_SIZE,
          height: "100%",
          padding: 0,
          background: rightPanelOpen ? "var(--bg-selected)" : "none",
          border: "none",
          borderLeft: "1px solid var(--border)",
          color: rightPanelOpen ? "var(--text)" : "var(--text-muted)",
          cursor: "pointer",
          flexShrink: 0,
          transition: "color 0.12s, background 0.12s",
        }}
        onMouseEnter={(event) => {
          event.currentTarget.style.color = "var(--text)";
        }}
        onMouseLeave={(event) => {
          event.currentTarget.style.color = rightPanelOpen ? "var(--text)" : "var(--text-muted)";
        }}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <rect x="3" y="3" width="18" height="18" rx="2" />
          <line x1="15" y1="3" x2="15" y2="21" />
        </svg>
      </button>
    );
  };

  return (
    <>
      <style>{`
      @keyframes session-info-pop {
        0% {
          opacity: 0;
          transform: translateY(-24px);
          filter: blur(6px);
          box-shadow: 0 2px 8px rgba(0,0,0,0);
        }
        55% {
          opacity: 1;
          transform: translateY(0);
          filter: blur(0);
          background: color-mix(in srgb, var(--accent) 8%, var(--bg-panel));
          box-shadow: 0 18px 44px rgba(37,99,235,0.16);
        }
        100% {
          opacity: 1;
          transform: translateY(0);
          filter: blur(0);
          background: var(--bg-panel);
          box-shadow: 0 10px 28px rgba(0,0,0,0.10);
        }
      }
      @keyframes session-info-light-wash {
        0% {
          opacity: 0;
          transform: translateX(-110%) skewX(-16deg);
        }
        24% {
          opacity: 0.42;
        }
        100% {
          opacity: 0;
          transform: translateX(115%) skewX(-16deg);
        }
      }
      .session-info-popover {
        position: relative;
        overflow: hidden;
        transform-origin: top right;
        animation: session-info-pop 360ms ease-out both;
        will-change: transform, opacity, filter, background, box-shadow;
      }
      .session-info-popover::after {
        content: "";
        position: absolute;
        top: 0;
        bottom: 0;
        left: 0;
        width: 44%;
        pointer-events: none;
        background: linear-gradient(90deg, transparent, color-mix(in srgb, var(--accent) 24%, transparent), transparent);
        animation: session-info-light-wash 620ms ease-out both;
      }
      @media (prefers-reduced-motion: reduce) {
        .session-info-popover,
        .session-info-popover::after {
          animation: none;
        }
      }
      @media (max-width: 640px) {
        .sidebar-overlay-backdrop.sidebar-mobile-pending {
          opacity: 0 !important;
          pointer-events: none !important;
        }
        .sidebar-container.sidebar-mobile-pending.sidebar-open {
          transform: translateX(calc(-100% - env(safe-area-inset-left)));
          box-shadow: none;
        }
      }
    `}</style>
      <div
        style={{
          display: "flex",
          width: "100%",
          height: "var(--app-viewport-height, 100dvh)",
          paddingLeft: "env(safe-area-inset-left)",
          paddingRight: "env(safe-area-inset-right)",
          overflow: "hidden",
          background: "var(--bg)",
        }}
      >
        {/* Mobile overlay backdrop */}
        <div
          className={`sidebar-overlay-backdrop${mobileSidebarReady ? "" : " sidebar-mobile-pending"}`}
          onClick={() => setSidebarOpen(false)}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 199,
            background: "rgba(0,0,0,0.4)",
            opacity: sidebarOpen ? 1 : 0,
            pointerEvents: sidebarOpen ? "auto" : "none",
            transition: "opacity 0.25s ease",
          }}
        />

        {/* Left sidebar */}
        <div
          ref={sidebarResizer.panelRef}
          id="session-sidebar"
          className={`sidebar-container${sidebarOpen ? " sidebar-open" : " sidebar-closed"}${mobileSidebarReady ? "" : " sidebar-mobile-pending"}${sidebarResizer.isResizing ? " sidebar-resizing" : ""}`}
          style={
            {
              "--sidebar-width": `${sidebarResizer.width}px`,
              background: "var(--bg-panel)",
              borderRight: "1px solid var(--border)",
              display: "flex",
              flexDirection: "column",
              flexShrink: 0,
              paddingTop: "env(safe-area-inset-top)",
              paddingBottom: "env(safe-area-inset-bottom)",
              zIndex: 200,
            } as React.CSSProperties
          }
        >
          {sidebarContent}
        </div>
        {sidebarOpen && (
          <div
            {...sidebarResizer.separatorProps}
            aria-controls="session-sidebar"
            className={`panel-resize-handle sidebar-resize-handle${sidebarResizer.isResizing ? " is-resizing" : ""}`}
            data-resize-handle="sidebar"
            title={`${translate("layout.resizeSidebar")}: ${translate("layout.resizeHint")}`}
          />
        )}

        {/* Center: chat */}
        <div
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
            minWidth: 0,
          }}
        >
          {/* Top bar with sidebar toggle */}
          <div ref={topBarRef} style={{ flexShrink: 0, background: "var(--bg-panel)" }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                position: "relative",
                borderBottom: "1px solid var(--border)",
                height: "calc(36px + env(safe-area-inset-top))",
                paddingTop: "env(safe-area-inset-top)",
              }}
            >
              <button
                onClick={handleSidebarToggle}
                title={sidebarOpen ? translate("sidebar.hide") : translate("sidebar.show")}
                aria-label={sidebarOpen ? translate("sidebar.hide") : translate("sidebar.show")}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  width: TOP_BAR_ICON_BUTTON_SIZE,
                  height: "100%",
                  padding: 0,
                  background: "none",
                  border: "none",
                  borderRight: "1px solid var(--border)",
                  color: "var(--text-muted)",
                  cursor: "pointer",
                  flexShrink: 0,
                  transition: "color 0.12s",
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.color = "var(--text)";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.color = "var(--text-muted)";
                }}
              >
                {sidebarOpen ? (
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <rect x="3" y="3" width="18" height="18" rx="2" />
                    <line x1="9" y1="3" x2="9" y2="21" />
                  </svg>
                ) : (
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                  >
                    <line x1="3" y1="6" x2="21" y2="6" />
                    <line x1="3" y1="12" x2="21" y2="12" />
                    <line x1="3" y1="18" x2="21" y2="18" />
                  </svg>
                )}
              </button>
              <div className="chat-workbench-header">
                {showChat && (
                  <div className="chat-workbench-identity">
                    <div className="chat-workbench-title-row">
                      <h1>{chatTitle}</h1>
                    </div>
                  </div>
                )}
                <div className="chat-workbench-actions">
                  <button
                    className="chat-workbench-action chat-workbench-search"
                    data-sidebar-closed={!sidebarOpen || undefined}
                    type="button"
                    onClick={openSearch}
                    title={translate("search.title")}
                    aria-label={translate("search.title")}
                    aria-keyshortcuts="Meta+K Control+K"
                  >
                    <UiIcon name="search" size={17} />
                  </button>
                  {hasAgentControlCenter && (
                    <button
                      className="chat-workbench-action"
                      type="button"
                      onClick={() => toggleTopPanel("agents")}
                      aria-label={translate("agentSwitcher.title")}
                      title={translate("agentSwitcher.title")}
                      aria-pressed={activeTopPanel === "agents"}
                      data-top-panel-trigger="agents"
                    >
                      <UiIcon name="agent" size={16} />
                      {runningSubagents > 0 && (
                        <span className="chat-workbench-agent-count">{runningSubagents}</span>
                      )}
                    </button>
                  )}
                  {sessionHasBranches && (
                    <BranchNavigator
                      tree={branchTree}
                      activeLeafId={branchActiveLeafId}
                      onLeafChange={handleBranchLeafChange}
                      inline
                      compact
                      containerRef={topBarRef}
                      open={activeTopPanel === "branches"}
                      onToggle={() => toggleTopPanel("branches")}
                      hasSession={showChat}
                    />
                  )}
                  {showChat && (
                    <button
                      className="chat-workbench-action"
                      type="button"
                      onClick={() => toggleTopPanel("session")}
                      aria-label={translate("session.title")}
                      title={translate("session.title")}
                      aria-pressed={activeTopPanel === "session"}
                      data-top-panel-trigger="session"
                    >
                      <svg
                        width="15"
                        height="15"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.7"
                        strokeLinecap="round"
                        aria-hidden="true"
                      >
                        <path d="M4 19h16M7 15v-3m5 3V8m5 7V5" />
                      </svg>
                      {contextUsage?.percent != null && (
                        <span className="chat-workbench-context">
                          {contextUsage.percent.toFixed(0)}%
                        </span>
                      )}
                    </button>
                  )}
                  {showChat && (
                    <button
                      ref={sessionActionsRef}
                      className="chat-workbench-action"
                      type="button"
                      onClick={() => toggleTopPanel("actions")}
                      aria-label={translate("chat.workbench.actions")}
                      title={translate("chat.workbench.actions")}
                      aria-expanded={activeTopPanel === "actions"}
                      aria-controls="chat-session-actions"
                      data-top-panel-trigger="actions"
                    >
                      <UiIcon name="more" />
                    </button>
                  )}
                </div>
              </div>
              {renderMainFileToggle(isMobile)}
              {/* Top panel dropdown — shared, only one active at a time */}
              {activeTopPanel && topPanelPos && (
                <div
                  data-top-panel-popup={activeTopPanel === "branches" ? undefined : activeTopPanel}
                  style={{
                    position: "fixed",
                    top: topPanelPos.top,
                    left: topPanelPos.left,
                    width: topPanelPos.width,
                    maxHeight: `calc(100dvh - ${topPanelPos.top}px)`,
                    overflowY: "auto",
                    zIndex: 500,
                  }}
                >
                  {activeTopPanel === "actions" && (
                    <div
                      ref={sessionActionsMenuRef}
                      id="chat-session-actions"
                      className="chat-workbench-menu"
                      role="group"
                      aria-label={translate("chat.workbench.actions")}
                    >
                      <button
                        type="button"
                        disabled={!selectedSession}
                        onClick={() => {
                          setActiveTopPanel(null);
                          sessionActionsRef.current?.focus();
                          handleViewFullHistory();
                        }}
                      >
                        {translate("history.label")}
                      </button>
                      <button
                        type="button"
                        title={autoNameStatus.kind === "error" ? autoNameStatus.message : undefined}
                        disabled={
                          !selectedSession ||
                          selectedSession.transient ||
                          !hasMessages ||
                          autoNameStatus.kind === "naming"
                        }
                        onClick={() => void handleAutoName()}
                      >
                        {autoNameLabel}
                      </button>
                      <button type="button" onClick={() => handleSystemInfoToggle("system")}>
                        {translate("system.prompt")}
                      </button>
                      <button type="button" onClick={() => handleSystemInfoToggle("tools")}>
                        {translate("tools.title")}
                      </button>
                      <button
                        type="button"
                        disabled={!projectTrustCwd}
                        onClick={() => {
                          setActiveTopPanel(null);
                          setSettingsSection("skills");
                        }}
                      >
                        {translate("common.skills")}
                      </button>
                    </div>
                  )}
                  {activeTopPanel === "agents" && activeSessionFamily && selectedSession && (
                    <AgentSessionPanel
                      rootSession={activeSessionFamily.root}
                      subagents={activeSessionFamily.subagents}
                      selectedSessionId={selectedSession.id}
                      runningSessionIds={runningSessionIds}
                      onSelectSession={handleSelectSession}
                      onStartSubagent={() => {
                        setActiveTopPanel(null);
                        setSubagentLaunch({ parent: activeSessionFamily.root, args: "" });
                      }}
                      onManageProfiles={handleManageAgentProfiles}
                      onSubagentAction={(action, target) =>
                        void handleSubagentAction(action, target)
                      }
                    />
                  )}
                  {activeTopPanel === "system" && (
                    <SystemPromptPanel
                      loading={systemInfoLoading}
                      prompt={systemPrompt}
                      translate={translate}
                    />
                  )}
                  {activeTopPanel === "tools" && (
                    <ToolDefinitionsPanel
                      loading={systemInfoLoading}
                      tools={systemTools}
                      disabled={Boolean(
                        (selectedSession && runningSessionIds.has(selectedSession.id)) ||
                        selectedSession?.relation?.kind === "subagent",
                      )}
                      onToolsChange={
                        selectedSession?.relation?.kind === "subagent"
                          ? undefined
                          : handleTopPanelToolsChange
                      }
                      translate={translate}
                    />
                  )}
                  {activeTopPanel === "session" && (
                    <div
                      className="session-info-popover"
                      style={{
                        background: "var(--bg-panel)",
                        borderBottom: "1px solid var(--border)",
                        boxShadow: "0 10px 28px rgba(0,0,0,0.10)",
                        padding: "12px 16px",
                      }}
                    >
                      {sessionStats ? (
                        (() => {
                          const formatDuration = (ms: number) => {
                            if (ms <= 0) return "0s";
                            const totalSec = Math.floor(ms / 1000);
                            const h = Math.floor(totalSec / 3600);
                            const m = Math.floor((totalSec % 3600) / 60);
                            const s = totalSec % 60;
                            if (h > 0) return `${h}h ${m}m`;
                            if (m > 0) return `${m}m ${s}s`;
                            return `${s}s`;
                          };
                          const totalActiveMs = sessionStats.totalActiveMs ?? 0;
                          const ws = selectedSession;
                          const sessionRows = [
                            ...(sessionStats.sessionName
                              ? [
                                  {
                                    label: translate("session.name"),
                                    value: sessionStats.sessionName,
                                    copyField: null,
                                  },
                                ]
                              : []),
                            {
                              label: translate("session.file"),
                              value: sessionStats.sessionFile ?? translate("session.inMemory"),
                              copyField: "file" as const,
                            },
                            {
                              label: translate("session.id"),
                              value: sessionStats.sessionId,
                              copyField: "id" as const,
                            },
                            ...(totalActiveMs > 0
                              ? [
                                  {
                                    label: translate("session.totalActive"),
                                    value: formatDuration(totalActiveMs),
                                    copyField: null,
                                  },
                                ]
                              : []),
                          ];
                          const projectRows = [
                            ...(ws
                              ? [
                                  {
                                    label: translate("session.projectDir"),
                                    value: ws.projectRoot ?? ws.cwd,
                                    copyField: "projectDir" as const,
                                  },
                                ]
                              : []),
                            ...(ws?.branch
                              ? [
                                  {
                                    label: translate("session.gitBranch"),
                                    value: ws.branch,
                                    copyField: "gitBranch" as const,
                                  },
                                ]
                              : []),
                            ...(ws?.isWorktree
                              ? [
                                  {
                                    label: translate("session.gitWorktree"),
                                    value: ws.cwd,
                                    copyField: "gitWorktree" as const,
                                  },
                                ]
                              : []),
                          ];
                          const messageRows = [
                            [
                              translate("session.user"),
                              sessionStats.userMessages.toLocaleString(locale),
                            ],
                            [
                              translate("session.assistant"),
                              sessionStats.assistantMessages.toLocaleString(locale),
                            ],
                            [
                              translate("session.toolCalls"),
                              sessionStats.toolCalls.toLocaleString(locale),
                            ],
                            [
                              translate("session.toolResults"),
                              sessionStats.toolResults.toLocaleString(locale),
                            ],
                            [
                              translate("session.total"),
                              sessionStats.totalMessages.toLocaleString(locale),
                            ],
                          ];
                          const tokenRows = [
                            [
                              translate("session.input"),
                              sessionStats.tokens.input.toLocaleString(locale),
                            ],
                            [
                              translate("session.output"),
                              sessionStats.tokens.output.toLocaleString(locale),
                            ],
                            ...(sessionStats.tokens.cacheRead > 0
                              ? [
                                  [
                                    translate("session.cacheRead"),
                                    sessionStats.tokens.cacheRead.toLocaleString(locale),
                                  ],
                                ]
                              : []),
                            ...(sessionStats.tokens.cacheWrite > 0
                              ? [
                                  [
                                    translate("session.cacheWrite"),
                                    sessionStats.tokens.cacheWrite.toLocaleString(locale),
                                  ],
                                ]
                              : []),
                            [
                              translate("session.total"),
                              sessionStats.tokens.total.toLocaleString(locale),
                            ],
                          ];
                          const ctx = contextUsage ?? sessionStats.contextUsage;
                          const formatCompact = (n: number) =>
                            n >= 1_000_000
                              ? `${(n / 1_000_000).toFixed(1)}M`
                              : n >= 1000
                                ? `${(n / 1000).toFixed(0)}k`
                                : String(n);
                          const extraTokenRows = [
                            ...(sessionStats.cost > 0
                              ? [[translate("session.cost"), `$${sessionStats.cost.toFixed(4)}`]]
                              : []),
                            ...(ctx?.contextWindow
                              ? [
                                  [
                                    translate("session.context"),
                                    `${ctx.percent !== null ? `${ctx.percent.toFixed(1)}%` : "?"} / ${formatCompact(ctx.contextWindow)}`,
                                  ],
                                ]
                              : []),
                            // Cache hit rate = cache reads / (input + cache writes + cache reads) — the denominator covers all input-class tokens.
                            ...(sessionStats.tokens.cacheRead + sessionStats.tokens.cacheWrite >
                              0 &&
                            sessionStats.tokens.cacheRead +
                              sessionStats.tokens.cacheWrite +
                              sessionStats.tokens.input >
                              0
                              ? [
                                  [
                                    translate("session.cacheHitRate"),
                                    `${((sessionStats.tokens.cacheRead / (sessionStats.tokens.cacheRead + sessionStats.tokens.cacheWrite + sessionStats.tokens.input)) * 100).toFixed(1)}%`,
                                  ],
                                ]
                              : []),
                          ];
                          const section = (
                            title: string,
                            sectionRows: string[][],
                            valueAlign: "left" | "right" = "left",
                            compact = false,
                          ) => (
                            <div style={{ minWidth: 0 }}>
                              <div
                                style={{
                                  fontSize: 11,
                                  fontWeight: 700,
                                  color: "var(--text)",
                                  marginBottom: 6,
                                }}
                              >
                                {title}
                              </div>
                              <div
                                style={{
                                  display: "grid",
                                  gridTemplateColumns: compact
                                    ? "max-content max-content"
                                    : "auto minmax(0, 1fr)",
                                  columnGap: compact ? 14 : 12,
                                  rowGap: 4,
                                  justifyContent: compact ? "start" : undefined,
                                }}
                              >
                                {sectionRows.map(([label, value]) => (
                                  <div key={`${title}:${label}`} style={{ display: "contents" }}>
                                    <div style={{ color: "var(--text-dim)", whiteSpace: "nowrap" }}>
                                      {label}
                                    </div>
                                    <div
                                      style={{
                                        color: "var(--text-muted)",
                                        minWidth: 0,
                                        overflowWrap: compact ? "normal" : "anywhere",
                                        textAlign: valueAlign,
                                        whiteSpace: valueAlign === "right" ? "nowrap" : "normal",
                                      }}
                                    >
                                      {value}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          );
                          const copyTitleKey: Record<SessionCopyField, string> = {
                            file: "session.copyFile",
                            id: "session.copyId",
                            projectDir: "session.copyProjectDir",
                            gitBranch: "session.copyGitBranch",
                            gitWorktree: "session.copyGitWorktree",
                          };
                          const copyButton = (field: SessionCopyField, value: string) => {
                            const copied = copiedSessionField === field;
                            return (
                              <button
                                type="button"
                                title={
                                  copied
                                    ? translate("session.copied")
                                    : translate(copyTitleKey[field])
                                }
                                onClick={() => handleCopySessionField(field, value)}
                                style={{
                                  alignSelf: "start",
                                  display: "inline-flex",
                                  alignItems: "center",
                                  justifyContent: "center",
                                  width: 22,
                                  height: 22,
                                  marginTop: -2,
                                  color: copied ? "var(--accent)" : "var(--text-dim)",
                                  background: "transparent",
                                  border: "1px solid var(--border)",
                                  borderRadius: 4,
                                  cursor: "pointer",
                                  flex: "0 0 auto",
                                  transition: "color 0.12s, border-color 0.12s, background 0.12s",
                                }}
                                onMouseEnter={(e) => {
                                  e.currentTarget.style.color = "var(--accent)";
                                  e.currentTarget.style.borderColor = "var(--accent)";
                                  e.currentTarget.style.background = "var(--bg-hover)";
                                }}
                                onMouseLeave={(e) => {
                                  e.currentTarget.style.color = copied
                                    ? "var(--accent)"
                                    : "var(--text-dim)";
                                  e.currentTarget.style.borderColor = "var(--border)";
                                  e.currentTarget.style.background = "transparent";
                                }}
                              >
                                {copied ? (
                                  <svg
                                    width="12"
                                    height="12"
                                    viewBox="0 0 24 24"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="2"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    aria-hidden="true"
                                  >
                                    <polyline points="20 6 9 17 4 12" />
                                  </svg>
                                ) : (
                                  <svg
                                    width="12"
                                    height="12"
                                    viewBox="0 0 24 24"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="2"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    aria-hidden="true"
                                  >
                                    <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                                    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                                  </svg>
                                )}
                              </button>
                            );
                          };
                          const sessionInfoSection = (
                            <div style={{ minWidth: 0 }}>
                              <div
                                style={{
                                  fontSize: 11,
                                  fontWeight: 700,
                                  color: "var(--text)",
                                  marginBottom: 6,
                                }}
                              >
                                {translate("session.infoSection")}
                              </div>
                              <div
                                style={{
                                  display: "grid",
                                  gridTemplateColumns: "auto minmax(0, 1fr) auto",
                                  columnGap: 12,
                                  rowGap: 8,
                                  alignItems: "start",
                                }}
                              >
                                {sessionRows.map((row) => (
                                  <div
                                    key={`session-info:${row.label}`}
                                    style={{ display: "contents" }}
                                  >
                                    <div style={{ color: "var(--text-dim)", whiteSpace: "nowrap" }}>
                                      {row.label}
                                    </div>
                                    <div
                                      style={{
                                        color: "var(--text-muted)",
                                        minWidth: 0,
                                        overflowWrap: "anywhere",
                                        wordBreak: "break-word",
                                        whiteSpace: "normal",
                                      }}
                                    >
                                      {row.value}
                                    </div>
                                    <div>
                                      {row.copyField ? copyButton(row.copyField, row.value) : null}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          );
                          const projectInfoSection =
                            projectRows.length > 0 ? (
                              <div style={{ minWidth: 0 }}>
                                <div
                                  style={{
                                    fontSize: 11,
                                    fontWeight: 700,
                                    color: "var(--text)",
                                    marginBottom: 6,
                                  }}
                                >
                                  {translate("session.projectSection")}
                                </div>
                                <div
                                  style={{
                                    display: "grid",
                                    gridTemplateColumns: "auto minmax(0, 1fr) auto",
                                    columnGap: 12,
                                    rowGap: 8,
                                    alignItems: "start",
                                  }}
                                >
                                  {projectRows.map((row) => (
                                    <div
                                      key={`project-info:${row.label}`}
                                      style={{ display: "contents" }}
                                    >
                                      <div
                                        style={{ color: "var(--text-dim)", whiteSpace: "nowrap" }}
                                      >
                                        {row.label}
                                      </div>
                                      <div
                                        style={{
                                          color: "var(--text-muted)",
                                          minWidth: 0,
                                          overflowWrap: "anywhere",
                                          wordBreak: "break-word",
                                          whiteSpace: "normal",
                                        }}
                                      >
                                        {row.value}
                                      </div>
                                      <div>
                                        {row.copyField
                                          ? copyButton(row.copyField, row.value)
                                          : null}
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            ) : null;

                          return (
                            <div
                              style={{
                                display: "grid",
                                gridTemplateColumns: isMobile
                                  ? "1fr"
                                  : "minmax(360px, 1.7fr) minmax(140px, 0.55fr) minmax(190px, 0.75fr)",
                                gap: isMobile ? 16 : 24,
                                fontSize: 12,
                                lineHeight: 1.5,
                                fontFamily: "var(--font-mono)",
                              }}
                            >
                              <div
                                style={{
                                  display: "flex",
                                  flexDirection: "column",
                                  gap: isMobile ? 16 : 20,
                                }}
                              >
                                {sessionInfoSection}
                                {projectInfoSection}
                              </div>
                              {section(translate("session.messages"), messageRows)}
                              {section(
                                translate("session.tokens"),
                                [...tokenRows, ...extraTokenRows],
                                "right",
                                true,
                              )}
                            </div>
                          );
                        })()
                      ) : (
                        <div
                          style={{ fontSize: 12, color: "var(--text-muted)", fontStyle: "italic" }}
                        >
                          {translate("session.load")}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
            {renderProjectTrustWarning()}
          </div>

          {selectedSession?.relation?.kind === "subagent" && activeSessionFamily && (
            <SubagentSessionBar
              rootSession={activeSessionFamily.root}
              session={selectedSession}
              running={runningSessionIds.has(selectedSession.id)}
              onBack={() => handleSelectSession(activeSessionFamily.root)}
              onAction={(action, target) => void handleSubagentAction(action, target)}
            />
          )}

          {/* Chat content */}
          <div style={{ flex: 1, overflow: "hidden", position: "relative" }}>
            {showChat ? (
              <ChatWindow
                key={sessionKey}
                session={selectedSession}
                searchTarget={searchTarget?.sessionId === selectedSession?.id ? searchTarget : null}
                onSearchTargetHandled={handleSearchTargetHandled}
                initialScrollPosition={
                  selectedSession
                    ? (sessionScrollPositionsRef.current.get(selectedSession.id) ?? null)
                    : null
                }
                onScrollPositionChange={handleSessionScrollPositionChange}
                sessionRunning={Boolean(
                  selectedSession && runningSessionIds.has(selectedSession.id),
                )}
                runningSessionIds={runningSessionIds}
                newSessionCwd={effectiveNewSessionCwd}
                newSessionProjectId={newSessionProjectId}
                newSessionDraftKey={newSessionDraftKey}
                onAgentEnd={handleAgentEnd}
                onAttentionNeeded={handleAttentionNeeded}
                onSessionCreated={handleSessionCreated}
                onSessionForked={handleSessionForked}
                onHandoffCreated={handleHandoffCreated}
                onSideConversationRequested={handleSideConversationRequested}
                onSubagentRequested={openSubagentLaunch}
                modelsRefreshKey={modelsRefreshKey}
                chatInputRef={chatInputRef}
                onBranchDataChange={handleBranchDataChange}
                onSystemPromptChange={handleSystemPromptChange}
                onSystemToolsChange={handleSystemToolsChange}
                onSystemInfoLoaderChange={handleSystemInfoLoaderChange}
                onSystemToolsUpdaterChange={handleSystemToolsUpdaterChange}
                onSessionStatsChange={handleSessionStatsChange}
                onSessionStatsPanelOpen={openSessionStatsPanel}
                onContextUsageChange={handleContextUsageChange}
                onOpenFile={handleOpenLinkedFile}
                onOpenSession={handleOpenSession}
                onSubagentAction={handleSubagentActionById}
                onAskInNewChat={handleAskInNewChat}
                quoteSelectionEnabled={quoteSelectionEnabled}
                initialPrompt={
                  pendingQuotePrompt?.sessionId === selectedSession?.id
                    ? pendingQuotePrompt?.text
                    : undefined
                }
                onInitialPromptConsumed={() => setPendingQuotePrompt(null)}
                soundEnabled={soundEnabled}
                onSoundToggle={onSoundToggle}
                playDoneSound={playDoneSound}
                unlockAudio={unlockAudio}
              />
            ) : initialCwdStatus === "validating" ? (
              <div
                role="status"
                style={{
                  height: "100%",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 8,
                  padding: 24,
                  color: "var(--text-muted)",
                  textAlign: "center",
                }}
              >
                <div style={{ fontSize: 14, color: "var(--text)" }}>
                  {translate("workspace.opening")}
                </div>
                <div
                  style={{
                    maxWidth: "min(720px, 100%)",
                    overflowWrap: "anywhere",
                    fontFamily: "var(--font-mono)",
                    fontSize: 12,
                  }}
                >
                  {initialNavigation.requestedCwd}
                </div>
              </div>
            ) : initialCwdStatus === "error" ? (
              <div
                role="alert"
                style={{
                  height: "100%",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 8,
                  padding: 24,
                  color: "var(--text-muted)",
                  textAlign: "center",
                }}
              >
                <div style={{ fontSize: 14, color: "#dc2626" }}>
                  {translate("workspace.unable")}
                </div>
                <div
                  style={{
                    maxWidth: "min(720px, 100%)",
                    overflowWrap: "anywhere",
                    fontFamily: "var(--font-mono)",
                    fontSize: 12,
                  }}
                >
                  {initialNavigation.requestedCwd}
                </div>
                <div style={{ maxWidth: 720, fontSize: 12 }}>{initialCwdError}</div>
              </div>
            ) : showPlaceholder ? (
              activeCwd ? (
                <div
                  style={{
                    height: "100%",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    color: "var(--text-muted)",
                    fontSize: 15,
                  }}
                >
                  {translate("workspace.selectSession")}
                </div>
              ) : (
                <div
                  style={{
                    position: "absolute",
                    top: 12,
                    left: 12,
                    display: "flex",
                    alignItems: "flex-start",
                    gap: 8,
                    userSelect: "none",
                    pointerEvents: "none",
                  }}
                >
                  <svg
                    width="44"
                    height="44"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="var(--accent)"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    style={{ opacity: 0.7, flexShrink: 0 }}
                  >
                    <line x1="20" y1="12" x2="4" y2="12" />
                    <polyline points="10 6 4 12 10 18" />
                  </svg>
                  <div>
                    <div
                      style={{
                        fontSize: 18,
                        fontWeight: 600,
                        color: "var(--text)",
                        marginBottom: 8,
                      }}
                    >
                      {translate("workspace.getStarted")}
                    </div>
                    <div style={{ fontSize: 12, color: "var(--text-muted)", lineHeight: 1.8 }}>
                      <span style={{ color: "var(--text-dim)", marginRight: 6 }}>1.</span>
                      {translate("workspace.selectProject")}
                      <br />
                      <span style={{ color: "var(--text-dim)", marginRight: 6 }}>2.</span>
                      {translate("workspace.addModels")}
                    </div>
                  </div>
                </div>
              )
            ) : null}
          </div>
        </div>

        <div
          aria-hidden="true"
          className={`right-panel-overlay-backdrop${rightPanelOpen ? " is-open" : ""}`}
          onClick={() => setRightPanelOpen(false)}
        />
        {rightPanelOpen && (
          <div
            {...rightPanelResizer.separatorProps}
            aria-controls="file-panel"
            className={`panel-resize-handle right-panel-resize-handle${rightPanelResizer.isResizing ? " is-resizing" : ""}`}
            data-resize-handle="right-panel"
            title={`${translate("layout.resizeFilePanel")}: ${translate("layout.resizeHint")}`}
          />
        )}

        {/* Right panel: file viewer — always mounted, width animated via CSS */}
        <div
          ref={rightPanelResizer.panelRef}
          id="file-panel"
          className={`right-panel-container${rightPanelOpen ? " right-panel-open" : " right-panel-closed"}${rightPanelResizer.isResizing ? " right-panel-resizing" : ""}`}
          style={
            {
              "--right-panel-width": `${rightPanelResizer.width}px`,
              display: "flex",
              flexDirection: "column",
              borderLeft: "1px solid var(--border)",
              background: "var(--bg)",
            } as React.CSSProperties
          }
        >
          {/* Right panel tab bar */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              flexShrink: 0,
              height: "calc(36px + env(safe-area-inset-top))",
              paddingTop: "env(safe-area-inset-top)",
              background: "var(--bg-panel)",
              borderBottom: "1px solid var(--border)",
            }}
          >
            <div style={{ flex: 1, height: "100%", overflow: "hidden" }}>
              <TabBar
                tabs={panelTabs}
                activeTabId={activeFileTabId ?? ""}
                onSelectTab={setActiveFileTabId}
                onCloseTab={handleCloseFileTab}
              />
            </div>
            <button
              type="button"
              onClick={() => setRightPanelOpen(false)}
              aria-controls="file-panel"
              aria-expanded={rightPanelOpen}
              title={translate("files.hidePanel")}
              aria-label={translate("files.hidePanel")}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                width: TOP_BAR_ICON_BUTTON_SIZE,
                height: "100%",
                padding: 0,
                background: "var(--bg-selected)",
                border: "none",
                borderLeft: "1px solid var(--border)",
                color: "var(--text)",
                cursor: "pointer",
                flexShrink: 0,
                transition: "color 0.12s",
              }}
              onMouseEnter={(event) => {
                event.currentTarget.style.color = "var(--accent)";
              }}
              onMouseLeave={(event) => {
                event.currentTarget.style.color = "var(--text)";
              }}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="3" y="3" width="18" height="18" rx="2" />
                <line x1="15" y1="3" x2="15" y2="21" />
              </svg>
            </button>
          </div>

          {/* Only the active viewer is mounted. Lightweight per-tab state is restored on activation. */}
          <div
            style={{
              flex: 1,
              minHeight: 0,
              overflow: "hidden",
              paddingBottom: "env(safe-area-inset-bottom)",
            }}
          >
            {activeSideTab?.session ? (
              <ChatWindow
                key={activeSideTab.session.id}
                session={activeSideTab.session}
                sessionRunning={runningSessionIds.has(activeSideTab.session.id)}
                newSessionCwd={null}
                newSessionProjectId={activeSideTab.session.projectId}
                newSessionDraftKey={null}
                onAgentEnd={handleAgentEnd}
                onAttentionNeeded={handleAttentionNeeded}
                modelsRefreshKey={modelsRefreshKey}
                chatInputRef={sideChatInputRef}
                onOpenFile={(filePath) =>
                  handleOpenFile(filePath, getFileName(filePath), {
                    sourceSessionId: activeSideTab.session!.id,
                  })
                }
                onOpenSession={handleOpenSession}
                soundEnabled={soundEnabled}
                onSoundToggle={onSoundToggle}
                playDoneSound={playDoneSound}
                unlockAudio={unlockAudio}
              />
            ) : activeFileTab?.filePath ? (
              <FileViewer
                key={`${activeFileTab.id}:${activeFileTab.viewerRevision ?? 0}`}
                filePath={activeFileTab.filePath}
                cwd={activeCwd ?? undefined}
                sourceSessionId={activeFileTab.sourceSessionId}
                gitRefreshKey={explorerRefreshKey}
                initialDisplayMode={activeFileTab.initialDisplayMode}
                initialState={activeFileTab.viewerState}
                watchEnabled={rightPanelOpen}
                onStateChange={(viewerState) =>
                  handleFileViewerStateChange(
                    activeFileTab.id,
                    activeFileTab.viewerRevision ?? 0,
                    viewerState,
                  )
                }
                onMentionLines={rightPanelOpen ? handleFileLineMention : undefined}
                onAtMention={handleAtMention}
                onOpenFile={(filePath) =>
                  handleOpenFile(filePath, getFileName(filePath), {
                    sourceSessionId: activeFileTab.sourceSessionId,
                  })
                }
              />
            ) : !visibleTerminalTabs.some((tab) => tab.id === activeFileTabId) ? (
              <div
                style={{
                  height: "100%",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  color: "var(--text-dim)",
                  fontSize: 12,
                }}
              >
                {translate("files.noneOpen")}
              </div>
            ) : null}
            {terminalTabs.map((tab) => {
              const isVisibleTerminal = visibleTerminalTabs.some(
                (visible) => visible.id === tab.id,
              );
              return (
                <div
                  key={tab.id}
                  hidden={!isVisibleTerminal || tab.id !== activeFileTabId}
                  style={{ width: "100%", height: "100%" }}
                >
                  <TerminalPanel
                    tab={tab}
                    active={rightPanelOpen && isVisibleTerminal && tab.id === activeFileTabId}
                    onRestart={() =>
                      setTerminalTabs((tabs) =>
                        tabs.map((item) =>
                          item.id === tab.id ? { ...item, closing: "restart" } : item,
                        ),
                      )
                    }
                    onClosed={() => handleTerminalClosed(tab)}
                    onCloseError={() =>
                      setTerminalTabs((tabs) =>
                        tabs.map((item) =>
                          item.id === tab.id ? { ...item, closing: undefined } : item,
                        ),
                      )
                    }
                  />
                </div>
              );
            })}
          </div>
        </div>
      </div>
      {subagentActionSuccess && (
        <button
          type="button"
          role="status"
          onClick={() => setSubagentActionSuccess(null)}
          style={{
            position: "fixed",
            right: 18,
            bottom: 18,
            zIndex: 1100,
            maxWidth: 420,
            padding: "10px 12px",
            border: "1px solid color-mix(in srgb, var(--accent) 45%, var(--border))",
            borderRadius: 7,
            background: "var(--bg-panel)",
            color: "var(--accent)",
            boxShadow: "0 10px 30px rgba(0,0,0,0.2)",
            cursor: "pointer",
            textAlign: "left",
            fontSize: 12,
          }}
        >
          {subagentActionSuccess}
        </button>
      )}
      {subagentActionError && (
        <button
          type="button"
          role="alert"
          onClick={() => setSubagentActionError(null)}
          style={{
            position: "fixed",
            right: 18,
            bottom: 18,
            zIndex: 1100,
            maxWidth: 420,
            padding: "10px 12px",
            border: "1px solid rgba(220,38,38,0.45)",
            borderRadius: 7,
            background: "var(--bg-panel)",
            color: "#dc2626",
            boxShadow: "0 10px 30px rgba(0,0,0,0.2)",
            cursor: "pointer",
            textAlign: "left",
            fontSize: 12,
          }}
        >
          {subagentActionError}
        </button>
      )}
      {subagentActionDialog && (
        <SubagentActionDialog
          action={subagentActionDialog.action}
          session={subagentActionDialog.session}
          parentSessionId={subagentActionDialog.parentSessionId}
          onClose={() => setSubagentActionDialog(null)}
          onChanged={() => setRefreshKey((key) => key + 1)}
          onOpenSession={handleOpenSession}
        />
      )}
      <SubagentLaunchDialog
        open={subagentLaunch !== null}
        parentSessionId={subagentLaunch?.parent.id ?? null}
        cwd={subagentLaunch?.parent.cwd ?? null}
        initialArgs={subagentLaunch?.args ?? ""}
        onClose={() => setSubagentLaunch(null)}
        onStarted={handleSubagentStarted}
        onManageProfiles={handleManageAgentProfiles}
      />
      {searchOpen && (
        <SessionSearch
          sessions={sessionsWithSelection}
          onClose={closeSearch}
          onSelectSession={(session, entryId, blockIndex) => {
            setSettingsSection(null);
            handleSelectSession(session, false, entryId, blockIndex);
          }}
        />
      )}
      {settingsSection && (
        <SettingsPanel
          cwd={projectTrustCwd}
          sessionId={selectedSession?.id ?? null}
          initialSection={settingsSection}
          quoteSelectionEnabled={quoteSelectionEnabled}
          onQuoteSelectionChange={handleQuoteSelectionChange}
          onClose={() => {
            setSettingsSection(null);
            setModelsRefreshKey((key) => key + 1);
          }}
          onSessionReloaded={() => setSessionKey((key) => key + 1)}
          onOpenSession={(sessionId) => void handleOpenSession(sessionId)}
        />
      )}
      {projectTrustDialogOpen && projectTrustCwd && (
        <ProjectTrustDialog
          cwd={projectTrustCwd}
          busy={projectTrustBusy}
          error={projectTrustError}
          onCancel={() => {
            if (!projectTrustBusy) setProjectTrustDialogOpen(false);
          }}
          onConfirm={() => void handleTrustProject()}
        />
      )}
    </>
  );
}
