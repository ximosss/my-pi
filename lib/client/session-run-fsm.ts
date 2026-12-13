/**
 * Pure TypeScript finite state machine governing client-side Agent prompt run
 * generations and SSE idle grace closing.
 *
 * Guarantees the monotonic runId invariant: late SSE events or slow HTTP
 * reconciliation responses from a superseded run are rejected deterministically
 * and can never resurrect stale streaming bubbles.
 */

export type SessionRunState = "idle" | "submitting" | "streaming" | "reconciling";

export interface SessionRunSnapshot {
  readonly runId: number;
  readonly state: SessionRunState;
  readonly graceCloseArmed: boolean;
}

export interface SessionRunFsmOptions {
  readonly idleGraceMs?: number;
  readonly scheduleTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  readonly clearTimer?: (handle: ReturnType<typeof setTimeout>) => void;
}

const DEFAULT_IDLE_GRACE_MS = 30_000;

export class SessionRunFsm {
  private runId = 0;
  private state: SessionRunState = "idle";
  private graceTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly idleGraceMs: number;
  private readonly scheduleTimer: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  private readonly clearTimer: (handle: ReturnType<typeof setTimeout>) => void;

  constructor(options: SessionRunFsmOptions = {}) {
    this.idleGraceMs = options.idleGraceMs ?? DEFAULT_IDLE_GRACE_MS;
    this.scheduleTimer = options.scheduleTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle));
  }

  snapshot(): SessionRunSnapshot {
    return {
      runId: this.runId,
      state: this.state,
      graceCloseArmed: this.graceTimer !== null,
    };
  }

  get currentRunId(): number {
    return this.runId;
  }

  get currentState(): SessionRunState {
    return this.state;
  }

  isCurrentRun(runId: number): boolean {
    return runId === this.runId;
  }

  beginSubmission(): number {
    this.cancelGraceClose();
    this.runId += 1;
    this.state = "submitting";
    return this.runId;
  }

  attachStreaming(runId?: number): number {
    this.cancelGraceClose();
    if (runId !== undefined) {
      if (runId < this.runId) return this.runId;
      this.runId = runId;
    } else if (this.state === "idle") {
      this.runId += 1;
    }
    this.state = "streaming";
    return this.runId;
  }

  beginReconcile(runId: number): boolean {
    if (!this.isCurrentRun(runId)) return false;
    if (this.state === "idle") return false;
    this.state = "reconciling";
    return true;
  }

  settle(runId: number, onGraceExpired?: () => void): boolean {
    if (!this.isCurrentRun(runId)) return false;
    this.state = "idle";
    if (onGraceExpired) {
      this.scheduleGraceClose(onGraceExpired);
    }
    return true;
  }

  invalidateAndReset(): number {
    this.cancelGraceClose();
    this.runId += 1;
    this.state = "idle";
    return this.runId;
  }

  scheduleGraceClose(onExpired: () => void): void {
    this.cancelGraceClose();
    this.graceTimer = this.scheduleTimer(() => {
      this.graceTimer = null;
      if (this.state === "idle") {
        onExpired();
      }
    }, this.idleGraceMs);
  }

  cancelGraceClose(): void {
    if (this.graceTimer !== null) {
      this.clearTimer(this.graceTimer);
      this.graceTimer = null;
    }
  }
}
