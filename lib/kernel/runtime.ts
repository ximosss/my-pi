import { KernelEventBus, type DomainEventListener, type DomainEventType } from "./event-bus";

/**
 * Layer-0 dependency-inversion ports owned by the MyPiKernel container.
 *
 * Higher-layer runtimes register concrete implementations on module load so
 * policy/API layers can query runtime guards or snapshots without importing
 * heavyweight execution modules directly.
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
  registerRuntimeGuard(port: RuntimeGuardPort): void;
  registerSessionSnapshots(port: RuntimeSessionSnapshotPort): void;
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
  const kernel: MyPiKernel = {
    eventBus,
    runtimeGuard: DEFAULT_RUNTIME_GUARD,
    sessionSnapshots: DEFAULT_SESSION_SNAPSHOTS,
    registerRuntimeGuard(port: RuntimeGuardPort) {
      kernel.runtimeGuard = port;
    },
    registerSessionSnapshots(port: RuntimeSessionSnapshotPort) {
      kernel.sessionSnapshots = port;
    },
    subscribeOnce(type, key, listener) {
      return eventBus.subscribe(type, listener, key);
    },
    resetForTest() {
      eventBus.clear();
      kernel.runtimeGuard = DEFAULT_RUNTIME_GUARD;
      kernel.sessionSnapshots = DEFAULT_SESSION_SNAPSHOTS;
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
