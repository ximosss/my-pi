import { KernelEventBus, type DomainEventListener, type DomainEventType } from "./event-bus";

/**
 * Layer-0 dependency-inversion ports and unified process state container owned
 * by `MyPiKernel`.
 *
 * Higher-layer runtimes, caches, and workflows register ports and state slots
 * here so policy, storage, and API layers remain strictly lower-triangular
 * (ADR-0010) and tests can reset process state hermetically.
 */

export interface SandboxPolicySnapshot {
  mode: "off" | "read-only" | "workspace-write";
  projectRoot: string;
  worktreeRoot?: string;
  network: boolean;
}

export interface LiveSessionPolicySnapshot {
  readonly cwd: string;
  readonly sandboxPolicy?: SandboxPolicySnapshot;
}

export interface RuntimeGuardPort {
  hasBusySessionForCwd(cwd: string): boolean;
  hasBusySessionForProject(projectId: string): boolean;
}

export type LiveSessionAdoptionResult = "adopted" | "busy" | "not_live";

export interface RuntimeSessionSnapshotPort {
  getLiveSessionPolicy(sessionId: string): LiveSessionPolicySnapshot | undefined;
  adoptLiveSessionProject(sessionId: string, projectId: string): LiveSessionAdoptionResult;
}

export interface SessionStoreListItem {
  readonly id: string;
  readonly path: string;
  readonly cwd?: string;
  readonly projectRoot?: string;
  readonly projectId?: string | null;
  readonly projectKey?: string;
  readonly relation?: { kind?: string };
}

export interface SessionContextUsageSnapshot {
  percent: number | null;
  contextWindow: number;
  tokens: number | null;
}

/**
 * Layer-0 port for read-model session persistence operations, registered by
 * `lib/session-reader.ts` and `lib/session-context-usage.ts` so lower layers
 * (Security, Projects, Runtime, Workflows) never import upward into DP2.
 */
export interface SessionStorePort {
  resolveSessionPath(sessionId: string): Promise<string | null>;
  readSessionHeader(filePath: string): { id?: string; cwd?: string } | null;
  getSessionEntries(filePath: string): readonly unknown[];
  listAllSessions(options?: { force?: boolean }): Promise<readonly SessionStoreListItem[]>;
  cacheSessionPath(sessionId: string, filePath: string): void;
  invalidateSessionListCache(): void;
  getSessionListVersion(): number;
  getLatestModelChange(entries: readonly unknown[]): { provider: string; modelId: string } | null;
  computeSessionContextUsage(
    entries: readonly unknown[],
    leafId: string | null,
    contextWindow: number,
  ): SessionContextUsageSnapshot | null;
}

export interface ProjectSandboxConfigSnapshot {
  mode: "off" | "read-only" | "workspace-write";
  network: boolean;
}

export interface ProjectRegistryEntry {
  id: string;
  primaryRoot: string;
  additionalRoots: string[];
  sandbox: ProjectSandboxConfigSnapshot;
}

/**
 * Layer-0 port for project/workspace lookup, registered by DP6 modules
 * (`projects`, `worktree`, `chat-workspace`, `session-project`) so DP3
 * security/sandbox modules never import upward into DP6.
 */
export interface ProjectRegistryPort {
  listProjects(): readonly ProjectRegistryEntry[];
  getProject(projectId: string): ProjectRegistryEntry | undefined;
  isPathInProject(cwd: string, project: ProjectRegistryEntry): Promise<boolean>;
  resolveProject(cwd: string): Promise<{ projectRoot: string; isWorktree: boolean }>;
  chatWorkspaceRootForPath(target: string): string | null;
  isChatWorkspace(target: string): boolean;
  readSessionProjectMembership(entries: readonly unknown[]): {
    projectId: string | null;
    explicit: boolean;
  };
}

export type ApprovalModeSnapshot = "ask" | "approve-for-me" | "full-access";

export interface ApprovalModeControllerSnapshot {
  mode: ApprovalModeSnapshot;
}

export interface RegisterSubagentSessionOptions {
  exactSystemPrompt?: string;
  chatOnly?: boolean;
  sandboxPolicy?: SandboxPolicySnapshot;
  approvalController?: ApprovalModeControllerSnapshot;
}

/**
 * Minimal handle to a live RPC session wrapper exposed across the Layer-0
 * `SessionHostPort` boundary so Layer-3 workflows (e.g. SubagentOrchestrator)
 * do not import `lib/rpc-manager.ts` directly.
 */
export interface LiveSessionHostHandle {
  readonly sessionId: string;
  readonly cwd: string;
  readonly sessionFile: string;
  readonly inner: unknown;
  readonly sandboxPolicy?: SandboxPolicySnapshot;
  readonly approvalMode: ApprovalModeSnapshot;
  isAlive(): boolean;
  isRunning(): boolean;
  waitUntilReady(): Promise<void>;
  send(command: Record<string, unknown>): Promise<unknown>;
}

export interface SessionHostPort {
  getSession(sessionId: string): LiveSessionHostHandle | undefined;
  startSession(
    sessionId: string,
    sessionPath: string,
    cwd?: string,
    options?: Record<string, unknown>,
  ): Promise<{ session: LiveSessionHostHandle; sessionId: string }>;
  registerSubagentSession(
    inner: unknown,
    options?: RegisterSubagentSessionOptions,
  ): LiveSessionHostHandle;
}

/**
 * Declarative extension contribution registered by Layer-3 workflows (e.g.
 * built-in subagents) and consumed by Layer-2 SessionExtensionPipeline and
 * Layer-4 tool catalog discovery without upward imports.
 */
export interface SessionExtensionContribution {
  readonly key: string;
  readonly createExtensionFactory?: (context: {
    cwd: string;
    readOnlyCatalog?: boolean;
  }) => unknown;
  readonly overrideExtensions?: (base: unknown) => unknown;
}

/**
 * Workflow hooks registered by Layer-3 session workflows (goals, handoff,
 * subagent runtime projection) and invoked by Layer-2 runtime host.
 */
export interface SessionWorkflowHooks {
  installContextTransform?: (agent: unknown, getEntries: () => readonly unknown[]) => void;
  inheritChildMetadata?: (
    childSessionManager: unknown,
    sourceEntries: readonly unknown[],
    sourceSessionId: string,
  ) => void;
  prepareHandoff?: (input: {
    agent: unknown;
    extraInstructions: string;
    sourceMessages: unknown[];
  }) => Promise<{ summary: string; visibleCommand: string }>;
  enrichRuntimeSessionInfo?: (input: {
    entries: readonly unknown[];
    sessionId: string;
    sessionFile: string;
    isRunning: boolean;
  }) => { parentSessionId?: string; relation?: unknown } | null;
}

interface StateSlot<T = unknown> {
  value: T;
  dispose?: (value: T) => void;
}

const DEFAULT_RUNTIME_GUARD: RuntimeGuardPort = {
  hasBusySessionForCwd: () => false,
  hasBusySessionForProject: () => false,
};

const DEFAULT_SESSION_SNAPSHOTS: RuntimeSessionSnapshotPort = {
  getLiveSessionPolicy: () => undefined,
  adoptLiveSessionProject: () => "not_live",
};

function unregisteredPortError(port: string, method: string): Error {
  return new Error(
    `${port}.${method} is not registered on MyPiKernel (ensure lib/bootstrap.ts has initialized)`,
  );
}

const DEFAULT_SESSION_STORE: SessionStorePort = {
  resolveSessionPath: async () => {
    throw unregisteredPortError("SessionStorePort", "resolveSessionPath");
  },
  readSessionHeader: () => {
    throw unregisteredPortError("SessionStorePort", "readSessionHeader");
  },
  getSessionEntries: () => {
    throw unregisteredPortError("SessionStorePort", "getSessionEntries");
  },
  listAllSessions: async () => {
    throw unregisteredPortError("SessionStorePort", "listAllSessions");
  },
  cacheSessionPath: () => {},
  invalidateSessionListCache: () => {},
  getSessionListVersion: () => 0,
  getLatestModelChange: () => {
    throw unregisteredPortError("SessionStorePort", "getLatestModelChange");
  },
  computeSessionContextUsage: () => {
    throw unregisteredPortError("SessionStorePort", "computeSessionContextUsage");
  },
};

const DEFAULT_PROJECT_REGISTRY: ProjectRegistryPort = {
  listProjects: () => {
    throw unregisteredPortError("ProjectRegistryPort", "listProjects");
  },
  getProject: () => {
    throw unregisteredPortError("ProjectRegistryPort", "getProject");
  },
  isPathInProject: async () => {
    throw unregisteredPortError("ProjectRegistryPort", "isPathInProject");
  },
  resolveProject: async () => {
    throw unregisteredPortError("ProjectRegistryPort", "resolveProject");
  },
  chatWorkspaceRootForPath: () => {
    throw unregisteredPortError("ProjectRegistryPort", "chatWorkspaceRootForPath");
  },
  isChatWorkspace: () => {
    throw unregisteredPortError("ProjectRegistryPort", "isChatWorkspace");
  },
  readSessionProjectMembership: () => {
    throw unregisteredPortError("ProjectRegistryPort", "readSessionProjectMembership");
  },
};

const DEFAULT_SESSION_HOST: SessionHostPort = {
  getSession: () => undefined,
  startSession: async () => {
    throw new Error("Session host port is not registered");
  },
  registerSubagentSession: () => {
    throw new Error("Session host port is not registered");
  },
};

export interface MyPiKernel {
  readonly eventBus: KernelEventBus;
  runtimeGuard: RuntimeGuardPort;
  sessionSnapshots: RuntimeSessionSnapshotPort;
  sessionStore: SessionStorePort;
  projectRegistry: ProjectRegistryPort;
  sessionHost: SessionHostPort;
  workflowHooks: SessionWorkflowHooks;
  registerRuntimeGuard(port: RuntimeGuardPort): void;
  registerSessionSnapshots(port: RuntimeSessionSnapshotPort): void;
  registerSessionStore(port: Partial<SessionStorePort>): void;
  registerProjectRegistry(port: Partial<ProjectRegistryPort>): void;
  registerSessionHost(port: SessionHostPort): void;
  registerExtensionContributor(contribution: SessionExtensionContribution): void;
  getExtensionContributors(): readonly SessionExtensionContribution[];
  registerWorkflowHooks(hooks: Partial<SessionWorkflowHooks>): void;
  /**
   * Process-scoped HMR-safe state slot (replaces ad-hoc `globalThis.__*`
   * singletons). Optional `dispose` runs on `deleteState` / `resetForTest`.
   */
  getState<T>(key: string, init: () => T, dispose?: (value: T) => void): T;
  peekState<T>(key: string): T | undefined;
  setState<T>(key: string, value: T, dispose?: (value: T) => void): void;
  deleteState(key: string): void;
  /**
   * Idempotent HMR-safe subscription helper. Re-registering the same
   * `(type, key)` replaces any previous handler cleanly without leaking
   * duplicate listeners across Next.js hot reloads.
   */
  subscribeOnce<T extends DomainEventType>(
    type: T,
    key: string,
    listener: DomainEventListener<T>,
  ): () => void;
  resetForTest(): void;
}

function disposeSlot(slot: StateSlot | undefined): void {
  if (!slot?.dispose) return;
  try {
    slot.dispose(slot.value);
  } catch {
    // Best-effort cleanup during state reset.
  }
}

function createKernel(): MyPiKernel {
  const eventBus = new KernelEventBus();
  const extensionContributors = new Map<string, SessionExtensionContribution>();
  const stateSlots = new Map<string, StateSlot>();

  const kernel: MyPiKernel = {
    eventBus,
    runtimeGuard: DEFAULT_RUNTIME_GUARD,
    sessionSnapshots: DEFAULT_SESSION_SNAPSHOTS,
    sessionStore: { ...DEFAULT_SESSION_STORE },
    projectRegistry: { ...DEFAULT_PROJECT_REGISTRY },
    sessionHost: DEFAULT_SESSION_HOST,
    workflowHooks: {},
    registerRuntimeGuard(port: RuntimeGuardPort) {
      kernel.runtimeGuard = port;
    },
    registerSessionSnapshots(port: RuntimeSessionSnapshotPort) {
      kernel.sessionSnapshots = port;
    },
    registerSessionStore(port: Partial<SessionStorePort>) {
      kernel.sessionStore = { ...kernel.sessionStore, ...port };
    },
    registerProjectRegistry(port: Partial<ProjectRegistryPort>) {
      kernel.projectRegistry = { ...kernel.projectRegistry, ...port };
    },
    registerSessionHost(port: SessionHostPort) {
      kernel.sessionHost = port;
    },
    registerExtensionContributor(contribution: SessionExtensionContribution) {
      extensionContributors.set(contribution.key, contribution);
    },
    getExtensionContributors() {
      return [...extensionContributors.values()];
    },
    registerWorkflowHooks(hooks: Partial<SessionWorkflowHooks>) {
      kernel.workflowHooks = { ...kernel.workflowHooks, ...hooks };
    },
    getState<T>(key: string, init: () => T, dispose?: (value: T) => void): T {
      const existing = stateSlots.get(key);
      if (existing) return existing.value as T;
      const value = init();
      stateSlots.set(key, {
        value,
        dispose: dispose as ((v: unknown) => void) | undefined,
      });
      return value;
    },
    peekState<T>(key: string): T | undefined {
      return stateSlots.get(key)?.value as T | undefined;
    },
    setState<T>(key: string, value: T, dispose?: (value: T) => void): void {
      const previous = stateSlots.get(key);
      if (previous && previous.value !== value) disposeSlot(previous);
      stateSlots.set(key, {
        value,
        dispose: dispose as ((v: unknown) => void) | undefined,
      });
    },
    deleteState(key: string): void {
      const existing = stateSlots.get(key);
      if (!existing) return;
      stateSlots.delete(key);
      disposeSlot(existing);
    },
    subscribeOnce(type, key, listener) {
      return eventBus.subscribe(type, listener, key);
    },
    resetForTest() {
      eventBus.clear();
      extensionContributors.clear();
      for (const slot of stateSlots.values()) disposeSlot(slot);
      stateSlots.clear();
      kernel.runtimeGuard = DEFAULT_RUNTIME_GUARD;
      kernel.sessionSnapshots = DEFAULT_SESSION_SNAPSHOTS;
      kernel.sessionStore = { ...DEFAULT_SESSION_STORE };
      kernel.projectRegistry = { ...DEFAULT_PROJECT_REGISTRY };
      kernel.sessionHost = DEFAULT_SESSION_HOST;
      kernel.workflowHooks = {};
    },
  };
  return kernel;
}

declare global {
  var __myPiKernel: MyPiKernel | undefined;
}

export function getKernel(): MyPiKernel {
  if (!globalThis.__myPiKernel) {
    globalThis.__myPiKernel = createKernel();
  }
  return globalThis.__myPiKernel;
}

export function resetKernelForTest(): void {
  globalThis.__myPiKernel?.resetForTest();
}

/**
 * Strongly-typed handle for a process-scoped `MyPiKernel` state slot.
 * Prevents string-key typos and mismatched generic types across modules.
 */
export interface KernelStateSlot<T> {
  readonly key: string;
  get(init: () => T, dispose?: (value: T) => void): T;
  peek(): T | undefined;
  set(value: T, dispose?: (value: T) => void): void;
  delete(): void;
}

export function createStateSlot<T>(key: string): KernelStateSlot<T> {
  return {
    key,
    get(init, dispose) {
      return getKernel().getState<T>(key, init, dispose);
    },
    peek() {
      return getKernel().peekState<T>(key);
    },
    set(value, dispose) {
      getKernel().setState<T>(key, value, dispose);
    },
    delete() {
      getKernel().deleteState(key);
    },
  };
}
