import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const {
  createCodexWebSearchExtension,
  injectCodexHostedWebSearch,
  resolveCodexWebSearchMode,
  supportsCodexHostedWebSearch,
} = await createJiti(import.meta.url).import("./codex-web-search-extension.ts");
const { CODEX_HOSTED_WEB_SEARCH_MARKER } = await createJiti(import.meta.url).import("./tool-presets.ts");

test("replaces the active web_search function marker with Codex's cached hosted tool", () => {
  const payload = {
    model: "gpt-5.6-sol",
    tools: [
      { type: "function", name: "read" },
      { type: "function", name: CODEX_HOSTED_WEB_SEARCH_MARKER, parameters: { type: "object" } },
    ],
  };

  assert.deepEqual(injectCodexHostedWebSearch(payload), {
    model: "gpt-5.6-sol",
    tools: [
      { type: "function", name: "read" },
      { type: "web_search", external_web_access: false },
    ],
  });
  assert.equal(payload.tools[1].type, "function");
  assert.equal(payload.tools[1].name, CODEX_HOSTED_WEB_SEARCH_MARKER);
});

test("maps cached, indexed, live, and disabled modes to provider configuration", () => {
  const marker = { tools: [{ type: "function", name: CODEX_HOSTED_WEB_SEARCH_MARKER }] };
  assert.deepEqual(injectCodexHostedWebSearch(marker, "indexed").tools, [
    { type: "web_search", external_web_access: true, indexed_web_access: true },
  ]);
  assert.deepEqual(injectCodexHostedWebSearch(marker, "live").tools, [
    { type: "web_search", external_web_access: true },
  ]);
  assert.deepEqual(injectCodexHostedWebSearch(marker, "disabled").tools, []);
  assert.equal(resolveCodexWebSearchMode("invalid"), "cached");
});

test("does not replace a user extension's public web_search tool", () => {
  const payload = {
    tools: [
      { type: "function", name: "web_search" },
      { type: "function", name: CODEX_HOSTED_WEB_SEARCH_MARKER },
    ],
  };
  assert.deepEqual(injectCodexHostedWebSearch(payload).tools, [
    { type: "function", name: "web_search" },
    { type: "web_search", external_web_access: false },
  ]);

  const withoutMarker = { tools: [{ type: "function", name: "web_search" }] };
  assert.equal(injectCodexHostedWebSearch(withoutMarker), withoutMarker);
  assert.equal(injectCodexHostedWebSearch({ model: "gpt-5.6-sol" }).model, "gpt-5.6-sol");
});

test("only OpenAI Codex Responses GPT models support hosted search", () => {
  assert.equal(supportsCodexHostedWebSearch({
    provider: "openai-codex",
    api: "openai-codex-responses",
    id: "gpt-5.6-sol",
  }), true);
  assert.equal(supportsCodexHostedWebSearch({
    provider: "openai-codex",
    api: "openai-codex-responses",
    id: "codex-mini-latest",
  }), false);
  assert.equal(supportsCodexHostedWebSearch({
    provider: "openai",
    api: "openai-responses",
    id: "gpt-5.6-sol",
  }), false);
});

test("removes the internal marker from requests made by unsupported models", () => {
  let handler;
  let registeredTool;
  createCodexWebSearchExtension().factory({
    registerTool(tool) { registeredTool = tool; },
    on(event, callback) {
      if (event === "before_provider_request") handler = callback;
    },
  });

  assert.equal(registeredTool.name, CODEX_HOSTED_WEB_SEARCH_MARKER);
  const payload = {
    tools: [
      { type: "function", name: "read" },
      { type: "function", name: CODEX_HOSTED_WEB_SEARCH_MARKER },
    ],
  };
  assert.deepEqual(handler({ payload }, {
    model: { provider: "anthropic", api: "anthropic-messages", id: "claude-test" },
  }), {
    tools: [{ type: "function", name: "read" }],
  });
  assert.deepEqual(handler({ payload }, {
    model: { provider: "openai-codex", api: "openai-codex-responses", id: "gpt-test" },
  }), {
    tools: [
      { type: "function", name: "read" },
      { type: "web_search", external_web_access: false },
    ],
  });
});
