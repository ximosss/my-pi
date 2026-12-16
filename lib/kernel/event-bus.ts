/**
 * Layer-0 typed domain event bus for decoupled cross-subsystem invalidation
 * and lifecycle coordination.
 *
 * Strictly zero internal imports: higher layers subscribe downward to events
 * defined here instead of importing sibling subsystems directly.
 */

export type DomainEvent =
  | {
      type: "project.sandbox.changed";
      projectId: string;
      affectedRoots: readonly string[];
    }
  | {
      type: "session.sandbox.changed";
      sessionId: string;
      affectedRoots: readonly string[];
    }
  | {
      type: "project.trust.changed";
      cwd: string;
    }
  | {
      type: "project.roots.changed";
      projectId?: string;
    }
  | {
      type: "models.auth.changed";
      provider?: string;
    }
  | {
      type: "files.index.changed";
      cwd?: string;
    }
  | {
      type: "session.transcript.mutated";
      sessionId: string;
      reason: "prompt" | "fork" | "delete" | "meta";
    };

export type DomainEventType = DomainEvent["type"];

export type DomainEventOf<T extends DomainEventType> = Extract<DomainEvent, { type: T }>;

export type DomainEventListener<T extends DomainEventType = DomainEventType> = (
  event: DomainEventOf<T>,
) => void | Promise<void>;

export interface DomainEventError {
  eventType: DomainEventType;
  listenerKey?: string;
  error: unknown;
}

interface ListenerEntry {
  key?: string;
  listener: (event: DomainEvent) => void | Promise<void>;
}

export class KernelEventBus {
  private readonly listeners = new Map<DomainEventType, ListenerEntry[]>();
  private readonly keyedUnsubscribes = new Map<string, () => void>();

  subscribe<T extends DomainEventType>(
    type: T,
    listener: DomainEventListener<T>,
    key?: string,
  ): () => void {
    const compositeKey = key ? `${type}::${key}` : undefined;
    if (compositeKey) {
      this.keyedUnsubscribes.get(compositeKey)?.();
    }

    const entry: ListenerEntry = {
      key,
      listener: listener as (event: DomainEvent) => void | Promise<void>,
    };
    let bucket = this.listeners.get(type);
    if (!bucket) {
      bucket = [];
      this.listeners.set(type, bucket);
    }
    bucket.push(entry);

    let active = true;
    const unsubscribe = () => {
      if (!active) return;
      active = false;
      const list = this.listeners.get(type);
      if (list) {
        const index = list.indexOf(entry);
        if (index !== -1) list.splice(index, 1);
        if (list.length === 0) this.listeners.delete(type);
      }
      if (compositeKey && this.keyedUnsubscribes.get(compositeKey) === unsubscribe) {
        this.keyedUnsubscribes.delete(compositeKey);
      }
    };

    if (compositeKey) {
      this.keyedUnsubscribes.set(compositeKey, unsubscribe);
    }
    return unsubscribe;
  }

  /**
   * Dispatch an event and await all registered listeners sequentially in
   * registration order, isolating errors so one failing listener never blocks
   * sibling invalidations.
   */
  async emitAsync<T extends DomainEvent>(event: T): Promise<DomainEventError[]> {
    const entries = [...(this.listeners.get(event.type) ?? [])];
    const errors: DomainEventError[] = [];
    for (const entry of entries) {
      try {
        await entry.listener(event);
      } catch (error) {
        console.error(
          `[my-pi:kernel] listener${entry.key ? ` (${entry.key})` : ""} failed for ${event.type}:`,
          error instanceof Error ? error.message : error,
        );
        errors.push({
          eventType: event.type,
          ...(entry.key ? { listenerKey: entry.key } : {}),
          error,
        });
      }
    }
    return errors;
  }

  /**
   * Synchronously notify listeners for fire-and-forget cache invalidation paths.
   */
  emitSync<T extends DomainEvent>(event: T): DomainEventError[] {
    const entries = [...(this.listeners.get(event.type) ?? [])];
    const errors: DomainEventError[] = [];
    for (const entry of entries) {
      try {
        const maybePromise = entry.listener(event);
        if (maybePromise && typeof (maybePromise as Promise<unknown>).catch === "function") {
          void (maybePromise as Promise<unknown>).catch((error) => {
            console.error(
              `[my-pi:kernel] async listener${entry.key ? ` (${entry.key})` : ""} failed for ${event.type}:`,
              error instanceof Error ? error.message : error,
            );
          });
        }
      } catch (error) {
        console.error(
          `[my-pi:kernel] sync listener${entry.key ? ` (${entry.key})` : ""} failed for ${event.type}:`,
          error instanceof Error ? error.message : error,
        );
        errors.push({
          eventType: event.type,
          ...(entry.key ? { listenerKey: entry.key } : {}),
          error,
        });
      }
    }
    return errors;
  }

  listenerCount(type?: DomainEventType): number {
    if (type) return this.listeners.get(type)?.length ?? 0;
    let total = 0;
    for (const bucket of this.listeners.values()) total += bucket.length;
    return total;
  }

  clear(): void {
    this.listeners.clear();
    this.keyedUnsubscribes.clear();
  }
}
