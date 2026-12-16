import type { Agent, ThinkingLevel } from "./pi-sdk/types";
import { getAgentDir, SettingsManager } from "./pi-sdk/env";
import { SessionManager } from "./pi-sdk/sessions";
import {
  createAgentSessionFromServices,
  createAgentSessionServices,
  initTheme,
} from "./pi-sdk/runtime";
import { randomUUID } from "crypto";
import { existsSync, mkdirSync, writeFileSync } from "fs";
import { dirname } from "path";
import { generateApprovalExplanation } from "./approval-explanation";
import { withSkillPolicy } from "./skill-policy";
import { getKernel, runPolicyTransition } from "./kernel";
import { classifySessionKind, resolveEffectiveSessionPolicy } from "./policy";
import { sandboxReadRoots } from "./sandbox/policy";
import { resolveVisibleModels, selectInitialModelScope } from "./model-scope";
import { getProjectTrustStatus } from "./project-trust";
import { persistExplicitStartupPreferences } from "./startup-preferences";
import { DEFAULT_SESSION_APPROVAL_MODE } from "./session-defaults";
import { notifySessionComplete } from "./web-push";
import { appendSessionProjectMembership } from "./session-project";
import { appendSessionSandbox, isSandboxOverride } from "./session-sandbox";
import { appendSessionApprovalMode, type ApprovalModeController } from "./session-approval";
import { resolveSessionSandboxOverride } from "./sandbox/effective-policy";
import type { SandboxOverride, SandboxPolicy } from "./sandbox/types";
import { createSandboxedFileToolDefinitions } from "./sandbox/file-tools";
import { detectSandboxCapability } from "./sandbox/backend";
import { hasActiveSessionLivenessProvider } from "./session-liveness";
import type { AgentSessionLike, ExtensionUiContextLike } from "./pi-types";
import type { ExtensionUiRequest, SessionEntry, SessionInfo } from "./types";
import { appendSessionToolSelection, validateSessionToolSelection } from "./session-tool-selection";
import { readToolPolicy, resolveEffectiveSessionTools, toolPolicyPath } from "./tool-policy";
import { dispatchSessionCommand, type CommandDispatcherHost } from "./runtime/command-dispatcher";
import { ExtensionUiBridge } from "./runtime/extension-ui-bridge";
import { buildSessionResourceLoaderOptions } from "./runtime/session-extension-pipeline";
import {
  destroyPooledSessionsForCwd,
  destroyPooledSessionsForProject,
  getCompletionNotificationSuppressedPooledSessionIds,
  getPooledSession,
  getPooledSessionInfos,
  getRunningPooledSessionIds,
  getSessionPoolRegistry,
  getSessionStartLocks,
  hasBusyPooledSessionForCwd,
  hasBusyPooledSessionForProject,
  registerPooledSessionWrapper,
  trackStartingSession,
} from "./runtime/session-host-pool";

// ============================================================================
// Types
// ============================================================================

export interface AgentEvent {
  type: string;
  [key: string]: unknown;
}

type EventListener = (event: AgentEvent) => void;
type AgentRunCompleteListener = (sessionId: string) => void;

type ExtensionCommandContextActionsLike = {
  waitForIdle: () => Promise<void>;
  newSession: () => Promise<{ cancelled: boolean }>;
  fork: () => Promise<{ cancelled: boolean }>;
  navigateTree: (
    targetId: string,
    options?: { summarize?: boolean },
  ) => Promise<{ cancelled: boolean }>;
  switchSession: () => Promise<{ cancelled: boolean }>;
  reload: () => Promise<void>;
};

type AgentSessionWrapperOptions = {
  exactSystemPrompt?: () => string;
  projectId?: string | null;
  projectRoot?: string;
  sandboxPolicy?: SandboxPolicy;
  sandboxOverride?: SandboxOverride;
  approvalController?: ApprovalModeController;
  chatOnly?: boolean;
  isSubagentSession?: boolean;
  setAllowedToolNames?: (names: readonly string[] | null) => void;
  onAgentRunComplete?: AgentRunCompleteListener;
  suppressCompletionNotifications?: boolean;
};

const IDLE_RESET_EVENT_TYPES = new Set([
  "agent_end",
  "agent_settled",
  "auto_compaction_end",
  "compaction_end",
]);

const DEFAULT_SESSION_IDLE_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * Resolves the PI_WEB_IDLE_TIMEOUT_MS environment variable into a session idle
 * timeout in milliseconds. An unset/blank value returns the 10-minute default,
 * `0` disables idle shutdown, and positive values up to Node's timer limit
 * (2147483647 ms) are used as-is. Invalid or out-of-range values fall back to
 * the default with a console warning.
 * @param rawValue Value to parse; defaults to the environment variable.
 */
export function resolveSessionIdleTimeoutMs(
  rawValue: string | undefined = process.env.PI_WEB_IDLE_TIMEOUT_MS,
): number {
  if (rawValue !== undefined && rawValue.trim() !== "") {
    const parsed = Number(rawValue);
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 2_147_483_647) return parsed;
    console.warn(
      `[pi-web] invalid PI_WEB_IDLE_TIMEOUT_MS "${rawValue}", falling back to 10 minutes`,
    );
  }
  return DEFAULT_SESSION_IDLE_TIMEOUT_MS;
}

const SESSION_IDLE_TIMEOUT_MS = resolveSessionIdleTimeoutMs();

export interface RpcSessionStartOptions {
  toolNames?: string[];
  /** undefined preserves legacy inference; null creates an explicit Recent chat. */
  projectId?: string | null;
  initialModel?: { provider: string; modelId: string };
  allowInitialModelFallback?: boolean;
  thinkingLevel?: ThinkingLevel;
}

// ============================================================================
// AgentSessionWrapper
// Wraps AgentSession with the same interface the rest of the app expects
// ============================================================================

export class AgentSessionWrapper {
  private listeners: EventListener[] = [];
  private activeToolEvents = new Map<string, AgentEvent>();
  private readonly uiBridge: ExtensionUiBridge;
  private pendingPromptCount = 0;
  private activeMutatingCommands = 0;
  private sessionReplacement: "fork" | "clone" | null = null;
  private agentRunNeedsCompletion = false;
  private promptAdmissionTail: Promise<void> = Promise.resolve();
  private extensionsBound = false;
  private extensionBindingPromise: Promise<void> | null = null;
  private extensionBindingError: unknown = null;
  private readonly exactSystemPrompt?: () => string;
  projectId?: string | null;
  private readonly projectRoot?: string;
  readonly sandboxPolicy?: SandboxPolicy;
  readonly sandboxOverride: SandboxOverride;
  private readonly approvalController: ApprovalModeController;
  private readonly chatOnly: boolean;
  private readonly isSubagentSession: boolean;
  private readonly setAllowedToolNames?: (names: readonly string[] | null) => void;
  private readonly onAgentRunComplete?: AgentRunCompleteListener;
  private readonly suppressCompletionNotifications: boolean;
  private unsubscribe: (() => void) | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private onDestroyCallback: (() => void) | null = null;
  private shutdownPromise: Promise<void> | null = null;
  private sessionShutdownEmitted = false;
  private forceShutdownOnIdle = false;
  private _alive = true;

  constructor(
    public readonly inner: AgentSessionLike,
    options: AgentSessionWrapperOptions = {},
  ) {
    this.exactSystemPrompt = options.exactSystemPrompt;
    this.projectId = options.projectId;
    this.projectRoot = options.projectRoot;
    this.sandboxPolicy = options.sandboxPolicy;
    this.sandboxOverride = options.sandboxOverride ?? "inherit";
    this.approvalController = options.approvalController ?? { mode: "ask" };
    this.chatOnly = options.chatOnly ?? false;
    this.isSubagentSession = options.isSubagentSession ?? false;
    this.setAllowedToolNames = options.setAllowedToolNames;
    this.onAgentRunComplete = options.onAgentRunComplete;
    this.suppressCompletionNotifications = options.suppressCompletionNotifications ?? false;
    this.uiBridge = new ExtensionUiBridge({
      emit: (event) => this.emit(event),
      isAlive: () => this._alive,
    });
    this.installExactSystemPromptContinuation();
    this.applyExactSystemPrompt();
  }

  get sessionId(): string {
    return this.inner.sessionId;
  }

  get sessionFile(): string {
    return this.inner.sessionFile ?? "";
  }

  get cwd(): string {
    return this.inner.sessionManager.getCwd();
  }

  get approvalMode() {
    return this.approvalController.mode;
  }

  get streamingMessage() {
    return this.inner.agent.state?.streamingMessage;
  }

  get isStreaming(): boolean {
    return this.inner.isStreaming;
  }

  isAlive(): boolean {
    return this._alive;
  }

  isRunning(): boolean {
    return (
      this._alive &&
      (this.pendingPromptCount > 0 ||
        this.inner.isStreaming ||
        this.inner.isCompacting ||
        this.inner.isBashRunning)
    );
  }

  isChatOnly(): boolean {
    return this.chatOnly;
  }

  hasSuppressedCompletionNotifications(): boolean {
    return this.suppressCompletionNotifications;
  }

  start(): void {
    this.unsubscribe = this.inner.subscribe((event: AgentEvent) => {
      if (event.type === "agent_start") this.agentRunNeedsCompletion = true;
      if (event.type === "agent_end") {
        getKernel().sessionStore.invalidateSessionListCache();
      }
      const toolCallId = event.toolCallId;
      if (typeof toolCallId === "string") {
        if (event.type === "tool_execution_start" || event.type === "tool_execution_update") {
          this.activeToolEvents.set(toolCallId, event);
        } else if (event.type === "tool_execution_end") {
          this.activeToolEvents.delete(toolCallId);
        }
      }
      if (IDLE_RESET_EVENT_TYPES.has(event.type)) this.resetIdleTimer();
      this.emit(event);
      if (event.type === "agent_settled") this.notifyAgentRunCompleteIfIdle();
    });
    this.resetIdleTimer();
  }

  private notifyAgentRunCompleteIfIdle(): void {
    if (!this.agentRunNeedsCompletion || this.isRunning()) return;
    this.agentRunNeedsCompletion = false;
    if (this.suppressCompletionNotifications) return;
    try {
      this.onAgentRunComplete?.(this.sessionId);
    } catch (error) {
      console.error(
        "[pi-web] completion listener failed:",
        error instanceof Error ? error.message : error,
      );
    }
  }

  beginExtensionBinding(): void {
    void this.ensureExtensionsBound().catch((err) => {
      console.error(
        "[pi-web] failed to dispatch session_start to extensions:",
        err instanceof Error ? err.message : err,
      );
    });
  }

  async waitUntilReady(): Promise<void> {
    await this.waitForExtensionsBound();
  }

  private ensureExtensionsBound(): Promise<void> {
    if (this.extensionsBound) {
      this.applyExactSystemPrompt();
      return Promise.resolve();
    }
    if (this.extensionBindingPromise) return this.extensionBindingPromise;

    this.extensionBindingError = null;
    this.extensionBindingPromise = (async () => {
      if (!this._alive) return;
      const uiContext = this.uiBridge.createUiContext();
      if (typeof this.inner.bindExtensions === "function") {
        const bindExtensions = this.inner.bindExtensions as (bindings: {
          uiContext?: ExtensionUiContextLike;
          mode?: "rpc";
          commandContextActions?: ExtensionCommandContextActionsLike;
          shutdownHandler?: () => void;
          onError?: (error: { extensionPath: string; event: string; error: string }) => void;
        }) => Promise<void>;
        await bindExtensions.call(this.inner, {
          uiContext,
          mode: "rpc",
          commandContextActions: this.createExtensionCommandContextActions(),
          shutdownHandler: () =>
            this.emit({
              type: "extension_ui_request",
              id: randomUUID(),
              method: "notify",
              notifyType: "warning",
              message: "Extension requested shutdown, but shutdown is not supported in Pi Web.",
            } as ExtensionUiRequest as AgentEvent),
          onError: (error) =>
            this.emit({
              type: "extension_error",
              extensionPath: error.extensionPath,
              event: error.event,
              error: error.error,
            }),
        });
      } else {
        this.inner.extensionRunner.setUIContext?.(uiContext, "rpc");
      }
      this.extensionsBound = true;
      this.applyExactSystemPrompt();
      console.log(
        `[pi-web] session_start dispatched to extensions for session ${this.inner.sessionId}`,
      );
    })().catch((err) => {
      this.extensionBindingError = err;
      throw err;
    });

    return this.extensionBindingPromise;
  }

  private async waitForExtensionsBound(): Promise<void> {
    try {
      if (this.extensionBindingPromise) await this.extensionBindingPromise;
    } catch (err) {
      throw err instanceof Error ? err : new Error(String(err));
    }
    if (this.extensionBindingError) {
      throw this.extensionBindingError instanceof Error
        ? this.extensionBindingError
        : new Error(String(this.extensionBindingError));
    }
  }

  private async withFinalIdleReset<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } finally {
      this.resetIdleTimer();
    }
  }

  private applyExactSystemPrompt(): void {
    if (!this.exactSystemPrompt || !this.inner.agent.state) return;
    this.inner.agent.state.systemPrompt = this.exactSystemPrompt();
  }

  private installExactSystemPromptContinuation(): void {
    if (!this.exactSystemPrompt) return;
    const previous = this.inner.agent.prepareNextTurnWithContext;
    this.inner.agent.prepareNextTurnWithContext = async (turn, signal) => {
      const prepared = await previous?.(turn, signal);
      return {
        ...prepared,
        context: {
          ...(prepared?.context ?? turn.context),
          systemPrompt: this.exactSystemPrompt!(),
        },
      };
    };
  }

  setProjectMembership(projectId: string | null): void {
    appendSessionProjectMembership(this.inner.sessionManager, projectId);
    this.projectId = projectId;
    getKernel().sessionStore.invalidateSessionListCache();
  }

  setActiveToolSelection(toolNames: readonly string[] | undefined): string[] {
    const registeredToolNames = this.inner.getAllTools().map((tool) => tool.name);
    const effective = resolveEffectiveSessionTools({
      registeredToolNames,
      sessionToolNames: toolNames,
      policy: readToolPolicy(),
      projectRoot: this.projectRoot ?? this.cwd,
      defaultShellTools: this.inner.settingsManager.getDefaultTools(),
    });
    this.setAllowedToolNames?.(effective);
    this.inner.setActiveToolsByName(effective);
    this.applyExactSystemPrompt();
    return effective;
  }

  private emit(event: AgentEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch (error) {
        console.error(
          `[pi-web] failed to deliver ${event.type} event:`,
          error instanceof Error ? error.message : error,
        );
      }
    }
  }

  private async acquirePromptAdmission(): Promise<() => void> {
    const previous = this.promptAdmissionTail;
    let release!: () => void;
    this.promptAdmissionTail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    return release;
  }

  private resetIdleTimer(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    if (!this._alive) return;
    // A resolved timeout of 0 disables idle shutdown entirely.
    if (SESSION_IDLE_TIMEOUT_MS === 0) return;
    if (!this.isRunning()) this.forceShutdownOnIdle = false;
    this.idleTimer = setTimeout(() => {
      if (
        !this.forceShutdownOnIdle &&
        (this.isRunning() ||
          hasActiveSessionLivenessProvider({
            sessionId: this.sessionId,
            sessionFile: this.sessionFile || undefined,
          }))
      ) {
        this.resetIdleTimer();
        return;
      }
      void this.shutdown().catch((error) => {
        console.error(
          "[pi-web] failed to shut down idle session:",
          error instanceof Error ? error.message : error,
        );
      });
    }, SESSION_IDLE_TIMEOUT_MS);
  }

  private persistBashOnlySession(): void {
    const manager = this.inner.sessionManager;
    const sessionFile = manager.getSessionFile();
    if (!sessionFile || existsSync(sessionFile)) return;

    const header = manager.getHeader();
    if (!header) return;

    const content =
      [header, ...manager.getEntries()].map((entry) => JSON.stringify(entry)).join("\n") + "\n";
    mkdirSync(dirname(sessionFile), { recursive: true, mode: 0o700 });
    writeFileSync(sessionFile, content, { encoding: "utf8", flag: "wx" });

    // Pi normally delays the first flush until an assistant message exists.
    // A leading shell command has no assistant message, so mark this SDK
    // manager as flushed after writing its own generated entries.
    (manager as unknown as { flushed: boolean }).flushed = true;
    getKernel().sessionStore.cacheSessionPath(this.inner.sessionId, sessionFile);
  }

  onEvent(listener: EventListener): () => void {
    this.listeners.push(listener);
    for (const event of this.uiBridge.getPendingRequests()) listener(event);
    for (const event of this.activeToolEvents.values()) listener(event);
    return () => {
      const i = this.listeners.indexOf(listener);
      if (i !== -1) this.listeners.splice(i, 1);
    };
  }

  onDestroy(cb: () => void): void {
    this.onDestroyCallback = cb;
  }

  private async withSessionReplacement<T>(
    replacement: "fork" | "clone",
    operation: () => Promise<T>,
  ): Promise<T> {
    if (this.sessionReplacement) throw new Error("Session is already being copied");
    this.sessionReplacement = replacement;
    try {
      return await operation();
    } finally {
      if (this._alive) this.sessionReplacement = null;
    }
  }

  private isSessionRunningForReplacement(): boolean {
    return (
      this.inner.isBashRunning ||
      this.inner.isStreaming ||
      this.inner.isCompacting ||
      this.pendingPromptCount > 0
    );
  }

  private async shutdownAfterSessionReplacement(replacement: "fork" | "clone"): Promise<void> {
    try {
      await this.shutdown();
    } catch (error) {
      console.error(
        `[pi-web] ${replacement} succeeded, but source session shutdown failed:`,
        error instanceof Error ? error.message : error,
      );
    }
  }

  private createCommandDispatcherHost(): CommandDispatcherHost {
    const host: CommandDispatcherHost = {
      inner: this.inner,
      cwd: this.cwd,
      projectRoot: this.projectRoot,
      isSubagentSession: this.isSubagentSession,
      sandboxPolicy: this.sandboxPolicy,
      sandboxOverride: this.sandboxOverride,
      approvalController: this.approvalController,
      uiBridge: this.uiBridge,
      exactSystemPrompt: this.exactSystemPrompt,
      sessionReplacement: this.sessionReplacement,
      activeMutatingCommands: this.activeMutatingCommands,
      pendingPromptCount: this.pendingPromptCount,
      agentRunNeedsCompletion: this.agentRunNeedsCompletion,
      forceShutdownOnIdle: this.forceShutdownOnIdle,
      isRunning: () => this.isRunning(),
      isSessionRunningForReplacement: () => this.isSessionRunningForReplacement(),
      resetIdleTimer: () => this.resetIdleTimer(),
      waitForExtensionsBound: () => this.waitForExtensionsBound(),
      acquirePromptAdmission: () => this.acquirePromptAdmission(),
      applyExactSystemPrompt: () => this.applyExactSystemPrompt(),
      notifyAgentRunCompleteIfIdle: () => this.notifyAgentRunCompleteIfIdle(),
      emit: (event) => this.emit(event as AgentEvent),
      withFinalIdleReset: (action) => this.withFinalIdleReset(action),
      withSessionReplacement: (replacement, action) =>
        this.withSessionReplacement(replacement, action),
      shutdownAfterSessionReplacement: (replacement) =>
        this.shutdownAfterSessionReplacement(replacement),
      setActiveToolSelection: (toolNames) => this.setActiveToolSelection(toolNames),
      syncProjectTrust: () => this.syncProjectTrust(),
      persistBashOnlySession: () => this.persistBashOnlySession(),
    };
    return Object.defineProperties(host, {
      sessionReplacement: {
        get: () => this.sessionReplacement,
        set: (value: "fork" | "clone" | null) => {
          this.sessionReplacement = value;
        },
        enumerable: true,
      },
      activeMutatingCommands: {
        get: () => this.activeMutatingCommands,
        set: (value: number) => {
          this.activeMutatingCommands = value;
        },
        enumerable: true,
      },
      pendingPromptCount: {
        get: () => this.pendingPromptCount,
        set: (value: number) => {
          this.pendingPromptCount = value;
        },
        enumerable: true,
      },
      agentRunNeedsCompletion: {
        get: () => this.agentRunNeedsCompletion,
        set: (value: boolean) => {
          this.agentRunNeedsCompletion = value;
        },
        enumerable: true,
      },
      forceShutdownOnIdle: {
        get: () => this.forceShutdownOnIdle,
        set: (value: boolean) => {
          this.forceShutdownOnIdle = value;
        },
        enumerable: true,
      },
    });
  }

  async send(command: Record<string, unknown>): Promise<unknown> {
    return dispatchSessionCommand(this.createCommandDispatcherHost(), command);
  }

  destroy(): void {
    if (!this._alive) return;
    this._alive = false;
    if (this.idleTimer) clearTimeout(this.idleTimer);
    if (this.inner.isBashRunning) this.inner.abortBash();
    this.unsubscribe?.();
    this.uiBridge.dispose();
    this.activeToolEvents.clear();

    const finishDispose = () => {
      try {
        this.inner.dispose();
      } finally {
        this.onDestroyCallback?.();
      }
    };

    // Always emit session_shutdown before dispose, even when callers skip
    // shutdown() (process exit, direct destroy). Await when possible so
    // extension MCP children can reap before the runner is invalidated.
    if (this.sessionShutdownEmitted) {
      finishDispose();
      return;
    }

    this.sessionShutdownEmitted = true;
    const emit = this.inner.extensionRunner?.emit;
    if (typeof emit !== "function") {
      finishDispose();
      return;
    }

    void (async () =>
      emit.call(this.inner.extensionRunner, { type: "session_shutdown", reason: "quit" }))()
      .catch((error) => {
        console.error(
          "[pi-web] session_shutdown before dispose failed:",
          error instanceof Error ? error.message : error,
        );
      })
      .finally(finishDispose);
  }

  async shutdown(): Promise<void> {
    if (this.shutdownPromise) return this.shutdownPromise;
    if (!this._alive) return;

    this.shutdownPromise = (async () => {
      try {
        try {
          await this.waitForExtensionsBound();
        } catch (error) {
          console.error(
            "[pi-web] extension binding failed before session shutdown:",
            error instanceof Error ? error.message : error,
          );
        }
        if (!this.sessionShutdownEmitted) {
          this.sessionShutdownEmitted = true;
          await this.inner.extensionRunner.emit?.({ type: "session_shutdown", reason: "quit" });
        }
      } finally {
        this.destroy();
      }
    })();
    return this.shutdownPromise;
  }

  private createExtensionUiContext(): ExtensionUiContextLike {
    return this.uiBridge.createUiContext();
  }

  private createExtensionCommandContextActions(): ExtensionCommandContextActionsLike {
    return {
      waitForIdle: async () => {
        const agent = this.inner.agent as { waitForIdle?: () => Promise<void> };
        await agent.waitForIdle?.();
      },
      newSession: async () => ({ cancelled: true }),
      fork: async () => ({ cancelled: true }),
      navigateTree: async (targetId, options) => {
        const result = await this.inner.navigateTree(targetId, { summarize: options?.summarize });
        return { cancelled: result.cancelled };
      },
      switchSession: async () => ({ cancelled: true }),
      reload: async () => {
        this.uiBridge.resetForReload();
        this.syncProjectTrust();
        await this.inner.reload({
          beforeSessionStart: () => {
            this.inner.extensionRunner.setUIContext?.(this.uiBridge.createUiContext(), "rpc");
          },
        });
        this.applyExactSystemPrompt();
      },
    };
  }

  private syncProjectTrust(): void {
    const status = getProjectTrustStatus(this.cwd, getAgentDir());
    this.inner.settingsManager.setProjectTrusted(status.trusted);
  }
}

// ============================================================================
// Session registry (delegated to Layer-2 SessionHostPool)
// ============================================================================

function getRegistry(): Map<string, AgentSessionWrapper> {
  return getSessionPoolRegistry<AgentSessionWrapper>();
}

function registerRpcWrapper(wrapper: AgentSessionWrapper): void {
  registerPooledSessionWrapper(wrapper);
}

export interface RegisterSubagentRpcSessionOptions {
  exactSystemPrompt?: string;
  chatOnly?: boolean;
  sandboxPolicy?: SandboxPolicy;
  approvalController?: ApprovalModeController;
}

/** Register a subagent-managed AgentSession in the live RPC session registry. */
export function registerSubagentRpcSession(
  inner: AgentSessionLike,
  options?: RegisterSubagentRpcSessionOptions,
): AgentSessionWrapper {
  const wrapper = new AgentSessionWrapper(inner, {
    ...(options?.exactSystemPrompt !== undefined
      ? { exactSystemPrompt: () => options.exactSystemPrompt! }
      : {}),
    chatOnly: options?.chatOnly,
    isSubagentSession: true,
    sandboxPolicy: options?.sandboxPolicy,
    approvalController: options?.approvalController,
    suppressCompletionNotifications: true,
  });
  registerRpcWrapper(wrapper);
  return wrapper;
}

function getLocks(): Map<string, Promise<{ session: AgentSessionWrapper; realSessionId: string }>> {
  return getSessionStartLocks<AgentSessionWrapper>();
}

export function getRpcSession(sessionId: string): AgentSessionWrapper | undefined {
  return getPooledSession<AgentSessionWrapper>(sessionId);
}

export interface SetRpcSessionToolsResult {
  session: AgentSessionWrapper;
  sessionId: string;
  recreated: boolean;
}

export interface SetRpcSessionSandboxResult {
  session: AgentSessionWrapper;
  sessionId: string;
  recreated: boolean;
  override: SandboxOverride;
  policy: SandboxPolicy;
}

/** Persist a normal Chat's Sandbox override and rebuild every policy-bound operation. */
export async function setRpcSessionSandbox(
  sessionId: string,
  sessionFile: string | undefined,
  requestedOverride: unknown,
): Promise<SetRpcSessionSandboxResult> {
  if (!isSandboxOverride(requestedOverride)) throw new Error("Invalid Sandbox override");
  const override = requestedOverride;
  const existing = getRpcSession(sessionId);
  const hadExisting = Boolean(existing?.isAlive());

  if (existing?.isRunning()) throw new Error("Cannot change Sandbox while the session is running");

  const manager = existing?.isAlive()
    ? existing.inner.sessionManager
    : sessionFile
      ? SessionManager.open(sessionFile, undefined)
      : undefined;
  if (!manager) throw new Error("Session not found");
  const persistedFile = manager.getSessionFile() ?? sessionFile;
  if (!persistedFile || !existsSync(persistedFile)) {
    throw new Error("Sandbox can be changed after the Chat has been saved");
  }

  const entries = manager.getEntries() as unknown as SessionEntry[];
  const kind = classifySessionKind(entries);
  if (kind === "subagent") {
    throw new Error("Subagent Sandbox policy is inherited from its parent");
  }
  if (kind === "side") {
    throw new Error("Side conversation Sandbox policy is inherited from its parent");
  }

  const resolved = await resolveSessionSandboxOverride(manager.getCwd(), entries, override);
  if (resolved.policy.mode !== "off") {
    const capability = await detectSandboxCapability();
    if (!capability.available) {
      throw new Error(
        [capability.reason, capability.installHint].filter(Boolean).join(" ") ||
          "Sandbox is unavailable",
      );
    }
  }
  const started = await runPolicyTransition({
    commit: async () => {
      appendSessionSandbox(manager, override, resolved.policy);
      getKernel().sessionStore.invalidateSessionListCache();
      if (existing?.isAlive()) await existing.shutdown();
      return startRpcSession(sessionId, persistedFile, undefined);
    },
    teardown: (next) =>
      getKernel().eventBus.emitAsync({
        type: "session.sandbox.changed",
        sessionId: next.realSessionId,
        affectedRoots: [...sandboxReadRoots(resolved.policy)],
      }),
  });
  return {
    session: started.session,
    sessionId: started.realSessionId,
    recreated: hadExisting,
    override,
    policy: resolved.policy,
  };
}

/** Persist a normal session's tool selection and apply it in place without rebuilding the session. */
export async function setRpcSessionTools(
  sessionId: string,
  sessionFile: string | undefined,
  requestedToolNames: unknown,
): Promise<SetRpcSessionToolsResult> {
  const toolNames =
    requestedToolNames === null ? null : validateSessionToolSelection(requestedToolNames);
  const existing = getRpcSession(sessionId);

  if (!existing?.isAlive()) {
    if (!sessionFile) throw new Error("Session not found");
    const manager = SessionManager.open(sessionFile, undefined);
    if (classifySessionKind(manager.getEntries() as unknown as SessionEntry[]) === "subagent") {
      throw new Error("Subagent tool selection is fixed by its profile");
    }
    appendSessionToolSelection(manager, toolNames);
    getKernel().sessionStore.invalidateSessionListCache();
    const started = await startRpcSession(sessionId, sessionFile, undefined);
    return { session: started.session, sessionId: started.realSessionId, recreated: false };
  }

  if (existing.isRunning()) throw new Error("Cannot change tools while the session is running");
  if (
    classifySessionKind(existing.inner.sessionManager.getEntries() as unknown as SessionEntry[]) ===
    "subagent"
  ) {
    throw new Error("Subagent tool selection is fixed by its profile");
  }

  appendSessionToolSelection(existing.inner.sessionManager, toolNames);
  getKernel().sessionStore.invalidateSessionListCache();
  existing.setActiveToolSelection(toolNames ?? undefined);
  return { session: existing, sessionId, recreated: false };
}

export function getRpcSessionInfos(options: { includeTransient?: boolean } = {}): SessionInfo[] {
  return getPooledSessionInfos(options);
}

export function hasBusyRpcSessionForCwd(cwd: string): boolean {
  return hasBusyPooledSessionForCwd(cwd);
}

export async function destroyRpcSessionsForCwd(cwd: string): Promise<number> {
  return destroyPooledSessionsForCwd(cwd);
}

export function hasBusyRpcSessionForProject(projectId: string): boolean {
  return hasBusyPooledSessionForProject(projectId);
}

export async function destroyRpcSessionsForProject(projectId: string): Promise<number> {
  return destroyPooledSessionsForProject(projectId);
}

export function getRunningRpcSessionIds(): string[] {
  return getRunningPooledSessionIds();
}

export function getCompletionNotificationSuppressedRpcSessionIds(): string[] {
  return getCompletionNotificationSuppressedPooledSessionIds();
}

/**
 * Get or create an AgentSession for the given session.
 * For new sessions (sessionFile === ""), pi generates its own id.
 * New sessions resolve enabledModels before construction so the initial model,
 * thinking pin, and SDK scopedModels share one settings snapshot.
 * Pass options.toolNames to pre-configure active tools (empty = all disabled).
 */
export async function startRpcSession(
  sessionId: string,
  sessionFile: string,
  cwd: string | undefined,
  options: RpcSessionStartOptions = {},
): Promise<{ session: AgentSessionWrapper; realSessionId: string }> {
  const { initialModel, allowInitialModelFallback, thinkingLevel } = options;
  const requestedToolNames =
    options.toolNames === undefined ? undefined : validateSessionToolSelection(options.toolNames);
  const registry = getRegistry();
  const locks = getLocks();

  const existing = registry.get(sessionId);
  if (existing?.isAlive()) return { session: existing, realSessionId: sessionId };

  const inflight = locks.get(sessionId);
  if (inflight) return inflight;

  let sessionManager: SessionManager;
  if (sessionFile) {
    sessionManager = SessionManager.open(sessionFile, undefined);
  } else {
    if (!cwd) throw new Error("cwd is required for a new session");
    sessionManager = SessionManager.create(cwd, undefined);
    appendSessionApprovalMode(sessionManager, DEFAULT_SESSION_APPROVAL_MODE);
    if (options.projectId !== undefined)
      appendSessionProjectMembership(sessionManager, options.projectId);
  }
  const sessionCwd = sessionManager.getCwd();
  const agentDir = getAgentDir();
  const sessionEntries = sessionManager.getEntries() as unknown as SessionEntry[];
  const finishStartingSession = trackStartingSession(sessionCwd);
  const starting = (async () => {
    const effectivePolicy = await resolveEffectiveSessionPolicy({
      cwd: sessionCwd,
      agentDir,
      entries: sessionEntries,
      isNewSession: !sessionFile,
      hasSessionFile: Boolean(sessionFile),
      requestedToolNames,
    });
    const approvalController: ApprovalModeController = {
      mode: effectivePolicy.approvalMode,
    };
    const approvalExplanationSource: { current?: Agent } = {};
    const explainApproval = async (request: Parameters<typeof generateApprovalExplanation>[1]) =>
      approvalExplanationSource.current
        ? generateApprovalExplanation(approvalExplanationSource.current, request)
        : null;
    if (effectivePolicy.shouldPersistSandbox) {
      appendSessionSandbox(
        sessionManager,
        effectivePolicy.sandboxOverride,
        effectivePolicy.sandbox,
      );
    }
    const {
      subagentResources,
      sideRelation,
      selectedToolNames,
      chatOnly,
      projectRoot,
      trustReloadOptions,
      projectMembership,
    } = effectivePolicy;
    if (effectivePolicy.shouldPersistToolSelection && requestedToolNames !== undefined) {
      appendSessionToolSelection(sessionManager, requestedToolNames);
    }
    let allowedToolNames: ReadonlySet<string> | null = null;
    const setAllowedToolNames = (names: readonly string[] | null) => {
      allowedToolNames = names === null ? null : new Set(names);
    };
    // Some extensions access the SDK's global theme even outside the terminal UI.
    if (!chatOnly) initTheme();

    // Subagent sessions pass an explicit tool allowlist; normal sessions always register
    // every built-in and plugin tool and let the unified tool control layer set active tools.
    const toolsOption: string[] | undefined = subagentResources?.tools;

    // Build services first so extension-registered providers are available
    // before the SDK restores the saved model from the session file.
    // Gate untrusted project extensions so opening a repository does not run
    // its .pi/extensions code automatically (see lib/project-trust.ts, #236).
    const settingsManager = SettingsManager.create(sessionCwd, agentDir);
    const services = await createAgentSessionServices({
      cwd: sessionCwd,
      agentDir,
      settingsManager,
      resourceLoaderOptions: buildSessionResourceLoaderOptions({
        policy: effectivePolicy,
        settingsManager,
        approvalController,
        explainApproval,
        getAllowedToolNames: () => allowedToolNames,
        contributors: getKernel().getExtensionContributors(),
      }),
      ...(trustReloadOptions ? { resourceLoaderReloadOptions: trustReloadOptions } : {}),
    });
    if (!chatOnly && effectivePolicy.loadSkills) {
      services.resourceLoader = await withSkillPolicy(
        services.resourceLoader,
        sessionCwd,
        agentDir,
      );
    }
    const scope = await resolveVisibleModels(
      services.modelRuntime,
      services.settingsManager.getEnabledModels(),
    );
    const effectiveInitialModel =
      initialModel &&
      (!allowInitialModelFallback ||
        scope.visible.some(
          (model) => model.provider === initialModel.provider && model.id === initialModel.modelId,
        ))
        ? initialModel
        : undefined;
    const defaultProvider = services.settingsManager.getDefaultProvider();
    const defaultModelId = services.settingsManager.getDefaultModel();
    const branch = sessionManager.getBranch();
    const hasExistingMessages = branch.some((entry) => entry.type === "message");
    const savedModel = hasExistingMessages
      ? getKernel().sessionStore.getLatestModelChange(branch as unknown as SessionEntry[])
      : null;
    const restoredModel = savedModel
      ? services.modelRuntime.getModel(savedModel.provider, savedModel.modelId)
      : undefined;
    const initial = hasExistingMessages
      ? null
      : selectInitialModelScope(scope, {
          ...(effectiveInitialModel ? { requestedModel: effectiveInitialModel } : {}),
          ...(defaultProvider && defaultModelId
            ? { defaultModel: { provider: defaultProvider, modelId: defaultModelId } }
            : {}),
          ...(thinkingLevel ? { thinkingLevel } : {}),
        });
    const startupModel =
      restoredModel && services.modelRuntime.hasConfiguredAuth(restoredModel.provider)
        ? restoredModel
        : initial?.model;
    const { session: inner } = await createAgentSessionFromServices({
      services,
      sessionManager,
      ...(startupModel ? { model: startupModel } : {}),
      ...(initial?.thinkingLevel ? { thinkingLevel: initial.thinkingLevel } : {}),
      ...(scope.scopedModels.length > 0 ? { scopedModels: [...scope.scopedModels] } : {}),
      ...(toolsOption !== undefined ? { tools: toolsOption } : {}),
      customTools: createSandboxedFileToolDefinitions(sessionCwd, effectivePolicy.sandbox),
      ...(effectivePolicy.excludedTools.length > 0
        ? { excludeTools: [...effectivePolicy.excludedTools] }
        : {}),
    });

    approvalExplanationSource.current = inner.agent as Agent;

    // Goals are session metadata, not visible chat turns. Inject the active
    // objective into each model request so edits apply without polluting the
    // transcript. Side conversations deliberately do not inherit this context.
    if (!sideRelation && !subagentResources) {
      getKernel().workflowHooks.installContextTransform?.(
        inner.agent,
        () => inner.sessionManager.getEntries() as unknown as SessionEntry[],
      );
    }

    const persistedPreferences = await persistExplicitStartupPreferences(
      services.settingsManager,
      {
        ...(effectiveInitialModel ? { model: effectiveInitialModel } : {}),
        ...(thinkingLevel ? { thinkingLevel } : {}),
      },
      {
        ...(inner.model
          ? { model: { provider: inner.model.provider, modelId: inner.model.id } }
          : {}),
        thinkingLevel: inner.thinkingLevel,
        supportsThinking: inner.supportsThinking(),
      },
    );
    if (persistedPreferences.modelDefaultChanged) {
      getKernel().eventBus.emitSync({ type: "models.auth.changed" });
    }

    // Apply the unified tool control layer to normal sessions: every built-in and
    // plugin tool is governed by the same session/project/global policy.
    if (!subagentResources) {
      const effectiveTools = resolveEffectiveSessionTools({
        registeredToolNames: inner.getAllTools().map((tool) => tool.name),
        sessionToolNames: selectedToolNames,
        policy: readToolPolicy(toolPolicyPath(agentDir)),
        projectRoot,
        defaultShellTools: inner.settingsManager.getDefaultTools(),
      });
      setAllowedToolNames(effectiveTools);
      inner.setActiveToolsByName(effectiveTools);
    }

    const exactSystemPrompt =
      subagentResources?.exactSystemPrompt !== undefined
        ? () => subagentResources.exactSystemPrompt!
        : chatOnly && subagentResources
          ? () => subagentResources.appendSystemPrompt[0] ?? ""
          : undefined;
    const wrapper = new AgentSessionWrapper(inner, {
      exactSystemPrompt,
      ...(projectMembership.explicit ? { projectId: projectMembership.projectId } : {}),
      projectRoot,
      sandboxPolicy: effectivePolicy.sandbox,
      sandboxOverride: effectivePolicy.sandboxOverride,
      approvalController,
      chatOnly,
      isSubagentSession: Boolean(subagentResources),
      setAllowedToolNames,
      onAgentRunComplete: (completedSessionId) => {
        void notifySessionComplete(completedSessionId).catch((error) => {
          console.error(
            "[pi-web] failed to send completion push:",
            error instanceof Error ? error.message : error,
          );
        });
      },
      suppressCompletionNotifications: effectivePolicy.suppressCompletionNotifications,
    });
    const realSessionId = inner.sessionId as string;
    registerRpcWrapper(wrapper);

    return { session: wrapper, realSessionId };
  })().finally(() => {
    locks.delete(sessionId);
    finishStartingSession();
  });

  locks.set(sessionId, starting);
  return starting;
}

export function registerRpcManagerKernelHandlers(): void {
  const kernel = getKernel();
  kernel.registerRuntimeGuard({
    hasBusySessionForCwd: hasBusyRpcSessionForCwd,
    hasBusySessionForProject: hasBusyRpcSessionForProject,
  });
  kernel.registerSessionSnapshots({
    getLiveSessionPolicy(sessionId: string) {
      const live = getRpcSession(sessionId);
      if (!live?.isAlive()) return undefined;
      return {
        cwd: live.cwd,
        sandboxPolicy: live.sandboxPolicy,
      };
    },
    adoptLiveSessionProject(sessionId: string, projectId: string) {
      const live = getRpcSession(sessionId);
      if (!live?.isAlive()) return "not_live";
      if (live.isRunning()) return "busy";
      live.setProjectMembership(projectId);
      return "adopted";
    },
  });
  kernel.registerSessionHost({
    getSession: (sessionId) => getRpcSession(sessionId),
    startSession: async (sessionId, sessionPath, cwd, options) => {
      const started = await startRpcSession(
        sessionId,
        sessionPath,
        cwd,
        options as RpcSessionStartOptions | undefined,
      );
      return { session: started.session, sessionId: started.realSessionId };
    },
    registerSubagentSession: (inner, options) =>
      registerSubagentRpcSession(inner as AgentSessionLike, options),
  });
  kernel.subscribeOnce("project.sandbox.changed", "rpc-manager", async (event) => {
    await destroyRpcSessionsForProject(event.projectId);
  });
  kernel.subscribeOnce("project.trust.changed", "rpc-manager", async (event) => {
    await destroyRpcSessionsForCwd(event.cwd);
  });
}

registerRpcManagerKernelHandlers();
