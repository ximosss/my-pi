import type { Agent, ThinkingLevel } from "@earendil-works/pi-agent-core";
import {
  createAgentSessionFromServices,
  createAgentSessionServices,
  getAgentDir,
  initTheme,
  SessionManager,
  SettingsManager,
  Theme,
} from "@earendil-works/pi-coding-agent";
import {
  KeybindingsManager as TuiKeybindingsManager,
  TUI_KEYBINDINGS,
} from "@earendil-works/pi-tui";
import { randomUUID } from "crypto";
import { existsSync, realpathSync, writeFileSync } from "fs";
import { resolve } from "path";
import { createApprovalGuardExtension } from "./approval-guard";
import { generateApprovalExplanation } from "./approval-explanation";
import {
  createCodexImageGenerationExtension,
  preferUserImageGenerationExtension,
} from "./codex-image-generation-extension";
import {
  createCodexWebSearchExtension,
  preferUserWebSearchExtension,
} from "./codex-web-search-extension";
import { validateAgentImages } from "./image-attachments";
import { codexDocumentSkillOptions } from "./codex-documents";
import { withSkillPolicy } from "./skill-policy";
import { getKernel } from "./kernel";
import { resolveEffectiveSessionPolicy } from "./policy/effective-session-policy";
import { sandboxReadRoots } from "./sandbox/policy";
import { attachmentMessagePreview } from "./chat-attachments";
import { resolveVisibleModels, selectInitialModelScope } from "./model-scope";
import {
  createProjectCommandBashExtension,
  createProjectCommandBashOperations,
  preferUserBashExtension,
} from "./project-command-env";
import {
  cacheSessionPath,
  getLatestModelChange,
  invalidateSessionListCache,
  resolveSessionPath,
} from "./session-reader";
import { computeSessionContextUsage } from "./session-context-usage";
import { getProjectTrustStatus } from "./project-trust";
import { persistExplicitStartupPreferences } from "./startup-preferences";
import { DEFAULT_SESSION_APPROVAL_MODE } from "./session-defaults";
import { notifySessionComplete } from "./web-push";
import { appendSessionProjectMembership } from "./session-project";
import { appendSessionSandbox, isSandboxOverride } from "./session-sandbox";
import {
  appendSessionApprovalMode,
  isApprovalMode,
  type ApprovalModeController,
} from "./session-approval";
import { resolveSessionSandboxOverride } from "./sandbox/effective-policy";
import type { SandboxOverride, SandboxPolicy } from "./sandbox/types";
import { createSandboxedFileToolDefinitions } from "./sandbox/file-tools";
import { detectSandboxCapability } from "./sandbox/backend";
import { hasActiveSessionLivenessProvider } from "./session-liveness";
import { generateHandoffSummary } from "./session-handoff";
import { readSideRelation } from "./session-side";
import {
  appendInheritedSessionGoal,
  injectSessionGoalContext,
  readSessionGoal,
} from "./session-goal";
import type { SlashCommandInfo } from "@earendil-works/pi-coding-agent";
import type { AgentSessionLike, ExtensionUiContextLike, ToolInfo } from "./pi-types";
import type {
  ExtensionUiRequest,
  ExtensionUiResponse,
  ExtensionWidgetItem,
  SessionEntry,
  SessionInfo,
  SessionMessageEntry,
} from "./types";
import {
  createHeadlessCustomUiTui,
  DEFAULT_CUSTOM_UI_COLUMNS,
  type HeadlessCustomUiTui,
} from "./custom-ui-terminal";
import { createSubagentExtension, preferPiWebSubagentExtension } from "./subagent-extension";
import {
  listSubagentProfiles,
  readSubagentRun,
  readSubagentSessionResources,
  type SubagentRunInfo,
} from "./subagents";
import { createSubagentController } from "./subagent-runtime";
import { isBuiltInSubagentsEnabled } from "./subagent-settings";
import { isPowerShellToolEnabled } from "./powershell-settings";
import {
  appendSessionToolSelection,
  readSessionToolSelection,
  validateSessionToolSelection,
} from "./session-tool-selection";
import {
  createToolControlExtension,
  ensureToolControlExtensionLast,
} from "./tool-control-extension";
import {
  readToolPolicy,
  resolveEffectiveSessionTools,
  resolveToolPolicy,
  toolPolicyPath,
} from "./tool-policy";
import { estimateToolSchemaChars, getToolSourceGroup, type ToolSourceInfo } from "./tool-types";

// ============================================================================
// Types
// ============================================================================

export interface AgentEvent {
  type: string;
  [key: string]: unknown;
}

type EventListener = (event: AgentEvent) => void;
type AgentRunCompleteListener = (sessionId: string) => void;

type PendingUiResponse = {
  resolve: (response: ExtensionUiResponse) => void;
  cancel: () => void;
};

type CustomUiComponent = {
  render: (width: number) => string[];
  handleInput?: (data: string) => void;
  dispose?: () => void;
  invalidate?: () => void;
};

type ExtensionWidgetComponent = {
  render: (width: number) => unknown;
  dispose?: () => void;
};

type ExtensionWidgetFactory = (tui: HeadlessCustomUiTui, theme: Theme) => unknown;

type ActiveExtensionWidget = {
  key: string;
  component: ExtensionWidgetComponent;
  placement: "aboveEditor" | "belowEditor";
  generation: number;
  clearEmitted: boolean;
  rendered: boolean;
};

type ActiveCustomUi = {
  component: CustomUiComponent;
  width: number;
  resolve: (value: unknown) => void;
  settled: boolean;
};

type ExtensionUiRequestBody = Record<string, unknown> & {
  method: ExtensionUiRequest["method"];
  timeout?: number;
  expiresAt?: number;
};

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

const SESSION_REPLACEMENT_COMMAND_TYPES = new Set(["fork", "clone"]);
const COMMANDS_ALLOWED_DURING_SESSION_REPLACEMENT = new Set([
  "get_state",
  "get_session_stats",
  "get_last_assistant_text",
  "get_tools",
  "get_commands",
  "extension_ui_response",
  "extension_ui_input",
]);

export interface RpcSessionStartOptions {
  toolNames?: string[];
  /** undefined preserves legacy inference; null creates an explicit Recent chat. */
  projectId?: string | null;
  initialModel?: { provider: string; modelId: string };
  allowInitialModelFallback?: boolean;
  thinkingLevel?: ThinkingLevel;
}

const HANDOFF_SUMMARY_PROMPT = `Prepare a handoff summary for a new, independent session that will continue this work.

Preserve the facts, constraints, decisions, current state, changed files, verification results, unresolved issues, and next actions needed to continue safely. Omit conversation details that are not useful to the next session. Adapt the structure and level of detail to this task. Do not continue the task and do not call tools. Return only the handoff summary.`;

// Extensions require a complete Theme, while the web UI applies its own styling.
class PlainTextTheme extends Theme {
  constructor() {
    super(
      { muted: "", text: "", thinkingXhigh: "", searchMatchText: "" } as ConstructorParameters<
        typeof Theme
      >[0],
      { selectedBg: "" } as ConstructorParameters<typeof Theme>[1],
      "truecolor",
    );
  }

  override fg(...[, text]: Parameters<Theme["fg"]>): string {
    return text;
  }
  override bg(...[, text]: Parameters<Theme["bg"]>): string {
    return text;
  }
  override bold(text: string): string {
    return text;
  }
  override italic(text: string): string {
    return text;
  }
  override underline(text: string): string {
    return text;
  }
  override inverse(text: string): string {
    return text;
  }
  override strikethrough(text: string): string {
    return text;
  }
  override getFgAnsi(): string {
    return "";
  }
  override getBgAnsi(): string {
    return "";
  }
  override getThinkingBorderColor(): (text: string) => string {
    return (text) => text;
  }
  override getBashModeBorderColor(): (text: string) => string {
    return (text) => text;
  }
}

const PLAIN_TEXT_THEME = new PlainTextTheme();
const CUSTOM_UI_KEYBINDINGS = new TuiKeybindingsManager(TUI_KEYBINDINGS);

// ============================================================================
// AgentSessionWrapper
// Wraps AgentSession with the same interface the rest of the app expects
// ============================================================================

export class AgentSessionWrapper {
  private listeners: EventListener[] = [];
  private activeToolEvents = new Map<string, AgentEvent>();
  private pendingUiResponses = new Map<string, PendingUiResponse>();
  private pendingUiRequests = new Map<string, AgentEvent>();
  private activeCustomUis = new Map<string, ActiveCustomUi>();
  private extensionUiAbortController = new AbortController();
  private extensionStatuses = new Map<string, string>();
  private extensionWidgets = new Map<string, ExtensionWidgetItem>();
  private activeExtensionWidgets = new Map<string, ActiveExtensionWidget>();
  private extensionWidgetGenerations = new Map<string, number>();
  private extensionWidgetsResetting = false;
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
        invalidateSessionListCache();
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
      const uiContext = this.createExtensionUiContext();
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

  private shouldWaitForExtensions(type: string): boolean {
    return (
      type === "prompt" ||
      type === "steer" ||
      type === "follow_up" ||
      type === "get_commands" ||
      type === "get_state"
    );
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
    invalidateSessionListCache();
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
    writeFileSync(sessionFile, content, { encoding: "utf8", flag: "wx" });

    // Pi normally delays the first flush until an assistant message exists.
    // A leading shell command has no assistant message, so mark this SDK
    // manager as flushed after writing its own generated entries.
    (manager as unknown as { flushed: boolean }).flushed = true;
    cacheSessionPath(this.inner.sessionId, sessionFile);
  }

  onEvent(listener: EventListener): () => void {
    this.listeners.push(listener);
    for (const event of this.pendingUiRequests.values()) listener(event);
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

  async send(command: Record<string, unknown>): Promise<unknown> {
    const type = command.type as string;
    const allowedDuringReplacement = COMMANDS_ALLOWED_DURING_SESSION_REPLACEMENT.has(type);
    if (this.sessionReplacement && !allowedDuringReplacement) {
      throw new Error("Session is being copied to a new session");
    }
    if (SESSION_REPLACEMENT_COMMAND_TYPES.has(type) && this.activeMutatingCommands > 0) {
      throw new Error(`Cannot ${type} while another session command is running`);
    }

    const tracksMutation = !allowedDuringReplacement;
    if (tracksMutation) this.activeMutatingCommands += 1;

    try {
      // Status reconciliation must not postpone forced cleanup after Stop.
      if (type !== "get_state") this.resetIdleTimer();
      if (this.shouldWaitForExtensions(type)) await this.waitForExtensionsBound();
      if (this.sessionReplacement && !allowedDuringReplacement) {
        throw new Error("Session is being copied to a new session");
      }

      if (type === "prompt" || type === "steer" || type === "follow_up") {
        const imageError = validateAgentImages(command.images);
        if (imageError) throw new Error(imageError);
      }

      switch (type) {
        case "prompt": {
          // Serialize only admission. Once the preceding prompt has either
          // passed or failed preflight, the SDK can atomically decide whether
          // this submission starts a run or joins its streaming queue.
          const releaseAdmission = await this.acquirePromptAdmission();
          try {
            if (this.inner.isBashRunning) {
              throw new Error("Cannot send a prompt while a shell command is running");
            }
            if (this.extensionUiAbortController.signal.aborted) {
              this.extensionUiAbortController = new AbortController();
            }
            const promptImages = command.images as
              Array<{ type: "image"; data: string; mimeType: string }> | undefined;
            const streamingBehavior = command.streamingBehavior as "steer" | "followUp" | undefined;
            let preflightAccepted = false;
            let preflightSettled = false;
            let promptSettled = false;
            let acceptPreflight!: () => void;
            let rejectPreflight!: (error: unknown) => void;
            const preflight = new Promise<void>((resolve, reject) => {
              acceptPreflight = () => {
                preflightAccepted = true;
                this.agentRunNeedsCompletion = true;
                if (preflightSettled) return;
                preflightSettled = true;
                resolve();
              };
              rejectPreflight = (error) => {
                if (preflightSettled) return;
                preflightSettled = true;
                reject(error);
              };
            });
            const finishPrompt = () => {
              if (promptSettled) return;
              promptSettled = true;
              this.pendingPromptCount = Math.max(0, this.pendingPromptCount - 1);
              this.resetIdleTimer();
              this.notifyAgentRunCompleteIfIdle();
            };

            this.pendingPromptCount += 1;
            let prompt: Promise<void>;
            try {
              prompt = this.inner.prompt(command.message as string, {
                ...(promptImages?.length ? { images: promptImages } : {}),
                ...(streamingBehavior ? { streamingBehavior } : {}),
                source: "rpc",
                // Match pi's RPC contract: acknowledge only after synchronous prompt
                // validation and extension preflight have accepted the submission.
                preflightResult: (success) => {
                  if (success) {
                    this.applyExactSystemPrompt();
                    acceptPreflight();
                  }
                },
              });
            } catch (error) {
              finishPrompt();
              throw error;
            }

            void prompt
              .then(
                () => {
                  // Compatibility fallback if a future SDK resolves without invoking
                  // the internal callback. This waits for the run, but never acks early.
                  acceptPreflight();
                  finishPrompt();
                  if (!streamingBehavior) this.emit({ type: "prompt_done" });
                },
                (error) => {
                  rejectPreflight(error);
                  finishPrompt();
                  invalidateSessionListCache();
                  // A preflight rejection is returned by the POST itself. Only an
                  // unexpected failure after acceptance needs the asynchronous event.
                  if (preflightAccepted) {
                    this.emit({
                      type: "prompt_error",
                      errorMessage: error instanceof Error ? error.message : String(error),
                    });
                    if (!streamingBehavior) this.emit({ type: "prompt_done" });
                  }
                },
              )
              .catch((error) => {
                console.error(
                  "[pi-web] prompt completion handler failed:",
                  error instanceof Error ? error.message : error,
                );
              });

            await preflight;
            return null;
          } finally {
            releaseAdmission();
          }
        }

        case "prepare_handoff": {
          if (this.isRunning())
            throw new Error("Wait for the current response to finish before handoff");
          if (!this.inner.sessionManager.isPersisted() || !this.inner.sessionFile) {
            throw new Error("Session must be saved before handoff");
          }
          const extraInstructions =
            typeof command.instructions === "string" ? command.instructions.trim() : "";
          const prompt = extraInstructions
            ? `${HANDOFF_SUMMARY_PROMPT}\n\nAdditional user instructions:\n${extraInstructions}`
            : HANDOFF_SUMMARY_PROMPT;
          const sourceAgent = this.inner.agent as Agent;
          const sourceMessages = [...sourceAgent.state.messages];
          if (
            !sourceMessages.some(
              (message) => message.role === "user" || message.role === "assistant",
            )
          ) {
            throw new Error("Cannot hand off an empty session");
          }
          this.pendingPromptCount += 1;
          try {
            const summary = await generateHandoffSummary(sourceAgent, prompt, sourceMessages);
            const visibleCommand = extraInstructions ? `/handoff ${extraInstructions}` : "/handoff";
            // Preparing is intentionally side-effect free. Persist the visible
            // command only after the user confirms and the successor exists.
            return { summary, visibleCommand };
          } finally {
            this.pendingPromptCount = Math.max(0, this.pendingPromptCount - 1);
            this.resetIdleTimer();
          }
        }

        case "abort":
          this.forceShutdownOnIdle = true;
          // Stop must unwind extension commands that have not started the agent yet.
          this.extensionUiAbortController.abort(
            new DOMException("Extension UI cancelled by Stop", "AbortError"),
          );
          try {
            await this.withFinalIdleReset(() => this.inner.abort());
            return null;
          } finally {
            if (!this.isRunning()) this.forceShutdownOnIdle = false;
          }

        case "get_state": {
          const model = this.inner.model;
          const rawContextUsage = this.inner.getContextUsage();
          let contextUsage =
            rawContextUsage && rawContextUsage.contextWindow > 0
              ? {
                  percent: rawContextUsage.percent,
                  contextWindow: rawContextUsage.contextWindow,
                  tokens: rawContextUsage.tokens,
                }
              : null;
          if (!contextUsage || contextUsage.tokens === 0) {
            const contextWindow = contextUsage?.contextWindow ?? model?.contextWindow;
            const entries = this.inner.sessionManager?.getEntries?.() as SessionEntry[] | undefined;
            const leafId = this.inner.sessionManager?.getLeafId?.() ?? null;
            if (entries && contextWindow && contextWindow > 0) {
              const computed = computeSessionContextUsage(entries, leafId, contextWindow);
              contextUsage =
                computed && (computed.tokens === null || computed.tokens > 0) ? computed : null;
            } else if (contextUsage?.tokens === 0) {
              contextUsage = null;
            }
          }
          return {
            sessionId: this.inner.sessionId,
            sessionFile: this.inner.sessionFile ?? "",
            isStreaming: this.inner.isStreaming,
            isPromptRunning: this.pendingPromptCount > 0,
            isBashRunning: this.inner.isBashRunning,
            isCompacting: this.inner.isCompacting,
            autoCompactionEnabled: this.inner.autoCompactionEnabled,
            autoRetryEnabled: this.inner.autoRetryEnabled,
            model: model ? { id: model.id, provider: model.provider } : undefined,
            messageCount: 0,
            pendingMessageCount: this.inner.pendingMessageCount,
            queuedMessages: {
              steering: [...this.inner.getSteeringMessages()],
              followUp: [...this.inner.getFollowUpMessages()],
            },
            contextUsage,
            // New SDKs replay agent.state.systemPrompt from transcript messages, which
            // can be empty in legacy sessions. Read the effective session prompt instead.
            systemPrompt:
              this.exactSystemPrompt?.() ??
              this.inner.systemPrompt ??
              this.inner.agent.state?.systemPrompt ??
              "",
            thinkingLevel: this.inner.agent.state?.thinkingLevel ?? "off",
            sandbox: this.sandboxPolicy
              ? {
                  override: this.sandboxOverride,
                  effective: this.sandboxPolicy,
                }
              : undefined,
            approvalMode: this.approvalController.mode,
            extensionStatuses: this.getExtensionStatuses(),
            extensionWidgets: this.getExtensionWidgets(),
          };
        }

        case "set_approval_mode": {
          const mode = (command as { mode?: unknown }).mode;
          if (!isApprovalMode(mode)) throw new Error("Invalid approval mode");
          if (this.isRunning())
            throw new Error("Cannot change permissions while the session is running");
          const entries = this.inner.sessionManager.getEntries() as unknown as SessionEntry[];
          if (readSubagentSessionResources(entries) || readSideRelation(entries)) {
            throw new Error("Permissions are inherited for this conversation");
          }
          appendSessionApprovalMode(this.inner.sessionManager, mode);
          this.approvalController.mode = mode;
          invalidateSessionListCache();
          return { mode };
        }

        case "set_model": {
          const { provider, modelId } = command as { provider: string; modelId: string };
          let model = this.inner.modelRuntime.getModel(provider, modelId);
          if (!model) {
            await this.inner.modelRuntime.refresh({ allowNetwork: false });
            model = this.inner.modelRuntime.getModel(provider, modelId);
          }
          if (!model) throw new Error(`Model not found: ${provider}/${modelId}`);
          await this.inner.setModel(model);
          getKernel().eventBus.emitSync({ type: "models.auth.changed", provider });
          invalidateSessionListCache();
          return { id: model.id, provider: model.provider };
        }

        case "fork": {
          if (this.isSessionRunningForReplacement()) {
            throw new Error("Cannot fork while the session is running");
          }
          return this.withSessionReplacement("fork", async () => {
            const entryId = command.entryId as string;
            const sessionManager = this.inner.sessionManager;
            const currentSessionFile = this.inner.sessionFile;

            if (!sessionManager.isPersisted()) return { cancelled: true };
            if (!currentSessionFile) throw new Error("Persisted session is missing a session file");

            const entry = sessionManager.getEntry(entryId);
            if (!entry) throw new Error("Invalid entry ID for forking");

            const sessionDir = sessionManager.getSessionDir();
            let newSessionFile: string;
            let forkedManager: SessionManager;

            if (!entry.parentId) {
              // Fork before the first message: create an empty session linked to this one
              forkedManager = SessionManager.create(sessionManager.getCwd(), sessionDir, {
                parentSession: currentSessionFile,
              });
              newSessionFile = forkedManager.getSessionFile() as string;
            } else {
              // Fork after some history: copy path up to (but not including) the fork point
              forkedManager = SessionManager.open(currentSessionFile, sessionDir);
              const forkedPath = forkedManager.createBranchedSession(entry.parentId);
              if (!forkedPath) throw new Error("Failed to create forked session");
              newSessionFile = forkedPath;
            }

            appendInheritedSessionGoal(
              forkedManager,
              sessionManager.getEntries() as unknown as SessionEntry[],
              this.inner.sessionId,
            );

            if (!existsSync(newSessionFile)) {
              const header = forkedManager.getHeader();
              if (!header) throw new Error("Forked session is missing a session header");
              const content =
                [header, ...forkedManager.getEntries()]
                  .map((forkedEntry) => JSON.stringify(forkedEntry))
                  .join("\n") + "\n";
              writeFileSync(newSessionFile, content, { encoding: "utf8", flag: "wx" });
            }

            const newSessionId = forkedManager.getSessionId();
            cacheSessionPath(newSessionId, newSessionFile);
            invalidateSessionListCache();
            await this.shutdownAfterSessionReplacement("fork");
            return { cancelled: false, newSessionId };
          });
        }

        case "fork_branch": {
          if (this.isSessionRunningForReplacement()) {
            throw new Error("Cannot fork while the session is running");
          }
          const entryId = command.entryId as string;
          const sessionManager = this.inner.sessionManager;
          const currentSessionFile = this.inner.sessionFile;
          if (!sessionManager.isPersisted()) return { cancelled: true };
          if (!currentSessionFile) throw new Error("Persisted session is missing a session file");
          if (!sessionManager.getEntry(entryId)) throw new Error("Invalid entry ID for forking");

          const sessionDir = sessionManager.getSessionDir();
          const sourceManager = SessionManager.open(currentSessionFile, sessionDir);
          const forkedPath = sourceManager.createBranchedSession(entryId);
          if (!forkedPath) throw new Error("Failed to create forked session");

          const forkedManager = SessionManager.open(forkedPath, sessionDir);
          appendInheritedSessionGoal(
            forkedManager,
            sessionManager.getEntries() as unknown as SessionEntry[],
            this.inner.sessionId,
          );
          const newSessionId = forkedManager.getSessionId();
          cacheSessionPath(newSessionId, forkedPath);
          invalidateSessionListCache();
          return { cancelled: false, newSessionId };
        }

        case "clone": {
          if (this.isSessionRunningForReplacement()) {
            throw new Error("Cannot clone while the session is running");
          }
          const sessionManager = this.inner.sessionManager;
          const currentSessionFile = this.inner.sessionFile;
          const leafId =
            typeof command.leafId === "string" ? command.leafId : sessionManager.getLeafId();
          const branchHasAssistant =
            leafId &&
            sessionManager
              .getBranch(leafId)
              .some((entry) => entry.type === "message" && entry.message.role === "assistant");

          if (!sessionManager.isPersisted() || !leafId || !branchHasAssistant)
            return { cancelled: true };
          if (!currentSessionFile || !existsSync(currentSessionFile)) return { cancelled: true };

          return this.withSessionReplacement("clone", async () => {
            const sessionDir = sessionManager.getSessionDir();
            const sourceManager = SessionManager.open(currentSessionFile, sessionDir);
            const clonedPath = sourceManager.createBranchedSession(leafId);
            if (!clonedPath || !existsSync(clonedPath))
              throw new Error("Failed to clone current session branch");

            const clonedManager = SessionManager.open(clonedPath, sessionDir);
            appendInheritedSessionGoal(
              clonedManager,
              sessionManager.getEntries() as unknown as SessionEntry[],
              this.inner.sessionId,
            );
            const newSessionId = clonedManager.getSessionId();
            cacheSessionPath(newSessionId, clonedPath);
            invalidateSessionListCache();
            await this.shutdownAfterSessionReplacement("clone");
            return { cancelled: false, newSessionId };
          });
        }

        case "navigate_tree": {
          if (this.inner.isBashRunning) {
            throw new Error("Cannot navigate while a shell command is running");
          }
          const result = await this.inner.navigateTree(command.targetId as string, {});
          return { cancelled: result.cancelled };
        }

        case "set_thinking_level": {
          const level = command.level as string;
          this.inner.setThinkingLevel(level);
          // setThinkingLevel clamps xhigh→high for models where supportsXhigh()===false.
          // If the model has DeepSeek thinking compat (reasoningEffortMap maps xhigh→max),
          // force the state back so the compat layer can use it correctly.
          if (
            level === "xhigh" &&
            (this.inner.model as { compat?: { thinkingFormat?: string } } | null)?.compat
              ?.thinkingFormat === "deepseek" &&
            this.inner.agent?.state
          ) {
            this.inner.agent.state.thinkingLevel = "xhigh";
          }
          invalidateSessionListCache();
          return null;
        }

        case "compact": {
          try {
            return await this.withFinalIdleReset(() =>
              this.inner.compact(command.customInstructions as string | undefined),
            );
          } finally {
            invalidateSessionListCache();
          }
        }

        case "set_session_name": {
          const name = (command.name as string | undefined)?.trim();
          if (!name) throw new Error("Session name cannot be empty");
          this.inner.setSessionName(name);
          invalidateSessionListCache();
          return null;
        }

        case "get_session_stats": {
          return {
            ...this.inner.getSessionStats(),
            sessionName: this.inner.sessionManager.getSessionName(),
          };
        }

        case "get_last_assistant_text": {
          return { text: this.inner.getLastAssistantText() ?? "" };
        }

        case "set_auto_compaction": {
          this.inner.setAutoCompactionEnabled(command.enabled as boolean);
          return null;
        }

        case "clear_queue": {
          // Full clear only: pi has no single-item dequeue, and clear+requeue
          // races against the agent loop pulling messages mid-flight.
          return this.inner.clearQueue();
        }

        case "steer": {
          const steerImages = command.images as
            Array<{ type: "image"; data: string; mimeType: string }> | undefined;
          await this.inner.steer(
            command.message as string,
            steerImages?.length ? steerImages : undefined,
          );
          return null;
        }

        case "follow_up": {
          const followImages = command.images as
            Array<{ type: "image"; data: string; mimeType: string }> | undefined;
          await this.inner.followUp(
            command.message as string,
            followImages?.length ? followImages : undefined,
          );
          return null;
        }

        case "get_tools": {
          const all: ToolInfo[] = this.inner.getAllTools();
          const active = new Set<string>(this.inner.getActiveToolNames());
          const defaultShellTools = this.inner.settingsManager?.getDefaultTools?.();
          const includePowerShell =
            process.platform === "win32" ||
            isPowerShellToolEnabled(defaultShellTools) ||
            active.has("powershell");
          const policy = readToolPolicy();
          const projectRoot = this.projectRoot ?? this.cwd;
          return all
            .filter((t) => includePowerShell || t.name !== "powershell")
            .map((t) => {
              const sourceInfo = t.sourceInfo as ToolSourceInfo | undefined;
              const group = getToolSourceGroup(t.name, sourceInfo);
              return {
                ...t,
                active: active.has(t.name),
                sourceGroup: group.label,
                sourceGroupId: group.id,
                isBuiltIn: group.isBuiltIn,
                schemaChars: estimateToolSchemaChars(t),
                policy: resolveToolPolicy(policy, t.name, projectRoot),
              };
            });
        }

        case "get_commands": {
          const commands: SlashCommandInfo[] = [];
          for (const registered of this.inner.extensionRunner.getRegisteredCommands()) {
            commands.push({
              name: registered.invocationName,
              description: registered.description,
              source: "extension",
              sourceInfo: registered.sourceInfo,
            });
          }
          for (const template of this.inner.promptTemplates) {
            commands.push({
              name: template.name,
              description: template.description,
              source: "prompt",
              sourceInfo: template.sourceInfo,
            });
          }
          for (const skill of this.inner.resourceLoader.getSkills().skills) {
            commands.push({
              name: `skill:${skill.name}`,
              description: skill.description,
              source: "skill",
              sourceInfo: skill.sourceInfo,
            });
          }
          return { commands };
        }

        case "set_tools": {
          const toolNames =
            command.toolNames === null ? undefined : (command.toolNames as string[] | undefined);
          this.setActiveToolSelection(toolNames);
          return null;
        }

        case "reload": {
          if (this.extensionUiAbortController.signal.aborted) {
            this.extensionUiAbortController = new AbortController();
          }
          const activeToolNamesBeforeReload = this.inner.getActiveToolNames();
          await this.waitForExtensionsBound();
          this.extensionStatuses.clear();
          this.resetExtensionWidgetsForReload();
          this.syncProjectTrust();
          await this.inner.reload();
          if (this.isSubagentSession) {
            this.inner.setActiveToolsByName(activeToolNamesBeforeReload);
          } else {
            const entries =
              typeof this.inner.sessionManager?.getEntries === "function"
                ? (this.inner.sessionManager.getEntries() as unknown as SessionEntry[])
                : [];
            const persistedTools = readSessionToolSelection(entries);
            this.setActiveToolSelection(persistedTools);
          }
          if (typeof this.inner.bindExtensions !== "function") {
            this.inner.extensionRunner.setUIContext?.(this.createExtensionUiContext(), "rpc");
          }
          this.applyExactSystemPrompt();
          getKernel().eventBus.emitSync({ type: "models.auth.changed" });
          return { success: true };
        }

        case "abort_compaction": {
          this.inner.abortCompaction();
          return null;
        }

        case "extension_ui_response": {
          this.resolveExtensionUiResponse(command as ExtensionUiResponse);
          return null;
        }

        case "extension_ui_input": {
          this.handleExtensionUiInput(command.id as string, command.data as string);
          return null;
        }

        case "set_auto_retry": {
          this.inner.setAutoRetryEnabled(command.enabled as boolean);
          return null;
        }

        case "bash": {
          if (
            this.pendingPromptCount > 0 ||
            this.inner.isStreaming ||
            this.inner.isCompacting ||
            this.inner.isBashRunning
          ) {
            throw new Error("Cannot run a shell command while the session is busy");
          }
          const execution = this.inner.executeBash(command.command as string, undefined, {
            excludeFromContext: command.excludeFromContext as boolean | undefined,
            operations: createProjectCommandBashOperations({
              shellPath: this.inner.settingsManager.getShellPath(),
              sandboxPolicy: this.sandboxPolicy,
            }),
          });
          try {
            const result = await execution;
            this.persistBashOnlySession();
            return result;
          } finally {
            this.resetIdleTimer();
            invalidateSessionListCache();
          }
        }

        case "abort_bash": {
          this.forceShutdownOnIdle = true;
          this.inner.abortBash();
          return null;
        }

        default:
          throw new Error(`Unsupported command: ${type}`);
      }
    } finally {
      if (tracksMutation)
        this.activeMutatingCommands = Math.max(0, this.activeMutatingCommands - 1);
    }
  }

  destroy(): void {
    if (!this._alive) return;
    this._alive = false;
    if (this.idleTimer) clearTimeout(this.idleTimer);
    if (this.inner.isBashRunning) this.inner.abortBash();
    this.unsubscribe?.();
    for (const pending of this.pendingUiResponses.values()) pending.cancel();
    for (const id of Array.from(this.activeCustomUis.keys())) this.closeCustomUi(id, undefined);
    this.pendingUiResponses.clear();
    this.pendingUiRequests.clear();
    this.activeToolEvents.clear();
    this.clearExtensionWidgets(false);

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

  private resolveExtensionUiResponse(response: ExtensionUiResponse): void {
    const pending = this.pendingUiResponses.get(response.id);
    if (!pending) return;
    pending.resolve(response);
  }

  private getExtensionStatuses(): Array<{ key: string; text: string }> {
    return Array.from(this.extensionStatuses, ([key, text]) => ({ key, text }));
  }

  private getExtensionWidgets(): ExtensionWidgetItem[] {
    return Array.from(this.extensionWidgets.values());
  }

  private nextExtensionWidgetGeneration(key: string): number {
    const generation = (this.extensionWidgetGenerations.get(key) ?? 0) + 1;
    this.extensionWidgetGenerations.set(key, generation);
    return generation;
  }

  private disposeExtensionWidgetComponent(component: unknown): void {
    if (!component || (typeof component !== "object" && typeof component !== "function")) return;
    const dispose = (component as { dispose?: unknown }).dispose;
    if (typeof dispose !== "function") return;
    try {
      dispose.call(component);
    } catch {
      // Ignore dispose errors from extension widgets.
    }
  }

  private emitExtensionWidgetClear(key: string): void {
    this.emit({
      type: "extension_ui_request",
      id: randomUUID(),
      method: "setWidget",
      widgetKey: key,
      widgetLines: undefined,
      widgetPlacement: undefined,
    } as ExtensionUiRequest as AgentEvent);
  }

  private clearExtensionWidget(key: string, emitClear = true): number {
    const generation = this.nextExtensionWidgetGeneration(key);

    const active = this.activeExtensionWidgets.get(key);
    this.activeExtensionWidgets.delete(key);
    this.extensionWidgets.delete(key);
    if (active) this.disposeExtensionWidgetComponent(active.component);
    if (this.extensionWidgetGenerations.get(key) !== generation) return generation;
    if (emitClear) this.emitExtensionWidgetClear(key);
    return generation;
  }

  private clearExtensionWidgets(emitClear: boolean): void {
    const keys = new Set([...this.extensionWidgets.keys(), ...this.activeExtensionWidgets.keys()]);
    for (const key of keys) this.clearExtensionWidget(key, emitClear);
  }

  private resetExtensionWidgetsForReload(): void {
    this.extensionWidgetsResetting = true;
    try {
      const factoryKeys = [...this.activeExtensionWidgets.keys()];
      for (const key of factoryKeys) this.clearExtensionWidget(key);
      // Keep the existing array-widget reload behavior: snapshots are reset and
      // the next extension session_start repopulates them.
      this.extensionWidgets.clear();
    } finally {
      this.extensionWidgetsResetting = false;
    }
  }

  private emitExtensionWidgetError(key: string, error: unknown): void {
    this.emit({
      type: "extension_error",
      extensionPath: `extension-widget:${key}`,
      event: "setWidget",
      error: error instanceof Error ? error.message : String(error),
    });
  }

  private failExtensionWidget(
    key: string,
    generation: number,
    error: unknown,
    clearEmitted: boolean,
    component?: unknown,
  ): void {
    if (this.extensionWidgetGenerations.get(key) !== generation) {
      this.disposeExtensionWidgetComponent(component);
      return;
    }

    const active = this.activeExtensionWidgets.get(key);
    let shouldEmitClear = !clearEmitted;
    if (active?.generation === generation) {
      shouldEmitClear = active.rendered || !active.clearEmitted;
      this.activeExtensionWidgets.delete(key);
      this.disposeExtensionWidgetComponent(active.component);
    } else {
      this.disposeExtensionWidgetComponent(component);
    }
    if (this.extensionWidgetGenerations.get(key) !== generation) {
      this.emitExtensionWidgetError(key, error);
      return;
    }
    this.extensionWidgets.delete(key);
    if (shouldEmitClear) this.emitExtensionWidgetClear(key);
    this.emitExtensionWidgetError(key, error);
  }

  private renderExtensionWidget(active: ActiveExtensionWidget): void {
    if (
      this.activeExtensionWidgets.get(active.key) !== active ||
      this.extensionWidgetGenerations.get(active.key) !== active.generation
    )
      return;

    let lines: unknown;
    try {
      lines = active.component.render(DEFAULT_CUSTOM_UI_COLUMNS);
    } catch (error) {
      this.failExtensionWidget(active.key, active.generation, error, active.clearEmitted);
      return;
    }
    if (!Array.isArray(lines) || !lines.every((line) => typeof line === "string")) {
      this.failExtensionWidget(
        active.key,
        active.generation,
        new Error("Extension widget render must return string[]"),
        active.clearEmitted,
      );
      return;
    }
    if (
      this.activeExtensionWidgets.get(active.key) !== active ||
      this.extensionWidgetGenerations.get(active.key) !== active.generation
    )
      return;

    const widgetLines = lines as string[];
    this.extensionWidgets.set(active.key, {
      key: active.key,
      lines: widgetLines,
      placement: active.placement,
    });
    active.rendered = true;
    this.emit({
      type: "extension_ui_request",
      id: randomUUID(),
      method: "setWidget",
      widgetKey: active.key,
      widgetLines,
      widgetPlacement: active.placement,
    } as ExtensionUiRequest as AgentEvent);
  }

  private setExtensionWidgetFactory(
    key: string,
    factory: ExtensionWidgetFactory,
    options?: { placement?: "aboveEditor" | "belowEditor" },
  ): void {
    const hadPrevious = this.extensionWidgets.has(key) || this.activeExtensionWidgets.has(key);
    const generation = this.clearExtensionWidget(key, hadPrevious);
    if (this.extensionWidgetGenerations.get(key) !== generation) return;
    const tui = createHeadlessCustomUiTui(() => {
      const active = this.activeExtensionWidgets.get(key);
      if (active?.generation === generation) this.renderExtensionWidget(active);
    }, DEFAULT_CUSTOM_UI_COLUMNS);

    let component: unknown;
    try {
      component = factory(tui, PLAIN_TEXT_THEME);
    } catch (error) {
      this.failExtensionWidget(key, generation, error, hadPrevious);
      return;
    }
    if (this.extensionWidgetGenerations.get(key) !== generation) {
      this.disposeExtensionWidgetComponent(component);
      return;
    }
    if (
      !component ||
      (typeof component !== "object" && typeof component !== "function") ||
      typeof (component as { render?: unknown }).render !== "function"
    ) {
      this.failExtensionWidget(
        key,
        generation,
        new Error("Extension widget factory must return a component with render(width)"),
        hadPrevious,
        component,
      );
      return;
    }

    const active: ActiveExtensionWidget = {
      key,
      component: component as ExtensionWidgetComponent,
      placement: options?.placement ?? "aboveEditor",
      generation,
      clearEmitted: hadPrevious,
      rendered: false,
    };
    this.activeExtensionWidgets.set(key, active);
    this.renderExtensionWidget(active);
  }

  private getCustomUiWidth(options: unknown): number {
    if (!options || typeof options !== "object") return DEFAULT_CUSTOM_UI_COLUMNS;
    const overlayOptions = (options as { overlayOptions?: unknown }).overlayOptions;
    const resolved = typeof overlayOptions === "function" ? overlayOptions() : overlayOptions;
    if (!resolved || typeof resolved !== "object") return DEFAULT_CUSTOM_UI_COLUMNS;
    const width = (resolved as { width?: unknown }).width;
    return typeof width === "number" && Number.isFinite(width)
      ? Math.max(40, Math.min(140, Math.round(width)))
      : 92;
  }

  private emitCustomUiRender(id: string, custom: ActiveCustomUi): void {
    let lines: string[];
    try {
      lines = custom.component.render(custom.width);
    } catch (error) {
      lines = [
        `Extension custom UI render failed: ${error instanceof Error ? error.message : String(error)}`,
      ];
    }
    const event = {
      type: "extension_ui_request",
      id,
      method: "custom",
      lines,
    } as ExtensionUiRequest as AgentEvent;
    this.pendingUiRequests.set(id, event);
    this.emit(event);
  }

  private closeCustomUi(id: string, value: unknown): void {
    const custom = this.activeCustomUis.get(id);
    if (!custom || custom.settled) return;
    custom.settled = true;
    this.activeCustomUis.delete(id);
    this.pendingUiRequests.delete(id);
    try {
      custom.component.dispose?.();
    } catch {
      // Ignore dispose errors from extension UI components.
    }
    this.emit({
      type: "extension_ui_request",
      id,
      method: "custom",
      lines: [],
      closed: true,
    } as ExtensionUiRequest as AgentEvent);
    custom.resolve(value);
  }

  private handleExtensionUiInput(id: string, data: string): void {
    const custom = this.activeCustomUis.get(id);
    if (!custom || typeof data !== "string") return;
    try {
      custom.component.handleInput?.(data);
      if (this.activeCustomUis.has(id)) this.emitCustomUiRender(id, custom);
    } catch (error) {
      this.closeCustomUi(id, undefined);
      this.emit({
        type: "extension_error",
        extensionPath: `custom-ui:${id}`,
        event: "custom_ui_input",
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private requestExtensionCustomUi<T>(factory: unknown, options?: unknown): Promise<T> {
    if (typeof factory !== "function") return Promise.resolve(undefined as T);

    const stopSignal = this.extensionUiAbortController.signal;
    if (stopSignal.aborted) return Promise.reject(stopSignal.reason);

    const id = randomUUID();
    const width = this.getCustomUiWidth(options);

    return new Promise<T>((resolve, reject) => {
      let completed = false;
      const tui = createHeadlessCustomUiTui(() => {
        const custom = this.activeCustomUis.get(id);
        if (custom) this.emitCustomUiRender(id, custom);
      }, width);
      const finish = (value: T) => {
        if (completed) return;
        completed = true;
        stopSignal.removeEventListener("abort", onStop);
        if (stopSignal.aborted) reject(stopSignal.reason);
        else resolve(value);
      };
      const done = (value: T) => {
        if (this.activeCustomUis.has(id)) {
          this.closeCustomUi(id, value);
        } else {
          finish(value);
        }
      };
      const onStop = () => done(undefined as T);
      stopSignal.addEventListener("abort", onStop, { once: true });

      Promise.resolve()
        .then(() =>
          completed ? undefined : factory(tui, PLAIN_TEXT_THEME, CUSTOM_UI_KEYBINDINGS, done),
        )
        .then((component) => {
          if (completed) {
            try {
              (component as CustomUiComponent | undefined)?.dispose?.();
            } catch {
              // Ignore dispose errors from a component completed before mounting.
            }
            return;
          }
          if (
            !component ||
            typeof component !== "object" ||
            typeof (component as CustomUiComponent).render !== "function"
          ) {
            finish(undefined as T);
            return;
          }
          const custom: ActiveCustomUi = {
            component: component as CustomUiComponent,
            width,
            resolve: (value) => finish(value as T),
            settled: false,
          };
          this.activeCustomUis.set(id, custom);
          this.emitCustomUiRender(id, custom);
        })
        .catch((error) => {
          if (completed) return;
          this.emit({
            type: "extension_error",
            extensionPath: `custom-ui:${id}`,
            event: "custom_ui",
            error: error instanceof Error ? error.message : String(error),
          });
          finish(undefined as T);
        });
    });
  }

  private requestExtensionUi<T>(
    request: ExtensionUiRequestBody,
    defaultValue: T,
    parseResponse: (response: ExtensionUiResponse) => T,
    timeout?: number,
    signal?: AbortSignal,
  ): Promise<T> {
    if (signal?.aborted) return Promise.resolve(defaultValue);
    const stopSignal = this.extensionUiAbortController.signal;
    if (stopSignal.aborted) return Promise.reject(stopSignal.reason);
    const abortSignal = signal ? AbortSignal.any([signal, stopSignal]) : stopSignal;

    const id = randomUUID();
    const fullRequest = {
      type: "extension_ui_request",
      id,
      ...request,
      ...(timeout ? { timeout, expiresAt: Date.now() + timeout } : {}),
    };

    return new Promise((resolve, reject) => {
      let settled = false;
      let timeoutId: ReturnType<typeof setTimeout> | undefined;
      const cleanup = () => {
        if (timeoutId) clearTimeout(timeoutId);
        abortSignal.removeEventListener("abort", onAbort);
        this.pendingUiRequests.delete(id);
        this.pendingUiResponses.delete(id);
        this.emit({ type: "extension_ui_closed", id });
      };
      const settle = (value: T) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (stopSignal.aborted) reject(stopSignal.reason);
        else resolve(value);
      };
      const onAbort = () => settle(defaultValue);

      if (timeout) timeoutId = setTimeout(() => settle(defaultValue), timeout);
      abortSignal.addEventListener("abort", onAbort, { once: true });

      this.pendingUiRequests.set(id, fullRequest as AgentEvent);
      this.pendingUiResponses.set(id, {
        resolve: (response) => settle(parseResponse(response)),
        cancel: () => settle(defaultValue),
      });
      this.emit(fullRequest as AgentEvent);
    });
  }

  private createExtensionUiContext(): ExtensionUiContextLike {
    return {
      select: (title, options, opts) =>
        this.requestExtensionUi(
          { method: "select", title, options, ...(opts?.timeout ? { timeout: opts.timeout } : {}) },
          undefined,
          (response) => ("value" in response ? response.value : undefined),
          opts?.timeout,
          opts?.signal,
        ),
      confirm: (title, message, opts) =>
        this.requestExtensionUi(
          {
            method: "confirm",
            title,
            message,
            ...(opts?.timeout ? { timeout: opts.timeout } : {}),
          },
          false,
          (response) => ("confirmed" in response ? response.confirmed : false),
          opts?.timeout,
          opts?.signal,
        ),
      input: (title, placeholder, opts) =>
        this.requestExtensionUi(
          {
            method: "input",
            title,
            ...(placeholder !== undefined ? { placeholder } : {}),
            ...(opts?.timeout ? { timeout: opts.timeout } : {}),
          },
          undefined,
          (response) => ("value" in response ? response.value : undefined),
          opts?.timeout,
          opts?.signal,
        ),
      editor: (title, prefill, opts) =>
        this.requestExtensionUi(
          {
            method: "editor",
            title,
            ...(prefill !== undefined ? { prefill } : {}),
            ...(opts?.timeout ? { timeout: opts.timeout } : {}),
          },
          undefined,
          (response) => ("value" in response ? response.value : undefined),
          opts?.timeout,
          opts?.signal,
        ),
      notify: (message, type) => {
        this.emit({
          type: "extension_ui_request",
          id: randomUUID(),
          method: "notify",
          message,
          notifyType: type,
        } as ExtensionUiRequest as AgentEvent);
      },
      onTerminalInput: () => () => {},
      setStatus: (key, text) => {
        if (text === undefined) this.extensionStatuses.delete(key);
        else this.extensionStatuses.set(key, text);
        this.emit({
          type: "extension_ui_request",
          id: randomUUID(),
          method: "setStatus",
          statusKey: key,
          statusText: text,
        } as ExtensionUiRequest as AgentEvent);
      },
      setWorkingMessage: () => {},
      setWorkingVisible: () => {},
      setWorkingIndicator: () => {},
      setHiddenThinkingLabel: () => {},
      setWidget: (key, content, options) => {
        if (!this._alive || this.extensionWidgetsResetting) return;
        if (typeof content === "function") {
          this.setExtensionWidgetFactory(
            key,
            content as unknown as ExtensionWidgetFactory,
            options,
          );
          return;
        }
        if (content !== undefined && !Array.isArray(content)) return;
        if (content === undefined) {
          this.clearExtensionWidget(key);
          return;
        }
        const generation = this.activeExtensionWidgets.has(key)
          ? this.clearExtensionWidget(key)
          : this.nextExtensionWidgetGeneration(key);
        if (this.extensionWidgetGenerations.get(key) !== generation) return;
        this.extensionWidgets.set(key, {
          key,
          lines: content,
          placement: options?.placement ?? "aboveEditor",
        });
        this.emit({
          type: "extension_ui_request",
          id: randomUUID(),
          method: "setWidget",
          widgetKey: key,
          widgetLines: content,
          widgetPlacement: options?.placement,
        } as ExtensionUiRequest as AgentEvent);
      },
      setFooter: () => {},
      setHeader: () => {},
      setTitle: (title) => {
        this.emit({
          type: "extension_ui_request",
          id: randomUUID(),
          method: "setTitle",
          title,
        } as ExtensionUiRequest as AgentEvent);
      },
      custom: <T = unknown>(factory: unknown, options?: unknown) =>
        this.requestExtensionCustomUi<T>(factory, options),
      pasteToEditor: (text) => {
        this.emit({
          type: "extension_ui_request",
          id: randomUUID(),
          method: "set_editor_text",
          text,
        } as ExtensionUiRequest as AgentEvent);
      },
      setEditorText: (text) => {
        this.emit({
          type: "extension_ui_request",
          id: randomUUID(),
          method: "set_editor_text",
          text,
        } as ExtensionUiRequest as AgentEvent);
      },
      getEditorText: () => "",
      addAutocompleteProvider: () => {},
      setEditorComponent: () => {},
      getEditorComponent: () => undefined,
      get theme() {
        return PLAIN_TEXT_THEME;
      },
      getAllThemes: () => [],
      getTheme: () => undefined,
      setTheme: () => ({
        success: false,
        error: "Theme switching is not supported in Pi Web extension UI yet",
      }),
      getToolsExpanded: () => false,
      setToolsExpanded: () => {},
    };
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
        this.extensionStatuses.clear();
        this.resetExtensionWidgetsForReload();
        this.syncProjectTrust();
        await this.inner.reload({
          beforeSessionStart: () => {
            this.inner.extensionRunner.setUIContext?.(this.createExtensionUiContext(), "rpc");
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
// Session registry
// ============================================================================

declare global {
  var __piSessions: Map<string, AgentSessionWrapper> | undefined;
  var __piStartLocks:
    Map<string, Promise<{ session: AgentSessionWrapper; realSessionId: string }>> | undefined;
  var __piStartingSessionCwds: Map<string, number> | undefined;
}

function getRegistry(): Map<string, AgentSessionWrapper> {
  if (!globalThis.__piSessions) {
    globalThis.__piSessions = new Map();
    const destroy = () => globalThis.__piSessions?.forEach((session) => session.destroy());
    const shutdown = () => {
      const sessions = Array.from(globalThis.__piSessions?.values() ?? []);
      void Promise.allSettled(sessions.map((session) => session.shutdown()));
    };
    // Node cannot await work from an exit handler; direct destruction starts
    // extension cleanup synchronously as a final best effort.
    process.once("exit", destroy);
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
  }
  return globalThis.__piSessions;
}

function registerRpcWrapper(wrapper: AgentSessionWrapper): void {
  const registry = getRegistry();
  const sessionId = wrapper.sessionId;
  if (wrapper.sessionFile) cacheSessionPath(sessionId, wrapper.sessionFile);
  wrapper.onDestroy(() => registry.delete(sessionId));
  registry.set(sessionId, wrapper);
  wrapper.start();
  if (!wrapper.isChatOnly()) wrapper.beginExtensionBinding();
}

const SUBAGENT_CONTROLLER = createSubagentController({
  getSession: (sessionId) => getRegistry().get(sessionId),
  registerSession: (inner, options) => {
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
  },
  reopenSession: async (sessionId, sessionFile) =>
    (await startRpcSession(sessionId, sessionFile, undefined)).session,
  resolveSessionPath,
  invalidateSessionList: invalidateSessionListCache,
  isBuiltInSubagentsEnabled,
});

export function getSubagentRun(sessionId: string) {
  return SUBAGENT_CONTROLLER.get(sessionId);
}

export function steerSubagent(sessionId: string, message: string) {
  return SUBAGENT_CONTROLLER.steer(sessionId, message);
}

export function abortSubagent(sessionId: string) {
  return SUBAGENT_CONTROLLER.abort(sessionId);
}

async function assertUserSubagentControl(
  parentSessionId: string,
  subagentSessionId: string,
): Promise<void> {
  let parent = getRegistry().get(parentSessionId);
  if (!parent?.isAlive()) {
    const sessionPath = await resolveSessionPath(parentSessionId);
    if (!sessionPath) throw new Error(`Parent session not found: ${parentSessionId}`);
    parent = (await startRpcSession(parentSessionId, sessionPath, undefined)).session;
  }
  await parent.waitUntilReady();
  const entries = parent.inner.sessionManager.getEntries() as unknown as SessionEntry[];
  if (readSideRelation(entries))
    throw new Error("Subagents are unavailable in a side conversation");
  if (readSubagentRun(entries, parentSessionId, parent.sessionFile)) {
    throw new Error("A subagent session cannot control another subagent");
  }
  const run = await SUBAGENT_CONTROLLER.get(subagentSessionId);
  if (!run) throw new Error(`Subagent not found: ${subagentSessionId}`);
  if (run.parentSessionId !== parentSessionId)
    throw new Error("Subagent does not belong to this parent session");
}

export async function steerUserSubagent(
  parentSessionId: string,
  sessionId: string,
  message: string,
): Promise<void> {
  await assertUserSubagentControl(parentSessionId, sessionId);
  await SUBAGENT_CONTROLLER.steer(sessionId, message);
}

export async function abortUserSubagent(parentSessionId: string, sessionId: string): Promise<void> {
  await assertUserSubagentControl(parentSessionId, sessionId);
  await SUBAGENT_CONTROLLER.abort(sessionId);
}

export interface StartUserSubagentOptions {
  profile: string;
  task: string;
  description?: string;
  runInBackground: boolean;
  inheritContext: boolean;
}

/** Launch a user-requested child through the same controller used by the Agent tool. */
export async function startUserSubagent(
  parentSessionId: string,
  options: StartUserSubagentOptions,
): Promise<SubagentRunInfo> {
  const sessionPath = await resolveSessionPath(parentSessionId);
  if (!sessionPath) throw new Error(`Parent session not found: ${parentSessionId}`);
  const parent = (await startRpcSession(parentSessionId, sessionPath, undefined)).session;
  await parent.waitUntilReady();
  const entries = parent.inner.sessionManager.getEntries() as unknown as SessionEntry[];
  if (readSideRelation(entries))
    throw new Error("Subagents are unavailable in a side conversation");
  if (readSubagentRun(entries, parentSessionId, parent.sessionFile)) {
    throw new Error("A subagent session cannot launch another subagent");
  }
  const task = options.task.trim();
  if (!task) throw new Error("Subagent task is required");
  const execution = await SUBAGENT_CONTROLLER.extensionRuntime.start({
    parentSessionId,
    parentToolCallId: `ui:${randomUUID()}`,
    profile: options.profile.trim(),
    task,
    description: options.description?.trim() || task.slice(0, 100),
    runInBackground: options.runInBackground,
    inheritContext: options.inheritContext,
  });
  void execution.completion.catch((error) => {
    console.error(
      "[pi-web] user-launched subagent failed:",
      error instanceof Error ? error.message : error,
    );
  });
  return execution.run;
}

export interface ResumeUserSubagentOptions {
  task: string;
  description?: string;
  runInBackground: boolean;
}

export async function resumeUserSubagent(
  parentSessionId: string,
  subagentSessionId: string,
  options: ResumeUserSubagentOptions,
): Promise<SubagentRunInfo> {
  await assertUserSubagentControl(parentSessionId, subagentSessionId);
  const task = options.task.trim();
  if (!task) throw new Error("Resume task is required");
  const execution = await SUBAGENT_CONTROLLER.extensionRuntime.resume({
    parentSessionId,
    parentToolCallId: `ui:${randomUUID()}`,
    sessionId: subagentSessionId,
    task,
    description: options.description?.trim() || task.slice(0, 100),
    runInBackground: options.runInBackground,
  });
  void execution.completion.catch((error) => {
    console.error(
      "[pi-web] resumed subagent failed:",
      error instanceof Error ? error.message : error,
    );
  });
  return execution.run;
}

function getLocks(): Map<string, Promise<{ session: AgentSessionWrapper; realSessionId: string }>> {
  if (!globalThis.__piStartLocks) globalThis.__piStartLocks = new Map();
  return globalThis.__piStartLocks;
}

function normalizeRpcCwd(cwd: string): string {
  const resolvedCwd = resolve(cwd);
  try {
    return realpathSync(resolvedCwd);
  } catch {
    return resolvedCwd;
  }
}

function getStartingSessionCwds(): Map<string, number> {
  if (!globalThis.__piStartingSessionCwds) globalThis.__piStartingSessionCwds = new Map();
  return globalThis.__piStartingSessionCwds;
}

function trackStartingSession(cwd: string): () => void {
  const startingCwds = getStartingSessionCwds();
  const key = normalizeRpcCwd(cwd);
  startingCwds.set(key, (startingCwds.get(key) ?? 0) + 1);
  return () => {
    const remaining = (startingCwds.get(key) ?? 1) - 1;
    if (remaining > 0) startingCwds.set(key, remaining);
    else startingCwds.delete(key);
  };
}

export function getRpcSession(sessionId: string): AgentSessionWrapper | undefined {
  return getRegistry().get(sessionId);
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
  if (readSubagentSessionResources(entries)) {
    throw new Error("Subagent Sandbox policy is inherited from its parent");
  }
  if (readSideRelation(entries)) {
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
  appendSessionSandbox(manager, override, resolved.policy);
  invalidateSessionListCache();

  if (existing?.isAlive()) await existing.shutdown();
  const started = await startRpcSession(sessionId, persistedFile, undefined);
  await getKernel().eventBus.emitAsync({
    type: "session.sandbox.changed",
    sessionId: started.realSessionId,
    affectedRoots: [...sandboxReadRoots(resolved.policy)],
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
    if (readSubagentSessionResources(manager.getEntries() as unknown as SessionEntry[])) {
      throw new Error("Subagent tool selection is fixed by its profile");
    }
    appendSessionToolSelection(manager, toolNames);
    invalidateSessionListCache();
    const started = await startRpcSession(sessionId, sessionFile, undefined);
    return { session: started.session, sessionId: started.realSessionId, recreated: false };
  }

  if (existing.isRunning()) throw new Error("Cannot change tools while the session is running");
  if (
    readSubagentSessionResources(
      existing.inner.sessionManager.getEntries() as unknown as SessionEntry[],
    )
  ) {
    throw new Error("Subagent tool selection is fixed by its profile");
  }

  appendSessionToolSelection(existing.inner.sessionManager, toolNames);
  invalidateSessionListCache();
  existing.setActiveToolSelection(toolNames ?? undefined);
  return { session: existing, sessionId, recreated: false };
}

function runtimeMessageText(entry: SessionMessageEntry): string {
  if (entry.message.role === "bashExecution") return "";
  const content = entry.message.content;
  if (typeof content === "string") return content;
  return content
    .map((block) => (block.type === "text" ? block.text : ""))
    .filter(Boolean)
    .join(" ");
}

function runtimeMessageActivityMs(entry: SessionMessageEntry): number | undefined {
  if (entry.message.role !== "user" && entry.message.role !== "assistant") return undefined;
  if (typeof entry.message.timestamp === "number") return entry.message.timestamp;
  const timestamp = new Date(entry.timestamp).getTime();
  return Number.isNaN(timestamp) ? undefined : timestamp;
}

/**
 * Return live sessions that should be visible in the session list. Pi delays
 * the first JSONL flush until an assistant message exists, so an accepted new
 * prompt must temporarily be described from its in-memory SessionManager.
 */
export function getRpcSessionInfos(options: { includeTransient?: boolean } = {}): SessionInfo[] {
  const sessions: SessionInfo[] = [];
  for (const session of getRegistry().values()) {
    if (typeof session.isAlive !== "function" || !session.isAlive()) continue;

    const manager = session.inner?.sessionManager;
    if (!manager) continue;
    const header = manager.getHeader();
    const entries = manager.getEntries() as unknown as Array<
      { type: string; timestamp: string } | SessionMessageEntry
    >;
    const messages = entries.filter(
      (entry): entry is SessionMessageEntry => entry.type === "message",
    );
    const firstUserMessage = messages.find((entry) => entry.message.role === "user");
    const sessionFile = manager.getSessionFile() ?? session.sessionFile;
    const persisted = Boolean(sessionFile && existsSync(sessionFile));
    const subagent = readSubagentRun(
      entries as unknown as SessionEntry[],
      header?.id ?? session.sessionId,
      sessionFile ?? "",
    );

    // An ensure_session call creates an idle, empty runtime while the composer
    // loads commands. Do not leak it into history before a prompt is accepted.
    if (!persisted && !options.includeTransient && (!session.isRunning() || !firstUserMessage))
      continue;

    const created = header?.timestamp ?? entries[0]?.timestamp ?? new Date().toISOString();
    const headerTimestamp = new Date(created).getTime();
    let lastActivityMs = Number.isNaN(headerTimestamp) ? Date.now() : headerTimestamp;
    for (const message of messages) {
      const activityMs = runtimeMessageActivityMs(message);
      if (activityMs !== undefined) lastActivityMs = Math.max(lastActivityMs, activityMs);
    }

    sessions.push({
      path: sessionFile ?? "",
      id: header?.id ?? session.sessionId,
      cwd: header?.cwd ?? session.cwd,
      name: manager.getSessionName(),
      created,
      modified: new Date(lastActivityMs).toISOString(),
      messageCount: messages.length,
      firstMessage: firstUserMessage
        ? attachmentMessagePreview(runtimeMessageText(firstUserMessage)) || "(no messages)"
        : "(no messages)",
      ...(session.projectId !== undefined ? { projectId: session.projectId } : {}),
      ...(subagent
        ? {
            parentSessionId: subagent.parentSessionId,
            relation: {
              kind: "subagent" as const,
              parentSessionId: subagent.parentSessionId,
              profile: subagent.profile,
              description: subagent.description,
              status: session.isRunning() ? ("running" as const) : subagent.status,
              hasResult: Boolean(subagent.result?.trim()),
            },
          }
        : {}),
      transient: !persisted,
    });
  }
  return sessions;
}

export function hasBusyRpcSessionForCwd(cwd: string): boolean {
  const targetCwd = normalizeRpcCwd(cwd);
  if (getStartingSessionCwds().has(targetCwd)) return true;
  return Array.from(getRegistry().values()).some(
    (session) => normalizeRpcCwd(session.cwd) === targetCwd && session.isRunning(),
  );
}

export async function destroyRpcSessionsForCwd(cwd: string): Promise<number> {
  const targetCwd = normalizeRpcCwd(cwd);
  const sessions = Array.from(getRegistry().values()).filter(
    (session) => normalizeRpcCwd(session.cwd) === targetCwd,
  );
  await Promise.all(sessions.map((session) => session.shutdown()));
  return sessions.length;
}

export function hasBusyRpcSessionForProject(projectId: string): boolean {
  return Array.from(getRegistry().values()).some(
    (session) => session.projectId === projectId && session.isRunning(),
  );
}

export async function destroyRpcSessionsForProject(projectId: string): Promise<number> {
  const sessions = Array.from(getRegistry().values()).filter(
    (session) => session.projectId === projectId,
  );
  await Promise.all(sessions.map((session) => session.shutdown()));
  return sessions.length;
}

export function getRunningRpcSessionIds(): string[] {
  const ids = new Set<string>();
  for (const [sessionId, session] of getRegistry()) {
    if (session.isRunning()) ids.add(session.sessionId || sessionId);
  }
  return [...ids];
}

export function getCompletionNotificationSuppressedRpcSessionIds(): string[] {
  const ids = new Set<string>();
  for (const [sessionId, session] of getRegistry()) {
    if (session.isRunning() && session.hasSuppressedCompletionNotifications()) {
      ids.add(session.sessionId || sessionId);
    }
  }
  return [...ids];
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
  let approvalExplanationSource: Agent | undefined;
  const explainApproval = async (request: Parameters<typeof generateApprovalExplanation>[1]) =>
    approvalExplanationSource
      ? generateApprovalExplanation(approvalExplanationSource, request)
      : null;
  if (effectivePolicy.shouldPersistSandbox) {
    appendSessionSandbox(sessionManager, effectivePolicy.sandboxOverride, effectivePolicy.sandbox);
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
  const finishStartingSession = trackStartingSession(sessionCwd);
  const starting = (async () => {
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
      resourceLoaderOptions: subagentResources
        ? {
            noExtensions: !effectivePolicy.loadExtensions,
            noSkills: !effectivePolicy.loadSkills,
            ...(effectivePolicy.loadSkills ? codexDocumentSkillOptions() : {}),
            noPromptTemplates: true,
            noThemes: true,
            noContextFiles: true,
            ...(chatOnly
              ? {
                  systemPrompt: " ",
                  systemPromptOverride: () => undefined,
                }
              : {}),
            appendSystemPrompt: subagentResources.appendSystemPrompt,
            extensionFactories: [
              createApprovalGuardExtension(
                effectivePolicy.sandbox,
                approvalController,
                explainApproval,
              ),
              createProjectCommandBashExtension({
                cwd: sessionCwd,
                settings: settingsManager,
                sandboxPolicy: effectivePolicy.sandbox,
              }),
            ],
          }
        : {
            ...codexDocumentSkillOptions(),
            extensionFactories: [
              createApprovalGuardExtension(
                effectivePolicy.sandbox,
                approvalController,
                explainApproval,
              ),
              createCodexWebSearchExtension(),
              createCodexImageGenerationExtension({
                sandboxPolicy: effectivePolicy.sandbox,
              }),
              createProjectCommandBashExtension({
                cwd: sessionCwd,
                settings: settingsManager,
                sandboxPolicy: effectivePolicy.sandbox,
              }),
              createSubagentExtension(
                SUBAGENT_CONTROLLER.extensionRuntime,
                () => listSubagentProfiles(sessionCwd),
                isBuiltInSubagentsEnabled,
              ),
              createToolControlExtension({
                getAllowedToolNames: () => allowedToolNames,
              }),
            ],
            extensionsOverride: (base) =>
              ensureToolControlExtensionLast(
                preferUserImageGenerationExtension(
                  preferUserWebSearchExtension(
                    preferUserBashExtension(preferPiWebSubagentExtension(base)),
                  ),
                ),
              ),
          },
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
      ? getLatestModelChange(branch as unknown as SessionEntry[])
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

    approvalExplanationSource = inner.agent as Agent;

    // Goals are session metadata, not visible chat turns. Inject the active
    // objective into each model request so edits apply without polluting the
    // transcript. Side conversations deliberately do not inherit this context.
    if (!sideRelation && !subagentResources) {
      const goalAgent = inner.agent as Agent;
      const transformContext = goalAgent.transformContext;
      goalAgent.transformContext = async (messages, signal) => {
        const transformed = transformContext ? await transformContext(messages, signal) : messages;
        const goal = readSessionGoal(
          inner.sessionManager.getEntries() as unknown as SessionEntry[],
        );
        return injectSessionGoalContext(transformed, goal);
      };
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
  });
  kernel.subscribeOnce("project.sandbox.changed", "rpc-manager", async (event) => {
    await destroyRpcSessionsForProject(event.projectId);
  });
  kernel.subscribeOnce("project.trust.changed", "rpc-manager", async (event) => {
    await destroyRpcSessionsForCwd(event.cwd);
  });
}

registerRpcManagerKernelHandlers();
