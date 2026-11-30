import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const {
  CODEX_WEB_SEARCH_EXTENSION_NAME,
  CODEX_WEB_SEARCH_TOOL_NAME,
  createCodexWebSearchExtension,
  formatCodexWebSearchResult,
  preferUserWebSearchExtension,
  resolveCodexWebSearchMode,
} = await createJiti(import.meta.url).import("./codex-web-search-extension.ts");

function makeJwt(accountId = "acct_search") {
  const header = Buffer.from(JSON.stringify({ alg: "none" })).toString("base64url");
  const body = Buffer.from(
    JSON.stringify({
      "https://api.openai.com/auth": { chatgpt_account_id: accountId },
    }),
  ).toString("base64url");
  return `${header}.${body}.sig`;
}

function makeSseResponse(events) {
  const encoder = new TextEncoder();
  const payload = events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(payload));
        controller.close();
      },
    }),
    {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    },
  );
}

test("resolves Codex web search modes with cached default", () => {
  assert.equal(resolveCodexWebSearchMode(undefined), "cached");
  assert.equal(resolveCodexWebSearchMode("unknown"), "cached");
  assert.equal(resolveCodexWebSearchMode("disabled"), "disabled");
  assert.equal(resolveCodexWebSearchMode("indexed"), "indexed");
  assert.equal(resolveCodexWebSearchMode("live"), "live");
});

test("skips registering web_search when mode is disabled", () => {
  const registered = [];
  createCodexWebSearchExtension("disabled").factory({
    registerTool: (tool) => registered.push(tool),
  });
  assert.deepEqual(registered, []);
});

test("prefers a user extension that already registers web_search", () => {
  const hostPath = `<inline:${CODEX_WEB_SEARCH_EXTENSION_NAME}>`;
  const userExt = { path: "/user/search.ts", tools: new Map([[CODEX_WEB_SEARCH_TOOL_NAME, {}]]) };
  const hostExt = { path: hostPath, tools: new Map([[CODEX_WEB_SEARCH_TOOL_NAME, {}]]) };
  const base = {
    extensions: [userExt, hostExt],
    errors: [
      {
        path: hostPath,
        error: `Tool "${CODEX_WEB_SEARCH_TOOL_NAME}" conflicts with /user/search.ts`,
      },
      { path: "/other.ts", error: "unrelated" },
    ],
  };

  const resolved = preferUserWebSearchExtension(base);
  assert.deepEqual(resolved.extensions, [userExt]);
  assert.deepEqual(resolved.errors, [{ path: "/other.ts", error: "unrelated" }]);
});

test("executes web_search via Codex Responses and returns grounded sources", async () => {
  let registeredTool = null;
  const capturedBodies = [];
  const updates = [];

  const ext = createCodexWebSearchExtension({
    mode: "live",
    fetchImpl: async (_url, init) => {
      capturedBodies.push(JSON.parse(String(init.body)));
      return makeSseResponse([
        {
          type: "response.output_item.done",
          item: {
            type: "web_search_call",
            id: "ws_1",
            status: "completed",
            action: { type: "search", query: "Node 22 release notes" },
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
                text: "Node.js 22 entered LTS in October 2024.",
                annotations: [
                  {
                    type: "url_citation",
                    url: "https://nodejs.org/en/blog",
                    title: "Node.js Blog",
                  },
                  {
                    type: "url_citation",
                    url: "https://nodejs.org/en/blog",
                    title: "Node.js Blog",
                  },
                ],
              },
            ],
          },
        },
        { type: "response.completed", response: { status: "completed", output: [] } },
      ]);
    },
  });

  ext.factory({
    registerTool(tool) {
      registeredTool = tool;
    },
  });

  assert.equal(registeredTool.name, "web_search");

  const result = await registeredTool.execute(
    "call_1",
    { query: "Node 22 LTS date", domains: ["nodejs.org"] },
    undefined,
    (update) => updates.push(update),
    {
      cwd: "/tmp",
      model: { provider: "anthropic", api: "anthropic-messages", id: "claude-sonnet-4-6" },
      modelRegistry: {
        getAll: () => [
          {
            provider: "openai-codex",
            api: "openai-codex-responses",
            id: "gpt-5.5",
            baseUrl: "https://chatgpt.com/backend-api",
          },
        ],
        getApiKeyAndHeaders: async () => ({ ok: true, apiKey: makeJwt() }),
      },
    },
  );

  assert.equal(capturedBodies.length, 1);
  assert.deepEqual(capturedBodies[0].tools, [{ type: "web_search", external_web_access: true }]);
  assert.match(capturedBodies[0].input[0].content[0].text, /nodejs\.org/);
  assert.ok(updates.length >= 1);
  assert.match(result.content[0].text, /Node\.js 22 entered LTS/);
  assert.match(
    result.content[0].text,
    /Sources:\n- \[Node\.js Blog\]\(https:\/\/nodejs\.org\/en\/blog\)/,
  );
  assert.equal(result.details.kind, "pi-web-codex-web-search");
  assert.equal(result.details.citations.length, 1);
});

test("falls back to open_page URLs when no annotations are present", () => {
  const formatted = formatCodexWebSearchResult({
    text: "Answer",
    annotations: [],
    webSearchActions: [{ type: "open_page", url: "https://example.org/spec" }],
    generatedImages: [],
  });
  assert.equal(formatted, "Answer\n\nSources:\n- https://example.org/spec");
});
