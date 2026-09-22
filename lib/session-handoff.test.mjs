import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { interopDefault: true });
const { HANDOFF_CONTEXT_TYPE, HANDOFF_RELATION_TYPE, appendHandoffContext, appendHandoffRelation, readHandoffRelation } = await jiti.import("./session-handoff.ts");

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
