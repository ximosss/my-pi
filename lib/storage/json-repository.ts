import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { writePrivateFileAtomicSync } from "../atomic-file";

export interface JsonRepositoryOptions<T> {
  readonly filePath: string | (() => string);
  readonly defaultValue: () => T;
  readonly parse: (raw: unknown) => T;
  readonly serialize?: (value: T) => string;
  readonly onWrite?: (value: T) => void;
  /**
   * When `true`, corrupt JSON or schema validation errors propagate instead of
   * silently falling back to `defaultValue()`. Missing files (`ENOENT`) still
   * return `defaultValue()`.
   */
  readonly failClosed?: boolean;
  /** Optional directory mode passed to `mkdirSync(..., { recursive: true })`. Defaults to `0o700`. */
  readonly dirMode?: number;
}

/**
 * Layer-0/1 typed atomic JSON repository.
 *
 * Centralizes private atomic writes (`0600`), parent-directory creation
 * (`0700` by default), schema parsing with optional fail-closed semantics,
 * and post-write notification hooks.
 */
export class JsonRepository<T> {
  constructor(private readonly options: JsonRepositoryOptions<T>) {}

  resolvePath(overridePath?: string): string {
    if (overridePath !== undefined) return overridePath;
    return typeof this.options.filePath === "function"
      ? this.options.filePath()
      : this.options.filePath;
  }

  read(overridePath?: string): T {
    const target = this.resolvePath(overridePath);
    if (!existsSync(target)) return this.options.defaultValue();
    try {
      const raw = JSON.parse(readFileSync(target, "utf8")) as unknown;
      return this.options.parse(raw);
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
        return this.options.defaultValue();
      }
      if (this.options.failClosed) throw error;
      return this.options.defaultValue();
    }
  }

  write(value: T, overridePath?: string): T {
    const target = this.resolvePath(overridePath);
    mkdirSync(dirname(target), { recursive: true, mode: this.options.dirMode ?? 0o700 });
    const serialized = this.options.serialize
      ? this.options.serialize(value)
      : `${JSON.stringify(value, null, 2)}\n`;
    writePrivateFileAtomicSync(target, serialized);
    this.options.onWrite?.(value);
    return value;
  }

  update(mutator: (current: T) => T, overridePath?: string): T {
    const next = mutator(this.read(overridePath));
    return this.write(next, overridePath);
  }
}
