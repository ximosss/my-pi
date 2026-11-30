import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const {
  extractCodexAccountId,
  resolveCodexResponsesUrl,
  resolveCodexToolRuntime,
  runCodexResponsesRequest,
  selectCodexToolModel,
  supportsCodexResponsesModel,
} = await createJiti(import.meta.url).import("./codex-responses-client.ts");

function makeJwt(payload) {
  const header = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${header}.${body}.sig`;
}

function makeSseResponse(events) {
  const encoder = new TextEncoder();
  const payload = events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(payload));
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
}

test("normalizes Codex Responses URLs", () => {
  assert.equal(resolveCodexResponsesUrl(), "https://chatgpt.com/backend-api/codex/responses");
  assert.equal(
    resolveCodexResponsesUrl("https://chatgpt.com/backend-api/"),
    "https://chatgpt.com/backend-api/codex/responses",
  );
  assert.equal(
    resolveCodexResponsesUrl("https://chatgpt.com/backend-api/codex"),
    "https://chatgpt.com/backend-api/codex/responses",
  );
  assert.equal(
    resolveCodexResponsesUrl("https://chatgpt.com/backend-api/codex/responses/"),
    "https://chatgpt.com/backend-api/codex/responses",
  );
});

test("extracts chatgpt_account_id from JWT access tokens", () => {
  const token = makeJwt({
    "https://api.openai.com/auth": { chatgpt_account_id: "acct_123" },
  });
  assert.equal(extractCodexAccountId(token), "acct_123");
  assert.throws(() => extractCodexAccountId("not-a-jwt"), /OpenAI Codex token is invalid/);
});

test("selects active Codex GPT model or falls back to registry when another provider is active", () => {
  const claude = { provider: "anthropic", api: "anthropic-messages", id: "claude-sonnet-4-6" };
  const spark = {
    provider: "openai-codex",
    api: "openai-codex-responses",
    id: "gpt-5.3-codex-spark",
    baseUrl: "https://chatgpt.com/backend-api",
  };
  const gpt55 = {
    provider: "openai-codex",
    api: "openai-codex-responses",
    id: "gpt-5.5",
    baseUrl: "https://chatgpt.com/backend-api",
  };
  const gpt56 = {
    provider: "openai-codex",
    api: "openai-codex-responses",
    id: "gpt-5.6-luna",
    baseUrl: "https://chatgpt.com/backend-api",
  };

  assert.equal(supportsCodexResponsesModel(gpt55), true);
  assert.equal(supportsCodexResponsesModel(claude), false);

  assert.equal(
    selectCodexToolModel({ model: gpt56, modelRegistry: { getAll: () => [spark, gpt55, gpt56] } })
      .modelId,
    "gpt-5.6-luna",
  );
  assert.equal(
    selectCodexToolModel({ model: claude, modelRegistry: { getAll: () => [spark, gpt55, gpt56] } })
      .modelId,
    "gpt-5.5",
  );
  assert.equal(
    selectCodexToolModel({ model: claude, modelRegistry: { getAll: () => [spark, gpt56] } })
      .modelId,
    "gpt-5.6-luna",
  );
  assert.equal(
    selectCodexToolModel(
      { model: claude, modelRegistry: { getAll: () => [spark, gpt55] } },
      "gpt-5.3-codex-spark",
    ).modelId,
    "gpt-5.3-codex-spark",
  );
});

test("resolves Codex auth headers even when the main chat uses a non-Codex model", async () => {
  const token = makeJwt({
    "https://api.openai.com/auth": { chatgpt_account_id: "acct_cross" },
  });
  const gpt55 = {
    provider: "openai-codex",
    api: "openai-codex-responses",
    id: "gpt-5.5",
    baseUrl: "https://chatgpt.com/backend-api",
  };
  const runtime = await resolveCodexToolRuntime({
    model: { provider: "anthropic", api: "anthropic-messages", id: "claude-sonnet-4-6" },
    modelRegistry: {
      getAll: () => [gpt55],
      getApiKeyAndHeaders: async () => ({ ok: true, apiKey: token }),
    },
  });

  assert.equal(runtime.modelId, "gpt-5.5");
  assert.equal(runtime.url, "https://chatgpt.com/backend-api/codex/responses");
  assert.equal(runtime.headers.get("Authorization"), `Bearer ${token}`);
  assert.equal(runtime.headers.get("chatgpt-account-id"), "acct_cross");
  assert.equal(runtime.headers.get("OpenAI-Beta"), "responses=experimental");
});

test("parses SSE web search actions, citations, and generated images", async () => {
  const progressEvents = [];
  const runtime = {
    modelId: "gpt-5.5",
    url: "https://chatgpt.com/backend-api/codex/responses",
    headers: new Headers({ "content-type": "application/json" }),
  };

  const result = await runCodexResponsesRequest({
    runtime,
    instructions: "Test",
    input: [{ role: "user", content: [{ type: "input_text", text: "Hi" }] }],
    tools: [{ type: "web_search", external_web_access: true }],
    onProgress: (event) => progressEvents.push(event),
    fetchImpl: async () =>
      makeSseResponse([
        {
          type: "response.output_item.added",
          item: { type: "web_search_call", id: "ws_1", status: "in_progress" },
        },
        {
          type: "response.output_item.done",
          item: {
            type: "web_search_call",
            id: "ws_1",
            status: "completed",
            action: { type: "search", query: "pi coding agent" },
          },
        },
        {
          type: "response.output_item.done",
          item: {
            type: "image_generation_call",
            id: "ig_1",
            status: "completed",
            revised_prompt: "A sunny lighthouse",
            result: "YWJj",
          },
        },
        {
          type: "response.output_item.done",
          item: {
            type: "message",
            id: "msg_1",
            content: [
              {
                type: "output_text",
                text: "Summary text",
                annotations: [
                  {
                    type: "url_citation",
                    url: "https://example.com/docs",
                    title: "Example Docs",
                  },
                ],
              },
            ],
          },
        },
        {
          type: "response.completed",
          response: { status: "completed", output: [] },
        },
      ]),
  });

  assert.equal(result.text, "Summary text");
  assert.deepEqual(result.annotations, [
    {
      type: "url_citation",
      url: "https://example.com/docs",
      title: "Example Docs",
    },
  ]);
  assert.deepEqual(result.webSearchActions, [{ type: "search", query: "pi coding agent" }]);
  assert.deepEqual(result.generatedImages, [
    {
      id: "ig_1",
      status: "completed",
      revisedPrompt: "A sunny lighthouse",
      resultBase64: "YWJj",
    },
  ]);
  assert.ok(progressEvents.length >= 2);
});

test("formats friendly ChatGPT rate limit errors on HTTP 429", async () => {
  const runtime = {
    modelId: "gpt-5.5",
    url: "https://chatgpt.com/backend-api/codex/responses",
    headers: new Headers(),
  };

  await assert.rejects(
    () =>
      runCodexResponsesRequest({
        runtime,
        instructions: "Test",
        input: [],
        tools: [],
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              error: { code: "usage_limit_reached", plan_type: "PLUS" },
            }),
            { status: 429 },
          ),
      }),
    /ChatGPT usage limit \(plus plan\)/,
  );
});
