import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const {
  createCodexImageGenerationExtension,
  injectCodexHostedImageGeneration,
  resolveCodexImageGenerationMode,
  supportsCodexHostedImageGeneration,
} = await createJiti(import.meta.url).import("./codex-image-generation-extension.ts");
const { CODEX_HOSTED_IMAGE_GENERATION_MARKER } = await createJiti(import.meta.url).import("./tool-presets.ts");

test("replaces the active image marker with Codex's hosted image tool", () => {
  const payload = {
    model: "gpt-5.6-sol",
    tools: [
      { type: "function", name: "read" },
      { type: "function", name: CODEX_HOSTED_IMAGE_GENERATION_MARKER, parameters: { type: "object" } },
    ],
  };

  assert.deepEqual(injectCodexHostedImageGeneration(payload), {
    model: "gpt-5.6-sol",
    tools: [
      { type: "function", name: "read" },
      {
        type: "image_generation",
        model: "gpt-image-2",
        output_format: "png",
        partial_images: 0,
      },
    ],
  });
  assert.equal(payload.tools[1].type, "function");
  assert.equal(payload.tools[1].name, CODEX_HOSTED_IMAGE_GENERATION_MARKER);
});

test("removes the marker when image generation is disabled", () => {
  const marker = { tools: [{ type: "function", name: CODEX_HOSTED_IMAGE_GENERATION_MARKER }] };
  assert.deepEqual(injectCodexHostedImageGeneration(marker, "disabled").tools, []);
  assert.equal(resolveCodexImageGenerationMode("invalid"), "enabled");
  assert.equal(resolveCodexImageGenerationMode("disabled"), "disabled");
});

test("does not replace a user extension's public image_generation tool", () => {
  const payload = {
    tools: [
      { type: "function", name: "image_generation" },
      { type: "function", name: CODEX_HOSTED_IMAGE_GENERATION_MARKER },
    ],
  };
  assert.deepEqual(injectCodexHostedImageGeneration(payload).tools, [
    { type: "function", name: "image_generation" },
    {
      type: "image_generation",
      model: "gpt-image-2",
      output_format: "png",
      partial_images: 0,
    },
  ]);

  const withoutMarker = { tools: [{ type: "function", name: "image_generation" }] };
  assert.equal(injectCodexHostedImageGeneration(withoutMarker), withoutMarker);
});

test("only ChatGPT-backed OpenAI Codex Responses GPT models support image generation", () => {
  assert.equal(supportsCodexHostedImageGeneration({
    provider: "openai-codex",
    api: "openai-codex-responses",
    id: "gpt-5.6-sol",
  }), true);
  assert.equal(supportsCodexHostedImageGeneration({
    provider: "openai-codex",
    api: "openai-codex-responses",
    id: "codex-mini-latest",
  }), false);
  assert.equal(supportsCodexHostedImageGeneration({
    provider: "openai",
    api: "openai-responses",
    id: "gpt-5.6-sol",
  }), false);
});

test("extension removes image generation from unsupported provider requests", () => {
  let handler;
  let registeredTool;
  createCodexImageGenerationExtension().factory({
    registerTool(tool) { registeredTool = tool; },
    on(event, callback) {
      if (event === "before_provider_request") handler = callback;
    },
  });

  assert.equal(registeredTool.name, CODEX_HOSTED_IMAGE_GENERATION_MARKER);
  const payload = {
    tools: [
      { type: "function", name: "read" },
      { type: "function", name: CODEX_HOSTED_IMAGE_GENERATION_MARKER },
    ],
  };
  assert.deepEqual(handler({ payload }, {
    model: { provider: "openai", api: "openai-responses", id: "gpt-test" },
  }), {
    tools: [{ type: "function", name: "read" }],
  });
  assert.deepEqual(handler({ payload }, {
    model: { provider: "openai-codex", api: "openai-codex-responses", id: "gpt-test" },
  }), {
    tools: [
      { type: "function", name: "read" },
      {
        type: "image_generation",
        model: "gpt-image-2",
        output_format: "png",
        partial_images: 0,
      },
    ],
  });
});
