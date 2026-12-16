import { chmodSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname } from "node:path";

/**
 * Layer-0/1 rebuildable SQLite WAL read-model projection (`node:sqlite`).
 *
 * Stores incremental session scan fingerprints and display metadata alongside
 * Pi's authoritative `.jsonl` transcript files. The database is strictly a
 * derived projection: any schema mismatch or genuine file corruption is
 * automatically cleared and rebuilt from `.jsonl` files on the next scan
 * without surfacing errors to callers. Transient lock/busy/readonly errors
 * never unlink live WAL/SHM files.
 */

const SCHEMA_VERSION = 1;

export interface SessionIndexRecord {
  readonly path: string;
  readonly size: number;
  readonly mtimeMs: number;
  readonly id: string;
  readonly cwd: string;
  readonly name?: string;
  readonly createdMs: number;
  readonly modifiedMs: number;
  readonly messageCount: number;
  readonly firstMessage: string;
  readonly parentSessionPath?: string;
  /** undefined = legacy session; null = explicitly unassigned chat; string = projectId */
  readonly projectId?: string | null;
  readonly sideSourceSessionId?: string;
}

interface SqliteStatementLike {
  all(...params: unknown[]): Record<string, unknown>[];
  get(...params: unknown[]): Record<string, unknown> | undefined;
  run(...params: unknown[]): unknown;
}

interface SqliteDatabaseLike {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatementLike;
  close(): void;
}

type DatabaseSyncConstructor = new (path: string) => SqliteDatabaseLike;

let cachedDatabaseSyncCtor: DatabaseSyncConstructor | null | undefined;
let warnedSqliteUnavailable = false;

function loadDatabaseSyncCtor(): DatabaseSyncConstructor | null {
  if (cachedDatabaseSyncCtor !== undefined) return cachedDatabaseSyncCtor;
  try {
    const getBuiltinModule = (process as unknown as { getBuiltinModule?: (id: string) => unknown })
      .getBuiltinModule;
    const mod = (
      typeof getBuiltinModule === "function"
        ? getBuiltinModule("node:sqlite")
        : createRequire(import.meta.url)("node:sqlite")
    ) as { DatabaseSync?: DatabaseSyncConstructor } | undefined;
    cachedDatabaseSyncCtor = typeof mod?.DatabaseSync === "function" ? mod.DatabaseSync : null;
  } catch {
    cachedDatabaseSyncCtor = null;
  }
  if (!cachedDatabaseSyncCtor && !warnedSqliteUnavailable) {
    warnedSqliteUnavailable = true;
    console.warn("[my-pi] node:sqlite unavailable; falling back to in-memory session index");
  }
  return cachedDatabaseSyncCtor;
}

function isCorruptionError(error: unknown): boolean {
  const code = (error as { errcode?: number; code?: string } | null)?.code ?? "";
  const errstr = (error as { errstr?: string } | null)?.errstr ?? "";
  const message = error instanceof Error ? error.message : String(error ?? "");
  const combined = `${code} ${errstr} ${message}`;
  if (/SQLITE_BUSY|SQLITE_LOCKED|SQLITE_READONLY|ENOSPC|EACCES|EPERM|EROFS/i.test(combined)) {
    return false;
  }
  return /SQLITE_CORRUPT|SQLITE_NOTADB|database disk image is malformed|file is not a database|corrupt/i.test(
    combined,
  );
}

function removeDbFiles(dbPath: string): void {
  for (const suffix of ["", "-wal", "-shm"]) {
    try {
      rmSync(`${dbPath}${suffix}`, { force: true });
    } catch {
      // Best-effort cleanup of corrupt database files.
    }
  }
}

function tightenPermissions(dbPath: string): void {
  if (process.platform === "win32") return;
  for (const suffix of ["", "-wal", "-shm"]) {
    const candidate = `${dbPath}${suffix}`;
    if (!existsSync(candidate)) continue;
    try {
      chmodSync(candidate, 0o600);
    } catch {
      // Best-effort permission hardening.
    }
  }
}

function initializeSchema(db: SqliteDatabaseLike): void {
  // Always configure busy_timeout BEFORE acquiring any write lock for WAL mode.
  db.exec(`
    PRAGMA busy_timeout = 3000;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS session_index (
      path TEXT PRIMARY KEY,
      size INTEGER NOT NULL,
      mtime_ms REAL NOT NULL,
      id TEXT NOT NULL,
      cwd TEXT NOT NULL,
      name TEXT,
      created_ms INTEGER NOT NULL,
      modified_ms INTEGER NOT NULL,
      message_count INTEGER NOT NULL,
      first_message TEXT NOT NULL,
      parent_session_path TEXT,
      project_id_state TEXT NOT NULL,
      project_id TEXT,
      side_source_session_id TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_session_index_id ON session_index(id);
    CREATE INDEX IF NOT EXISTS idx_session_index_modified ON session_index(modified_ms DESC);
  `);
  const versionRow = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get();
  if (!versionRow) {
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', ?)").run(
      String(SCHEMA_VERSION),
    );
  } else if (Number(versionRow.value) !== SCHEMA_VERSION) {
    db.exec("DELETE FROM session_index;");
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', ?)").run(
      String(SCHEMA_VERSION),
    );
  }
}

function rowToRecord(row: Record<string, unknown>): SessionIndexRecord | null {
  if (
    typeof row.path !== "string" ||
    typeof row.size !== "number" ||
    !Number.isSafeInteger(row.size) ||
    row.size < 0 ||
    typeof row.mtime_ms !== "number" ||
    !Number.isFinite(row.mtime_ms) ||
    typeof row.id !== "string" ||
    typeof row.cwd !== "string" ||
    typeof row.created_ms !== "number" ||
    !Number.isFinite(row.created_ms) ||
    typeof row.modified_ms !== "number" ||
    !Number.isFinite(row.modified_ms) ||
    typeof row.message_count !== "number" ||
    !Number.isSafeInteger(row.message_count) ||
    row.message_count < 0 ||
    typeof row.first_message !== "string" ||
    typeof row.project_id_state !== "string"
  ) {
    return null;
  }

  let projectId: string | null | undefined;
  if (row.project_id_state === "null") {
    projectId = null;
  } else if (row.project_id_state === "id" && typeof row.project_id === "string") {
    projectId = row.project_id;
  }

  return {
    path: row.path,
    size: row.size,
    mtimeMs: row.mtime_ms,
    id: row.id,
    cwd: row.cwd,
    ...(typeof row.name === "string" ? { name: row.name } : {}),
    createdMs: row.created_ms,
    modifiedMs: row.modified_ms,
    messageCount: row.message_count,
    firstMessage: row.first_message,
    ...(typeof row.parent_session_path === "string"
      ? { parentSessionPath: row.parent_session_path }
      : {}),
    ...(projectId !== undefined ? { projectId } : {}),
    ...(typeof row.side_source_session_id === "string"
      ? { sideSourceSessionId: row.side_source_session_id }
      : {}),
  };
}

export class SessionIndexDb {
  private db: SqliteDatabaseLike | null = null;
  private closed = false;
  private needsReseed = false;

  constructor(public readonly dbPath: string) {}

  consumeNeedsReseed(): boolean {
    const value = this.needsReseed;
    this.needsReseed = false;
    return value;
  }

  private ensureOpen(createIfMissing = true): SqliteDatabaseLike | null {
    if (this.closed) return null;
    if (this.db) return this.db;
    const DatabaseSync = loadDatabaseSyncCtor();
    if (!DatabaseSync) return null;
    if (!createIfMissing && !existsSync(this.dbPath)) return null;

    try {
      mkdirSync(dirname(this.dbPath), { recursive: true, mode: 0o700 });
    } catch {
      return null;
    }

    for (let attempt = 0; attempt < 2; attempt += 1) {
      let db: SqliteDatabaseLike | null = null;
      try {
        db = new DatabaseSync(this.dbPath);
        initializeSchema(db);
        tightenPermissions(this.dbPath);
        this.db = db;
        return db;
      } catch (error) {
        if (db) {
          try {
            db.close();
          } catch {
            // Ignore close errors during recovery.
          }
        }
        if (!isCorruptionError(error)) {
          return null;
        }
        // Genuine corrupt SQLite file => close handle, remove, and rebuild cleanly.
        this.needsReseed = true;
        removeDbFiles(this.dbPath);
      }
    }
    return null;
  }

  loadAll(): Map<string, SessionIndexRecord> {
    const records = new Map<string, SessionIndexRecord>();
    const db = this.ensureOpen(true);
    if (!db) return records;
    try {
      const rows = db.prepare("SELECT * FROM session_index").all();
      for (const row of rows) {
        const parsed = rowToRecord(row);
        if (parsed) records.set(parsed.path, parsed);
      }
    } catch (error) {
      if (isCorruptionError(error)) this.resetCorrupt();
    }
    return records;
  }

  /**
   * O(log N) lookup by sessionId. Returns `null` when absent OR when multiple
   * files share the same sessionId so callers fall back consistently to full
   * duplicate resolution. Never creates an empty DB file on read-only lookup.
   */
  findPathById(sessionId: string): string | null {
    const db = this.ensureOpen(false);
    if (!db) return null;
    try {
      const rows = db
        .prepare("SELECT path FROM session_index WHERE id = ? ORDER BY modified_ms DESC LIMIT 2")
        .all(sessionId);
      if (rows.length !== 1) return null;
      return typeof rows[0]?.path === "string" ? rows[0].path : null;
    } catch (error) {
      if (isCorruptionError(error)) this.resetCorrupt();
      return null;
    }
  }

  sync(upserts: readonly SessionIndexRecord[], deletes: readonly string[]): boolean {
    if (upserts.length === 0 && deletes.length === 0) return true;
    const db = this.ensureOpen(true);
    if (!db) return false;
    try {
      const upsertStmt = db.prepare(`
        INSERT OR REPLACE INTO session_index (
          path, size, mtime_ms, id, cwd, name,
          created_ms, modified_ms, message_count, first_message,
          parent_session_path, project_id_state, project_id, side_source_session_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const deleteStmt = db.prepare("DELETE FROM session_index WHERE path = ?");
      db.exec("BEGIN IMMEDIATE");
      try {
        for (const pathKey of deletes) {
          deleteStmt.run(pathKey);
        }
        for (const record of upserts) {
          const projectIdState =
            record.projectId === undefined ? "unset" : record.projectId === null ? "null" : "id";
          upsertStmt.run(
            record.path,
            record.size,
            record.mtimeMs,
            record.id,
            record.cwd,
            record.name ?? null,
            record.createdMs,
            record.modifiedMs,
            record.messageCount,
            record.firstMessage,
            record.parentSessionPath ?? null,
            projectIdState,
            typeof record.projectId === "string" ? record.projectId : null,
            record.sideSourceSessionId ?? null,
          );
        }
        db.exec("COMMIT");
        tightenPermissions(this.dbPath);
        return true;
      } catch (error) {
        try {
          db.exec("ROLLBACK");
        } catch {
          // Ignore rollback failure.
        }
        throw error;
      }
    } catch (error) {
      if (isCorruptionError(error)) this.resetCorrupt();
      return false;
    }
  }

  private resetCorrupt(): void {
    this.close();
    this.closed = false;
    this.needsReseed = true;
    removeDbFiles(this.dbPath);
  }

  close(): void {
    this.closed = true;
    if (!this.db) return;
    try {
      this.db.close();
    } catch {
      // Ignore close errors during shutdown or test reset.
    }
    this.db = null;
  }
}
