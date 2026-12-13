import { chmodSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname } from "node:path";

/**
 * Layer-1 rebuildable SQLite WAL read-model projection (`node:sqlite`).
 *
 * Stores incremental session scan fingerprints and display metadata alongside
 * Pi's authoritative `.jsonl` transcript files. The database is strictly a
 * derived projection: any schema mismatch or corruption is automatically
 * cleared and rebuilt from `.jsonl` files on the next scan without surfacing
 * errors to callers.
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

function loadDatabaseSyncCtor(): DatabaseSyncConstructor | null {
  if (cachedDatabaseSyncCtor !== undefined) return cachedDatabaseSyncCtor;
  try {
    const req = createRequire(import.meta.url);
    const mod = req("node:sqlite") as { DatabaseSync?: DatabaseSyncConstructor };
    cachedDatabaseSyncCtor = typeof mod.DatabaseSync === "function" ? mod.DatabaseSync : null;
  } catch {
    cachedDatabaseSyncCtor = null;
  }
  return cachedDatabaseSyncCtor;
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
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = 3000;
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

  constructor(public readonly dbPath: string) {}

  private ensureOpen(): SqliteDatabaseLike | null {
    if (this.closed) return null;
    if (this.db) return this.db;
    const DatabaseSync = loadDatabaseSyncCtor();
    if (!DatabaseSync) return null;

    mkdirSync(dirname(this.dbPath), { recursive: true });
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const db = new DatabaseSync(this.dbPath);
        initializeSchema(db);
        tightenPermissions(this.dbPath);
        this.db = db;
        return db;
      } catch {
        // Corrupt or unreadable SQLite file => drop and rebuild cleanly.
        removeDbFiles(this.dbPath);
      }
    }
    return null;
  }

  loadAll(): Map<string, SessionIndexRecord> {
    const records = new Map<string, SessionIndexRecord>();
    const db = this.ensureOpen();
    if (!db) return records;
    try {
      const rows = db.prepare("SELECT * FROM session_index").all();
      for (const row of rows) {
        const parsed = rowToRecord(row);
        if (parsed) records.set(parsed.path, parsed);
      }
    } catch {
      this.resetCorrupt();
    }
    return records;
  }

  findPathById(sessionId: string): string | null {
    const db = this.ensureOpen();
    if (!db) return null;
    try {
      const row = db
        .prepare("SELECT path FROM session_index WHERE id = ? ORDER BY modified_ms DESC LIMIT 1")
        .get(sessionId);
      return typeof row?.path === "string" ? row.path : null;
    } catch {
      this.resetCorrupt();
      return null;
    }
  }

  sync(upserts: readonly SessionIndexRecord[], deletes: readonly string[]): void {
    if (upserts.length === 0 && deletes.length === 0) return;
    const db = this.ensureOpen();
    if (!db) return;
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
      } catch (error) {
        try {
          db.exec("ROLLBACK");
        } catch {
          // Ignore rollback failure.
        }
        throw error;
      }
    } catch {
      this.resetCorrupt();
    }
  }

  private resetCorrupt(): void {
    this.close();
    this.closed = false;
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
