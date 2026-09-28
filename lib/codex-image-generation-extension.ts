import type { ExtensionAPI, InlineExtension } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { CODEX_HOSTED_IMAGE_GENERATION_MARKER } from "./tool-presets";

const HOSTED_TOOL_NAME = "image_generation";

export type CodexImageGenerationMode = "disabled" | "enabled";

export function resolveCodexImageGenerationMode(
  value = process.env.PI_IMAGE_GENERATION_MODE,
): CodexImageGenerationMode {
  return value === "disabled" ? "disabled" : "enabled";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isImageGenerationMarkerTool(value: unknown): boolean {
  return isRecord(value)
    && value.type === "function"
    && value.name === CODEX_HOSTED_IMAGE_GENERATION_MARKER;
}

/**
 * Codex currently exposes image generation only for GPT models authenticated
 * through the ChatGPT-backed openai-codex provider. API-key OpenAI models use
 * provider "openai" and deliberately do not pass this gate.
 */
export function supportsCodexHostedImageGeneration(model: unknown): boolean {
  if (!isRecord(model)) return false;
  return model.provider === "openai-codex"
    && model.api === "openai-codex-responses"
    && typeof model.id === "string"
    && /^gpt(?:-|$)/i.test(model.id);
}

/** Replace Pi's registry marker with the provider-executed Responses tool. */
export function injectCodexHostedImageGeneration(
  payload: unknown,
  mode: CodexImageGenerationMode = "enabled",
): unknown {
  if (!isRecord(payload) || !Array.isArray(payload.tools)) return payload;
  if (!payload.tools.some(isImageGenerationMarkerTool)) return payload;

  const tools = payload.tools.filter((tool) => !isImageGenerationMarkerTool(tool));
  if (mode === "disabled") return { ...payload, tools };

  return {
    ...payload,
    tools: [
      ...tools,
      {
        type: HOSTED_TOOL_NAME,
        model: "gpt-image-2",
        output_format: "png",
        partial_images: 0,
      },
    ],
  };
}

export function createCodexImageGenerationExtension(
  mode: CodexImageGenerationMode = resolveCodexImageGenerationMode(),
): InlineExtension {
  return {
    name: "pi-web-codex-image-generation",
    hidden: true,
    factory(pi: ExtensionAPI) {
      pi.registerTool({
        name: CODEX_HOSTED_IMAGE_GENERATION_MARKER,
        label: "Image Generation",
        description: "Generate or edit images when a visual artifact would help. This provider-hosted tool is available only to GPT models using a ChatGPT Codex subscription.",
        parameters: Type.Object({}),
        async execute() {
          throw new Error("Native image generation requires a compatible OpenAI Codex Responses GPT model and ChatGPT subscription.");
        },
      });

      pi.on("before_provider_request", (event, ctx) => (
        injectCodexHostedImageGeneration(
          event.payload,
          supportsCodexHostedImageGeneration(ctx.model) ? mode : "disabled",
        )
      ));
    },
  };
}
