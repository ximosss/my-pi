import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { interopDefault: true });
const { HANDOFF_CONTEXT_TYPE, HANDOFF_RELATION_TYPE, appendHandoffContext, appendHandoffRelation, materializeHandoffSession, readHandoffRelation } = await jiti.import("./session-handoff.ts");

const handoffRouteSource = await readFile(new URL("../app/api/sessions/[id]/handoff/route.ts", import.meta.url), "utf8");

test("handoff successors materialize and start in the background", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "my-pi-handoff-"));
  const sessionPath = join(dir, "successor.jsonl");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  materializeHandoffSession({
    getHeader: () => ({ type: "session", version: 3, id: "successor" }),
    getEntries: () => [{ type: "custom", customType: HANDOFF_CONTEXT_TYPE, data: { version: 1 } }],
  }, sessionPath);
  const lines = readFileSync(sessionPath, "utf8").trim().split("\n").map(JSON.parse);
  assert.equal(lines.length, 2);
  assert.equal(lines[0].type, "session");
  assert.equal(lines[1].customType, HANDOFF_CONTEXT_TYPE);
  assert.equal(statSync(sessionPath).mode & 0o777, 0o600);
  assert.match(handoffRouteSource, /materializeHandoffSession\(target, targetPath\)/);
  assert.match(handoffRouteSource, /startRpcSession\(newSessionId, targetPath/);
  assert.match(handoffRouteSource, /successor\.send\(\{ type: "prompt"/);
});

test("the newest valid handoff relation wins", () => {
  const entries = [
    { type: "custom", customType: HANDOFF_RELATION_TYPE, data: { version: 1, role: "successor", peerSessionId: "old", createdAt: "2026-01-01" } },
    { type: "custom", customType: HANDOFF_RELATION_TYPE, data: { version: 2, role: "successor", peerSessionId: "invalid", createdAt: "2026-01-02" } },
    { type: "custom", customType: HANDOFF_RELATION_TYPE, data: { version: 1, role: "successor", peerSessionId: "source", createdAt: "2026-01-03" } },
  ];
  assert.equal(readHandoffRelation(entries)?.peerSessionId, "source");
  assert.equal(readHandoffRelation(entries, "source"), null);
});

test("handoff metadata and model context are appended separately", () => {
  const custom = [];
  const messages = [];
  const manager = {
    appendCustomEntry: (...args) => custom.push(args),
    appendCustomMessageEntry: (...args) => messages.push(args),
  };
  appendHandoffRelation(manager, "successor", "source", "2026-01-01");
  appendHandoffContext(manager, "source", "Continue with tests.");
  assert.deepEqual(custom, [[HANDOFF_RELATION_TYPE, { version: 1, role: "successor", peerSessionId: "source", createdAt: "2026-01-01" }]]);
  assert.equal(messages[0][0], HANDOFF_CONTEXT_TYPE);
  assert.match(messages[0][1], /<handoff>\nContinue with tests\.\n<\/handoff>/);
  assert.equal(messages[0][2], true);
});
