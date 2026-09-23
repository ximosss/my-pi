import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const { visibleSideConversationContext } = await createJiti(import.meta.url).import("./side-display.ts");

test("an empty side conversation hides all inherited messages and its boundary", () => {
  const messages = [
    { role: "user", content: "main question" },
    { role: "assistant", content: [{ type: "text", text: "main answer" }] },
    { role: "custom", customType: "my-pi:side-boundary", content: "internal boundary" },
  ];
  assert.deepEqual(visibleSideConversationContext(messages, ["user", "assistant", "boundary"]), {
    messages: [],
    entryIds: [],
  });
});

test("a prompted side conversation displays only messages after the newest boundary", () => {
  const prompt = { role: "user", content: "side question" };
  const answer = { role: "assistant", content: [{ type: "text", text: "side answer" }] };
  const messages = [
    { role: "custom", customType: "my-pi:side-boundary", content: "old boundary" },
    { role: "user", content: "old side question" },
    { role: "custom", customType: "my-pi:side-boundary", content: "current boundary" },
    prompt,
    answer,
  ];
  assert.deepEqual(visibleSideConversationContext(messages, ["b1", "old", "b2", "prompt", "answer"]), {
    messages: [prompt, answer],
    entryIds: ["prompt", "answer"],
  });
});

test("a tail already beyond the boundary remains visible", () => {
  const messages = [{ role: "user", content: "side question" }];
  const entryIds = ["prompt"];
  const result = visibleSideConversationContext(messages, entryIds);
  assert.equal(result.messages, messages);
  assert.equal(result.entryIds, entryIds);
});
