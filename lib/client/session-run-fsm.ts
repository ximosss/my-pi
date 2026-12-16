/**
 * Pure-TypeScript finite state machine governing the active prompt/agent run
 * lifecycle for a session (ADR-0010 Phase 5).
 *
 * Isolates monotonic run IDs, per-run completion notification deduplication,
 * idle grace-window timer generation tracking, and stale-event rejection from
 * React component lifecycles so transitions are deterministically unit-testable.
 */

export type SessionRunState = "idle" | "submitting" | "streaming" | "reconciling";

export interface SessionRunSnapshot {
  readonly state: SessionRunState;
  readonly runId: number;
  readonly isBusy: boolean;
  readonly gracePending: boolean;
  readonly graceCloseArmed: boolean;
}

export interface SessionRunFsmOptions {
  readonly idleGraceMs?: number;
  readonly graceMs?: number;
  readonly scheduleTimer?: (cb: () => void, ms: number) => ReturnType<typeof setTimeout>;
  readonly clearTimer?: (handle: ReturnType<typeof setTimeout>) => void;
}

export class SessionRunFsm {
  private state: SessionRunState = "idle";
  private runId = 0;
  private notifiedRunId: number | null = null;
  private graceGeneration = 0;
  private graceActive = false;
  private graceTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly graceMs: number;
  private readonly scheduleTimer: (cb: () => void, ms: number) => ReturnType<typeof setTimeout>;
  private readonly clearTimer: (handle: ReturnType<typeof setTimeout>) => void;

  constructor(options: SessionRunFsmOptions = {}) {
    this.graceMs = options.idleGraceMs ?? options.graceMs ?? 30_000;
    this.scheduleTimer = options.scheduleTimer ?? ((cb, ms) => setTimeout(cb, ms));
    this.clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle));
  }

  snapshot(): SessionRunSnapshot {
    return {
      state: this.state,
      runId: this.runId,
      isBusy: this.isBusy,
      gracePending: this.isGracePending,
      graceCloseArmed: this.isGracePending,
    };
  }

  get currentState(): SessionRunState {
    return this.state;
  }

  get currentRunId(): number {
    return this.runId;
  }

  get isBusy(): boolean {
    return this.state !== "idle";
  }

  get isGracePending(): boolean {
    return this.graceActive || this.graceTimer !== null;
  }

  get currentGraceGeneration(): number {
    return this.graceGeneration;
  }

  isCurrentRun(runId: number): boolean {
    return runId === this.runId;
  }

  isCurrentGrace(generation: number): boolean {
    return this.graceActive && generation === this.graceGeneration;
  }

  /**
   * Deduplicates completion notifications per runId. Returns `true` only on the
   * first call for a given `runId`.
   */
  markPromptNotified(runId: number): boolean {
    if (this.notifiedRunId === runId) return false;
    this.notifiedRunId = runId;
    return true;
  }

  beginSubmission(): number {
    this.cancelGraceClose();
    this.runId += 1;
    this.state = "submitting";
    return this.runId;
  }

  attachStreaming(runId?: number): number {
    if (runId !== undefined) {
      if (runId < this.runId) return this.runId;
      this.runId = runId;
    } else if (this.state === "idle") {
      this.runId += 1;
    }
    this.cancelGraceClose();
    this.state = "streaming";
    return this.runId;
  }

  beginReconcile(runId: number): boolean {
    if (!this.isCurrentRun(runId)) return false;
    if (this.state === "idle") return false;
    this.state = "reconciling";
    return true;
  }

  endReconcile(runId: number, stillBusy: boolean): boolean {
    if (!this.isCurrentRun(runId)) return false;
    if (this.state !== "reconciling") return false;
    this.state = stillBusy ? "streaming" : "idle";
    return true;
  }

  settle(runId: number, onGraceExpired?: () => void): boolean {
    if (!this.isCurrentRun(runId)) return false;
    this.state = "idle";
    if (onGraceExpired) {
      this.scheduleGraceClose((generation) => {
        this.completeGraceClose(generation);
        onGraceExpired();
      });
    }
    return true;
  }

  invalidateAndReset(): number {
    this.cancelGraceClose();
    this.runId += 1;
    this.notifiedRunId = null;
    this.state = "idle";
    return this.runId;
  }

  scheduleGraceClose(onGraceExpired: (generation: number) => void, delayMs = this.graceMs): number {
    this.cancelGraceClose();
    this.graceActive = true;
    const generation = this.graceGeneration;
    this.graceTimer = this.scheduleTimer(() => {
      if (!this.isCurrentGrace(generation)) return;
      this.graceTimer = null;
      onGraceExpired(generation);
    }, delayMs);
    return generation;
  }

  rescheduleGraceCheck(generation: number, onGraceExpired: () => void, delayMs: number): boolean {
    if (!this.isCurrentGrace(generation)) return false;
    if (this.graceTimer !== null) {
      this.clearTimer(this.graceTimer);
      this.graceTimer = null;
    }
    this.graceTimer = this.scheduleTimer(() => {
      if (!this.isCurrentGrace(generation)) return;
      this.graceTimer = null;
      onGraceExpired();
    }, delayMs);
    return true;
  }

  completeGraceClose(generation: number): boolean {
    if (!this.isCurrentGrace(generation)) return false;
    this.graceActive = false;
    if (this.graceTimer !== null) {
      this.clearTimer(this.graceTimer);
      this.graceTimer = null;
    }
    return true;
  }

  cancelGraceClose(): void {
    this.graceGeneration += 1;
    this.graceActive = false;
    if (this.graceTimer !== null) {
      this.clearTimer(this.graceTimer);
      this.graceTimer = null;
    }
  }

  dispose(): void {
    this.cancelGraceClose();
    this.state = "idle";
  }
}
