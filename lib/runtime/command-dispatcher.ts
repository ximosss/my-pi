import type { Agent } from "../pi-sdk/types";
import { isPromptPreflightAccepted } from "../pi-sdk/runtime";
import { SessionManager } from "../pi-sdk/sessions";
import type { SlashCommandInfo } from "../pi-sdk/types";
import { existsSync, mkdirSync, writeFileSync } from "fs";
import { dirname } from "path";
import { validateAgentImages } from "../image-attachments";
import { getKernel } from "../kernel";
import type { AgentSessionLike, ToolInfo } from "../pi-types";
import { classifySessionKind } from "../policy";
import { isPowerShellToolEnabled } from "../powershell-settings";
import { createProjectCommandBashOperations } from "../project-command-env";
import type { SandboxOverride, SandboxPolicy } from "../sandbox/types";
import { appendSessionApprovalMode, type ApprovalModeController } from "../session-approval";
import { readSessionToolSelection } from "../session-tool-selection";
import { readToolPolicy, resolveToolPolicy } from "../tool-policy";
import { estimateToolSchemaChars, getToolSourceGroup, type ToolSourceInfo } from "../tool-types";
import type { SessionEntry } from "../types";
import { AGENT_COMMAND_POLICIES, parseAgentCommand, type AgentCommand } from "./agent-commands";
import type { ExtensionUiBridge } from "./extension-ui-bridge";

/**
 * Layer-2 RPC command dispatcher extracted from `AgentSessionWrapper.send()`.
 *
 * Parses raw payloads into the discriminated `AgentCommand` union, enforces
 * declarative cross-cutting guard policies (`AGENT_COMMAND_POLICIES`), and
 * dispatches typed command branches behind a narrow `CommandDispatcherHost`.
 */

export interface CommandDispatcherHost {
  readonly inner: AgentSessionLike;
  readonly cwd: string;
  readonly projectRoot: string | undefined;
  readonly isSubagentSession: boolean;
  readonly sandboxPolicy: SandboxPolicy | undefined;
  readonly sandboxOverride: SandboxOverride;
  readonly approvalController: ApprovalModeController;
  readonly uiBridge: ExtensionUiBridge;
  readonly exactSystemPrompt: (() => string) | undefined;
  sessionReplacement: "fork" | "clone" | null;
  activeMutatingCommands: number;
  pendingPromptCount: number;
  agentRunNeedsCompletion: boolean;
  forceShutdownOnIdle: boolean;
  isRunning(): boolean;
  isSessionRunningForReplacement(): boolean;
  resetIdleTimer(): void;
  waitForExtensionsBound(): Promise<void>;
  acquirePromptAdmission(): Promise<() => void>;
  applyExactSystemPrompt(): void;
  notifyAgentRunCompleteIfIdle(): void;
  emit(event: Record<string, unknown>): void;
  withFinalIdleReset<T>(action: () => Promise<T>): Promise<T>;
  withSessionReplacement<T>(replacement: "fork" | "clone", action: () => Promise<T>): Promise<T>;
  shutdownAfterSessionReplacement(replacement: "fork" | "clone"): Promise<void>;
  setActiveToolSelection(toolNames: readonly string[] | undefined): void;
  syncProjectTrust(): void;
  persistBashOnlySession(): void;
}

export async function dispatchSessionCommand(
  host: CommandDispatcherHost,
  rawCommand: Record<string, unknown>,
): Promise<unknown> {
  const rawType = rawCommand.type as string;
  const knownPolicy =
    typeof rawType === "string" && Object.hasOwn(AGENT_COMMAND_POLICIES, rawType)
      ? AGENT_COMMAND_POLICIES[rawType as AgentCommand["type"]]
      : undefined;
  const allowedDuringReplacement = Boolean(knownPolicy?.allowedDuringReplacement);
  if (host.sessionReplacement && !allowedDuringReplacement) {
    throw new Error("Session is being copied to a new session");
  }
  if (knownPolicy?.isSessionReplacement && host.activeMutatingCommands > 0) {
    throw new Error(`Cannot ${rawType} while another session command is running`);
  }

  const tracksMutation = !allowedDuringReplacement;
  if (tracksMutation) host.activeMutatingCommands += 1;

  try {
    // Status reconciliation must not postpone forced cleanup after Stop.
    if (knownPolicy ? knownPolicy.resetsIdleTimer : rawType !== "get_state") host.resetIdleTimer();
    if (knownPolicy?.waitForExtensions) await host.waitForExtensionsBound();
    if (host.sessionReplacement && !allowedDuringReplacement) {
      throw new Error("Session is being copied to a new session");
    }

    if (knownPolicy?.validatesImages) {
      const imageError = validateAgentImages(rawCommand.images);
      if (imageError) throw new Error(imageError);
    }

    const command = parseAgentCommand(rawCommand);

    switch (command.type) {
      case "prompt": {
        // Serialize only admission. Once the preceding prompt has either
        // passed or failed preflight, the SDK can atomically decide whether
        // this submission starts a run or joins its streaming queue.
        const releaseAdmission = await host.acquirePromptAdmission();
        try {
          if (host.inner.isBashRunning) {
            throw new Error("Cannot send a prompt while a shell command is running");
          }
          host.uiBridge.ensureActiveAbortController();
          const promptImages = command.images;
          const streamingBehavior = command.streamingBehavior;
          let preflightAccepted = false;
          let preflightSettled = false;
          let promptSettled = false;
          let acceptPreflight!: () => void;
          let rejectPreflight!: (error: unknown) => void;
          const preflight = new Promise<void>((resolve, reject) => {
            acceptPreflight = () => {
              preflightAccepted = true;
              host.agentRunNeedsCompletion = true;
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
            host.pendingPromptCount = Math.max(0, host.pendingPromptCount - 1);
            host.resetIdleTimer();
            host.notifyAgentRunCompleteIfIdle();
          };

          host.pendingPromptCount += 1;
          let prompt: Promise<void>;
          try {
            prompt = host.inner.prompt(command.message as string, {
              ...(promptImages?.length ? { images: promptImages } : {}),
              ...(streamingBehavior ? { streamingBehavior } : {}),
              source: "rpc",
              // Match pi's RPC contract: acknowledge only after synchronous prompt
              // validation and extension preflight have accepted the submission.
              preflightResult: (success) => {
                if (isPromptPreflightAccepted(success)) {
                  host.applyExactSystemPrompt();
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
                if (!streamingBehavior) host.emit({ type: "prompt_done" });
              },
              (error) => {
                rejectPreflight(error);
                finishPrompt();
                getKernel().sessionStore.invalidateSessionListCache();
                // A preflight rejection is returned by the POST itself. Only an
                // unexpected failure after acceptance needs the asynchronous event.
                if (preflightAccepted) {
                  host.emit({
                    type: "prompt_error",
                    errorMessage: error instanceof Error ? error.message : String(error),
                  });
                  if (!streamingBehavior) host.emit({ type: "prompt_done" });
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
        if (host.isRunning())
          throw new Error("Wait for the current response to finish before handoff");
        if (!host.inner.sessionManager.isPersisted() || !host.inner.sessionFile) {
          throw new Error("Session must be saved before handoff");
        }
        const extraInstructions =
          typeof command.instructions === "string" ? command.instructions.trim() : "";
        const sourceAgent = host.inner.agent as Agent;
        const sourceMessages = [...sourceAgent.state.messages];
        if (
          !sourceMessages.some((message) => message.role === "user" || message.role === "assistant")
        ) {
          throw new Error("Cannot hand off an empty session");
        }
        const prepareHandoff = getKernel().workflowHooks.prepareHandoff;
        if (!prepareHandoff) {
          throw new Error("Handoff workflow is not registered");
        }
        host.pendingPromptCount += 1;
        try {
          // Preparing is intentionally side-effect free. Persist the visible
          // command only after the user confirms and the successor exists.
          return await prepareHandoff({
            agent: sourceAgent,
            extraInstructions,
            sourceMessages,
          });
        } finally {
          host.pendingPromptCount = Math.max(0, host.pendingPromptCount - 1);
          host.resetIdleTimer();
        }
      }

      case "abort":
        host.forceShutdownOnIdle = true;
        // Stop must unwind extension commands that have not started the agent yet.
        host.uiBridge.abortPending(
          new DOMException("Extension UI cancelled by Stop", "AbortError"),
        );
        try {
          await host.withFinalIdleReset(() => host.inner.abort());
          return null;
        } finally {
          if (!host.isRunning()) host.forceShutdownOnIdle = false;
        }

      case "get_state": {
        const model = host.inner.model;
        const rawContextUsage = host.inner.getContextUsage();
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
          const entries = host.inner.sessionManager?.getEntries?.() as SessionEntry[] | undefined;
          const leafId = host.inner.sessionManager?.getLeafId?.() ?? null;
          if (entries && contextWindow && contextWindow > 0) {
            const computed = getKernel().sessionStore.computeSessionContextUsage(
              entries,
              leafId,
              contextWindow,
            );
            contextUsage =
              computed && (computed.tokens === null || computed.tokens > 0) ? computed : null;
          } else if (contextUsage?.tokens === 0) {
            contextUsage = null;
          }
        }
        return {
          sessionId: host.inner.sessionId,
          sessionFile: host.inner.sessionFile ?? "",
          isStreaming: host.inner.isStreaming,
          isPromptRunning: host.pendingPromptCount > 0,
          isBashRunning: host.inner.isBashRunning,
          isCompacting: host.inner.isCompacting,
          autoCompactionEnabled: host.inner.autoCompactionEnabled,
          autoRetryEnabled: host.inner.autoRetryEnabled,
          model: model ? { id: model.id, provider: model.provider } : undefined,
          messageCount: 0,
          pendingMessageCount: host.inner.pendingMessageCount,
          queuedMessages: {
            steering: [...host.inner.getSteeringMessages()],
            followUp: [...host.inner.getFollowUpMessages()],
          },
          contextUsage,
          // New SDKs replay agent.state.systemPrompt from transcript messages, which
          // can be empty in legacy sessions. Read the effective session prompt instead.
          systemPrompt:
            host.exactSystemPrompt?.() ??
            host.inner.systemPrompt ??
            host.inner.agent.state?.systemPrompt ??
            "",
          thinkingLevel: host.inner.agent.state?.thinkingLevel ?? "off",
          sandbox: host.sandboxPolicy
            ? {
                override: host.sandboxOverride,
                effective: host.sandboxPolicy,
              }
            : undefined,
          approvalMode: host.approvalController.mode,
          extensionStatuses: host.uiBridge.getStatuses(),
          extensionWidgets: host.uiBridge.getWidgets(),
        };
      }

      case "set_approval_mode": {
        const mode = command.mode;
        if (host.isRunning())
          throw new Error("Cannot change permissions while the session is running");
        const entries = host.inner.sessionManager.getEntries() as unknown as SessionEntry[];
        if (classifySessionKind(entries) !== "main") {
          throw new Error("Permissions are inherited for this conversation");
        }
        appendSessionApprovalMode(host.inner.sessionManager, mode);
        host.approvalController.mode = mode;
        getKernel().sessionStore.invalidateSessionListCache();
        return { mode };
      }

      case "set_model": {
        const { provider, modelId } = command;
        let model = host.inner.modelRuntime.getModel(provider, modelId);
        if (!model) {
          await host.inner.modelRuntime.refresh({ allowNetwork: false });
          model = host.inner.modelRuntime.getModel(provider, modelId);
        }
        if (!model) throw new Error(`Model not found: ${provider}/${modelId}`);
        await host.inner.setModel(model);
        getKernel().eventBus.emitSync({ type: "models.auth.changed", provider });
        getKernel().sessionStore.invalidateSessionListCache();
        return { id: model.id, provider: model.provider };
      }

      case "fork": {
        if (host.isSessionRunningForReplacement()) {
          throw new Error("Cannot fork while the session is running");
        }
        return host.withSessionReplacement("fork", async () => {
          const entryId = command.entryId as string;
          const sessionManager = host.inner.sessionManager;
          const currentSessionFile = host.inner.sessionFile;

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

          getKernel().workflowHooks.inheritChildMetadata?.(
            forkedManager,
            sessionManager.getEntries() as unknown as SessionEntry[],
            host.inner.sessionId,
          );

          if (!existsSync(newSessionFile)) {
            const header = forkedManager.getHeader();
            if (!header) throw new Error("Forked session is missing a session header");
            const content =
              [header, ...forkedManager.getEntries()]
                .map((forkedEntry) => JSON.stringify(forkedEntry))
                .join("\n") + "\n";
            mkdirSync(dirname(newSessionFile), { recursive: true, mode: 0o700 });
            writeFileSync(newSessionFile, content, { encoding: "utf8", flag: "wx" });
          }

          const newSessionId = forkedManager.getSessionId();
          getKernel().sessionStore.cacheSessionPath(newSessionId, newSessionFile);
          getKernel().sessionStore.invalidateSessionListCache();
          await host.shutdownAfterSessionReplacement("fork");
          return { cancelled: false, newSessionId };
        });
      }

      case "fork_branch": {
        if (host.isSessionRunningForReplacement()) {
          throw new Error("Cannot fork while the session is running");
        }
        const entryId = command.entryId as string;
        const sessionManager = host.inner.sessionManager;
        const currentSessionFile = host.inner.sessionFile;
        if (!sessionManager.isPersisted()) return { cancelled: true };
        if (!currentSessionFile) throw new Error("Persisted session is missing a session file");
        if (!sessionManager.getEntry(entryId)) throw new Error("Invalid entry ID for forking");

        const sessionDir = sessionManager.getSessionDir();
        const sourceManager = SessionManager.open(currentSessionFile, sessionDir);
        const forkedPath = sourceManager.createBranchedSession(entryId);
        if (!forkedPath) throw new Error("Failed to create forked session");

        const forkedManager = SessionManager.open(forkedPath, sessionDir);
        getKernel().workflowHooks.inheritChildMetadata?.(
          forkedManager,
          sessionManager.getEntries() as unknown as SessionEntry[],
          host.inner.sessionId,
        );
        const newSessionId = forkedManager.getSessionId();
        getKernel().sessionStore.cacheSessionPath(newSessionId, forkedPath);
        getKernel().sessionStore.invalidateSessionListCache();
        return { cancelled: false, newSessionId };
      }

      case "clone": {
        if (host.isSessionRunningForReplacement()) {
          throw new Error("Cannot clone while the session is running");
        }
        const sessionManager = host.inner.sessionManager;
        const currentSessionFile = host.inner.sessionFile;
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

        return host.withSessionReplacement("clone", async () => {
          const sessionDir = sessionManager.getSessionDir();
          const sourceManager = SessionManager.open(currentSessionFile, sessionDir);
          const clonedPath = sourceManager.createBranchedSession(leafId);
          if (!clonedPath || !existsSync(clonedPath))
            throw new Error("Failed to clone current session branch");

          const clonedManager = SessionManager.open(clonedPath, sessionDir);
          getKernel().workflowHooks.inheritChildMetadata?.(
            clonedManager,
            sessionManager.getEntries() as unknown as SessionEntry[],
            host.inner.sessionId,
          );
          const newSessionId = clonedManager.getSessionId();
          getKernel().sessionStore.cacheSessionPath(newSessionId, clonedPath);
          getKernel().sessionStore.invalidateSessionListCache();
          await host.shutdownAfterSessionReplacement("clone");
          return { cancelled: false, newSessionId };
        });
      }

      case "navigate_tree": {
        if (host.inner.isBashRunning) {
          throw new Error("Cannot navigate while a shell command is running");
        }
        const result = await host.inner.navigateTree(command.targetId as string, {});
        return { cancelled: result.cancelled };
      }

      case "set_thinking_level": {
        const level = command.level;
        host.inner.setThinkingLevel(level);
        // setThinkingLevel clamps xhigh→high for models where supportsXhigh()===false.
        // If the model has DeepSeek thinking compat (reasoningEffortMap maps xhigh→max),
        // force the state back so the compat layer can use it correctly.
        if (
          level === "xhigh" &&
          (host.inner.model as { compat?: { thinkingFormat?: string } } | null)?.compat
            ?.thinkingFormat === "deepseek" &&
          host.inner.agent?.state
        ) {
          host.inner.agent.state.thinkingLevel = "xhigh";
        }
        getKernel().sessionStore.invalidateSessionListCache();
        return null;
      }

      case "compact": {
        try {
          return await host.withFinalIdleReset(() =>
            host.inner.compact(command.customInstructions),
          );
        } finally {
          getKernel().sessionStore.invalidateSessionListCache();
        }
      }

      case "set_session_name": {
        const name = command.name?.trim();
        if (!name) throw new Error("Session name cannot be empty");
        host.inner.setSessionName(name);
        getKernel().sessionStore.invalidateSessionListCache();
        return null;
      }

      case "get_session_stats": {
        return {
          ...host.inner.getSessionStats(),
          sessionName: host.inner.sessionManager.getSessionName(),
        };
      }

      case "get_last_assistant_text": {
        return { text: host.inner.getLastAssistantText() ?? "" };
      }

      case "set_auto_compaction": {
        host.inner.setAutoCompactionEnabled(command.enabled);
        return null;
      }

      case "clear_queue": {
        // Full clear only: pi has no single-item dequeue, and clear+requeue
        // races against the agent loop pulling messages mid-flight.
        return host.inner.clearQueue();
      }

      case "steer": {
        const steerImages = command.images;
        await host.inner.steer(command.message, steerImages?.length ? steerImages : undefined);
        return null;
      }

      case "follow_up": {
        const followImages = command.images;
        await host.inner.followUp(command.message, followImages?.length ? followImages : undefined);
        return null;
      }

      case "get_tools": {
        const all: ToolInfo[] = host.inner.getAllTools();
        const active = new Set<string>(host.inner.getActiveToolNames());
        const defaultShellTools = host.inner.settingsManager?.getDefaultTools?.();
        const includePowerShell =
          process.platform === "win32" ||
          isPowerShellToolEnabled(defaultShellTools) ||
          active.has("powershell");
        const policy = readToolPolicy();
        const projectRoot = host.projectRoot ?? host.cwd;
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
        for (const registered of host.inner.extensionRunner.getRegisteredCommands()) {
          commands.push({
            name: registered.invocationName,
            description: registered.description,
            source: "extension",
            sourceInfo: registered.sourceInfo,
          });
        }
        for (const template of host.inner.promptTemplates) {
          commands.push({
            name: template.name,
            description: template.description,
            source: "prompt",
            sourceInfo: template.sourceInfo,
          });
        }
        for (const skill of host.inner.resourceLoader.getSkills().skills) {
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
        const toolNames = command.toolNames === null ? undefined : command.toolNames;
        host.setActiveToolSelection(toolNames);
        return null;
      }

      case "reload": {
        host.uiBridge.ensureActiveAbortController();
        const activeToolNamesBeforeReload = host.inner.getActiveToolNames();
        await host.waitForExtensionsBound();
        host.uiBridge.resetForReload();
        host.syncProjectTrust();
        await host.inner.reload();
        if (host.isSubagentSession) {
          host.inner.setActiveToolsByName(activeToolNamesBeforeReload);
        } else {
          const entries =
            typeof host.inner.sessionManager?.getEntries === "function"
              ? (host.inner.sessionManager.getEntries() as unknown as SessionEntry[])
              : [];
          const persistedTools = readSessionToolSelection(entries);
          host.setActiveToolSelection(persistedTools);
        }
        if (typeof host.inner.bindExtensions !== "function") {
          host.inner.extensionRunner.setUIContext?.(host.uiBridge.createUiContext(), "rpc");
        }
        host.applyExactSystemPrompt();
        getKernel().eventBus.emitSync({ type: "models.auth.changed" });
        return { success: true };
      }

      case "abort_compaction": {
        host.inner.abortCompaction();
        return null;
      }

      case "extension_ui_response": {
        host.uiBridge.resolveResponse(command);
        return null;
      }

      case "extension_ui_input": {
        host.uiBridge.handleCustomUiInput(command.id, command.data);
        return null;
      }

      case "set_auto_retry": {
        host.inner.setAutoRetryEnabled(command.enabled);
        return null;
      }

      case "bash": {
        if (
          host.pendingPromptCount > 0 ||
          host.inner.isStreaming ||
          host.inner.isCompacting ||
          host.inner.isBashRunning
        ) {
          throw new Error("Cannot run a shell command while the session is busy");
        }
        const execution = host.inner.executeBash(command.command, undefined, {
          excludeFromContext: command.excludeFromContext,
          operations: createProjectCommandBashOperations({
            shellPath: host.inner.settingsManager.getShellPath(),
            sandboxPolicy: host.sandboxPolicy,
          }),
        });
        try {
          const result = await execution;
          host.persistBashOnlySession();
          return result;
        } finally {
          host.resetIdleTimer();
          getKernel().sessionStore.invalidateSessionListCache();
        }
      }

      case "abort_bash": {
        host.forceShutdownOnIdle = true;
        host.inner.abortBash();
        return null;
      }
    }
  } finally {
    if (tracksMutation) host.activeMutatingCommands = Math.max(0, host.activeMutatingCommands - 1);
  }
}
