import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const {
  appendSessionApprovalMode,
  isApprovalMode,
  readSessionApprovalMode,
} = await createJiti(import.meta.url).import("./session-approval.ts");

test("legacy approval mode defaults to ask and reads the newest valid entry", () => {
  assert.equal(readSessionApprovalMode([]), "ask");
  assert.equal(readSessionApprovalMode([
    { type: "custom", customType: "pi-web:approval-mode", data: { version: 1, mode: "approve-for-me" } },
    { type: "custom", customType: "pi-web:approval-mode", data: { version: 2, mode: "full-access" } },
    { type: "custom", customType: "pi-web:approval-mode", data: { version: 1, mode: "full-access" } },
  ]), "full-access");
});

test("approval mode validation and persistence use the versioned custom entry", () => {
  assert.equal(isApprovalMode("ask"), true);
  assert.equal(isApprovalMode("always"), false);
  let appended;
  appendSessionApprovalMode({ appendCustomEntry(type, data) { appended = { type, data }; } }, "approve-for-me");
  assert.deepEqual(appended, {
    type: "pi-web:approval-mode",
    data: { version: 1, mode: "approve-for-me" },
  });
});
