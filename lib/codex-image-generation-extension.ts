import type {
  ExtensionAPI,
  InlineExtension,
  LoadExtensionsResult,
} from "@earendil-works/pi-coding-agent";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, extname, join, parse, resolve } from "node:path";
import { Type } from "typebox";
import { resolveCodexToolRuntime, runCodexResponsesRequest } from "./codex-responses-client";
import { canReadPath, canWritePath } from "./sandbox/path-policy";
import type { SandboxPolicy } from "./sandbox/types";

export const CODEX_IMAGE_GENERATION_EXTENSION_NAME = "pi-web-codex-image-generation";
export const CODEX_IMAGE_GENERATION_TOOL_NAME = "image_generation";
const HOST_EXTENSION_PATH = `<inline:${CODEX_IMAGE_GENERATION_EXTENSION_NAME}>`;
const MAX_INPUT_IMAGE_BYTES = 20 * 1024 * 1024;

export type CodexImageGenerationMode = "disabled" | "enabled";

export interface CodexImageGenerationExtensionOptions {
  mode?: CodexImageGenerationMode;
  sandboxPolicy?: SandboxPolicy;
  modelId?: string;
  fetchImpl?: typeof fetch;
}

export interface CodexImageGenerationToolDetails {
  kind: "pi-web-codex-image-generation";
  prompt: string;
  revisedPrompts: string[];
  savedPaths: string[];
}

export function resolveCodexImageGenerationMode(
  value = process.env.PI_IMAGE_GENERATION_MODE,
): CodexImageGenerationMode {
  return value === "disabled" ? "disabled" : "enabled";
}

function resolveUserPath(rawPath: string, cwd: string): string {
  const trimmed = rawPath.trim();
  const expanded = trimmed.startsWith("~/") ? resolve(homedir(), trimmed.slice(2)) : trimmed;
  return resolve(cwd, expanded);
}

function detectImageMimeType(filePath: string, bytes: Buffer): string {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "image/png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
    bytes.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  if (
    bytes.length >= 6 &&
    (bytes.subarray(0, 6).toString("ascii") === "GIF87a" ||
      bytes.subarray(0, 6).toString("ascii") === "GIF89a")
  ) {
    return "image/gif";
  }
  switch (extname(filePath).toLowerCase()) {
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".webp":
      return "image/webp";
    case ".gif":
      return "image/gif";
    case ".png":
    default:
      return "image/png";
  }
}

function indexedOutputPath(basePath: string, index: number, total: number): string {
  if (total <= 1 || index === 0) return basePath;
  const parsed = parse(basePath);
  return join(parsed.dir, `${parsed.name}-${index + 1}${parsed.ext || ".png"}`);
}

export function preferUserImageGenerationExtension(
  base: LoadExtensionsResult,
): LoadExtensionsResult {
  const hostExtensionIndex = base.extensions.findIndex(
    (extension) => extension.path === HOST_EXTENSION_PATH,
  );
  if (hostExtensionIndex < 0) return base;

  const userOwner = base.extensions
    .slice(0, hostExtensionIndex)
    .find((extension) => extension.tools.has(CODEX_IMAGE_GENERATION_TOOL_NAME));
  if (!userOwner) return base;

  return {
    ...base,
    extensions: base.extensions.filter((_, index) => index !== hostExtensionIndex),
    errors: base.errors.filter(
      (error) =>
        !(
          error.path === HOST_EXTENSION_PATH &&
          error.error ===
            `Tool "${CODEX_IMAGE_GENERATION_TOOL_NAME}" conflicts with ${userOwner.path}`
        ),
    ),
  };
}

export function createCodexImageGenerationExtension(
  modeOrOptions:
    | CodexImageGenerationMode
    | CodexImageGenerationExtensionOptions = resolveCodexImageGenerationMode(),
): InlineExtension {
  const options: CodexImageGenerationExtensionOptions =
    typeof modeOrOptions === "string" ? { mode: modeOrOptions } : modeOrOptions;
  const mode = options.mode ?? resolveCodexImageGenerationMode();
  const sandboxPolicy = options.sandboxPolicy;

  return {
    name: CODEX_IMAGE_GENERATION_EXTENSION_NAME,
    hidden: true,
    factory(pi: ExtensionAPI) {
      if (mode === "disabled") return;

      pi.registerTool({
        name: CODEX_IMAGE_GENERATION_TOOL_NAME,
        label: "Image Generation",
        description:
          "Generate or edit images using OpenAI Codex's hosted gpt-image-2 tool. Optionally pass local input_images paths to edit or reference existing images, and an optional output_path to save the generated PNG to disk.",
        parameters: Type.Object({
          prompt: Type.String({
            description: "Detailed description of the image to generate or edits to apply.",
          }),
          output_path: Type.Optional(
            Type.String({
              description:
                "Optional local file path (relative to cwd or absolute) to save the generated PNG.",
            }),
          ),
          input_images: Type.Optional(
            Type.Array(Type.String(), {
              description:
                "Optional local image file paths to use as visual references or edit inputs.",
            }),
          ),
        }),
        async execute(_toolCallId, params, signal, onUpdate, ctx) {
          const prompt = params.prompt.trim();
          if (!prompt) {
            throw new Error("image_generation requires a non-empty prompt.");
          }

          const sandboxActive = sandboxPolicy !== undefined && sandboxPolicy.mode !== "off";
          const outputPath = params.output_path?.trim()
            ? resolveUserPath(params.output_path, ctx.cwd)
            : null;
          if (outputPath && sandboxActive && !canWritePath(sandboxPolicy, outputPath)) {
            throw new Error(`Sandbox denied write access to output_path: ${outputPath}`);
          }

          const inputContent: Array<Record<string, unknown>> = [];
          for (const rawInputPath of params.input_images ?? []) {
            if (!rawInputPath.trim()) continue;
            const resolvedInputPath = resolveUserPath(rawInputPath, ctx.cwd);
            if (sandboxActive && !canReadPath(sandboxPolicy, resolvedInputPath)) {
              throw new Error(`Sandbox denied read access to input image: ${resolvedInputPath}`);
            }
            const info = await stat(resolvedInputPath);
            if (!info.isFile()) {
              throw new Error(`Input image path is not a file: ${resolvedInputPath}`);
            }
            if (info.size > MAX_INPUT_IMAGE_BYTES) {
              throw new Error(`Input image exceeds 20MB limit: ${resolvedInputPath}`);
            }
            const bytes = await readFile(resolvedInputPath);
            const mimeType = detectImageMimeType(resolvedInputPath, bytes);
            inputContent.push({
              type: "input_image",
              image_url: `data:${mimeType};base64,${bytes.toString("base64")}`,
            });
          }
          inputContent.push({ type: "input_text", text: prompt });

          const runtime = await resolveCodexToolRuntime(ctx, { modelId: options.modelId });
          onUpdate?.({
            content: [{ type: "text", text: "Generating image..." }],
            details: {
              kind: "pi-web-codex-image-generation",
              prompt,
              revisedPrompts: [],
              savedPaths: [],
            } satisfies CodexImageGenerationToolDetails,
          });

          const result = await runCodexResponsesRequest({
            runtime,
            instructions: [
              "You are an image generation tool executing on behalf of a coding assistant.",
              "Always invoke the image_generation tool to generate or edit the requested image.",
              "Keep any accompanying text brief.",
            ].join(" "),
            input: [{ role: "user", content: inputContent }],
            tools: [
              {
                type: "image_generation",
                model: "gpt-image-2",
                output_format: "png",
                partial_images: 0,
              },
            ],
            toolChoice: "auto",
            signal,
            fetchImpl: options.fetchImpl,
          });

          const completedImages = result.generatedImages.filter(
            (img): img is typeof img & { resultBase64: string } =>
              typeof img.resultBase64 === "string" && img.resultBase64.length > 0,
          );
          if (completedImages.length === 0) {
            const failureDetail = result.text || "Codex did not return a generated image.";
            throw new Error(`Image generation failed: ${failureDetail}`);
          }

          const savedPaths: string[] = [];
          if (outputPath) {
            for (let index = 0; index < completedImages.length; index += 1) {
              const targetPath = indexedOutputPath(outputPath, index, completedImages.length);
              if (sandboxActive && !canWritePath(sandboxPolicy, targetPath)) {
                throw new Error(`Sandbox denied write access to output_path: ${targetPath}`);
              }
              await mkdir(dirname(targetPath), { recursive: true });
              await writeFile(
                targetPath,
                Buffer.from(completedImages[index].resultBase64, "base64"),
              );
              savedPaths.push(targetPath);
            }
          }

          const revisedPrompts = completedImages
            .map((img) => img.revisedPrompt)
            .filter((value): value is string => typeof value === "string" && value.length > 0);

          const summaryLines: string[] = [
            `Generated ${completedImages.length} PNG image${completedImages.length === 1 ? "" : "s"}.`,
          ];
          if (savedPaths.length > 0) {
            summaryLines.push(`Saved to: ${savedPaths.join(", ")}`);
          }
          if (revisedPrompts.length > 0) {
            summaryLines.push(`Revised prompt: ${revisedPrompts.join(" | ")}`);
          }
          if (result.text) {
            summaryLines.push(result.text);
          }

          return {
            content: [
              { type: "text" as const, text: summaryLines.join("\n") },
              ...completedImages.map((img) => ({
                type: "image" as const,
                data: img.resultBase64,
                mimeType: "image/png",
              })),
            ],
            details: {
              kind: "pi-web-codex-image-generation",
              prompt,
              revisedPrompts,
              savedPaths,
            } satisfies CodexImageGenerationToolDetails,
          };
        },
      });
    },
  };
}
