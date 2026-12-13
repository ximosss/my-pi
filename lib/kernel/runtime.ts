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

/**
 * Declarative extension contribution registered by Layer-3 workflows (e.g.
 * built-in subagents) and consumed by Layer-2 SessionExtensionPipeline without
 * upward imports.
 */
export interface SessionExtensionContribution {
  readonly key: string;
  readonly createExtensionFactory?: (context: { cwd: string }) => unknown;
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

export interface MyPiKernel {
  readonly eventBus: KernelEventBus;
  runtimeGuard: RuntimeGuardPort;
  sessionSnapshots: RuntimeSessionSnapshotPort;
  workflowHooks: SessionWorkflowHooks;
  registerRuntimeGuard(port: RuntimeGuardPort): void;
  registerSessionSnapshots(port: RuntimeSessionSnapshotPort): void;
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
    workflowHooks: {},
    registerRuntimeGuard(port: RuntimeGuardPort) {
      kernel.runtimeGuard = port;
    },
    registerSessionSnapshots(port: RuntimeSessionSnapshotPort) {
      kernel.sessionSnapshots = port;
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
