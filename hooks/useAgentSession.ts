"use client";

import { attachmentMessagePreview } from "@/lib/chat-attachments";

import {
  useState,
  useCallback,
  useRef,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
} from "react";
import type {
  AgentMessage,
  BlockingExtensionUiRequest,
  ExtensionStatusItem,
  ExtensionUiRequest,
  ExtensionWidgetItem,
  SessionInfo,
  SessionTreeNode,
  ToolResultMessage,
  UserMessage,
} from "@/lib/types";
import { isBlockingExtensionUiRequest } from "@/lib/browser-notifications";
import { normalizeToolCalls } from "@/lib/normalize";
import { isPromptRejectedError, sendAgentCommand } from "@/lib/agent-client";
import { clearDraft, rekeyDraft, restoreDraftSubmission } from "@/lib/draft-store";
import type { ToolEntry } from "@/lib/tool-types";
import {
  DEFAULT_SESSION_APPROVAL_MODE,
  DEFAULT_SESSION_THINKING_LEVEL,
} from "@/lib/session-defaults";
import type { SessionStatsInfo } from "@/lib/pi-types";
import type { SessionGoal, SessionGoalAction } from "@/lib/session-goal";
import type { SandboxOverride, SandboxPolicy } from "@/lib/sandbox/types";
import type { ApprovalMode } from "@/lib/session-approval";
import { mergeSessionStats, type SessionFileStats } from "@/lib/session-stats";
import {
  isNonRenderedSystemMessage,
  reconcileDeliveredUserMessage,
  userMessageKey,
} from "@/lib/prompt-recovery";
import { AgentEventConnection } from "@/lib/agent-event-connection";
import { getToolExecutionProgress } from "@/lib/tool-execution-progress";
import { visibleSideConversationContext } from "@/lib/side-display";
import {
  CHAT_SCROLL_REATTACH_TOLERANCE,
  CHAT_SCROLL_TAIL_TOLERANCE,
  getLiveFollowAttached,
  isScrollAtTail,
  VISIBLE_PAGE_SIZE,
} from "@/lib/chat-lazy-load";
import {
  INITIAL_STREAMING_STATE,
  streamReducer,
  type ClientAssistantMessageEvent,
} from "@/lib/streaming-message";

export interface SessionData {
  sessionId: string;
  filePath: string;
  totalActiveMs: number;
  tree: SessionTreeNode[];
  leafId: string | null;
  toolNames?: string[];
  approvalMode?: ApprovalMode;
  goal: SessionGoal | null;
  context: {
    messages: AgentMessage[];
    entryIds: string[];
    oldestEntryId: string | null;
    hasMore: boolean;
    thinkingLevel: string;
    model: { provider: string; modelId: string } | null;
  };
  /** Cumulative usage over ALL session-file entries (incl. compacted history). */
  stats?: SessionFileStats;
  /** Current active-branch context window usage, computed from live or persisted state. */
  contextUsage?: { percent: number | null; contextWindow: number; tokens: number | null } | null;
}

interface AgentEvent {
  type: string;
  [key: string]: unknown;
}

interface CompactCommandResult {
  tokensBefore?: number;
  estimatedTokensAfter?: number;
}

interface LastAssistantTextResponse {
  text?: string;
}

type AgentStateResponse = {
  model?: { provider: string; id: string };
  contextUsage?: { percent: number | null; contextWindow: number; tokens: number | null } | null;
  systemPrompt?: string;
  thinkingLevel?: string;
  isStreaming?: boolean;
  isPromptRunning?: boolean;
  isBashRunning?: boolean;
  isCompacting?: boolean;
  extensionStatuses?: ExtensionStatusItem[];
  extensionWidgets?: ExtensionWidgetItem[];
  queuedMessages?: { steering?: string[]; followUp?: string[] } | null;
  sandbox?: { override: SandboxOverride; effective: SandboxPolicy };
  approvalMode?: ApprovalMode;
};

export interface QueuedMessages {
  steering: string[];
  followUp: string[];
}

function normalizeQueuedMessages(
  q?: { steering?: string[]; followUp?: string[] } | null,
): QueuedMessages {
  return { steering: q?.steering ?? [], followUp: q?.followUp ?? [] };
}

type ExtensionUiDialogRequest = Extract<
  ExtensionUiRequest,
  { method: "select" | "confirm" | "input" | "editor" }
>;
type ExtensionUiCustomRequest = Extract<ExtensionUiRequest, { method: "custom" }>;
export type NoticeType = "info" | "success" | "warning" | "error";

export type NoticeItem = {
  id: string;
  message: string;
  type: NoticeType;
  exiting?: boolean;
};

type NoticeState = {
  visible: NoticeItem[];
  pending: NoticeItem[];
};

type NoticeAction =
  | { type: "add"; notice: NoticeItem }
  | { type: "mark_oldest_exiting" }
  | { type: "remove"; id: string };

export type AgentPhase =
  | { kind: "waiting_model" }
  | { kind: "running_command" }
  | { kind: "running_tools"; tools: { id: string; name: string; progress?: string }[] }
  | null;

export interface CompactResultInfo {
  reason: "manual" | "threshold" | "overflow" | "auto" | string;
  tokensBefore: number;
  estimatedTokensAfter: number;
}

export interface SlashCommandInfo {
  name: string;
  description?: string;
  source: "extension" | "prompt" | "skill";
  sourceInfo?: {
    path: string;
    source: string;
    scope: "user" | "project" | "temporary";
    origin: "package" | "top-level";
    baseDir?: string;
  };
}

export type BuiltinSlashCommandResult =
  | { handled: false }
  | {
      handled: true;
      message?: string;
      error?: string;
      action?: "openSessionStats" | "openSubagentDialog";
    };

export interface UseAgentSessionOptions {
  session: SessionInfo | null;
  sessionRunning?: boolean;
  newSessionCwd: string | null;
  /** True when starting an independent chat whose ~/pi-chats/<uuid> workspace is allocated lazily. */
  newSessionPending?: boolean;
  /** null is an explicit Recent chat; undefined preserves legacy callers. */
  newSessionProjectId?: string | null;
  newSessionDraftKey: string | null;
  /** Project defaults used to render Sandbox controls before a Session exists. */
  newSessionSandbox?: { projectRoot: string; mode: SandboxPolicy["mode"]; network: boolean } | null;
  onAgentEnd?: () => void;
  onAttentionNeeded?: (request: BlockingExtensionUiRequest) => void;
  onSessionCreated?: (session: SessionInfo, sourceDraftKey: string) => void;
  onSessionForked?: (newSessionId: string) => void;
  onHandoffPrepared?: (summary: string, visibleCommand: string) => void;
  onHandoffPreparingChange?: (preparing: boolean) => void;
  onSideConversationRequested?: (prompt: string, leafId: string | null) => Promise<void>;
  onSubagentRequested?: (args: string) => void;
  modelsRefreshKey?: number;
  chatInputRef?: React.RefObject<ChatInputHandle | null>;
  onBranchDataChange?: (
    tree: SessionTreeNode[],
    activeLeafId: string | null,
    onLeafChange: (leafId: string | null) => void,
  ) => void;
  onSystemPromptChange?: (prompt: string | null) => void;
  onSystemToolsChange?: (tools: ToolEntry[] | null) => void;
  /** Registers an action that lazily starts the session and loads its prompt and tools. */
  onSystemInfoLoaderChange?: (loader: (() => Promise<void>) | null) => void;
  /** Registers an action that updates the active tools for the current session. */
  onSystemToolsUpdaterChange?: (
    updater: ((toolNames: string[] | null) => Promise<void>) | null,
  ) => void;
  onSessionStatsPanelOpen?: () => void;
  deferInitialScroll?: boolean;
}

export type ThinkingLevelOption =
  "auto" | "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

const PROMPT_SETTLE_INITIAL_DELAY_MS = 800;
const PROMPT_SETTLE_POLL_MS = 600;
const PROMPT_SETTLE_MAX_MS = 20_000;
const EVENT_STREAM_IDLE_GRACE_MS = 30_000;
const AGENT_STATE_RECONCILE_MS = 15_000;
const BASH_STATE_RECONCILE_MS = 1_000;
const EVENT_STREAM_READY_TIMEOUT_MS = 60_000;
const EVENT_STREAM_RECONNECT_DELAY_MS = 1_000;
const SESSION_LEASE_RENEW_INTERVAL_MS = 30_000;
// Retry temporary model-list failures without requiring a page refresh.
const MODELS_RETRY_DELAYS_MS = [2_000, 5_000, 10_000];
const MAX_NOTICES = 5;
const NOTICE_VISIBLE_MS = 5000;
const NOTICE_EXIT_ANIMATION_MS = 180;
function createNoticeId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function markOldestNoticeExiting(notices: NoticeItem[]): NoticeItem[] {
  const index = notices.findIndex((notice) => !notice.exiting);
  if (index === -1) return notices;
  return notices.map((notice, i) => (i === index ? { ...notice, exiting: true } : notice));
}

function fillPendingNotices(visible: NoticeItem[], pending: NoticeItem[]): NoticeState {
  let nextVisible = visible;
  let nextPending = pending;
  while (nextPending.length > 0 && nextVisible.length < MAX_NOTICES) {
    const [next, ...rest] = nextPending;
    nextVisible = [...nextVisible, next];
    nextPending = rest;
  }
  if (nextPending.length > 0 && !nextVisible.some((notice) => notice.exiting)) {
    nextVisible = markOldestNoticeExiting(nextVisible);
  }
  return { visible: nextVisible, pending: nextPending };
}

function noticeReducer(state: NoticeState, action: NoticeAction): NoticeState {
  switch (action.type) {
    case "add": {
      if (state.visible.some((notice) => notice.exiting) || state.visible.length >= MAX_NOTICES) {
        return {
          visible: state.visible.some((notice) => notice.exiting)
            ? state.visible
            : markOldestNoticeExiting(state.visible),
          pending: [...state.pending, action.notice],
        };
      }
      return { ...state, visible: [...state.visible, action.notice] };
    }
    case "mark_oldest_exiting":
      return { ...state, visible: markOldestNoticeExiting(state.visible) };
    case "remove": {
      const visible = state.visible.filter((notice) => notice.id !== action.id);
      return fillPendingNotices(visible, state.pending);
    }
    default:
      return state;
  }
}

function readCompactResult(result: unknown, reason: string): CompactResultInfo | null {
  if (!result || typeof result !== "object") return null;
  const r = result as CompactCommandResult;
  if (typeof r.tokensBefore !== "number" || typeof r.estimatedTokensAfter !== "number") return null;
  return { reason, tokensBefore: r.tokensBefore, estimatedTokensAfter: r.estimatedTokensAfter };
}

export interface ChatInputHandle {
  insertText: (text: string) => void;
  insertIfEmpty: (content: string) => void;
  replaceMessage: (message: UserMessage) => void;
  prependText: (text: string) => void;
  addImages: (files: File[]) => void;
  rekeyDraft: (previousKey: string, nextKey: string) => void;
  restoreSubmission: (
    text: string,
    images?: Array<{ data: string; mimeType: string }>,
    targetDraftKey?: string,
  ) => void;
}

export interface AttachedImage {
  data: string;
  mimeType: string;
  previewUrl: string;
}

type SelectedModel = { provider: string; modelId: string };
type ModelEntry = { id: string; name: string; provider: string; contextWindow?: number };
type ModelsResponse = {
  models: Record<string, string>;
  modelList?: ModelEntry[];
  defaultModel?: SelectedModel | null;
  thinkingLevels?: Record<string, string[]>;
  thinkingLevelMaps?: Record<string, Record<string, string | null>>;
  thinkingLevelPins?: Record<string, string>;
  modelError?: string;
  modelScopeWarnings?: string[];
};

type SlashCommandsResponse = {
  commands?: SlashCommandInfo[];
};

export function useAgentSession(opts: UseAgentSessionOptions) {
  const {
    session,
    newSessionCwd,
    newSessionPending = false,
    newSessionProjectId,
    newSessionDraftKey,
    onAgentEnd,
    onAttentionNeeded,
    onSessionCreated,
    onSessionForked,
    onHandoffPrepared,
    onHandoffPreparingChange,
    onSideConversationRequested,
    onSubagentRequested,
    modelsRefreshKey,
    onBranchDataChange,
    onSystemPromptChange,
    onSystemToolsChange,
    onSystemInfoLoaderChange,
    onSystemToolsUpdaterChange,
    onSessionStatsPanelOpen,
  } = opts;

  const isNew = session === null && (newSessionCwd !== null || newSessionPending);
  const [allocatedNewSessionCwd, setAllocatedNewSessionCwd] = useState<string | null>(null);
  const resolvedNewSessionCwd = newSessionCwd ?? allocatedNewSessionCwd;
  const resolvedNewSessionCwdRef = useRef<string | null>(resolvedNewSessionCwd);
  resolvedNewSessionCwdRef.current = resolvedNewSessionCwd;

  const [data, setData] = useState<SessionData | null>(null);
  const [loading, setLoading] = useState(!isNew);
  const [error, setError] = useState<string | null>(null);
  const [activeLeafId, setActiveLeafId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AgentMessage[]>([]);
  const [activeToolResults, setActiveToolResults] = useState<Map<string, ToolResultMessage>>(
    new Map(),
  );
  const [entryIds, setEntryIds] = useState<string[]>([]);
  const [historyCursor, setHistoryCursor] = useState<string | null>(null);
  const [hasEarlierMessages, setHasEarlierMessages] = useState(false);
  const [streamState, dispatch] = useReducer(streamReducer, INITIAL_STREAMING_STATE);
  const [agentRunning, setAgentRunning] = useState(false);
  const [bashRunning, setBashRunning] = useState(false);
  const [pendingBash, setPendingBash] = useState<{
    command: string;
    excludeFromContext: boolean;
  } | null>(null);
  const [modelNames, setModelNames] = useState<Record<string, string>>({});
  const [modelList, setModelList] = useState<ModelEntry[]>([]);
  const [modelError, setModelError] = useState<string | null>(null);
  const [modelScopeWarnings, setModelScopeWarnings] = useState<string[]>([]);
  const [modelThinkingLevels, setModelThinkingLevels] = useState<Record<string, string[]>>({});
  const [modelThinkingLevelMaps, setModelThinkingLevelMaps] = useState<
    Record<string, Record<string, string | null>>
  >({});
  const [newSessionModel, setNewSessionModel] = useState<SelectedModel | null>(null);
  const [newSessionDefaultModel, setNewSessionDefaultModel] = useState<SelectedModel | null>(null);
  const [sessionTools, setSessionTools] = useState<ToolEntry[] | null>(null);
  const [toolsLoading, setToolsLoading] = useState(false);
  const [toolsChanging, setToolsChanging] = useState(false);
  const [thinkingLevel, setThinkingLevel] = useState<ThinkingLevelOption>(
    isNew ? DEFAULT_SESSION_THINKING_LEVEL : "auto",
  );
  const [sandbox, setSandbox] = useState<{
    override: SandboxOverride;
    effective: SandboxPolicy;
  } | null>(() =>
    isNew && (newSessionCwd || newSessionPending)
      ? {
          override: "inherit",
          effective: {
            mode: opts.newSessionSandbox?.mode ?? "off",
            projectRoot: opts.newSessionSandbox?.projectRoot ?? newSessionCwd ?? "",
            network: opts.newSessionSandbox?.network ?? false,
          },
        }
      : null,
  );
  const [sandboxChanging, setSandboxChanging] = useState(false);
  const [sandboxError, setSandboxError] = useState<string | null>(null);
  const [approvalMode, setApprovalMode] = useState<ApprovalMode>(DEFAULT_SESSION_APPROVAL_MODE);
  const [approvalChanging, setApprovalChanging] = useState(false);
  const [retryInfo, setRetryInfo] = useState<{
    attempt: number;
    maxAttempts: number;
    errorMessage?: string;
  } | null>(null);
  const [contextUsage, setContextUsage] = useState<{
    percent: number | null;
    contextWindow: number;
    tokens: number | null;
  } | null>(null);
  const contextUsageRef = useRef(contextUsage);
  contextUsageRef.current = contextUsage;
  const modelListRef = useRef(modelList);
  modelListRef.current = modelList;
  const [systemPrompt, setSystemPrompt] = useState<string | null>(null);
  const [forkingEntryId, setForkingEntryId] = useState<string | null>(null);
  const [currentModelOverride, setCurrentModelOverride] = useState<{
    provider: string;
    modelId: string;
  } | null>(null);
  const [liveModel, setLiveModel] = useState<{ provider: string; modelId: string } | null>(null);
  const [pendingModel, setPendingModel] = useState<{ provider: string; modelId: string } | null>(
    null,
  );
  const [modelSwitching, setModelSwitching] = useState(false);
  const [isCompacting, setIsCompacting] = useState(false);
  const [compactError, setCompactError] = useState<string | null>(null);
  const [compactResult, setCompactResult] = useState<CompactResultInfo | null>(null);
  const [agentPhase, setAgentPhase] = useState<AgentPhase>(null);
  const [promptAnchorActive, setPromptAnchorActive] = useState(false);
  const promptAnchorIdRef = useRef(0);
  const [slashCommands, setSlashCommands] = useState<SlashCommandInfo[]>([]);
  const [slashCommandsLoading, setSlashCommandsLoading] = useState(false);
  const [noticeState, dispatchNotice] = useReducer(noticeReducer, { visible: [], pending: [] });
  const [sessionStatsOverride, setSessionStatsOverride] = useState<SessionStatsInfo | null>(null);
  const [extensionDialog, setExtensionDialog] = useState<ExtensionUiDialogRequest | null>(null);
  const [extensionCustomUi, setExtensionCustomUi] = useState<ExtensionUiCustomRequest | null>(null);
  const [extensionStatuses, setExtensionStatuses] = useState<ExtensionStatusItem[]>([]);
  const [extensionWidgets, setExtensionWidgets] = useState<ExtensionWidgetItem[]>([]);
  const [queuedMessages, setQueuedMessages] = useState<QueuedMessages>({
    steering: [],
    followUp: [],
  });

  const eventConnectionRef = useRef<AgentEventConnection | null>(null);
  const eventStreamGraceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const eventStreamGraceGenerationRef = useRef(0);
  const eventStreamGraceActiveRef = useRef(false);
  const sessionIdRef = useRef<string | null>(session?.id ?? null);
  const sessionPropIdRef = useRef<string | null>(session?.id ?? null);
  const agentRunningRef = useRef(false);
  const sdkAgentActiveRef = useRef(false);
  const rpcPromptPendingRef = useRef(false);
  const notifiedPromptRunIdRef = useRef(-1);
  const bashRunningRef = useRef(false);
  const bashRecoveryIdRef = useRef(0);
  const handleAgentEventRef = useRef<((event: AgentEvent) => void) | null>(null);
  const initialScrollDoneRef = useRef(Boolean(opts.deferInitialScroll));
  const lastUserMsgRef = useRef<HTMLDivElement | null>(null);
  const pendingScrollToUserRef = useRef(false);
  const pendingBranchScrollRef = useRef(false);
  const isNearBottomRef = useRef(true);
  const previousScrollTopRef = useRef(0);
  const previousScrollHeightRef = useRef(0);
  const liveFollowFrameRef = useRef<number | null>(null);
  const executeBashRef =
    useRef<(command: string, excludeFromContext: boolean) => Promise<void> | undefined>(undefined);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const ensuringNewSessionRef = useRef<Promise<string | null> | null>(null);
  const newSessionPromotedRef = useRef(false);
  const newSessionModelOverrideRef = useRef<SelectedModel | null>(null);
  const thinkingLevelOverrideRef = useRef<Exclude<ThinkingLevelOption, "auto"> | null>(
    isNew ? DEFAULT_SESSION_THINKING_LEVEL : null,
  );
  const thinkingLevelUserSelectedRef = useRef(false);
  const promptRunIdRef = useRef(0);
  const optimisticUserMessageKeyRef = useRef<string | null>(null);
  const modelSwitchPendingRef = useRef(false);
  const draftKeyAliasesRef = useRef(new Map<string, string>());
  const sessionHookMountedRef = useRef(true);
  const loadedMessageCountRef = useRef(0);
  const deferInitialScrollRef = useRef(Boolean(opts.deferInitialScroll));

  sessionPropIdRef.current = session?.id ?? null;
  loadedMessageCountRef.current = messages.length;
  deferInitialScrollRef.current = Boolean(opts.deferInitialScroll);

  if (!eventConnectionRef.current) {
    eventConnectionRef.current = new AgentEventConnection({
      createSource: (sid) => new EventSource(`/api/agent/${encodeURIComponent(sid)}/events`),
      onEvent: (event) => handleAgentEventRef.current?.(event as AgentEvent),
      shouldMaintain: (sid) =>
        sessionHookMountedRef.current &&
        sessionIdRef.current === sid &&
        (agentRunningRef.current ||
          eventStreamGraceActiveRef.current ||
          sessionPropIdRef.current === sid),
      readinessTimeoutMs: EVENT_STREAM_READY_TIMEOUT_MS,
      reconnectDelayMs: EVENT_STREAM_RECONNECT_DELAY_MS,
      onUnexpectedError: (error) => {
        console.error("Failed to maintain the agent event stream:", error);
      },
    });
  }

  const existingSessionId = session?.id;

  useLayoutEffect(() => {
    if (!existingSessionId && (!isNew || sessionIdRef.current)) return;
    setSessionTools(null);
    onSystemToolsChange?.(null);
  }, [existingSessionId, isNew, onSystemToolsChange]);

  useEffect(() => {
    setSandboxError(null);
    if (!existingSessionId) {
      if (isNew && (resolvedNewSessionCwd || newSessionPending) && !sessionIdRef.current) {
        setSandbox({
          override: "inherit",
          effective: {
            mode: opts.newSessionSandbox?.mode ?? "off",
            projectRoot: opts.newSessionSandbox?.projectRoot ?? resolvedNewSessionCwd ?? "",
            network: opts.newSessionSandbox?.network ?? false,
          },
        });
      } else if (!isNew) {
        setSandbox(null);
      }
      return;
    }
    let active = true;
    const loadSandbox = () => {
      fetch(`/api/sessions/${encodeURIComponent(existingSessionId)}/sandbox`)
        .then(async (response) => {
          const body = (await response.json()) as {
            override?: SandboxOverride;
            effective?: SandboxPolicy;
            error?: string;
          };
          if (!response.ok || !body.override || !body.effective)
            throw new Error(body.error ?? `HTTP ${response.status}`);
          if (active) setSandbox({ override: body.override, effective: body.effective });
        })
        .catch((cause) => {
          if (active) setSandboxError(cause instanceof Error ? cause.message : String(cause));
        });
    };
    loadSandbox();
    window.addEventListener("pi-web:sandbox-changed", loadSandbox);
    return () => {
      active = false;
      window.removeEventListener("pi-web:sandbox-changed", loadSandbox);
    };
  }, [existingSessionId, isNew, newSessionPending, opts.newSessionSandbox, resolvedNewSessionCwd]);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = "smooth") => {
    const container = scrollContainerRef.current;
    if (!container) return;
    // Scroll the chat container itself instead of scrolling a sentinel element
    // into view: that propagates to every scrollable ancestor, and on mobile
    // the keyboard-shifted document layer visibly jumps the whole app while
    // streaming content follows the tail.
    container.scrollTo({ top: container.scrollHeight, behavior });
    previousScrollTopRef.current = container.scrollTop;
    previousScrollHeightRef.current = container.scrollHeight;
  }, []);

  const currentModel =
    currentModelOverride ?? liveModel ?? data?.context.model ?? pendingModel ?? null;
  const displayModel = isNew
    ? (newSessionModel ?? newSessionDefaultModel)
    : (currentModel ?? (data?.context.messages.length === 0 ? newSessionDefaultModel : null));
  const composerDraftKey = session?.id ?? newSessionDraftKey ?? undefined;

  const syncLiveModel = useCallback((state?: AgentStateResponse) => {
    setLiveModel(state?.model ? { provider: state.model.provider, modelId: state.model.id } : null);
  }, []);

  const resolveComposerDraftKey = useCallback((key: string | undefined) => {
    if (!key) return undefined;
    let resolved = key;
    const visited = new Set<string>();
    while (!visited.has(resolved)) {
      visited.add(resolved);
      const next = draftKeyAliasesRef.current.get(resolved);
      if (!next) break;
      resolved = next;
    }
    return resolved;
  }, []);

  const restoreSubmission = useCallback(
    (text: string, images: AttachedImage[] | undefined, targetDraftKey: string | undefined) => {
      const draftImages = images?.map(({ data, mimeType }) => ({ data, mimeType }));
      const destinationDraftKey = resolveComposerDraftKey(targetDraftKey);
      if (
        !sessionHookMountedRef.current &&
        !newSessionPromotedRef.current &&
        targetDraftKey === newSessionDraftKey
      )
        return;
      const input = opts.chatInputRef?.current;
      if (input) {
        input.restoreSubmission(text, draftImages, destinationDraftKey);
      } else if (destinationDraftKey) {
        restoreDraftSubmission(destinationDraftKey, text, draftImages);
      }
    },
    [newSessionDraftKey, opts.chatInputRef, resolveComposerDraftKey],
  );

  const sessionStats = useMemo(() => {
    if (sessionStatsOverride) {
      return {
        ...sessionStatsOverride,
        totalActiveMs: data?.totalActiveMs,
        ...(contextUsage ? { contextUsage } : {}),
      };
    }
    const fileStats = data?.stats;
    const stats = mergeSessionStats(fileStats, data?.context.messages ?? [], messages);
    if (stats.tokens.total === 0 && messages.length === 0 && !fileStats) return null;
    return {
      sessionFile: data?.filePath || undefined,
      sessionId: sessionIdRef.current ?? session?.id ?? "",
      sessionName: session?.name,
      ...stats,
      totalActiveMs: data?.totalActiveMs,
      ...(contextUsage ? { contextUsage } : {}),
    } satisfies SessionStatsInfo;
  }, [
    messages,
    sessionStatsOverride,
    contextUsage,
    data?.context.messages,
    data?.filePath,
    data?.totalActiveMs,
    data?.stats,
    session?.id,
    session?.name,
  ]);

  const loadSession = useCallback(
    async (sid: string, showLoading = false, includeState = false) => {
      let messagesLoaded = false;
      try {
        if (showLoading) setLoading(true);
        const params = new URLSearchParams({ deferThinking: "1", deferMedia: "1" });
        if (!showLoading && loadedMessageCountRef.current > VISIBLE_PAGE_SIZE) {
          params.set("tail", String(Math.min(loadedMessageCountRef.current + 20, 1000)));
        }
        const res = await fetch(`/api/sessions/${encodeURIComponent(sid)}?${params}`);
        if (res.status === 404) {
          if (showLoading) {
            setData(null);
            setActiveLeafId(null);
            setMessages([]);
            setEntryIds([]);
            setHistoryCursor(null);
            setHasEarlierMessages(false);
            setError(null);
          }
          return null;
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const d = (await res.json()) as SessionData;
        if (sessionIdRef.current !== sid) return null;
        const persistedEntryIds = d.context.entryIds ?? [];
        const visibleContext =
          session?.relation?.kind === "side"
            ? visibleSideConversationContext(d.context.messages, persistedEntryIds)
            : { messages: d.context.messages, entryIds: persistedEntryIds };
        setData(d);
        setActiveLeafId(d.leafId);
        setMessages(visibleContext.messages);
        setEntryIds(visibleContext.entryIds);
        setHistoryCursor(session?.relation?.kind === "side" ? null : d.context.oldestEntryId);
        setHasEarlierMessages(session?.relation?.kind === "side" ? false : d.context.hasMore);
        setApprovalMode(d.approvalMode ?? "ask");
        setCurrentModelOverride((current) => (modelSwitchPendingRef.current ? current : null));
        setError(null);
        if (d.contextUsage !== undefined) {
          setContextUsage(d.contextUsage ?? null);
        }
        if (d.context.thinkingLevel && d.context.thinkingLevel !== "off") {
          setThinkingLevel(d.context.thinkingLevel as ThinkingLevelOption);
        }

        messagesLoaded = true;
        if (showLoading) setLoading(false);
        if (!includeState) return null;

        try {
          const stateRes = await fetch(`/api/sessions/${encodeURIComponent(sid)}/state`);
          if (!stateRes.ok) throw new Error(`HTTP ${stateRes.status}`);
          const agentState = (await stateRes.json()) as {
            running: boolean;
            state?: AgentStateResponse;
          };
          if (sessionIdRef.current !== sid) return null;

          const liveState = agentState.state;
          syncLiveModel(liveState);
          if (liveState) {
            if (
              liveState.contextUsage !== undefined &&
              (liveState.contextUsage !== null || d.contextUsage == null)
            ) {
              setContextUsage(liveState.contextUsage ?? null);
            }
            if (liveState.systemPrompt !== undefined)
              setSystemPrompt(liveState.systemPrompt ?? null);
            if (liveState.thinkingLevel !== undefined)
              setThinkingLevel((liveState.thinkingLevel as ThinkingLevelOption) ?? "auto");
            if (liveState.sandbox !== undefined) setSandbox(liveState.sandbox);
            if (liveState.approvalMode !== undefined) setApprovalMode(liveState.approvalMode);
            if (liveState.extensionStatuses !== undefined)
              setExtensionStatuses(liveState.extensionStatuses ?? []);
            if (liveState.extensionWidgets !== undefined)
              setExtensionWidgets(liveState.extensionWidgets ?? []);
            if (liveState.queuedMessages !== undefined)
              setQueuedMessages(normalizeQueuedMessages(liveState.queuedMessages));
          } else if (!agentState.running) {
            setQueuedMessages({ steering: [], followUp: [] });
          }
          return agentState;
        } catch (e) {
          console.error("Failed to load agent state:", e);
          return null;
        }
      } catch (e) {
        setError(String(e));
        return null;
      } finally {
        if (showLoading && !messagesLoaded) setLoading(false);
      }
    },
    [session?.relation?.kind, syncLiveModel],
  );

  const loadContext = useCallback(
    async (
      sid: string,
      leafId: string | null,
      before?: string | null,
      options?: { tail?: number; signal?: AbortSignal },
    ) => {
      try {
        const params = new URLSearchParams({ deferThinking: "1", deferMedia: "1" });
        if (leafId) params.set("leafId", leafId);
        // Page upward: ask the server for the `tail` ancestors preceding `before`,
        // then prepend them. Omitting `before` fetches the most-recent `tail`.
        if (before) params.set("before", before);
        if (options?.tail) params.set("tail", String(options.tail));
        const url = `/api/sessions/${encodeURIComponent(sid)}/context?${params}`;
        const res = await fetch(url, { signal: options?.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const d = (await res.json()) as {
          context: SessionData["context"];
          contextUsage?: {
            percent: number | null;
            contextWindow: number;
            tokens: number | null;
          } | null;
        };
        if (
          sessionIdRef.current !== sid ||
          options?.signal?.aborted ||
          !sessionHookMountedRef.current
        )
          return;
        if (!before && d.contextUsage !== undefined) {
          setContextUsage(d.contextUsage ?? null);
        }
        setHistoryCursor(d.context.oldestEntryId);
        setHasEarlierMessages(d.context.hasMore);
        setData((prev) => {
          if (!prev || prev.sessionId !== sid) return prev;
          const context = before
            ? {
                ...prev.context,
                messages: [...d.context.messages, ...prev.context.messages],
                entryIds: [...d.context.entryIds, ...prev.context.entryIds],
                oldestEntryId: d.context.oldestEntryId,
                hasMore: d.context.hasMore,
              }
            : d.context;
          return { ...prev, context };
        });
        if (before) {
          // Older page: prepend so scroll position stays anchored.
          setMessages((prev) => [...d.context.messages, ...prev]);
          setEntryIds((prev) => [...d.context.entryIds, ...prev]);
        } else {
          setMessages(d.context.messages);
          setEntryIds(d.context.entryIds ?? []);
        }
        return d.context;
      } catch (e) {
        if (!options?.signal?.aborted) console.error("Failed to load context:", e);
      }
    },
    [],
  );

  const loadTools = useCallback(
    async (sid: string) => {
      setToolsLoading(true);
      try {
        const tools = await sendAgentCommand<ToolEntry[]>(sid, { type: "get_tools" });
        if (!tools || !sessionHookMountedRef.current || sessionIdRef.current !== sid) return null;
        setSessionTools(tools);
        onSystemToolsChange?.(tools);
        return tools;
      } catch (e) {
        console.error("Failed to load tools:", e);
        return null;
      } finally {
        if (sessionHookMountedRef.current) setToolsLoading(false);
      }
    },
    [onSystemToolsChange],
  );

  const promoteNewSession = useCallback(
    (messageCount = 0, firstMessage = "(no messages)") => {
      const sid = sessionIdRef.current;
      const effectiveCwd = resolvedNewSessionCwdRef.current;
      if (!isNew || !effectiveCwd || !sid || newSessionPromotedRef.current) return;
      newSessionPromotedRef.current = true;
      const provisionalDraftKey = newSessionDraftKey;
      if (!provisionalDraftKey) return;
      if (provisionalDraftKey !== sid) {
        draftKeyAliasesRef.current.set(provisionalDraftKey, sid);
        const input = opts.chatInputRef?.current;
        if (input) input.rekeyDraft(provisionalDraftKey, sid);
        else rekeyDraft(provisionalDraftKey, sid);
      }
      onSessionCreated?.(
        {
          id: sid,
          path: "",
          cwd: effectiveCwd,
          name: undefined,
          created: new Date().toISOString(),
          modified: new Date().toISOString(),
          messageCount,
          firstMessage: attachmentMessagePreview(firstMessage),
          ...(newSessionProjectId !== undefined ? { projectId: newSessionProjectId } : {}),
          transient: true,
        },
        provisionalDraftKey,
      );
    },
    [isNew, newSessionProjectId, newSessionDraftKey, onSessionCreated, opts.chatInputRef],
  );

  const ensureNewSession = useCallback(async () => {
    if (sessionIdRef.current) return sessionIdRef.current;
    const targetCwd = resolvedNewSessionCwdRef.current;
    if (!isNew || (!targetCwd && !newSessionPending)) return sessionIdRef.current;
    if (ensuringNewSessionRef.current) return ensuringNewSessionRef.current;

    const promise = (async () => {
      // Only send explicit user overrides. The server resolves the current
      // enabledModels scope atomically with AgentSession construction.
      const selectedModel = newSessionModelOverrideRef.current;
      const selectedThinkingLevel = thinkingLevelOverrideRef.current;
      if (selectedModel) setPendingModel(selectedModel);
      const res = await fetch("/api/agent/new", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(targetCwd ? { cwd: targetCwd } : { allocateWorkspace: true }),
          type: "ensure_session",
          ...(newSessionProjectId !== undefined ? { projectId: newSessionProjectId } : {}),
          ...(selectedModel
            ? { provider: selectedModel.provider, modelId: selectedModel.modelId }
            : {}),
          ...(selectedThinkingLevel ? { thinkingLevel: selectedThinkingLevel } : {}),
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const result = (await res.json()) as {
        sessionId: string;
        cwd?: string;
        model?: SelectedModel | null;
        thinkingLevel?: ThinkingLevelOption;
      };
      const realId = result.sessionId;
      sessionIdRef.current = realId;
      if (result.cwd) {
        resolvedNewSessionCwdRef.current = result.cwd;
        setAllocatedNewSessionCwd(result.cwd);
      }
      if (result.model && newSessionModelOverrideRef.current === selectedModel) {
        setPendingModel(result.model);
        if (!selectedModel) setNewSessionDefaultModel(result.model);
      }
      if (result.thinkingLevel && thinkingLevelOverrideRef.current === selectedThinkingLevel) {
        setThinkingLevel(result.thinkingLevel);
      }
      return realId;
    })();

    ensuringNewSessionRef.current = promise;
    try {
      return await promise;
    } finally {
      ensuringNewSessionRef.current = null;
    }
  }, [isNew, newSessionPending, newSessionProjectId]);

  const ensureSessionForAttachments = useCallback(async () => {
    const sid = sessionIdRef.current ?? (await ensureNewSession());
    if (!sid) return null;
    return { sessionId: sid, cwd: session?.cwd ?? resolvedNewSessionCwdRef.current };
  }, [ensureNewSession, session?.cwd]);

  const loadSessionTools = useCallback(async () => {
    const sid = sessionIdRef.current ?? (await ensureNewSession());
    if (!sid) return null;
    return loadTools(sid);
  }, [ensureNewSession, loadTools]);

  // Opening the System or Tools panel may initialize an otherwise dormant
  // session. This is deliberately a non-prompt command: it creates no message
  // or model run, but lets users inspect the exact prompt before sending one.
  const loadSystemInfo = useCallback(async () => {
    const sid = sessionIdRef.current ?? (await ensureNewSession());
    if (!sid) return;

    const [state] = await Promise.all([
      sendAgentCommand<AgentStateResponse>(sid, { type: "get_state" }),
      loadTools(sid),
    ]);
    if (!sessionHookMountedRef.current || sessionIdRef.current !== sid) return;
    syncLiveModel(state);
    setSystemPrompt(state.systemPrompt ?? "");
  }, [ensureNewSession, loadTools, syncLiveModel]);

  const loadSlashCommands = useCallback(async () => {
    const sid = sessionIdRef.current ?? (await ensureNewSession());
    if (!sid) {
      setSlashCommands([]);
      return [] as SlashCommandInfo[];
    }
    setSlashCommandsLoading(true);
    try {
      const data = await sendAgentCommand<SlashCommandsResponse>(sid, { type: "get_commands" });
      const commands = data?.commands ?? [];
      setSlashCommands(commands);
      return commands;
    } catch (e) {
      console.error("Failed to load slash commands:", e);
      setSlashCommands([]);
      return [] as SlashCommandInfo[];
    } finally {
      setSlashCommandsLoading(false);
    }
  }, [ensureNewSession]);

  const cancelEventStreamGrace = useCallback(() => {
    eventStreamGraceGenerationRef.current += 1;
    eventStreamGraceActiveRef.current = false;
    if (eventStreamGraceTimerRef.current) {
      clearTimeout(eventStreamGraceTimerRef.current);
      eventStreamGraceTimerRef.current = null;
    }
  }, []);

  const closeEvents = useCallback(() => {
    eventConnectionRef.current?.close();
  }, []);

  const ensureEventsConnected = useCallback(
    (sid: string) => eventConnectionRef.current!.ensureConnected(sid),
    [],
  );

  const maintainEventsConnected = useCallback((sid: string) => {
    eventConnectionRef.current!.maintain(sid);
  }, []);

  // Keep the selected session warm even while its agent is idle. The SSE lease
  // is renewed separately below and expires if the browser disappears.
  useEffect(() => {
    const sid = session?.id;
    if (!sid) return;
    maintainEventsConnected(sid);
    return () => {
      if (sessionIdRef.current === sid) eventConnectionRef.current?.close();
    };
  }, [maintainEventsConnected, session?.id]);

  useEffect(() => {
    const sid = session?.id;
    if (!sid) return;
    let disposed = false;
    let renewing = false;

    const renewLease = async () => {
      if (disposed || renewing) return;
      renewing = true;
      try {
        const response = await fetch(`/api/agent/${encodeURIComponent(sid)}/lease`, {
          method: "POST",
          cache: "no-store",
        });
        if (!response.ok || disposed) return;
        const result = (await response.json()) as { renewed?: number };
        if (
          !disposed &&
          result.renewed === 0 &&
          sessionIdRef.current === sid &&
          sessionPropIdRef.current === sid
        ) {
          closeEvents();
          maintainEventsConnected(sid);
        }
      } catch {
        // Retry on the next interval; the SSE connection remains the primary path.
      } finally {
        renewing = false;
      }
    };

    const interval = setInterval(() => void renewLease(), SESSION_LEASE_RENEW_INTERVAL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void renewLease();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      disposed = true;
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [closeEvents, maintainEventsConnected, session?.id]);

  const respondToExtensionUi = useCallback(
    async (
      request: ExtensionUiDialogRequest,
      response: { value: string } | { confirmed: boolean } | { cancelled: true },
    ) => {
      const sid = sessionIdRef.current;
      setExtensionDialog((current) => (current?.id === request.id ? null : current));
      if (!sid) return;
      try {
        await sendAgentCommand(sid, {
          type: "extension_ui_response",
          id: request.id,
          ...response,
        });
      } catch (e) {
        console.error("Failed to send extension UI response:", e);
      }
    },
    [],
  );

  const sendExtensionCustomInput = useCallback(
    async (request: ExtensionUiCustomRequest, data: string) => {
      const sid = sessionIdRef.current;
      if (!sid) return;
      try {
        await sendAgentCommand(sid, {
          type: "extension_ui_input",
          id: request.id,
          data,
        });
      } catch (e) {
        console.error("Failed to send extension custom UI input:", e);
      }
    },
    [],
  );

  const addNotice = useCallback((notice: { id?: string; message: string; type?: NoticeType }) => {
    const message = notice.message.trim();
    if (!message) return;
    dispatchNotice({
      type: "add",
      notice: {
        id: notice.id ?? createNoticeId(),
        message,
        type: notice.type ?? "info",
      },
    });
  }, []);

  const handleExtensionUiRequest = useCallback(
    (request: ExtensionUiRequest) => {
      if (isBlockingExtensionUiRequest(request)) onAttentionNeeded?.(request);

      switch (request.method) {
        case "select":
        case "confirm":
        case "input":
        case "editor":
          setExtensionDialog(request);
          break;
        case "notify": {
          addNotice({
            id: request.id,
            message: request.message,
            type: request.notifyType ?? "info",
          });
          break;
        }
        case "setStatus":
          setExtensionStatuses((prev) => {
            const rest = prev.filter((item) => item.key !== request.statusKey);
            return request.statusText !== undefined
              ? [...rest, { key: request.statusKey, text: request.statusText }]
              : rest;
          });
          break;
        case "setWidget":
          setExtensionWidgets((prev) => {
            const rest = prev.filter((item) => item.key !== request.widgetKey);
            return request.widgetLines
              ? [
                  ...rest,
                  {
                    key: request.widgetKey,
                    lines: request.widgetLines,
                    placement: request.widgetPlacement ?? "aboveEditor",
                  },
                ]
              : rest;
          });
          break;
        case "setTitle":
          if (request.title) document.title = request.title;
          break;
        case "set_editor_text":
          opts.chatInputRef?.current?.insertText(request.text);
          break;
        case "custom":
          setExtensionCustomUi((current) => {
            if (request.closed) return current?.id === request.id ? null : current;
            return request;
          });
          break;
      }
    },
    [addNotice, onAttentionNeeded, opts.chatInputRef],
  );

  const settleUiStage = useCallback(() => {
    const wasRunning = agentRunningRef.current;
    agentRunningRef.current = false;
    setAgentRunning(false);
    setAgentPhase(null);
    setRetryInfo(null);
    setActiveToolResults(new Map());
    dispatch({ type: "end" });
    return wasRunning;
  }, []);

  const notifyPromptStage = useCallback(
    (runId: number) => {
      if (notifiedPromptRunIdRef.current === runId) return false;
      notifiedPromptRunIdRef.current = runId;
      onAgentEnd?.();
      return true;
    },
    [onAgentEnd],
  );

  const scheduleEventStreamClose = useCallback(
    (sid: string) => {
      if (sessionPropIdRef.current === sid) {
        cancelEventStreamGrace();
        return;
      }
      cancelEventStreamGrace();
      eventStreamGraceActiveRef.current = true;
      const generation = eventStreamGraceGenerationRef.current;

      const checkServerIdle = async () => {
        if (
          generation !== eventStreamGraceGenerationRef.current ||
          sessionIdRef.current !== sid ||
          !eventStreamGraceActiveRef.current
        )
          return;

        try {
          const res = await fetch(`/api/agent/${encodeURIComponent(sid)}`);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const data = (await res.json()) as { running?: boolean; state?: AgentStateResponse };
          if (
            generation !== eventStreamGraceGenerationRef.current ||
            sessionIdRef.current !== sid ||
            !eventStreamGraceActiveRef.current
          )
            return;

          const state = data.state;
          syncLiveModel(state);
          const promptActive = Boolean(
            data.running && state && (state.isStreaming || state.isPromptRunning),
          );
          if (promptActive) {
            eventStreamGraceActiveRef.current = false;
            eventStreamGraceTimerRef.current = null;
            sdkAgentActiveRef.current = Boolean(state?.isStreaming);
            rpcPromptPendingRef.current = Boolean(state?.isPromptRunning);
            agentRunningRef.current = true;
            setAgentRunning(true);
            setAgentPhase(
              state?.isStreaming ? { kind: "waiting_model" } : { kind: "running_command" },
            );
            return;
          }

          if (data.running && state?.isCompacting) {
            setIsCompacting(true);
            eventStreamGraceTimerRef.current = setTimeout(
              () => void checkServerIdle(),
              PROMPT_SETTLE_POLL_MS,
            );
            return;
          }

          eventStreamGraceActiveRef.current = false;
          eventStreamGraceTimerRef.current = null;
          closeEvents();
        } catch {
          // Keep the stream alive while state cannot be verified.
          if (
            generation !== eventStreamGraceGenerationRef.current ||
            sessionIdRef.current !== sid ||
            !eventStreamGraceActiveRef.current
          )
            return;
          eventStreamGraceTimerRef.current = setTimeout(
            () => void checkServerIdle(),
            PROMPT_SETTLE_POLL_MS,
          );
        }
      };

      eventStreamGraceTimerRef.current = setTimeout(
        () => void checkServerIdle(),
        EVENT_STREAM_IDLE_GRACE_MS,
      );
    },
    [cancelEventStreamGrace, closeEvents, syncLiveModel],
  );

  const finishPromptWithoutStream = useCallback(
    async (sid: string | null = sessionIdRef.current, runId = promptRunIdRef.current) => {
      // Bail out before loadSession too: a stale finish for a previous run
      // must not overwrite the messages of the run currently streaming.
      if (promptRunIdRef.current !== runId) return;
      try {
        if (sid) await loadSession(sid);
      } finally {
        if (promptRunIdRef.current !== runId) return;
        const promptWasPending = rpcPromptPendingRef.current;
        const agentWasActive = sdkAgentActiveRef.current;
        rpcPromptPendingRef.current = false;
        sdkAgentActiveRef.current = false;
        optimisticUserMessageKeyRef.current = null;
        const wasRunning = settleUiStage();
        if (promptWasPending) {
          notifyPromptStage(runId);
        } else if (agentWasActive && wasRunning) {
          onAgentEnd?.();
        }
        if (sid) scheduleEventStreamClose(sid);
      }
    },
    [loadSession, notifyPromptStage, onAgentEnd, scheduleEventStreamClose, settleUiStage],
  );

  const waitForPromptSettlement = useCallback(
    async (sid: string, runId?: number) => {
      await delay(PROMPT_SETTLE_INITIAL_DELAY_MS);
      const startedAt = Date.now();

      while (agentRunningRef.current && Date.now() - startedAt < PROMPT_SETTLE_MAX_MS) {
        if (runId !== undefined && promptRunIdRef.current !== runId) return;
        try {
          const res = await fetch(`/api/agent/${encodeURIComponent(sid)}`);
          if (res.ok) {
            const data = (await res.json()) as { running?: boolean; state?: AgentStateResponse };
            const state = data.state;
            syncLiveModel(state);
            if (!data.running || !state || (!state.isStreaming && !state.isPromptRunning)) {
              if (state?.contextUsage) setContextUsage(state.contextUsage);
              await finishPromptWithoutStream(sid, runId);
              return;
            }
          }
        } catch {
          // SSE remains the primary completion path.
        }
        await delay(PROMPT_SETTLE_POLL_MS);
      }
    },
    [finishPromptWithoutStream, syncLiveModel],
  );

  const waitForBashSettlement = useCallback(
    async (sid: string) => {
      const recoveryId = bashRecoveryIdRef.current + 1;
      bashRecoveryIdRef.current = recoveryId;

      while (
        bashRunningRef.current &&
        bashRecoveryIdRef.current === recoveryId &&
        sessionIdRef.current === sid
      ) {
        await delay(BASH_STATE_RECONCILE_MS);
        try {
          const res = await fetch(`/api/agent/${encodeURIComponent(sid)}`);
          if (!res.ok) continue;
          const data = (await res.json()) as { state?: AgentStateResponse };
          syncLiveModel(data.state);
          if (data.state?.isBashRunning) continue;

          await loadSession(sid);
          if (bashRecoveryIdRef.current !== recoveryId || sessionIdRef.current !== sid) return;
          bashRunningRef.current = false;
          setBashRunning(false);
          setPendingBash(null);
          return;
        } catch {
          // Keep polling while the page is mounted; network recovery is transparent.
        }
      }
    },
    [loadSession, syncLiveModel],
  );

  // Reconcile client streaming state with the server. When SSE events are
  // missed (network drop, mobile tab backgrounded, half-open connection),
  // agent_end never arrives and the UI stays in streaming state forever.
  // If the server reports idle while we still think it's running, finish
  // through the same settlement path used by non-streaming prompts.
  const reconcileAgentState = useCallback(
    async (sid: string) => {
      if (!agentRunningRef.current || sessionIdRef.current !== sid) return;
      const runId = promptRunIdRef.current;
      try {
        const res = await fetch(`/api/agent/${encodeURIComponent(sid)}`);
        if (!res.ok) return;
        const data = (await res.json()) as { running?: boolean; state?: AgentStateResponse };
        // A slow response can straddle a run boundary (previous run finished
        // and the user already started the next one while this request was in
        // flight) — everything in it is stale, drop it.
        if (sessionIdRef.current !== sid || promptRunIdRef.current !== runId) return;
        const state = data.state;
        syncLiveModel(state);
        // Mirror compaction state unconditionally: a missed compaction_end
        // would otherwise leave the "Stop compaction" UI stuck. No state
        // (wrapper destroyed) means nothing is compacting.
        setIsCompacting(state?.isCompacting ?? false);
        setQueuedMessages(normalizeQueuedMessages(state?.queuedMessages));
        const busy =
          data.running &&
          state &&
          (state.isStreaming || state.isPromptRunning || state.isCompacting);
        if (busy) {
          sdkAgentActiveRef.current = Boolean(state.isStreaming);
          rpcPromptPendingRef.current = Boolean(state.isPromptRunning);
          return;
        }
        if (!agentRunningRef.current) return;
        if (state) {
          if (state.contextUsage) setContextUsage(state.contextUsage);
          if (state.systemPrompt !== undefined) setSystemPrompt(state.systemPrompt ?? null);
          if (state.extensionStatuses !== undefined)
            setExtensionStatuses(state.extensionStatuses ?? []);
          if (state.extensionWidgets !== undefined)
            setExtensionWidgets(state.extensionWidgets ?? []);
        }
        await finishPromptWithoutStream(sid, runId);
      } catch {
        // Network still down — the next poll / visibility / online tick retries.
      }
    },
    [finishPromptWithoutStream, syncLiveModel],
  );

  // Recovery net for missed SSE events: while the agent is running, verify
  // against the server periodically and whenever the tab returns to the
  // foreground or the network comes back.
  useEffect(() => {
    if (!agentRunning) return;
    const reconcile = () => {
      // Read the ref on every tick: for brand-new sessions the id is
      // assigned only after ensure_session returns.
      const sid = sessionIdRef.current;
      if (sid) void reconcileAgentState(sid);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") reconcile();
    };
    const interval = setInterval(reconcile, AGENT_STATE_RECONCILE_MS);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", reconcile);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", reconcile);
    };
  }, [agentRunning, reconcileAgentState]);

  useEffect(() => {
    agentRunningRef.current = agentRunning;
  }, [agentRunning]);

  const handleAgentEvent = useCallback(
    (event: AgentEvent) => {
      switch (event.type) {
        case "connected": {
          dispatch({ type: "end" });
          if (event.isStreaming === true) {
            cancelEventStreamGrace();
            sdkAgentActiveRef.current = true;
            agentRunningRef.current = true;
            setAgentRunning(true);
            setAgentPhase({ kind: "waiting_model" });
            setPromptAnchorActive(true);
          }
          break;
        }
        case "agent_start":
          cancelEventStreamGrace();
          sdkAgentActiveRef.current = true;
          agentRunningRef.current = true;
          setAgentRunning(true);
          setAgentPhase({ kind: "waiting_model" });
          setPromptAnchorActive(true);
          dispatch({ type: "start" });
          break;
        case "agent_end":
          // One logical prompt can emit multiple agent_end events before retrying,
          // compacting, or continuing messages queued by extension handlers.
          // Keep the stream open until prompt_done/agent_settled and the idle grace.
          if (!agentRunningRef.current) break;
          setAgentPhase(null);
          setRetryInfo(null);
          dispatch({ type: "end" });
          if (sessionIdRef.current) {
            loadSession(sessionIdRef.current);
            fetch(`/api/agent/${encodeURIComponent(sessionIdRef.current)}`)
              .then((r) => r.json())
              .then((d: { state?: AgentStateResponse }) => {
                syncLiveModel(d.state);
                if (d.state?.contextUsage) setContextUsage(d.state.contextUsage);
                if (d.state?.systemPrompt !== undefined)
                  setSystemPrompt(d.state.systemPrompt ?? null);
                if (d.state?.extensionStatuses !== undefined)
                  setExtensionStatuses(d.state.extensionStatuses ?? []);
                if (d.state?.extensionWidgets !== undefined)
                  setExtensionWidgets(d.state.extensionWidgets ?? []);
                // Aborted turns can leave messages queued in pi (delivered with the
                // next turn); dead wrapper (no state) means the queue is gone.
                setQueuedMessages(normalizeQueuedMessages(d.state?.queuedMessages));
              })
              .catch(() => {});
          }
          break;
        case "agent_settled": {
          const agentWasActive = sdkAgentActiveRef.current;
          sdkAgentActiveRef.current = false;
          if (!agentWasActive || rpcPromptPendingRef.current) break;

          const sid = sessionIdRef.current;
          const wasRunning = settleUiStage();
          setIsCompacting(false);
          if (sid) {
            void loadSession(sid);
            scheduleEventStreamClose(sid);
          }
          if (wasRunning) onAgentEnd?.();
          break;
        }
        case "prompt_done":
          {
            const runId = promptRunIdRef.current;
            const promptWasPending = rpcPromptPendingRef.current;
            rpcPromptPendingRef.current = false;
            optimisticUserMessageKeyRef.current = null;
            const firstNotification = notifyPromptStage(runId);
            if (!promptWasPending && !firstNotification) break;

            const sid = sessionIdRef.current;
            if (sid) void loadSession(sid);
            // An extension-injected agent may already have started before the
            // command's prompt_done. Keep that active stage visible and let its
            // agent_settled event perform the next completion transition.
            if (!sdkAgentActiveRef.current) {
              settleUiStage();
              if (sid) scheduleEventStreamClose(sid);
            }
          }
          break;
        case "prompt_error":
          addNotice({
            type: "error",
            message: (event.errorMessage as string | undefined) ?? "Command failed",
          });
          break;
        case "extension_error":
          addNotice({
            type: "error",
            message: (event.error as string | undefined) ?? "Extension command failed",
          });
          break;
        case "message_start":
        case "message_update": {
          // Ignore streaming events arriving after this run already finished
          // (e.g. SSE data buffered while the tab was frozen, flushed after
          // reconcile) — they would resurrect a ghost streaming bubble.
          if (!agentRunningRef.current) break;
          if (event.type === "message_start") {
            const msg = event.message as AgentMessage | undefined;
            if (msg?.role === "user" || isNonRenderedSystemMessage(msg)) break;
            if (msg?.role === "assistant") {
              dispatch({ type: "snapshot", message: msg });
              if (msg.content.length > 0) setAgentPhase(null);
            } else if (msg) {
              setAgentPhase(null);
            }
          } else {
            const delta = event.assistantMessageEvent as ClientAssistantMessageEvent | undefined;
            if (delta) {
              dispatch({ type: "delta", event: delta });
              if (delta.type !== "toolcall_start" && delta.type !== "toolcall_delta") {
                setAgentPhase(null);
              }
            }
          }
          // Default scroll behavior: keep the viewport anchored to the current
          // reading position (with the newly sent prompt pinned at the top) so
          // streaming replies and tool outputs grow downward without shifting
          // visible content upward.
          break;
        }
        case "message_end": {
          // Same late-event guard: after reconcile finished this run,
          // loadSession already loaded this message from the session file —
          // appending it again would duplicate it.
          if (!agentRunningRef.current) break;
          const completed = event.message as AgentMessage | undefined;
          if (isNonRenderedSystemMessage(completed)) break;
          if (completed && completed.role === "user") {
            // Delivered steering/follow-up messages surface here as user
            // messages. The run's initial prompt also emits one, but handleSend
            // already appended it optimistically. Consume only the still-adjacent
            // optimistic bubble; later same-text queue deliveries must render.
            const delivered = normalizeToolCalls(completed);
            const optimisticKey = optimisticUserMessageKeyRef.current;
            optimisticUserMessageKeyRef.current = null;
            setMessages((prev) => reconcileDeliveredUserMessage(prev, delivered, optimisticKey));
          } else if (completed) {
            setMessages((prev) => [...prev, normalizeToolCalls(completed)]);
            if (
              completed.role === "assistant" &&
              completed.stopReason !== "aborted" &&
              completed.stopReason !== "error" &&
              completed.usage
            ) {
              const u = completed.usage;
              const tokens =
                typeof u.totalTokens === "number" && u.totalTokens > 0
                  ? u.totalTokens
                  : (u.input ?? 0) + (u.output ?? 0) + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0);
              if (tokens > 0) {
                const matchedModel = modelListRef.current.find(
                  (m) => m.provider === completed.provider && m.id === completed.model,
                );
                const contextWindow =
                  matchedModel?.contextWindow ?? contextUsageRef.current?.contextWindow;
                if (contextWindow && contextWindow > 0) {
                  setContextUsage({
                    tokens,
                    contextWindow,
                    percent: (tokens / contextWindow) * 100,
                  });
                }
              }
            }
          }
          dispatch({ type: "end" });
          setAgentPhase({ kind: "waiting_model" });
          break;
        }
        case "tool_execution_start": {
          const id = event.toolCallId as string;
          const name = event.toolName as string;
          setAgentPhase((prev) => {
            const tools = prev?.kind === "running_tools" ? [...prev.tools] : [];
            if (!tools.some((t) => t.id === id)) tools.push({ id, name });
            return { kind: "running_tools", tools };
          });
          break;
        }
        case "tool_execution_update": {
          const id = event.toolCallId as string;
          const name = event.toolName as string;
          const partialResult = event.partialResult as Partial<ToolResultMessage> | undefined;
          const content = partialResult?.content;
          if ((name === "bash" || name === "powershell") && Array.isArray(content)) {
            setActiveToolResults((prev) => {
              const next = new Map(prev);
              next.set(id, {
                role: "toolResult",
                toolCallId: id,
                toolName: name,
                content,
                isError: partialResult?.isError,
                details: partialResult?.details,
              });
              return next;
            });
          }
          const progress = getToolExecutionProgress(event.partialResult);
          setAgentPhase((prev) => {
            const tools = prev?.kind === "running_tools" ? [...prev.tools] : [];
            const existing = tools.find((tool) => tool.id === id);
            const updated = {
              id,
              name: name || existing?.name || "tool",
              progress: progress ?? existing?.progress,
            };
            return {
              kind: "running_tools",
              tools: [...tools.filter((tool) => tool.id !== id), updated],
            };
          });
          break;
        }
        case "tool_execution_end": {
          const id = event.toolCallId as string;
          setActiveToolResults((prev) => {
            if (!prev.has(id)) return prev;
            const next = new Map(prev);
            next.delete(id);
            return next;
          });
          setAgentPhase((prev) => {
            if (prev?.kind !== "running_tools") return prev;
            const tools = prev.tools.filter((t) => t.id !== id);
            if (tools.length === 0) return { kind: "waiting_model" };
            return { kind: "running_tools", tools };
          });
          break;
        }
        case "queue_update":
          setQueuedMessages({
            steering: [...((event.steering as string[] | undefined) ?? [])],
            followUp: [...((event.followUp as string[] | undefined) ?? [])],
          });
          break;
        case "auto_retry_start":
          setRetryInfo({
            attempt: event.attempt as number,
            maxAttempts: event.maxAttempts as number,
            errorMessage: event.errorMessage as string | undefined,
          });
          break;
        case "auto_retry_end":
          setRetryInfo(null);
          break;
        case "auto_compaction_start":
        case "compaction_start":
          setIsCompacting(true);
          setCompactError(null);
          setCompactResult(null);
          break;
        case "auto_compaction_end":
        case "compaction_end":
          setIsCompacting(false);
          if (event.errorMessage) {
            setCompactError(event.errorMessage as string);
            setCompactResult(null);
          } else if (!event.aborted) {
            setCompactResult(
              readCompactResult(event.result, (event.reason as string | undefined) ?? "auto"),
            );
            if (sessionIdRef.current) loadSession(sessionIdRef.current);
          }
          break;
        case "extension_ui_request":
          handleExtensionUiRequest(event as ExtensionUiRequest);
          break;
        case "extension_ui_closed":
          setExtensionDialog((current) => (current?.id === event.id ? null : current));
          break;
      }
    },
    [
      addNotice,
      cancelEventStreamGrace,
      handleExtensionUiRequest,
      loadSession,
      notifyPromptStage,
      onAgentEnd,
      scheduleEventStreamClose,
      settleUiStage,
      syncLiveModel,
    ],
  );
  handleAgentEventRef.current = handleAgentEvent;

  const handleSend = useCallback(
    async (message: string, images?: AttachedImage[]) => {
      const trimmedMessage = message.trim();
      if (!trimmedMessage && !images?.length) return;
      if (agentRunningRef.current || bashRunningRef.current) {
        restoreSubmission(message, images, composerDraftKey);
        return;
      }
      const isSlashCommandPrompt = !images?.length && trimmedMessage.startsWith("/");

      const isBashCommand = !images?.length && trimmedMessage.startsWith("!");
      if (isBashCommand) {
        const isExcluded = trimmedMessage.startsWith("!!");
        const bashCmd = (isExcluded ? trimmedMessage.slice(2) : trimmedMessage.slice(1)).trim();
        if (!bashCmd) {
          restoreSubmission(message, images, composerDraftKey);
          return;
        }
        await executeBashRef.current?.(bashCmd, isExcluded);
        return;
      }

      const promptRunId = promptRunIdRef.current + 1;
      cancelEventStreamGrace();
      rpcPromptPendingRef.current = true;

      const imageBlocks = images?.map((img) => ({
        type: "image" as const,
        source: { type: "base64" as const, media_type: img.mimeType, data: img.data },
      }));
      const userMsg: AgentMessage = {
        role: "user",
        content: imageBlocks?.length
          ? [...(message.trim() ? [{ type: "text" as const, text: message }] : []), ...imageBlocks]
          : message,
        timestamp: Date.now(),
      };
      setMessages((prev) => [...prev, userMsg]);
      optimisticUserMessageKeyRef.current = userMessageKey(userMsg);
      promptRunIdRef.current = promptRunId;
      agentRunningRef.current = true;
      setAgentRunning(true);
      setAgentPhase(isSlashCommandPrompt ? { kind: "running_command" } : { kind: "waiting_model" });
      dispatch({ type: "start" });
      pendingScrollToUserRef.current = true;
      setPromptAnchorActive(true);
      promptAnchorIdRef.current += 1;

      const piImages = images?.map((img) => ({
        type: "image" as const,
        data: img.data,
        mimeType: img.mimeType,
      }));
      let sentSessionId: string | null = null;
      let promptRequestStarted = false;

      try {
        if (isNew && (resolvedNewSessionCwdRef.current || newSessionPending)) {
          const selectedModel = newSessionModel;
          const existingSid = sessionIdRef.current ?? (await ensuringNewSessionRef.current);
          const sid = existingSid ?? (await ensureNewSession());

          if (!sid) throw new Error("Unable to create a session for the prompt");
          sentSessionId = sid;
          if (selectedModel) {
            setPendingModel(selectedModel);
            if (existingSid) {
              await sendAgentCommand(sid, {
                type: "set_model",
                provider: selectedModel.provider,
                modelId: selectedModel.modelId,
              });
            }
          }
          await ensureEventsConnected(sid);
          promptRequestStarted = true;
          await sendAgentCommand(sid, {
            type: "prompt",
            message,
            ...(piImages?.length ? { images: piImages } : {}),
          });
          promoteNewSession(1, message);
        } else if (session) {
          sentSessionId = session.id;
          await ensureEventsConnected(session.id);
          promptRequestStarted = true;
          await sendAgentCommand(session.id, {
            type: "prompt",
            message,
            ...(piImages?.length ? { images: piImages } : {}),
          });
        } else {
          throw new Error("No active session for the prompt");
        }
        if (isSlashCommandPrompt && sentSessionId) {
          void waitForPromptSettlement(sentSessionId, promptRunId);
        }
      } catch (e) {
        console.error("Failed to send message:", e);
        const definitivelyRejected = !promptRequestStarted || isPromptRejectedError(e);
        // A transport/proxy failure after dispatch is ambiguous: the server may
        // have accepted the prompt before the response was lost. Keep SSE alive
        // until server state confirms the run is idle.
        if (!definitivelyRejected && sentSessionId) {
          void waitForPromptSettlement(sentSessionId, promptRunId);
          return;
        }
        rpcPromptPendingRef.current = false;
        setPromptAnchorActive(false);
        setMessages((prev) => {
          const optimisticIndex = prev.lastIndexOf(userMsg);
          return optimisticIndex === -1
            ? prev
            : [...prev.slice(0, optimisticIndex), ...prev.slice(optimisticIndex + 1)];
        });
        addNotice({ type: "error", message: e instanceof Error ? e.message : String(e) });
        restoreSubmission(message, images, composerDraftKey);
        optimisticUserMessageKeyRef.current = null;
        // Rejection only describes this submission. Another tab or an event we
        // missed may still have a real run active for the same session, so keep
        // its SSE connection until server state says the wrapper is idle.
        if (sentSessionId) {
          void reconcileAgentState(sentSessionId);
          return;
        }
        agentRunningRef.current = false;
        closeEvents();
        setAgentRunning(false);
        setAgentPhase(null);
        dispatch({ type: "end" });
      }
    },
    [
      isNew,
      newSessionPending,
      newSessionModel,
      session,
      ensureNewSession,
      ensureEventsConnected,
      promoteNewSession,
      waitForPromptSettlement,
      addNotice,
      cancelEventStreamGrace,
      closeEvents,
      composerDraftKey,
      reconcileAgentState,
      restoreSubmission,
    ],
  );

  const executeBash = useCallback(
    async (command: string, excludeFromContext: boolean) => {
      if (agentRunningRef.current || bashRunningRef.current) return;
      const inputText = `${excludeFromContext ? "!!" : "!"}${command}`;
      bashRunningRef.current = true;
      setPendingBash({ command, excludeFromContext });
      setBashRunning(true);
      try {
        const sid = sessionIdRef.current ?? session?.id ?? (await ensureNewSession());
        if (!sid) throw new Error("Unable to create a session for the shell command");
        await sendAgentCommand(sid, {
          type: "bash",
          command,
          excludeFromContext,
        });
        await loadSession(sid);
        promoteNewSession(1, inputText);
      } catch (e) {
        console.error("Failed to execute shell command:", e);
        addNotice({ type: "error", message: e instanceof Error ? e.message : String(e) });
        restoreSubmission(inputText, undefined, composerDraftKey);
      } finally {
        bashRunningRef.current = false;
        setPendingBash(null);
        setBashRunning(false);
      }
    },
    [
      addNotice,
      composerDraftKey,
      ensureNewSession,
      loadSession,
      promoteNewSession,
      restoreSubmission,
      session,
    ],
  );
  executeBashRef.current = executeBash;

  const handleAbort = useCallback(async () => {
    const sid = sessionIdRef.current;
    if (!sid) return;
    if (bashRunningRef.current) {
      try {
        await sendAgentCommand(sid, { type: "abort_bash" });
      } catch (e) {
        console.error("Failed to abort bash:", e);
      }
      return;
    }
    try {
      await sendAgentCommand(sid, { type: "abort" });
    } catch (e) {
      console.error("Failed to abort:", e);
    }
  }, []);

  const handleFork = useCallback(
    async (entryId: string) => {
      if (bashRunningRef.current) return;
      const sid = sessionIdRef.current;
      if (!sid) return;
      setForkingEntryId(entryId);
      try {
        const result = await sendAgentCommand<{ cancelled?: boolean; newSessionId?: string }>(sid, {
          type: "fork",
          entryId,
        });
        const { cancelled, newSessionId } = result ?? {};
        if (!cancelled && newSessionId) {
          onSessionForked?.(newSessionId);
        }
      } catch (e) {
        console.error("Fork failed:", e);
      } finally {
        setForkingEntryId(null);
      }
    },
    [onSessionForked],
  );

  const handleNavigate = useCallback(
    async (entryId: string): Promise<boolean> => {
      if (bashRunningRef.current) return false;
      const sid = sessionIdRef.current;
      if (!sid) return false;
      try {
        const result = await sendAgentCommand<{ cancelled?: boolean }>(sid, {
          type: "navigate_tree",
          targetId: entryId,
        });
        if (result?.cancelled || sessionIdRef.current !== sid) return false;
        await loadSession(sid);
        return sessionIdRef.current === sid;
      } catch (e) {
        console.error("Failed to navigate:", e);
        return false;
      }
    },
    [loadSession],
  );

  const handleLeafChange = useCallback(
    async (leafId: string | null) => {
      if (bashRunningRef.current) return;
      setPromptAnchorActive(false);
      setActiveLeafId(leafId);
      const sid = sessionIdRef.current;
      if (!sid) return;
      pendingBranchScrollRef.current = true;
      const context = await loadContext(sid, leafId);
      if (!context) {
        pendingBranchScrollRef.current = false;
      }
      if (leafId) {
        sendAgentCommand(sid, { type: "navigate_tree", targetId: leafId }).catch(() => {});
      }
    },
    [loadContext],
  );

  const handleModelChange = useCallback(
    async (provider: string, modelId: string) => {
      if (isNew) {
        const selectedModel = { provider, modelId };
        newSessionModelOverrideRef.current = selectedModel;
        setNewSessionModel(selectedModel);
        setPendingModel(selectedModel);
        const sid = sessionIdRef.current ?? (await ensuringNewSessionRef.current);
        if (!sid) return;
        try {
          await sendAgentCommand(sid, { type: "set_model", provider, modelId });
        } catch (e) {
          console.error("Failed to set model:", e);
        }
        return;
      }
      const sid = sessionIdRef.current;
      if (!sid || modelSwitchPendingRef.current) return;
      const target = { provider, modelId };
      const previousOverride = currentModelOverride;
      modelSwitchPendingRef.current = true;
      setCurrentModelOverride(target);
      setModelSwitching(true);
      try {
        const selected = await sendAgentCommand<{ provider: string; id: string }>(sid, {
          type: "set_model",
          provider,
          modelId,
        });
        setLiveModel({ provider: selected.provider, modelId: selected.id });
        // Pi persists model_change synchronously. Reload the canonical session so
        // the model, thinking level, and active leaf all advance together.
        modelSwitchPendingRef.current = false;
        await loadSession(sid);
      } catch (e) {
        console.error("Failed to set model:", e);
        modelSwitchPendingRef.current = false;
        setCurrentModelOverride(previousOverride);
        addNotice({
          type: "error",
          message: `Failed to switch model: ${e instanceof Error ? e.message : String(e)}`,
        });
        // A failed response can still follow a server-side write (for example, a
        // dropped connection), so let the session file settle the displayed model.
        await loadSession(sid, false, true);
      } finally {
        modelSwitchPendingRef.current = false;
        setModelSwitching(false);
      }
    },
    [addNotice, currentModelOverride, isNew, loadSession, setNewSessionModel],
  );

  const handleCompact = useCallback(async () => {
    const sid = sessionIdRef.current;
    if (!sid || isCompacting) return;
    setIsCompacting(true);
    setCompactError(null);
    setCompactResult(null);
    try {
      const result = await sendAgentCommand<CompactCommandResult>(sid, { type: "compact" });
      setCompactResult(readCompactResult(result, "manual"));
      await loadSession(sid, true);
    } catch (e) {
      setCompactError(e instanceof Error ? e.message : String(e));
      setCompactResult(null);
    } finally {
      setIsCompacting(false);
    }
  }, [isCompacting, loadSession]);

  const loadModels = useCallback(
    async (signal?: AbortSignal) => {
      const modelCwd = newSessionCwd ?? session?.cwd ?? "";
      const modelParams = new URLSearchParams();
      if (modelCwd) modelParams.set("cwd", modelCwd);
      const modelSessionId = sessionIdRef.current ?? session?.id;
      if (modelSessionId) modelParams.set("sessionId", modelSessionId);
      else if (newSessionProjectId) modelParams.set("projectId", newSessionProjectId);
      const modelsUrl = `/api/models${modelParams.size > 0 ? `?${modelParams}` : ""}`;
      let d: ModelsResponse;
      try {
        const res = await fetch(modelsUrl, signal ? { signal } : undefined);
        if (!res.ok) {
          let detail = "";
          try {
            const body: unknown = await res.json();
            if (
              body &&
              typeof body === "object" &&
              "error" in body &&
              typeof body.error === "string"
            ) {
              detail = body.error;
            }
          } catch (e) {
            if (e instanceof DOMException && e.name === "AbortError") throw e;
            // Non-JSON error responses fall back to the HTTP status.
          }
          throw new Error(detail || `Failed to load models (HTTP ${res.status})`);
        }
        d = (await res.json()) as ModelsResponse;
        signal?.throwIfAborted();
      } catch (e) {
        if (!signal?.aborted && !(e instanceof DOMException && e.name === "AbortError")) {
          setModelError(e instanceof Error ? e.message : String(e));
        }
        throw e;
      }
      setModelNames(d.models);
      setModelError(d.modelError ?? null);
      setModelScopeWarnings(d.modelScopeWarnings ?? []);
      setModelThinkingLevels(d.thinkingLevels ?? {});
      setModelThinkingLevelMaps(d.thinkingLevelMaps ?? {});
      const nextModelList = d.modelList ?? [];
      setModelList(nextModelList);
      const displayDefaultModel = d.defaultModel
        ? nextModelList.find(
            (m) => m.id === d.defaultModel?.modelId && m.provider === d.defaultModel?.provider,
          )
        : undefined;
      setNewSessionDefaultModel(
        displayDefaultModel
          ? { provider: displayDefaultModel.provider, modelId: displayDefaultModel.id }
          : null,
      );
      if (isNew && !sessionIdRef.current) {
        // The first listed model is not necessarily the runtime's automatic choice.
        // An `enabledModels` pattern may pin a thinking level (`anthropic/*:high`).
        // Like pi, apply it to the model a new session starts with.
        const pinned =
          displayDefaultModel &&
          d.thinkingLevelPins?.[`${displayDefaultModel.provider}/${displayDefaultModel.id}`];
        if (!thinkingLevelUserSelectedRef.current) {
          const startupThinkingLevel =
            (pinned as Exclude<ThinkingLevelOption, "auto"> | undefined) ??
            DEFAULT_SESSION_THINKING_LEVEL;
          thinkingLevelOverrideRef.current = startupThinkingLevel;
          setThinkingLevel(startupThinkingLevel);
        }
      }
    },
    [isNew, newSessionCwd, newSessionProjectId, session?.cwd, session?.id],
  );

  const updateSessionGoal = useCallback(
    async (action: SessionGoalAction, objective?: string): Promise<SessionGoal | null> => {
      const sid = sessionIdRef.current;
      if (!sid) throw new Error("No active session for a goal");
      if (session?.relation?.kind === "side")
        throw new Error("Goals are unavailable in a side conversation");
      const response = await fetch(`/api/sessions/${encodeURIComponent(sid)}/goal`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          ...(objective !== undefined ? { objective } : {}),
          expectedUpdatedAt: data?.goal?.updatedAt ?? null,
        }),
      });
      const result = (await response.json()) as { goal?: SessionGoal | null; error?: string };
      if (!response.ok) {
        if (response.status === 409 && "goal" in result) {
          setData((previous) => (previous ? { ...previous, goal: result.goal ?? null } : previous));
        }
        throw new Error(result.error ?? `HTTP ${response.status}`);
      }
      const goal = result.goal ?? null;
      setData((previous) => (previous ? { ...previous, goal } : previous));
      return goal;
    },
    [data?.goal?.updatedAt, session?.relation?.kind],
  );

  const handleBuiltinSlashCommand = useCallback(
    async (text: string): Promise<BuiltinSlashCommandResult> => {
      if (!text.startsWith("/")) return { handled: false };
      const match = text.match(/^\/([^\s]+)(?:\s+([\s\S]*))?$/);
      if (!match) return { handled: false };

      const [, commandName, rawArgs = ""] = match;
      const args = rawArgs.trim();
      const requiresExistingSession =
        commandName === "handoff" ||
        commandName === "side" ||
        commandName === "btw" ||
        commandName === "goal" ||
        commandName === "subagent";
      const sid =
        sessionIdRef.current ?? (requiresExistingSession ? null : await ensureNewSession());
      const complete = (result: BuiltinSlashCommandResult): BuiltinSlashCommandResult => {
        if (!result.handled) return result;
        if (result.error) {
          addNotice({ type: "error", message: result.error });
        } else if (result.action !== "openSessionStats" && result.action !== "openSubagentDialog") {
          addNotice({ type: "success", message: result.message ?? "Command completed" });
        }
        return result;
      };

      try {
        switch (commandName) {
          case "compact": {
            if (!sid || isCompacting)
              return complete({ handled: true, error: "No active session to compact" });
            setIsCompacting(true);
            setCompactError(null);
            setCompactResult(null);
            const result = await sendAgentCommand<CompactCommandResult>(sid, {
              type: "compact",
              ...(args ? { customInstructions: args } : {}),
            });
            setCompactResult(readCompactResult(result, "manual"));
            if (await loadSession(sid, true)) promoteNewSession();
            return complete({ handled: true, message: "Compacted context" });
          }

          case "reload": {
            if (!sid) return complete({ handled: true, error: "No active session to reload" });
            await sendAgentCommand(sid, { type: "reload" });
            await Promise.all([
              loadSession(sid, false, true),
              loadTools(sid),
              loadSlashCommands(),
              loadModels(),
            ]);
            return complete({ handled: true, message: "Reloaded session resources" });
          }

          case "name": {
            if (session?.relation?.kind === "side")
              return complete({
                handled: true,
                error: "Side conversations are temporary and cannot be renamed",
              });
            if (!sid) return complete({ handled: true, error: "No active session to name" });
            if (!args) return complete({ handled: true, error: "Usage: /name <name>" });
            await sendAgentCommand(sid, { type: "set_session_name", name: args });
            if (await loadSession(sid)) promoteNewSession();
            return complete({ handled: true, message: `Session renamed to ${args}` });
          }

          case "session": {
            if (!sid) return complete({ handled: true, error: "No active session" });
            const stats = await sendAgentCommand<SessionStatsInfo>(sid, {
              type: "get_session_stats",
            });
            if (stats) {
              setSessionStatsOverride(stats);
            }
            onSessionStatsPanelOpen?.();
            return complete({ handled: true, action: "openSessionStats" });
          }

          case "copy": {
            if (!sid) return complete({ handled: true, error: "No active session" });
            const data = await sendAgentCommand<LastAssistantTextResponse>(sid, {
              type: "get_last_assistant_text",
            });
            const textToCopy = data?.text ?? "";
            if (!textToCopy)
              return complete({ handled: true, error: "No assistant message to copy" });
            await navigator.clipboard.writeText(textToCopy);
            return complete({ handled: true, message: "Copied last assistant message" });
          }

          case "goal": {
            if (session?.relation?.kind === "side")
              return complete({
                handled: true,
                error: "Goals are unavailable in a side conversation",
              });
            if (!sid) return complete({ handled: true, error: "No active session for a goal" });
            if (!args) {
              const goal = data?.goal;
              return goal
                ? complete({ handled: true, message: `Goal (${goal.status}): ${goal.objective}` })
                : complete({ handled: true, message: "No goal is currently set" });
            }
            const [operation, ...rest] = args.split(/\s+/);
            if (
              operation === "clear" ||
              operation === "pause" ||
              operation === "resume" ||
              operation === "complete"
            ) {
              await updateSessionGoal(operation);
              return complete({
                handled: true,
                message: operation === "clear" ? "Goal cleared" : `Goal ${operation}d`,
              });
            }
            if (operation === "edit") {
              const objective = rest.join(" ").trim();
              if (!objective)
                return complete({ handled: true, error: "Usage: /goal edit <objective>" });
              await updateSessionGoal("set", objective);
              return complete({ handled: true, message: "Goal updated" });
            }
            await updateSessionGoal("set", args);
            return complete({
              handled: true,
              message:
                data?.goal && data.goal.status !== "completed" ? "Goal updated" : "Goal started",
            });
          }

          case "subagent": {
            if (session?.relation?.kind === "side")
              return complete({
                handled: true,
                error: "Subagents are unavailable in a side conversation",
              });
            if (session?.relation?.kind === "subagent")
              return complete({
                handled: true,
                error: "A subagent session cannot launch another subagent",
              });
            if (!sid) return complete({ handled: true, error: "No active session for a subagent" });
            if (!onSubagentRequested)
              return complete({ handled: true, error: "Subagent launching is unavailable" });
            onSubagentRequested(args);
            return complete({ handled: true, action: "openSubagentDialog" });
          }

          case "handoff": {
            if (session?.relation?.kind === "side")
              return complete({
                handled: true,
                error: "Handoff is unavailable in a side conversation",
              });
            if (!sid) return complete({ handled: true, error: "No active session to hand off" });
            if (agentRunningRef.current || bashRunningRef.current) {
              return complete({
                handled: true,
                error: "Wait for the current response to finish before handoff",
              });
            }
            onHandoffPreparingChange?.(true);
            const visibleCommand = args ? `/handoff ${args}` : "/handoff";
            setMessages((previous) => [
              ...previous,
              {
                role: "user",
                content: visibleCommand,
                timestamp: Date.now(),
              },
            ]);
            let result: { summary?: string; visibleCommand?: string } | null;
            try {
              result = await sendAgentCommand<{ summary?: string; visibleCommand?: string }>(sid, {
                type: "prepare_handoff",
                ...(args ? { instructions: args } : {}),
              });
            } catch (error) {
              await loadSession(sid, true).catch(() => false);
              throw error;
            }
            if (!result?.summary) {
              await loadSession(sid, true).catch(() => false);
              return complete({
                handled: true,
                error: "The agent did not produce a handoff summary",
              });
            }
            if (await loadSession(sid, true)) promoteNewSession();
            onHandoffPrepared?.(result.summary, result.visibleCommand ?? visibleCommand);
            return complete({ handled: true, message: "Handoff summary ready" });
          }

          case "side":
          case "btw": {
            if (session?.relation?.kind === "side")
              return complete({ handled: true, error: "A side conversation is already open" });
            if (!sid)
              return complete({
                handled: true,
                error: "No active session for a side conversation",
              });
            if (!onSideConversationRequested)
              return complete({ handled: true, error: "Side conversations are unavailable" });
            if (agentRunningRef.current || bashRunningRef.current) {
              return complete({
                handled: true,
                error:
                  "Wait for the current response to finish before starting a side conversation",
              });
            }
            await onSideConversationRequested(args, activeLeafId);
            return complete({ handled: true, message: "Side conversation opened" });
          }

          case "clone": {
            if (session?.relation?.kind === "side")
              return complete({
                handled: true,
                error: "Cloning is unavailable in a side conversation",
              });
            if (!sid) return complete({ handled: true, error: "No active session to clone" });
            if (agentRunningRef.current || bashRunningRef.current) {
              return complete({
                handled: true,
                error: "Cannot clone while the session is running",
              });
            }
            const result = await sendAgentCommand<{ cancelled?: boolean; newSessionId?: string }>(
              sid,
              {
                type: "clone",
                leafId: activeLeafId,
              },
            );
            if (result?.cancelled || !result?.newSessionId) {
              return complete({ handled: true, error: "Cannot clone an empty or unsaved session" });
            }
            const completed = complete({ handled: true, message: "Cloned current session branch" });
            onSessionForked?.(result.newSessionId);
            return completed;
          }

          default:
            return { handled: false };
        }
      } catch (e) {
        return complete({ handled: true, error: e instanceof Error ? e.message : String(e) });
      } finally {
        if (commandName === "compact") setIsCompacting(false);
        if (commandName === "handoff") onHandoffPreparingChange?.(false);
      }
    },
    [
      activeLeafId,
      addNotice,
      data?.goal,
      ensureNewSession,
      isCompacting,
      loadModels,
      loadSession,
      loadSlashCommands,
      loadTools,
      onHandoffPrepared,
      onHandoffPreparingChange,
      onSideConversationRequested,
      onSubagentRequested,
      promoteNewSession,
      onSessionForked,
      onSessionStatsPanelOpen,
      session?.relation?.kind,
      updateSessionGoal,
    ],
  );

  // Let AgentSession.prompt decide atomically whether to queue against the
  // current run or start a new turn if it settled while the request was in
  // flight. Direct steer/followUp calls can strand a message in an idle queue.
  const sendStreamingPrompt = useCallback(
    async (message: string, behavior: "steer" | "followUp", images?: AttachedImage[]) => {
      const sid = sessionIdRef.current;
      const restore = () => restoreSubmission(message, images, composerDraftKey);
      if (!sid) {
        restore();
        addNotice({ type: "error", message: "No active session for the queued message" });
        return;
      }
      const piImages = images?.map((img) => ({
        type: "image" as const,
        data: img.data,
        mimeType: img.mimeType,
      }));
      try {
        await sendAgentCommand(sid, {
          type: "prompt",
          message,
          streamingBehavior: behavior,
          ...(piImages?.length ? { images: piImages } : {}),
        });
        setPromptAnchorActive(true);
      } catch (e) {
        console.error("Failed to submit streaming prompt:", e);
        // A transport failure after dispatch is ambiguous: the server may have
        // accepted the queued prompt before the response was lost. Restoring in
        // that case would invite a duplicate turn.
        if (isPromptRejectedError(e)) restore();
        addNotice({
          type: "error",
          message: e instanceof Error ? e.message : String(e),
        });
      }
    },
    [addNotice, composerDraftKey, restoreSubmission],
  );

  const handleSteer = useCallback(
    async (message: string, images?: AttachedImage[]) => {
      await sendStreamingPrompt(message, "steer", images);
    },
    [sendStreamingPrompt],
  );

  const handlePromptWithStreamingBehavior = useCallback(
    async (message: string, behavior: "steer" | "followUp", images?: AttachedImage[]) => {
      await sendStreamingPrompt(message, behavior, images);
    },
    [sendStreamingPrompt],
  );

  const handleFollowUp = useCallback(
    async (message: string, images?: AttachedImage[]) => {
      await sendStreamingPrompt(message, "followUp", images);
    },
    [sendStreamingPrompt],
  );

  const handleAbortCompaction = useCallback(async () => {
    const sid = sessionIdRef.current;
    if (!sid) return;
    try {
      await sendAgentCommand(sid, { type: "abort_compaction" });
    } catch (e) {
      console.error("Failed to abort compaction:", e);
    }
  }, []);

  const handleRecallQueue = useCallback(async () => {
    const sid = sessionIdRef.current;
    if (!sid) return;
    try {
      const result = await sendAgentCommand<{ steering?: string[]; followUp?: string[] }>(sid, {
        type: "clear_queue",
      });
      // clearQueue also emits an empty queue_update, but that only reaches us
      // while SSE is connected — clear locally so idle recalls update the UI.
      setQueuedMessages({ steering: [], followUp: [] });
      const texts = [...(result?.steering ?? []), ...(result?.followUp ?? [])];
      if (texts.length > 0) {
        opts.chatInputRef?.current?.prependText(texts.join("\n\n"));
      }
    } catch (e) {
      console.error("Failed to recall queued messages:", e);
      addNotice({ type: "error", message: "Failed to recall queued messages" });
    }
  }, [opts.chatInputRef, addNotice]);

  const handleThinkingLevelChange = useCallback(
    async (level: ThinkingLevelOption) => {
      setThinkingLevel(level);
      if (isNew && !sessionIdRef.current) {
        thinkingLevelUserSelectedRef.current = true;
        thinkingLevelOverrideRef.current = level === "auto" ? null : level;
      }
      if (level === "auto") return; // "auto" leaves pi's current setting untouched
      const sid = sessionIdRef.current ?? (await ensuringNewSessionRef.current);
      if (!sid) return;
      try {
        await sendAgentCommand(sid, { type: "set_thinking_level", level });
      } catch (e) {
        console.error("Failed to set thinking level:", e);
      }
    },
    [isNew],
  );

  const handleSandboxChange = useCallback(
    async (override: SandboxOverride) => {
      if (agentRunningRef.current) return;
      const sid = sessionIdRef.current ?? (await ensureNewSession());
      if (!sid) return;
      setSandboxChanging(true);
      setSandboxError(null);
      try {
        if (override === "read-only" || override === "workspace-write") {
          const capabilityResponse = await fetch(
            `/api/sandbox/capability?sessionId=${encodeURIComponent(sid)}`,
          );
          const capability = (await capabilityResponse.json()) as {
            available?: boolean;
            reason?: string;
            installHint?: string;
          };
          if (!capabilityResponse.ok || !capability.available) {
            throw new Error(
              [capability.reason, capability.installHint].filter(Boolean).join(" ") ||
                "Sandbox is unavailable",
            );
          }
        }
        const result = await sendAgentCommand<{
          sessionId?: string;
          recreated?: boolean;
          override: SandboxOverride;
          policy: SandboxPolicy;
        }>(sid, { type: "set_sandbox", override });
        const activeSessionId = result.sessionId ?? sid;
        cancelEventStreamGrace();
        closeEvents();
        sessionIdRef.current = activeSessionId;
        if (sessionPropIdRef.current === activeSessionId) maintainEventsConnected(activeSessionId);
        setSandbox({ override: result.override, effective: result.policy });
        setSlashCommands([]);
        setExtensionStatuses([]);
        setExtensionWidgets([]);
        await loadTools(activeSessionId);
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : String(cause);
        setSandboxError(message);
        throw cause;
      } finally {
        setSandboxChanging(false);
      }
    },
    [cancelEventStreamGrace, closeEvents, ensureNewSession, loadTools, maintainEventsConnected],
  );

  const handleApprovalModeChange = useCallback(
    async (mode: ApprovalMode) => {
      if (agentRunningRef.current) return;
      const sid = sessionIdRef.current ?? (await ensureNewSession());
      if (!sid) return;
      setApprovalChanging(true);
      try {
        const result = await sendAgentCommand<{ mode: ApprovalMode }>(sid, {
          type: "set_approval_mode",
          mode,
        });
        setApprovalMode(result.mode);
      } finally {
        setApprovalChanging(false);
      }
    },
    [ensureNewSession],
  );

  const handleToolsChange = useCallback(
    async (toolNames: string[] | null) => {
      setToolsChanging(true);
      if (toolNames !== null) {
        const nextActive = new Set(toolNames);
        setSessionTools((current) => {
          if (!current) return current;
          const updated = current.map((tool) => ({ ...tool, active: nextActive.has(tool.name) }));
          onSystemToolsChange?.(updated);
          return updated;
        });
      }
      try {
        const sid = sessionIdRef.current ?? (await ensureNewSession());
        if (!sid) return;
        await sendAgentCommand<{ sessionId?: string; recreated?: boolean }>(sid, {
          type: "set_tools",
          toolNames,
        });
        const [state] = await Promise.all([
          sendAgentCommand<AgentStateResponse>(sid, { type: "get_state" }),
          loadTools(sid),
        ]);
        if (sessionHookMountedRef.current && sessionIdRef.current === sid) {
          setSystemPrompt(state.systemPrompt ?? "");
          syncLiveModel(state);
        }
      } catch (e) {
        console.error("Failed to set tools:", e);
        const sid = sessionIdRef.current;
        if (sid) await loadTools(sid);
      } finally {
        if (sessionHookMountedRef.current) setToolsChanging(false);
      }
    },
    [ensureNewSession, loadTools, onSystemToolsChange, syncLiveModel],
  );

  const scrollToMessage = useCallback((element: HTMLElement, viewportOffset = 16) => {
    const container = scrollContainerRef.current;
    if (!container) return;
    if (liveFollowFrameRef.current !== null) {
      cancelAnimationFrame(liveFollowFrameRef.current);
      liveFollowFrameRef.current = null;
    }
    initialScrollDoneRef.current = true;
    pendingScrollToUserRef.current = false;
    isNearBottomRef.current = false;
    setPromptAnchorActive(false);
    container.scrollTo({
      top:
        element.getBoundingClientRect().top -
        container.getBoundingClientRect().top +
        container.scrollTop -
        viewportOffset,
      behavior: "instant",
    });
    previousScrollTopRef.current = container.scrollTop;
    previousScrollHeightRef.current = container.scrollHeight;
  }, []);

  const scrollUserMsgToTop = useCallback(() => {
    const container = scrollContainerRef.current;
    const el = lastUserMsgRef.current;
    if (!container || !el) return;
    const elAbsTop =
      el.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
    const maxScrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
    const targetTop = Math.min(Math.max(0, elAbsTop - 16), maxScrollTop);

    if (liveFollowFrameRef.current !== null) {
      cancelAnimationFrame(liveFollowFrameRef.current);
      liveFollowFrameRef.current = null;
    }
    isNearBottomRef.current = true;
    container.scrollTo({ top: targetTop, behavior: "auto" });
    previousScrollTopRef.current = container.scrollTop;
    previousScrollHeightRef.current = container.scrollHeight;
  }, []);

  const handleScrollPositionChange = useCallback(() => {
    const container = scrollContainerRef.current;
    if (container) {
      const { scrollTop, clientHeight, scrollHeight } = container;
      // When process details or tool outputs collapse, the browser clamps
      // scrollTop upward before the prompt anchor spacer grows back. Ignore
      // that involuntary shrink-clamp so recovery sees the user's real pre-
      // collapse position instead of mistaking the clamp for manual upward scroll.
      const isShrinkClamp =
        scrollHeight < previousScrollHeightRef.current &&
        scrollTop < previousScrollTopRef.current &&
        isScrollAtTail(scrollTop, clientHeight, scrollHeight);
      if (isShrinkClamp) {
        previousScrollHeightRef.current = scrollHeight;
        return;
      }
      const isAgentRunning = agentRunningRef.current;
      const wasAttached = isNearBottomRef.current;
      const isAttached = getLiveFollowAttached(
        wasAttached,
        previousScrollTopRef.current,
        scrollTop,
        clientHeight,
        scrollHeight,
        isAgentRunning ? CHAT_SCROLL_REATTACH_TOLERANCE : CHAT_SCROLL_TAIL_TOLERANCE,
      );
      isNearBottomRef.current = isAttached;
      previousScrollTopRef.current = scrollTop;
      previousScrollHeightRef.current = scrollHeight;
      if (!isAttached && liveFollowFrameRef.current !== null) {
        cancelAnimationFrame(liveFollowFrameRef.current);
        liveFollowFrameRef.current = null;
      }
    }
  }, []);

  // Load session on mount
  useEffect(() => {
    sessionHookMountedRef.current = true;
    if (session) {
      sessionIdRef.current = session.id;
      loadSession(session.id, true, true).then((agentState) => {
        if (agentState?.running) {
          loadTools(session.id);
          if (agentState.state?.isStreaming || agentState.state?.isPromptRunning) {
            sdkAgentActiveRef.current = Boolean(agentState.state.isStreaming);
            rpcPromptPendingRef.current = Boolean(agentState.state.isPromptRunning);
            agentRunningRef.current = true;
            setAgentRunning(true);
            setAgentPhase(
              agentState.state.isStreaming
                ? { kind: "waiting_model" }
                : { kind: "running_command" },
            );
            setPromptAnchorActive(true);
            dispatch({ type: "resume" });
            if (!agentState.state.isStreaming && agentState.state.isPromptRunning) {
              void waitForPromptSettlement(session.id);
            }
          }
          if (agentState.state?.isBashRunning) {
            bashRunningRef.current = true;
            setBashRunning(true);
            void waitForBashSettlement(session.id);
          }
        }
        if (agentState?.state) {
          if (agentState.state.isCompacting !== undefined)
            setIsCompacting(agentState.state.isCompacting);
          if (agentState.state.contextUsage) setContextUsage(agentState.state.contextUsage);
          if (agentState.state.systemPrompt !== undefined)
            setSystemPrompt(agentState.state.systemPrompt ?? null);
          if (agentState.state.thinkingLevel !== undefined)
            setThinkingLevel((agentState.state.thinkingLevel as ThinkingLevelOption) ?? "auto");
          if (agentState.state.sandbox !== undefined) setSandbox(agentState.state.sandbox);
          if (agentState.state.approvalMode !== undefined)
            setApprovalMode(agentState.state.approvalMode);
          if (agentState.state.extensionStatuses !== undefined)
            setExtensionStatuses(agentState.state.extensionStatuses ?? []);
          if (agentState.state.extensionWidgets !== undefined)
            setExtensionWidgets(agentState.state.extensionWidgets ?? []);
          if (agentState.state.queuedMessages !== undefined)
            setQueuedMessages(normalizeQueuedMessages(agentState.state.queuedMessages));
        }
      });
    }
    return () => {
      sessionHookMountedRef.current = false;
      const abandonedDraftKey = isNew ? newSessionDraftKey : null;
      if (abandonedDraftKey) {
        queueMicrotask(() => {
          if (!sessionHookMountedRef.current && !newSessionPromotedRef.current) {
            clearDraft(abandonedDraftKey);
          }
        });
      }
      if (liveFollowFrameRef.current !== null) {
        cancelAnimationFrame(liveFollowFrameRef.current);
        liveFollowFrameRef.current = null;
      }
      bashRecoveryIdRef.current += 1;
      cancelEventStreamGrace();
      closeEvents();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    onSystemPromptChange?.(systemPrompt);
  }, [systemPrompt, onSystemPromptChange]);

  useEffect(() => {
    onSystemInfoLoaderChange?.(loadSystemInfo);
    return () => onSystemInfoLoaderChange?.(null);
  }, [loadSystemInfo, onSystemInfoLoaderChange]);

  useEffect(() => {
    onSystemToolsUpdaterChange?.(handleToolsChange);
    return () => onSystemToolsUpdaterChange?.(null);
  }, [handleToolsChange, onSystemToolsUpdaterChange]);

  useEffect(() => {
    if (!onBranchDataChange) return;
    onBranchDataChange(data?.tree ?? [], activeLeafId, handleLeafChange);
  }, [data?.tree, activeLeafId, handleLeafChange, onBranchDataChange]);

  const hasRenderedMessages = messages.length > 0;
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    previousScrollTopRef.current = container.scrollTop;
    previousScrollHeightRef.current = container.scrollHeight;
    container.addEventListener("scroll", handleScrollPositionChange, { passive: true });
    return () => {
      container.removeEventListener("scroll", handleScrollPositionChange);
    };
  }, [hasRenderedMessages, loading, handleScrollPositionChange]);

  useLayoutEffect(() => {
    if (!pendingBranchScrollRef.current) return;
    pendingBranchScrollRef.current = false;
    isNearBottomRef.current = true;
    scrollToBottom("instant");
  }, [messages, scrollToBottom]);

  useLayoutEffect(() => {
    if (messages.length > 0) {
      if (pendingScrollToUserRef.current) {
        pendingScrollToUserRef.current = false;
        initialScrollDoneRef.current = true;
        scrollUserMsgToTop();
      } else if (!initialScrollDoneRef.current) {
        initialScrollDoneRef.current = true;
        scrollToBottom("instant");
      }
    }
  }, [messages.length, scrollToBottom, scrollUserMsgToTop]);

  // Load the model list with bounded retries; loadModels exposes each failure.
  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      for (let attempt = 0; ; attempt++) {
        try {
          await loadModels(controller.signal);
          return;
        } catch (e) {
          if (controller.signal.aborted) return;
          if (e instanceof DOMException && e.name === "AbortError") return;
          if (attempt >= MODELS_RETRY_DELAYS_MS.length) return;
          await delay(MODELS_RETRY_DELAYS_MS[attempt]);
          if (controller.signal.aborted) return;
        }
      }
    })();
    return () => controller.abort();
  }, [loadModels, modelsRefreshKey]);

  useEffect(() => {
    if (!compactResult) return;
    const t = setTimeout(() => setCompactResult(null), 6000);
    return () => clearTimeout(t);
  }, [compactResult]);

  // Pause notice expiry while hovered or focused.
  // The remainingMs/startedAt/oldestId refs implement a true pause-and-resume instead of resetting the 5s timer.
  const [pausedNoticeId, setPausedNoticeId] = useState<string | null>(null);
  const noticeRemainingMsRef = useRef(NOTICE_VISIBLE_MS);
  const noticeTimerStartedAtRef = useRef<number | null>(null);
  const noticeOldestIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (noticeState.visible.length === 0) {
      noticeOldestIdRef.current = null;
      return;
    }
    const exiting = noticeState.visible.find((notice) => notice.exiting);
    if (exiting) {
      const t = setTimeout(() => {
        dispatchNotice({ type: "remove", id: exiting.id });
      }, NOTICE_EXIT_ANIMATION_MS);
      return () => clearTimeout(t);
    }
    const oldest = noticeState.visible[0];
    if (!oldest) return;
    // Oldest visible notice changed; restart the countdown
    if (noticeOldestIdRef.current !== oldest.id) {
      noticeOldestIdRef.current = oldest.id;
      noticeRemainingMsRef.current = NOTICE_VISIBLE_MS;
    }
    if (noticeState.visible.some((notice) => notice.id === pausedNoticeId)) return;
    noticeTimerStartedAtRef.current = Date.now();
    const t = setTimeout(() => {
      dispatchNotice({ type: "mark_oldest_exiting" });
    }, noticeRemainingMsRef.current);
    return () => {
      clearTimeout(t);
      // Accrue the elapsed time so the countdown resumes from the remaining time
      if (noticeTimerStartedAtRef.current !== null) {
        noticeRemainingMsRef.current = Math.max(
          0,
          noticeRemainingMsRef.current - (Date.now() - noticeTimerStartedAtRef.current),
        );
        noticeTimerStartedAtRef.current = null;
      }
    };
  }, [noticeState.visible, pausedNoticeId]);

  useEffect(() => {
    setSessionStatsOverride(null);
  }, [messages.length, contextUsage?.tokens, contextUsage?.percent, contextUsage?.contextWindow]);

  return {
    // State
    data,
    loading,
    error,
    activeLeafId,
    messages,
    activeToolResults,
    entryIds,
    historyCursor,
    hasEarlierMessages,
    streamState,
    agentRunning,
    modelNames,
    modelList,
    modelError,
    modelScopeWarnings,
    modelThinkingLevels,
    modelThinkingLevelMaps,
    newSessionModel,
    sessionTools,
    toolsLoading,
    toolsChanging,
    thinkingLevel,
    sandbox,
    sandboxChanging,
    sandboxError,
    approvalMode,
    approvalChanging,
    retryInfo,
    contextUsage,
    systemPrompt,
    forkingEntryId,
    isCompacting,
    compactError,
    compactResult,
    currentModel,
    displayModel,
    modelSwitching,
    sessionStats,
    slashCommands,
    slashCommandsLoading,
    queuedMessages,
    goal: data?.goal ?? null,
    updateSessionGoal,
    notices: noticeState.visible,
    extensionDialog,
    extensionCustomUi,
    extensionStatuses,
    extensionWidgets,
    respondToExtensionUi,
    sendExtensionCustomInput,
    isAutoModelSelection: isNew && newSessionModel === null,
    agentPhase,
    isNew,
    promptAnchorActive,
    promptAnchorIdRef,
    isNearBottomRef,
    previousScrollTopRef,
    // Refs
    sessionIdRef,
    scrollContainerRef,
    lastUserMsgRef,
    pendingScrollToUserRef,
    initialScrollDoneRef,
    // Actions
    handleSend,
    handleAbort,
    handleFork,
    handleNavigate,
    handleModelChange,
    ensureSessionForAttachments,
    resolvedNewSessionCwd,
    handleCompact,
    handleSteer,
    handleFollowUp,
    handlePromptWithStreamingBehavior,
    handleAbortCompaction,
    handleRecallQueue,
    handleBuiltinSlashCommand,
    addNotice,
    setNoticePaused: setPausedNoticeId,
    handleToolsChange,
    loadSessionTools,
    handleThinkingLevelChange,
    handleSandboxChange,
    handleApprovalModeChange,
    loadTools,
    loadSlashCommands,
    setActiveLeafId,
    setData,
    setMessages,
    loadSession,
    loadContext,
    scrollToBottom,
    scrollUserMsgToTop,
    scrollToMessage,
    dispatch,
    setAgentRunning,
    setForkingEntryId,
    bashRunning,
    pendingBash,
    // Subscriptions
    handleAgentEventRef,
  };
}
