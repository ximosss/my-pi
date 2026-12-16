import { randomUUID } from "crypto";
import type { AgentSession } from "../pi-sdk/types";
import { getKernel, type LiveSessionHostHandle } from "../kernel";
import type { AgentSessionLike } from "../pi-types";
import { readSideRelation } from "../session-side";
import { createSubagentExtension, preferPiWebSubagentExtension } from "../subagent-extension";
import { createSubagentController, type SubagentController } from "../subagent-runtime";
import { isBuiltInSubagentsEnabled } from "../subagent-settings";
import { listSubagentProfiles, readSubagentRun, type SubagentRunInfo } from "../subagents";
import type { SessionEntry } from "../types";

/**
 * Layer-3 subagent workflow orchestrator.
 *
 * Interacts with Layer-2 runtime and read-model session storage strictly
 * through Layer-0 `MyPiKernel` ports (`sessionHost` and `sessionStore`),
 * and registers the built-in subagent extension contributor on `MyPiKernel`
 * so neither Layer-2 runtime nor Layer-4 tool discovery imports DP5 upward.
 */

const NOOP_CATALOG_SUBAGENT_RUNTIME = {
  start: async () => {
    throw new Error("Subagent execution is unavailable during catalog discovery");
  },
  get: async () => null,
  steer: async () => {
    throw new Error("Subagent execution is unavailable during catalog discovery");
  },
  resume: async () => {
    throw new Error("Subagent execution is unavailable during catalog discovery");
  },
  notifyParent: async () => {},
};

let controllerInstance: SubagentController | undefined;

function toSubagentHostSession(handle: LiveSessionHostHandle) {
  return {
    inner: handle.inner as AgentSessionLike,
    sessionFile: handle.sessionFile,
    cwd: handle.cwd,
    sandboxPolicy: handle.sandboxPolicy,
    approvalMode: handle.approvalMode,
    isAlive: () => handle.isAlive(),
    isRunning: () => handle.isRunning(),
    waitUntilReady: () => handle.waitUntilReady(),
  };
}

function getSubagentController(): SubagentController {
  if (!controllerInstance) {
    controllerInstance = createSubagentController({
      getSession: (sessionId) => {
        const session = getKernel().sessionHost.getSession(sessionId);
        return session ? toSubagentHostSession(session) : undefined;
      },
      registerSession: (inner, options) => {
        getKernel().sessionHost.registerSubagentSession(inner, options);
      },
      reopenSession: async (sessionId, sessionFile) =>
        toSubagentHostSession(
          (await getKernel().sessionHost.startSession(sessionId, sessionFile, undefined)).session,
        ),
      resolveSessionPath: (sessionId) => getKernel().sessionStore.resolveSessionPath(sessionId),
      invalidateSessionList: () => getKernel().sessionStore.invalidateSessionListCache(),
      isBuiltInSubagentsEnabled,
    });
  }
  return controllerInstance;
}

export function registerSubagentWorkflowContribution(): void {
  const controller = getSubagentController();
  getKernel().registerExtensionContributor({
    key: "built-in-subagents",
    createExtensionFactory: ({ cwd, readOnlyCatalog }) =>
      createSubagentExtension(
        readOnlyCatalog ? NOOP_CATALOG_SUBAGENT_RUNTIME : controller.extensionRuntime,
        () => listSubagentProfiles(cwd),
        isBuiltInSubagentsEnabled,
      ),
    overrideExtensions: (base) =>
      preferPiWebSubagentExtension(base as Parameters<typeof preferPiWebSubagentExtension>[0]),
  });
}

export function getSubagentRun(sessionId: string) {
  return getSubagentController().get(sessionId);
}

export function steerSubagent(sessionId: string, message: string) {
  return getSubagentController().steer(sessionId, message);
}

export function abortSubagent(sessionId: string) {
  return getSubagentController().abort(sessionId);
}

async function assertUserSubagentControl(
  parentSessionId: string,
  subagentSessionId: string,
): Promise<void> {
  const kernel = getKernel();
  let parent = kernel.sessionHost.getSession(parentSessionId);
  if (!parent?.isAlive()) {
    const sessionPath = await kernel.sessionStore.resolveSessionPath(parentSessionId);
    if (!sessionPath) throw new Error(`Parent session not found: ${parentSessionId}`);
    parent = (await kernel.sessionHost.startSession(parentSessionId, sessionPath, undefined))
      .session;
  }
  await parent.waitUntilReady();
  const entries = (
    parent.inner as AgentSession
  ).sessionManager.getEntries() as unknown as SessionEntry[];
  if (readSideRelation(entries)) {
    throw new Error("Subagents are unavailable in a side conversation");
  }
  if (readSubagentRun(entries, parentSessionId, parent.sessionFile)) {
    throw new Error("A subagent session cannot control another subagent");
  }
  const run = await getSubagentController().get(subagentSessionId);
  if (!run) throw new Error(`Subagent not found: ${subagentSessionId}`);
  if (run.parentSessionId !== parentSessionId) {
    throw new Error("Subagent does not belong to this parent session");
  }
}

export async function steerUserSubagent(
  parentSessionId: string,
  sessionId: string,
  message: string,
): Promise<void> {
  await assertUserSubagentControl(parentSessionId, sessionId);
  await getSubagentController().steer(sessionId, message);
}

export async function abortUserSubagent(parentSessionId: string, sessionId: string): Promise<void> {
  await assertUserSubagentControl(parentSessionId, sessionId);
  await getSubagentController().abort(sessionId);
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
  const kernel = getKernel();
  const sessionPath = await kernel.sessionStore.resolveSessionPath(parentSessionId);
  if (!sessionPath) throw new Error(`Parent session not found: ${parentSessionId}`);
  const parent = (await kernel.sessionHost.startSession(parentSessionId, sessionPath, undefined))
    .session;
  await parent.waitUntilReady();
  const entries = (
    parent.inner as AgentSession
  ).sessionManager.getEntries() as unknown as SessionEntry[];
  if (readSideRelation(entries)) {
    throw new Error("Subagents are unavailable in a side conversation");
  }
  if (readSubagentRun(entries, parentSessionId, parent.sessionFile)) {
    throw new Error("A subagent session cannot launch another subagent");
  }
  const task = options.task.trim();
  if (!task) throw new Error("Subagent task is required");
  const execution = await getSubagentController().extensionRuntime.start({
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
  const execution = await getSubagentController().extensionRuntime.resume({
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

registerSubagentWorkflowContribution();
