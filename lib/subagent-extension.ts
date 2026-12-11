import { Type } from "@earendil-works/pi-ai";
import {
  defineTool,
  type ExtensionContext,
  type InlineExtension,
  type LoadExtensionsResult,
} from "@earendil-works/pi-coding-agent";
import {
  SUBAGENT_CONTROL_TOOL_NAMES,
  type SubagentProfile,
  type SubagentRunInfo,
} from "./subagents";
import { MAX_SUBAGENT_INPUT_FILES } from "./subagent-input";

export const HOST_SUBAGENT_EXTENSION_NAME = "pi-web-subagents";
const HOST_SUBAGENT_EXTENSION_PATH = `<inline:${HOST_SUBAGENT_EXTENSION_NAME}>`;
const SUBAGENT_TOOL_NAMES = new Set<string>(SUBAGENT_CONTROL_TOOL_NAMES);
const LEGACY_SUBAGENT_PACKAGE_NAME = "pi-subagents";

export interface SubagentToolDetails {
  kind: "pi-web-subagent";
  sessionId: string;
  profile: string;
  description: string;
  status: SubagentRunInfo["status"];
  runInBackground: boolean;
  createdAt: string;
  parentGoalId?: string;
  completedAt?: string;
  error?: string;
  worktreePath?: string;
  worktreeBranch?: string;
  worktreeCleanupError?: string;
}

export interface StartSubagentRequest {
  /** Extension calls provide their context; direct UI calls provide the persisted parent id. */
  parentContext?: ExtensionContext;
  parentSessionId?: string;
  parentToolCallId: string;
  profile: string;
  task: string;
  inputFiles?: string[];
  description: string;
  runInBackground?: boolean;
  model?: string;
  thinking?: string;
  maxTurns?: number;
  inheritContext?: boolean;
  isolation?: "worktree";
  signal?: AbortSignal;
  onUpdate?: (run: SubagentRunInfo) => void;
}

export interface ResumeSubagentRequest {
  /** Extension calls provide their context; direct UI calls provide the persisted parent id. */
  parentContext?: ExtensionContext;
  parentSessionId?: string;
  parentToolCallId: string;
  sessionId: string;
  task: string;
  description: string;
  runInBackground?: boolean;
  signal?: AbortSignal;
  onUpdate?: (run: SubagentRunInfo) => void;
}

export interface SubagentExecution {
  run: SubagentRunInfo;
  completion: Promise<SubagentRunInfo>;
}

export interface SubagentExtensionRuntime {
  start(request: StartSubagentRequest): Promise<SubagentExecution>;
  resume(request: ResumeSubagentRequest): Promise<SubagentExecution>;
  get(sessionId: string): Promise<SubagentRunInfo | null>;
  steer(sessionId: string, message: string): Promise<void>;
  notifyParent(run: SubagentRunInfo): Promise<void>;
  waitForPendingSubagents?(parentSessionId: string, signal?: AbortSignal): Promise<boolean>;
}

export type SubagentProfileProvider = () => readonly SubagentProfile[];
export type SubagentEnabledProvider = () => boolean;

function agentTypeDescription(profiles: readonly SubagentProfile[]): string {
  const available = profiles.filter((profile) => profile.enabled);
  if (available.length === 0) return "No subagent profiles are currently enabled.";
  return available
    .map((profile) => {
      const details = [`Tools: ${profile.tools.length > 0 ? profile.tools.join(", ") : "none"}`];
      if (profile.model) details.push(`Model: ${profile.model}`);
      return `- ${profile.name}: ${profile.description} (${details.join("; ")})`;
    })
    .join("\n");
}

export function subagentToolDetails(run: SubagentRunInfo): SubagentToolDetails {
  return {
    kind: "pi-web-subagent",
    sessionId: run.sessionId,
    profile: run.profile,
    description: run.description,
    status: run.status,
    runInBackground: run.runInBackground,
    createdAt: run.createdAt,
    ...(run.parentGoalId ? { parentGoalId: run.parentGoalId } : {}),
    ...(run.completedAt ? { completedAt: run.completedAt } : {}),
    ...(run.error ? { error: run.error } : {}),
    ...(run.worktreePath ? { worktreePath: run.worktreePath } : {}),
    ...(run.worktreeBranch ? { worktreeBranch: run.worktreeBranch } : {}),
    ...(run.worktreeCleanupError ? { worktreeCleanupError: run.worktreeCleanupError } : {}),
  };
}

function isActiveSubagentStatus(status: SubagentRunInfo["status"]): boolean {
  return status === "starting" || status === "running" || status === "queued";
}

function isTerminalSubagentStatus(status: SubagentRunInfo["status"]): boolean {
  return !isActiveSubagentStatus(status);
}

function subagentRunKey(
  run: Pick<SubagentRunInfo, "sessionId" | "parentToolCallId" | "completedAt">,
): string {
  return JSON.stringify([run.sessionId, run.parentToolCallId, run.completedAt ?? ""]);
}

function shouldSkipWaitForAgentEnd(messages: readonly unknown[]): boolean {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i] as { role?: string; stopReason?: string } | undefined;
    if (message?.role === "assistant") {
      return message.stopReason === "aborted" || message.stopReason === "error";
    }
  }
  return false;
}

async function raceWithAbort(promise: Promise<unknown>, signal?: AbortSignal): Promise<void> {
  if (!signal) {
    await promise;
    return;
  }
  if (signal.aborted) return;
  let onAbort: (() => void) | undefined;
  const abortPromise = new Promise<void>((resolve) => {
    onAbort = () => resolve();
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    await Promise.race([promise, abortPromise]);
  } finally {
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}

export function subagentFinalText(run: SubagentRunInfo): string {
  if (isActiveSubagentStatus(run.status)) {
    return `Subagent ${run.sessionId} is ${run.status}.`;
  }
  if (run.status === "completed")
    return run.result?.trim() || "Subagent completed without text output.";
  if (run.status === "aborted") return `Subagent ${run.sessionId} was stopped.`;
  if (run.status === "interrupted")
    return `Subagent ${run.sessionId} was interrupted before completion.`;
  return `Subagent ${run.sessionId} failed: ${run.error ?? "Unknown error"}`;
}

export function createSubagentExtension(
  runtime: SubagentExtensionRuntime,
  getProfiles: SubagentProfileProvider,
  isEnabled: SubagentEnabledProvider = () => true,
): InlineExtension {
  const pendingBackgroundByParent = new Map<string, Set<Promise<void>>>();
  const consumedRunKeys = new Set<string>();

  return {
    name: HOST_SUBAGENT_EXTENSION_NAME,
    hidden: true,
    factory: (pi) => {
      if (!isEnabled()) return;
      const profiles = getProfiles().filter((profile) => profile.enabled);
      const profileNames = profiles.map((profile) => profile.name);
      const availableTypes = profileNames.length > 0 ? profileNames.join(", ") : "none";

      if (typeof pi.on === "function") {
        pi.on("agent_end", async (event, ctx) => {
          if (ctx.signal?.aborted || shouldSkipWaitForAgentEnd(event.messages)) return;
          const parentSessionId = ctx.sessionManager.getSessionId();
          while (!ctx.signal?.aborted) {
            const localPending = pendingBackgroundByParent.get(parentSessionId);
            const batch = localPending ? [...localPending] : [];
            if (batch.length > 0) {
              await raceWithAbort(Promise.allSettled(batch), ctx.signal);
              continue;
            }
            if (runtime.waitForPendingSubagents) {
              let waited = false;
              await raceWithAbort(
                runtime.waitForPendingSubagents(parentSessionId, ctx.signal).then((result) => {
                  waited = result;
                }),
                ctx.signal,
              );
              if (waited && !ctx.signal?.aborted) continue;
            }
            break;
          }
        });
      }

      pi.registerTool(
        defineTool({
          name: "Agent",
          label: "Agent",
          description: `Delegate a focused task to a configured subagent. Each subagent runs as a full, inspectable Pi session. Multiple Agent calls in the same response execute in parallel. Use foreground mode (default) when you need all results before continuing, or background mode when you have other work to do concurrently.\n\nAvailable agent types:\n${agentTypeDescription(profiles)}`,
          promptSnippet: "Delegate a focused task to an inspectable subagent session",
          promptGuidelines: [
            "Use Agent for a focused task that benefits from an isolated context.",
            "Multiple Agent calls in the same response execute in parallel; use foreground mode (default) when you need all results before continuing, or background mode when you have other work to do concurrently.",
            "Do not finalize or claim completion while delegated subagents are still running; wait for their results first.",
            "Do not duplicate work already delegated to a running subagent.",
          ],
          executionMode: "parallel",
          parameters: Type.Object({
            subagent_type: Type.Optional(
              Type.String({
                description: `Configured agent profile. Available types: ${availableTypes}. Default: general-purpose.`,
              }),
            ),
            prompt: Type.String({ description: "The complete task for the subagent." }),
            resume: Type.Optional(
              Type.String({
                description:
                  "Existing subagent session ID to continue instead of creating a new session.",
              }),
            ),
            input_files: Type.Optional(
              Type.Array(Type.String(), {
                description: "UTF-8 text files under the session cwd to include with the task.",
                maxItems: MAX_SUBAGENT_INPUT_FILES,
              }),
            ),
            description: Type.String({ description: "Short activity label shown in the UI." }),
            run_in_background: Type.Optional(
              Type.Boolean({
                description: "Return immediately and notify this session when complete.",
              }),
            ),
            model: Type.Optional(
              Type.String({ description: "Optional provider/modelId override." }),
            ),
            thinking: Type.Optional(
              Type.String({ description: "Optional thinking level override." }),
            ),
            max_turns: Type.Optional(
              Type.Number({ description: "Optional positive agent turn limit." }),
            ),
            inherit_context: Type.Optional(
              Type.Boolean({
                description: "Include the parent session's active conversation context.",
              }),
            ),
            isolation: Type.Optional(
              Type.String({ description: "Run the subagent in an isolated git worktree." }),
            ),
          }),
          async execute(toolCallId, params, signal, onUpdate, ctx) {
            try {
              const resume = params.resume?.trim();
              const execution = resume
                ? await runtime.resume({
                    parentContext: ctx,
                    parentToolCallId: toolCallId,
                    sessionId: resume,
                    task: params.prompt,
                    description: params.description,
                    ...(params.run_in_background !== undefined
                      ? { runInBackground: params.run_in_background }
                      : {}),
                    signal,
                    onUpdate: (run) =>
                      onUpdate?.({
                        content: [
                          {
                            type: "text",
                            text: `${run.profile}: ${run.description} (${run.status})`,
                          },
                        ],
                        details: subagentToolDetails(run),
                      }),
                  })
                : await runtime.start({
                    parentContext: ctx,
                    parentToolCallId: toolCallId,
                    profile: params.subagent_type ?? "general-purpose",
                    task: params.prompt,
                    ...(params.input_files ? { inputFiles: params.input_files } : {}),
                    description: params.description,
                    ...(params.run_in_background !== undefined
                      ? { runInBackground: params.run_in_background }
                      : {}),
                    ...(params.model ? { model: params.model } : {}),
                    ...(params.thinking ? { thinking: params.thinking } : {}),
                    ...(params.max_turns ? { maxTurns: params.max_turns } : {}),
                    ...(params.inherit_context !== undefined
                      ? { inheritContext: params.inherit_context }
                      : {}),
                    ...(params.isolation === "worktree" ? { isolation: "worktree" as const } : {}),
                    signal,
                    onUpdate: (run) =>
                      onUpdate?.({
                        content: [
                          {
                            type: "text",
                            text: `${run.profile}: ${run.description} (${run.status})`,
                          },
                        ],
                        details: subagentToolDetails(run),
                      }),
                  });

              if (execution.run.runInBackground) {
                const parentSessionId = ctx.sessionManager.getSessionId();
                const delivery = execution.completion
                  .then(async (run) => {
                    if (consumedRunKeys.has(subagentRunKey(run))) return;
                    await runtime.notifyParent(run);
                  })
                  .catch((error) => {
                    console.error(
                      "[pi-web] failed to deliver subagent completion:",
                      error instanceof Error ? error.message : error,
                    );
                  })
                  .finally(() => {
                    const set = pendingBackgroundByParent.get(parentSessionId);
                    set?.delete(delivery);
                    if (set?.size === 0) pendingBackgroundByParent.delete(parentSessionId);
                  });
                let set = pendingBackgroundByParent.get(parentSessionId);
                if (!set) {
                  set = new Set();
                  pendingBackgroundByParent.set(parentSessionId, set);
                }
                set.add(delivery);
                return {
                  content: [
                    {
                      type: "text",
                      text: `Subagent started in background. Session ID: ${execution.run.sessionId}. Do not finalize your answer until it completes; you will be notified automatically when it finishes.`,
                    },
                  ],
                  details: subagentToolDetails(execution.run),
                };
              }

              const run = await execution.completion;
              return {
                content: [{ type: "text", text: subagentFinalText(run) }],
                details: subagentToolDetails(run),
                ...(run.status === "failed" ? { isError: true } : {}),
              };
            } catch (error) {
              return {
                content: [
                  { type: "text", text: error instanceof Error ? error.message : String(error) },
                ],
                details: undefined,
                isError: true,
              };
            }
          },
        }),
      );

      pi.registerTool(
        defineTool({
          name: "get_subagent_result",
          label: "Get agent result",
          description: "Check an inspectable subagent session and retrieve its latest result.",
          parameters: Type.Object({
            agent_id: Type.String({ description: "Subagent session ID." }),
            wait: Type.Optional(Type.Boolean({ description: "Wait until the subagent finishes." })),
          }),
          async execute(_toolCallId, params, signal) {
            let run = await runtime.get(params.agent_id);
            if (!run)
              return {
                content: [{ type: "text", text: `Subagent not found: ${params.agent_id}` }],
                details: undefined,
                isError: true,
              };
            while (params.wait && isActiveSubagentStatus(run.status)) {
              await new Promise<void>((resolve, reject) => {
                const onAbort = () => {
                  clearTimeout(timer);
                  reject(new Error("Result wait aborted"));
                };
                const timer = setTimeout(() => {
                  signal?.removeEventListener("abort", onAbort);
                  resolve();
                }, 500);
                if (signal?.aborted) onAbort();
                else signal?.addEventListener("abort", onAbort, { once: true });
              });
              run = await runtime.get(params.agent_id);
              if (!run)
                return {
                  content: [{ type: "text", text: `Subagent not found: ${params.agent_id}` }],
                  details: undefined,
                  isError: true,
                };
            }
            if (isTerminalSubagentStatus(run.status)) {
              consumedRunKeys.add(subagentRunKey(run));
            }
            return {
              content: [{ type: "text", text: subagentFinalText(run) }],
              details: subagentToolDetails(run),
              ...(run.status === "failed" ? { isError: true } : {}),
            };
          },
        }),
      );

      pi.registerTool(
        defineTool({
          name: "steer_subagent",
          label: "Steer agent",
          description: "Send a steering message to a currently running subagent session.",
          parameters: Type.Object({
            agent_id: Type.String({ description: "Subagent session ID." }),
            message: Type.String({
              description: "Instruction to inject after the current tool execution.",
            }),
          }),
          async execute(_toolCallId, params) {
            try {
              await runtime.steer(params.agent_id, params.message);
              return {
                content: [{ type: "text", text: `Steering message sent to ${params.agent_id}.` }],
                details: undefined,
              };
            } catch (error) {
              return {
                content: [
                  { type: "text", text: error instanceof Error ? error.message : String(error) },
                ],
                details: undefined,
                isError: true,
              };
            }
          },
        }),
      );
    },
  };
}

/** Keep Pi Web's integrated implementation when the legacy package is loaded. */
export function preferPiWebSubagentExtension(base: LoadExtensionsResult): LoadExtensionsResult {
  const host = base.extensions.find((extension) => extension.path === HOST_SUBAGENT_EXTENSION_PATH);
  if (!host?.tools.has("Agent")) return base;
  const legacyPaths = new Set(
    base.extensions
      .filter((extension) => extension.path !== HOST_SUBAGENT_EXTENSION_PATH)
      .filter((extension) => {
        const source = extension.sourceInfo?.source ?? "";
        const sourcePackage = source.replace(/^npm:/, "").split("@")[0];
        const pathSegments = extension.path.replaceAll("\\", "/").split("/");
        return (
          sourcePackage === LEGACY_SUBAGENT_PACKAGE_NAME ||
          pathSegments.some((segment) => segment === LEGACY_SUBAGENT_PACKAGE_NAME)
        );
      })
      .filter((extension) => [...SUBAGENT_TOOL_NAMES].some((name) => extension.tools.has(name)))
      .map((extension) => extension.path),
  );
  if (legacyPaths.size === 0) return base;
  return {
    ...base,
    extensions: base.extensions.filter((extension) => !legacyPaths.has(extension.path)),
    errors: base.errors.filter((error) => {
      if (legacyPaths.has(error.path)) return false;
      if (error.path !== HOST_SUBAGENT_EXTENSION_PATH) return true;
      return ![...legacyPaths].some((legacyPath) =>
        [...SUBAGENT_TOOL_NAMES].some(
          (name) => error.error === `Tool "${name}" conflicts with ${legacyPath}`,
        ),
      );
    }),
  };
}
