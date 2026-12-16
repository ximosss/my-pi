/**
 * Layer-0 typed codec for versioned Pi `.jsonl` custom metadata entries.
 *
 * Centralizes custom-entry scanning (`latest` vs `first`), object/version
 * validation, and append serialization so every domain feature shares one
 * resilient transcript metadata mechanism while staying 100% compatible with
 * Pi TUI's append-only `.jsonl` format.
 */

export interface TranscriptCustomEntryWriter {
  appendCustomEntry(customType: string, data?: unknown): unknown;
}

export interface TranscriptMetaCodecOptions<T, TWrite = T> {
  readonly customType: string;
  readonly version?: number;
  readonly strategy?: "latest" | "first";
  /**
   * Parse a candidate `entry.data` record. Return `undefined` to ignore an
   * invalid/unsupported entry and continue scanning; return any other value
   * (including `null`) to accept it as the matched record.
   */
  readonly parse: (data: Record<string, unknown>) => T | undefined;
  readonly serialize?: (value: TWrite) => Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export class TranscriptMetaCodec<T, TWrite = T> {
  readonly customType: string;
  readonly version: number | undefined;
  readonly strategy: "latest" | "first";
  private readonly parseFn: (data: Record<string, unknown>) => T | undefined;
  private readonly serializeFn: ((value: TWrite) => Record<string, unknown>) | undefined;

  constructor(options: TranscriptMetaCodecOptions<T, TWrite>) {
    this.customType = options.customType;
    this.version = options.version;
    this.strategy = options.strategy ?? "latest";
    this.parseFn = options.parse;
    this.serializeFn = options.serialize;
  }

  parseData(raw: unknown): T | undefined {
    if (!isRecord(raw)) return undefined;
    if (this.version !== undefined && raw.version !== this.version) return undefined;
    return this.parseFn(raw);
  }

  read(entries: readonly unknown[]): T | undefined {
    return this.readMatching(entries);
  }

  readMatching(entries: readonly unknown[], predicate?: (value: T) => boolean): T | undefined {
    const start = this.strategy === "first" ? 0 : entries.length - 1;
    const step = this.strategy === "first" ? 1 : -1;
    for (let i = start; i >= 0 && i < entries.length; i += step) {
      const entry = entries[i];
      if (!isRecord(entry) || entry.type !== "custom" || entry.customType !== this.customType) {
        continue;
      }
      const parsed = this.parseData(entry.data);
      if (parsed !== undefined && (!predicate || predicate(parsed))) {
        return parsed;
      }
    }
    return undefined;
  }

  append(writer: TranscriptCustomEntryWriter, value: TWrite): void {
    const payload = this.serializeFn ? this.serializeFn(value) : value;
    writer.appendCustomEntry(this.customType, payload);
  }
}
