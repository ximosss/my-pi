import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { JsonRepository, SessionIndexDb } = await jiti.import("./index.ts");

function withTempDir(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), "my-pi-storage-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("JsonRepository performs private atomic writes, schema fallbacks, and update callbacks", (t) => {
  const dir = withTempDir(t);
  const filePath = join(dir, "nested", "config.json");
  const written = [];

  const repo = new JsonRepository({
    filePath,
    defaultValue: () => ({ version: 1, count: 0 }),
    parse: (raw) => {
      if (!raw || typeof raw !== "object" || raw.version !== 1 || typeof raw.count !== "number") {
        throw new Error("invalid");
      }
      return { version: 1, count: raw.count };
    },
    onWrite: (value) => written.push(value.count),
  });

  assert.deepEqual(repo.read(), { version: 1, count: 0 });

  repo.update((cur) => ({ ...cur, count: cur.count + 3 }));
  assert.deepEqual(repo.read(), { version: 1, count: 3 });
  assert.deepEqual(written, [3]);
  if (process.platform !== "win32") {
    assert.equal(fs.statSync(filePath).mode & 0o777, 0o600);
  }

  fs.writeFileSync(filePath, "{corrupt json", "utf8");
  assert.deepEqual(repo.read(), { version: 1, count: 0 });
});

test("SessionIndexDb persists WAL records, serves O(log N) id lookups, and recovers from corruption", (t) => {
  const dir = withTempDir(t);
  const dbPath = join(dir, "my-pi-index.sqlite");
  const db = new SessionIndexDb(dbPath);
  t.after(() => db.close());

  const recA = {
    path: "/sessions/p/a.jsonl",
    size: 120,
    mtimeMs: 1700000001000,
    id: "sess-a",
    cwd: "/repo",
    name: "Alpha",
    createdMs: 1700000000000,
    modifiedMs: 1700000001000,
    messageCount: 2,
    firstMessage: "hello",
    projectId: "123e4567-e89b-42d3-a456-426614174000",
  };
  const recB = {
    path: "/sessions/p/b.jsonl",
    size: 80,
    mtimeMs: 1700000002000,
    id: "sess-b",
    cwd: "/repo",
    createdMs: 1700000000500,
    modifiedMs: 1700000002000,
    messageCount: 1,
    firstMessage: "world",
    projectId: null,
    sideSourceSessionId: "sess-a",
  };

  db.sync([recA, recB], []);
  if (process.platform !== "win32") {
    assert.equal(fs.statSync(dbPath).mode & 0o777, 0o600);
  }
  assert.equal(db.findPathById("sess-a"), recA.path);
  assert.equal(db.findPathById("sess-b"), recB.path);
  assert.equal(db.findPathById("missing"), null);

  // Reopen cleanly to verify WAL persistence across restarts.
  db.close();
  const reopened = new SessionIndexDb(dbPath);
  t.after(() => reopened.close());
  const loaded = reopened.loadAll();
  assert.equal(loaded.size, 2);
  assert.deepEqual(loaded.get(recA.path), recA);
  assert.deepEqual(loaded.get(recB.path), recB);

  // Delete one record and verify removal persists.
  reopened.sync([], [recA.path]);
  assert.equal(reopened.findPathById("sess-a"), null);
  assert.equal(reopened.loadAll().size, 1);
  reopened.close();

  // Corrupt the SQLite file and verify automatic recovery without throwing.
  fs.writeFileSync(dbPath, "not a sqlite database", "utf8");
  const recovered = new SessionIndexDb(dbPath);
  t.after(() => recovered.close());
  assert.equal(recovered.loadAll().size, 0);
  recovered.sync([recA], []);
  assert.equal(recovered.findPathById("sess-a"), recA.path);
});
