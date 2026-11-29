import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const { DEFAULT_SESSION_APPROVAL_MODE } = await createJiti(import.meta.url).import("./session-defaults.ts");

test("new chats default to Full Access", () => {
  assert.equal(DEFAULT_SESSION_APPROVAL_MODE, "full-access");
});
