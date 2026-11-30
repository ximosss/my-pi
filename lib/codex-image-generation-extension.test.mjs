import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const {
  CODEX_IMAGE_GENERATION_EXTENSION_NAME,
  CODEX_IMAGE_GENERATION_TOOL_NAME,
  createCodexImageGenerationExtension,
  preferUserImageGenerationExtension,
  resolveCodexImageGenerationMode,
} = await createJiti(import.meta.url).import("./codex-image-generation-extension.ts");

function makeJwt(accountId = "acct_img") {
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

function fakeContext(cwd) {
  return {
    cwd,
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
  };
}

test("resolves image generation mode with enabled default", () => {
  assert.equal(resolveCodexImageGenerationMode(undefined), "enabled");
  assert.equal(resolveCodexImageGenerationMode("other"), "enabled");
  assert.equal(resolveCodexImageGenerationMode("disabled"), "disabled");
});

test("skips registering image_generation when mode is disabled", () => {
  const registered = [];
  createCodexImageGenerationExtension("disabled").factory({
    registerTool: (tool) => registered.push(tool),
  });
  assert.deepEqual(registered, []);
});

test("prefers a user extension that already registers image_generation", () => {
  const hostPath = `<inline:${CODEX_IMAGE_GENERATION_EXTENSION_NAME}>`;
  const userExt = {
    path: "/user/img.ts",
    tools: new Map([[CODEX_IMAGE_GENERATION_TOOL_NAME, {}]]),
  };
  const hostExt = { path: hostPath, tools: new Map([[CODEX_IMAGE_GENERATION_TOOL_NAME, {}]]) };
  const base = {
    extensions: [userExt, hostExt],
    errors: [
      {
        path: hostPath,
        error: `Tool "${CODEX_IMAGE_GENERATION_TOOL_NAME}" conflicts with /user/img.ts`,
      },
    ],
  };

  const resolved = preferUserImageGenerationExtension(base);
  assert.deepEqual(resolved.extensions, [userExt]);
  assert.deepEqual(resolved.errors, []);
});

test("generates an image via Codex Responses, encodes input_images, and saves output_path", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pi-codex-img-"));
  try {
    const refPath = join(dir, "ref.png");
    const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    await writeFile(refPath, pngSignature);

    let registeredTool = null;
    const capturedBodies = [];
    const outputPngBytes = Buffer.from("fake-png-output");
    const outputBase64 = outputPngBytes.toString("base64");

    createCodexImageGenerationExtension({
      mode: "enabled",
      fetchImpl: async (_url, init) => {
        capturedBodies.push(JSON.parse(String(init.body)));
        return makeSseResponse([
          {
            type: "response.output_item.done",
            item: {
              type: "image_generation_call",
              id: "ig_1",
              status: "completed",
              revised_prompt: "A warm studio render of a red teapot",
              result: outputBase64,
            },
          },
          { type: "response.completed", response: { status: "completed", output: [] } },
        ]);
      },
    }).factory({
      registerTool(tool) {
        registeredTool = tool;
      },
    });

    assert.equal(registeredTool.name, "image_generation");

    const result = await registeredTool.execute(
      "call_img_1",
      {
        prompt: "Make the teapot red",
        input_images: ["ref.png"],
        output_path: "out/teapot.png",
      },
      undefined,
      undefined,
      fakeContext(dir),
    );

    assert.equal(capturedBodies.length, 1);
    assert.deepEqual(capturedBodies[0].tools, [
      {
        type: "image_generation",
        model: "gpt-image-2",
        output_format: "png",
        partial_images: 0,
      },
    ]);
    assert.equal(capturedBodies[0].input[0].content[0].type, "input_image");
    assert.match(capturedBodies[0].input[0].content[0].image_url, /^data:image\/png;base64,/);
    assert.equal(capturedBodies[0].input[0].content[1].text, "Make the teapot red");

    assert.equal(result.content.length, 2);
    assert.equal(result.content[0].type, "text");
    assert.match(result.content[0].text, /Generated 1 PNG image/);
    assert.match(result.content[0].text, /A warm studio render of a red teapot/);
    assert.deepEqual(result.content[1], {
      type: "image",
      data: outputBase64,
      mimeType: "image/png",
    });

    const written = await readFile(join(dir, "out/teapot.png"));
    assert.deepEqual(written, outputPngBytes);
    assert.deepEqual(result.details.savedPaths, [join(dir, "out/teapot.png")]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("enforces read-only sandbox policy on output_path before calling Codex", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pi-codex-img-ro-"));
  try {
    let registeredTool = null;
    let fetchCalled = false;
    createCodexImageGenerationExtension({
      mode: "enabled",
      sandboxPolicy: {
        mode: "read-only",
        network: false,
        projectRoot: dir,
      },
      fetchImpl: async () => {
        fetchCalled = true;
        throw new Error("should not be called");
      },
    }).factory({
      registerTool(tool) {
        registeredTool = tool;
      },
    });

    await assert.rejects(
      () =>
        registeredTool.execute(
          "call_img_ro",
          { prompt: "Draw a cube", output_path: "cube.png" },
          undefined,
          undefined,
          fakeContext(dir),
        ),
      /Sandbox denied write access/,
    );
    assert.equal(fetchCalled, false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
