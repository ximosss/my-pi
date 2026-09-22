import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { interopDefault: true });
const { replaceForkedSessionCwd } = await jiti.import("./session-fork.ts");

test("a project fork changes only cwd and preserves its history", () => {
  const dir = mkdtempSync(join(tmpdir(), "pi-web-session-fork-"));
  const path = join(dir, "session.jsonl");
  const header = { type: "session", version: 3, id: "child", cwd: "/old", parentSession: "/source.jsonl", timestamp: "2026-01-01T00:00:00.000Z" };
  const message = { type: "message", id: "entry", parentId: null, message: { role: "user", content: "hello" } };
  writeFileSync(path, `${JSON.stringify(header)}\n${JSON.stringify(message)}\n`, { mode: 0o644 });

  replaceForkedSessionCwd(path, "/project");

  const lines = readFileSync(path, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(lines[0], { ...header, cwd: "/project" });
  assert.deepEqual(lines[1], message);
  assert.equal(statSync(path).mode & 0o777, 0o600);
});

test("refuses to rewrite a file without a session header", () => {
  const dir = mkdtempSync(join(tmpdir(), "pi-web-session-fork-invalid-"));
  const path = join(dir, "session.jsonl");
  writeFileSync(path, '{"type":"message"}\n');
  assert.throws(() => replaceForkedSessionCwd(path, "/project"), /invalid header/);
});
