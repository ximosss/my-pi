import { AgentEventConnection, type AgentEventConnectionOptions } from "../agent-event-connection";
import { SessionRunFsm, type SessionRunFsmOptions } from "./session-run-fsm";

/**
 * Headless pure-TypeScript SessionTransportEngine (ADR-0010 Phase 5).
 *
 * Composes `SessionRunFsm` (monotonic run IDs, per-run completion dedup,
 * generation-guarded idle grace timers) with `AgentEventConnection` (SSE
 * subscription lifecycle) outside of React so hooks stay thin adapters.
 */

export interface SessionTransportEngineOptions
  extends SessionRunFsmOptions, AgentEventConnectionOptions {}

export class SessionTransportEngine {
  readonly fsm: SessionRunFsm;
  readonly connection: AgentEventConnection;

  constructor(options: SessionTransportEngineOptions) {
    this.fsm = new SessionRunFsm({
      idleGraceMs: options.idleGraceMs,
      graceMs: options.graceMs,
      scheduleTimer: options.scheduleTimer,
      clearTimer: options.clearTimer,
    });
    this.connection = new AgentEventConnection({
      createSource: options.createSource,
      onEvent: options.onEvent,
      shouldMaintain: options.shouldMaintain,
      readinessTimeoutMs: options.readinessTimeoutMs,
      reconnectDelayMs: options.reconnectDelayMs,
      onUnexpectedError: options.onUnexpectedError,
    });
  }

  ensureConnected(sessionId: string): Promise<void> {
    return this.connection.ensureConnected(sessionId);
  }

  maintain(sessionId: string): void {
    this.connection.maintain(sessionId);
  }

  close(): void {
    this.connection.close();
  }

  cancelGraceClose(): void {
    this.fsm.cancelGraceClose();
  }

  markPromptNotified(runId: number): boolean {
    return this.fsm.markPromptNotified(runId);
  }

  dispose(): void {
    this.fsm.dispose();
    this.connection.close();
  }
}
