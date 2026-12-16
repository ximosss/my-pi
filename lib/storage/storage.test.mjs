import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { JsonRepository, SessionIndexDb, TranscriptMetaCodec } = await jiti.import("./index.ts");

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
  assert.equal(recovered.consumeNeedsReseed(), true);
  recovered.sync([recA], []);
  assert.equal(recovered.findPathById("sess-a"), recA.path);

  // Duplicate session IDs return null so callers fall back to full resolution.
  const dupRecA = { ...recA, path: "/sessions/dup/a-copy.jsonl", modifiedMs: recA.modifiedMs + 10 };
  recovered.sync([dupRecA], []);
  assert.equal(recovered.findPathById("sess-a"), null);

  // Read-only findPathById does not create an empty database file when missing.
  const missingDbPath = join(dir, "never-created.sqlite");
  const coldDb = new SessionIndexDb(missingDbPath);
  t.after(() => coldDb.close());
  assert.equal(coldDb.findPathById("sess-a"), null);
  assert.equal(fs.existsSync(missingDbPath), false);
});

test("JsonRepository with failClosed throws on corrupt JSON without overwriting", (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), "pi-web-json-repo-fc-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const filePath = join(dir, "config.json");
  fs.writeFileSync(filePath, "{bad json", "utf8");

  const repo = new JsonRepository({
    filePath,
    failClosed: true,
    defaultValue: () => ({ ok: true }),
    parse: (raw) => raw,
  });

  assert.throws(() => repo.read());
  assert.throws(() => repo.update((cur) => cur));
  assert.equal(fs.readFileSync(filePath, "utf8"), "{bad json");
});

test("TranscriptMetaCodec supports latest/first strategies, null values, version filtering, and append", () => {
  const codec = new TranscriptMetaCodec({
    customType: "test:meta",
    version: 1,
    parse: (data) =>
      data.value === null || typeof data.value === "string" ? data.value : undefined,
    serialize: (value) => ({ version: 1, value }),
  });

  const entries = [
    { type: "custom", customType: "test:meta", data: { version: 1, value: "first" } },
    { type: "custom", customType: "test:meta", data: { version: 2, value: "future" } },
    { type: "custom", customType: "test:meta", data: { version: 1, value: null } },
  ];
  // Latest valid entry is null (future v2 ignored, null preserved distinct from undefined).
  assert.equal(codec.read(entries), null);
  assert.equal(
    codec.readMatching(entries, (v) => typeof v === "string"),
    "first",
  );

  const firstCodec = new TranscriptMetaCodec({
    customType: "test:meta",
    version: 1,
    strategy: "first",
    parse: (data) => (typeof data.value === "string" ? data.value : undefined),
  });
  assert.equal(firstCodec.read(entries), "first");

  const written = [];
  codec.append(
    {
      appendCustomEntry: (customType, data) => written.push({ customType, data }),
    },
    "next",
  );
  assert.deepEqual(written, [{ customType: "test:meta", data: { version: 1, value: "next" } }]);
});
