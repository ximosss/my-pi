import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const { isNonRenderedSystemMessage, reconcileDeliveredUserMessage, userMessageKey } =
  await createJiti(import.meta.url).import("./prompt-recovery.ts");

function textMessage(content) {
  return { role: "user", content, timestamp: 1 };
}

test("builds stable keys for matching optimistic text messages", () => {
  assert.equal(
    userMessageKey(textMessage("repeat this")),
    userMessageKey(textMessage("repeat this")),
  );
  assert.notEqual(userMessageKey(textMessage("first")), userMessageKey(textMessage("second")));
});

test("includes attached images in optimistic message keys", () => {
  const submitted = {
    role: "user",
    content: [
      { type: "text", text: "inspect" },
      { type: "image", source: { type: "base64", media_type: "image/png", data: "AQID" } },
    ],
    timestamp: 1,
  };
  const differentImage = {
    ...submitted,
    content: [
      { type: "text", text: "inspect" },
      { type: "image", source: { type: "base64", media_type: "image/png", data: "BAUG" } },
    ],
  };
  assert.notEqual(userMessageKey(submitted), userMessageKey(differentImage));
});

test("reconciles optimistic first user message even when a system message precedes delivery", () => {
  const optimistic = textMessage("hello");
  const system = { role: "system", content: "" };
  const delivered = { role: "user", content: [{ type: "text", text: "hello" }], timestamp: 2 };

  assert.equal(isNonRenderedSystemMessage(system), true);
  assert.equal(isNonRenderedSystemMessage(optimistic), false);

  const direct = reconcileDeliveredUserMessage([optimistic], delivered, userMessageKey(optimistic));
  assert.deepEqual(direct, [optimistic]);

  const withSystem = reconcileDeliveredUserMessage(
    [optimistic, system],
    delivered,
    userMessageKey(optimistic),
  );
  assert.deepEqual(withSystem, [optimistic, system]);

  const expanded = {
    role: "user",
    content: [{ type: "text", text: "expanded prompt" }],
    timestamp: 2,
  };
  const replaced = reconcileDeliveredUserMessage(
    [optimistic],
    expanded,
    userMessageKey(optimistic),
  );
  assert.deepEqual(replaced, [expanded]);
});

test("appends later queued user messages with identical text after an assistant reply", () => {
  const firstUser = textMessage("continue");
  const assistant = { role: "assistant", content: [{ type: "text", text: "working" }] };
  const queued = { role: "user", content: [{ type: "text", text: "continue" }], timestamp: 3 };

  const next = reconcileDeliveredUserMessage(
    [firstUser, assistant],
    queued,
    userMessageKey(firstUser),
  );
  assert.deepEqual(next, [firstUser, assistant, queued]);
});
