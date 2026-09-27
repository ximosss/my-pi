import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const { injectCodexHostedWebSearch, resolveCodexWebSearchMode } = await createJiti(import.meta.url).import("./codex-web-search-extension.ts");

test("replaces the active web_search function marker with Codex's cached hosted tool", () => {
  const payload = {
    model: "gpt-5.6-sol",
    tools: [
      { type: "function", name: "read" },
      { type: "function", name: "web_search", parameters: { type: "object" } },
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
});

test("maps cached, indexed, live, and disabled modes to provider configuration", () => {
  const marker = { tools: [{ type: "function", name: "web_search" }] };
  assert.deepEqual(injectCodexHostedWebSearch(marker, "indexed").tools, [
    { type: "web_search", external_web_access: true, indexed_web_access: true },
  ]);
  assert.deepEqual(injectCodexHostedWebSearch(marker, "live").tools, [
    { type: "web_search", external_web_access: true },
  ]);
  assert.deepEqual(injectCodexHostedWebSearch(marker, "disabled").tools, []);
  assert.equal(resolveCodexWebSearchMode("invalid"), "cached");
});

test("does not expose hosted search when the web_search marker is inactive", () => {
  const payload = { tools: [{ type: "function", name: "read" }] };
  assert.equal(injectCodexHostedWebSearch(payload), payload);
  assert.equal(injectCodexHostedWebSearch({ model: "gpt-5.6-sol" }).model, "gpt-5.6-sol");
});
