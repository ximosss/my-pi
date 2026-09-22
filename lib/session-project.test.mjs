import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const {
  appendSessionProjectMembership,
  PROJECT_MEMBERSHIP_TYPE,
  readSessionProjectMembership,
} = await createJiti(import.meta.url).import("./session-project.ts");

const projectId = "123e4567-e89b-42d3-a456-426614174000";

test("legacy sessions and explicit Recent chats remain distinguishable", () => {
  assert.deepEqual(readSessionProjectMembership([]), { projectId: null, explicit: false });
  assert.deepEqual(readSessionProjectMembership([{
    type: "custom",
    customType: PROJECT_MEMBERSHIP_TYPE,
    data: { version: 1, projectId: null },
  }]), { projectId: null, explicit: true });
});

test("the newest valid project membership wins and malformed entries are ignored", () => {
  const entries = [
    { type: "custom", customType: PROJECT_MEMBERSHIP_TYPE, data: { version: 1, projectId } },
    { type: "custom", customType: PROJECT_MEMBERSHIP_TYPE, data: { version: 2, projectId: null } },
    { type: "custom", customType: PROJECT_MEMBERSHIP_TYPE, data: { version: 1, projectId: "bad" } },
    { type: "custom", customType: PROJECT_MEMBERSHIP_TYPE, data: { version: 1, projectId: null } },
  ];
  assert.deepEqual(readSessionProjectMembership(entries), { projectId: null, explicit: true });
});

test("appending membership uses hidden custom session metadata", () => {
  const calls = [];
  appendSessionProjectMembership({ appendCustomEntry: (...args) => calls.push(args) }, projectId);
  assert.deepEqual(calls, [[PROJECT_MEMBERSHIP_TYPE, { version: 1, projectId }]]);
  assert.throws(() => appendSessionProjectMembership({ appendCustomEntry() {} }, "bad"), /Invalid project id/);
});
