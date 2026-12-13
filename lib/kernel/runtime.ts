import { KernelEventBus, type DomainEventListener, type DomainEventType } from "./event-bus";

/**
 * Layer-0 dependency-inversion ports owned by the MyPiKernel container.
 *
 * Higher-layer runtimes and workflows register concrete implementations so
 * policy, runtime, and API layers remain strictly lower-triangular (ADR-0010).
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

export interface RuntimeSessionSnapshotPort {
  getLiveSessionPolicy(sessionId: string): LiveSessionPolicySnapshot | undefined;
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

const DEFAULT_RUNTIME_GUARD: RuntimeGuardPort = {
  hasBusySessionForCwd: () => false,
  hasBusySessionForProject: () => false,
};

const DEFAULT_SESSION_SNAPSHOTS: RuntimeSessionSnapshotPort = {
  getLiveSessionPolicy: () => undefined,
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

function createKernel(): MyPiKernel {
  const eventBus = new KernelEventBus();
  const extensionContributors = new Map<string, SessionExtensionContribution>();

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
    subscribeOnce(type, key, listener) {
      return eventBus.subscribe(type, listener, key);
    },
    resetForTest() {
      eventBus.clear();
      extensionContributors.clear();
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
