import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { writePrivateFileAtomicSync } from "../atomic-file";

export interface JsonRepositoryOptions<T> {
  readonly filePath: string | (() => string);
  readonly defaultValue: () => T;
  readonly parse: (raw: unknown) => T;
  readonly serialize?: (value: T) => string;
  readonly onWrite?: (value: T) => void;
}

/**
 * Layer-1 typed atomic JSON repository.
 *
 * Centralizes private atomic writes (`0600`), parent-directory creation,
 * schema parsing with fail-safe defaults, and post-write notification hooks.
 */
export class JsonRepository<T> {
  constructor(private readonly options: JsonRepositoryOptions<T>) {}

  resolvePath(): string {
    return typeof this.options.filePath === "function"
      ? this.options.filePath()
      : this.options.filePath;
  }

  read(): T {
    const target = this.resolvePath();
    if (!existsSync(target)) return this.options.defaultValue();
    try {
      const raw = JSON.parse(readFileSync(target, "utf8")) as unknown;
      return this.options.parse(raw);
    } catch {
      return this.options.defaultValue();
    }
  }

  write(value: T): T {
    const target = this.resolvePath();
    mkdirSync(dirname(target), { recursive: true });
    const serialized = this.options.serialize
      ? this.options.serialize(value)
      : `${JSON.stringify(value, null, 2)}\n`;
    writePrivateFileAtomicSync(target, serialized);
    this.options.onWrite?.(value);
    return value;
  }

  update(mutator: (current: T) => T): T {
    const next = mutator(this.read());
    return this.write(next);
  }
}
