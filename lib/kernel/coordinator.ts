import type { DomainEventError } from "./event-bus";

/**
 * Layer-0 structured policy-transition coordinator.
 *
 * Separates fire-and-forget cache notifications from coordinated cross-subsystem
 * mutations (`assertPreconditions -> commit -> teardown -> invalidate`), ensuring
 * teardown errors from `KernelEventBus.emitAsync()` are never silently dropped.
 */

export class PolicyTransitionError extends Error {
  readonly phase: "precondition" | "commit" | "teardown";
  readonly teardownErrors: readonly DomainEventError[];

  constructor(
    phase: "precondition" | "commit" | "teardown",
    message: string,
    options?: { cause?: unknown; teardownErrors?: readonly DomainEventError[] },
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "PolicyTransitionError";
    this.phase = phase;
    this.teardownErrors = options?.teardownErrors ?? [];
  }
}

export interface PolicyTransitionPlan<TResult> {
  /** Synchronous/async guard before any disk write (throw to reject cleanly). */
  readonly assertPreconditions?: () => void | Promise<void>;
  /** Authoritative state mutation (e.g. writing projects.json, trust.json, or JSONL entry). */
  readonly commit: () => TResult | Promise<TResult>;
  /**
   * Coordinated teardown (typically `kernel.eventBus.emitAsync(...)`).
   * Any returned `DomainEventError[]` fails the transition loudly rather than
   * being silently ignored.
   */
  readonly teardown?: (committed: TResult) => Promise<readonly DomainEventError[] | void> | void;
  /** Non-blocking post-commit notifications (e.g. cache invalidations via `emitSync`). */
  readonly notify?: (committed: TResult) => void;
}

export async function runPolicyTransition<TResult>(
  plan: PolicyTransitionPlan<TResult>,
): Promise<TResult> {
  if (plan.assertPreconditions) {
    await plan.assertPreconditions();
  }
  const committed = await plan.commit();
  plan.notify?.(committed);
  if (plan.teardown) {
    const errors = await plan.teardown(committed);
    if (Array.isArray(errors) && errors.length > 0) {
      const primary = errors[0].error;
      const message = primary instanceof Error ? primary.message : String(primary);
      throw new PolicyTransitionError("teardown", message, {
        cause: primary,
        teardownErrors: errors,
      });
    }
  }
  return committed;
}
