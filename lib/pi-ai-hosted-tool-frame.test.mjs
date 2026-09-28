import assert from "node:assert/strict";
import test from "node:test";
import {
  AssistantMessageFrameEncoder,
  reduceAssistantMessageFrames,
} from "@earendil-works/pi-ai/utils/assistant-message-frame";

function assistant() {
  return {
    role: "assistant",
    content: [],
    api: "openai-codex-responses",
    provider: "openai-codex",
    model: "test",
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: "stop",
    timestamp: 1,
  };
}

test("hosted tool calls survive assistant frame persistence", () => {
  const partial = assistant();
  const encoder = new AssistantMessageFrameEncoder();
  const frames = [encoder.encode({ type: "start", partial })];
  const hostedToolCall = {
    type: "hostedToolCall",
    id: "ws-1",
    name: "web_search",
    status: "in_progress",
  };
  partial.content.push(hostedToolCall);
  frames.push(encoder.encode({ type: "hostedtool_start", contentIndex: 0, partial }));
  Object.assign(hostedToolCall, {
    status: "completed",
    action: { type: "search", query: "Pi" },
    rawItem: { type: "web_search_call", id: "ws-1", status: "completed" },
  });
  frames.push(encoder.encode({
    type: "hostedtool_end",
    contentIndex: 0,
    hostedToolCall,
    partial,
  }));

  assert.deepEqual(reduceAssistantMessageFrames(frames).content, [hostedToolCall]);
});

test("hosted image generation survives assistant frame persistence", () => {
  const partial = assistant();
  const encoder = new AssistantMessageFrameEncoder();
  const frames = [encoder.encode({ type: "start", partial })];
  const hostedToolCall = {
    type: "hostedToolCall",
    id: "ig-1",
    name: "image_generation",
    status: "in_progress",
  };
  partial.content.push(hostedToolCall);
  frames.push(encoder.encode({ type: "hostedtool_start", contentIndex: 0, partial }));
  Object.assign(hostedToolCall, {
    status: "completed",
    rawItem: {
      type: "image_generation_call",
      id: "ig-1",
      status: "completed",
      revised_prompt: "A small orange robot",
      result: "YWJj",
    },
  });
  frames.push(encoder.encode({
    type: "hostedtool_end",
    contentIndex: 0,
    hostedToolCall,
    partial,
  }));

  assert.deepEqual(reduceAssistantMessageFrames(frames).content, [hostedToolCall]);
});

test("URL annotations survive assistant text frames", () => {
  const partial = assistant();
  const encoder = new AssistantMessageFrameEncoder();
  const frames = [encoder.encode({ type: "start", partial })];
  const text = { type: "text", text: "Pi" };
  partial.content.push(text);
  frames.push(encoder.encode({ type: "text_start", contentIndex: 0, partial }));
  text.annotations = [{ type: "url_citation", url: "https://example.com", title: "Example" }];
  frames.push(encoder.encode({
    type: "text_end",
    contentIndex: 0,
    content: text.text,
    annotations: text.annotations,
    partial,
  }));

  assert.deepEqual(reduceAssistantMessageFrames(frames).content, [text]);
});
