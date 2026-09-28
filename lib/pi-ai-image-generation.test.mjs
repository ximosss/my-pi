import assert from "node:assert/strict";
import test from "node:test";
import {
  convertResponsesMessages,
  processResponsesStream,
} from "../node_modules/@earendil-works/pi-ai/dist/api/openai-responses-shared.js";

function assistant() {
  return {
    role: "assistant",
    content: [],
    api: "openai-codex-responses",
    provider: "openai-codex",
    model: "gpt-test",
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: "pending",
    timestamp: 1,
  };
}

function model() {
  return {
    id: "gpt-test",
    name: "GPT Test",
    api: "openai-codex-responses",
    provider: "openai-codex",
    baseUrl: "https://chatgpt.com/backend-api/codex",
    reasoning: true,
    input: ["text", "image"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 100000,
    maxTokens: 10000,
  };
}

test("Responses image_generation_call becomes a replayable hosted tool block", async () => {
  const item = {
    type: "image_generation_call",
    id: "ig-1",
    status: "completed",
    revised_prompt: "A small orange robot",
    result: "YWJj",
  };
  async function* providerEvents() {
    yield { type: "response.created", response: { id: "resp-1" } };
    yield {
      type: "response.output_item.added",
      output_index: 0,
      item: { ...item, status: "in_progress", result: null },
    };
    yield { type: "response.output_item.done", output_index: 0, item };
    yield {
      type: "response.completed",
      response: {
        id: "resp-1",
        status: "completed",
        output: [item],
        usage: {
          input_tokens: 1,
          output_tokens: 1,
          total_tokens: 2,
          input_tokens_details: { cached_tokens: 0 },
          output_tokens_details: { reasoning_tokens: 0 },
        },
      },
    };
  }

  const output = assistant();
  const events = [];
  await processResponsesStream(providerEvents(), output, { push: (event) => events.push(event) }, model());

  assert.deepEqual(output.content, [{
    type: "hostedToolCall",
    id: "ig-1",
    name: "image_generation",
    status: "completed",
    rawItem: item,
  }]);
  assert.deepEqual(events.map((event) => event.type), ["hostedtool_start", "hostedtool_end"]);

  const replay = convertResponsesMessages(model(), {
    systemPrompt: "",
    messages: [output],
    tools: [],
  }, new Set(["openai-codex"]));
  assert.deepEqual(replay, [item]);
});
