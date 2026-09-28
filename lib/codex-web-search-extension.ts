import type { ExtensionAPI, InlineExtension } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { CODEX_HOSTED_WEB_SEARCH_MARKER } from "./tool-presets";

const HOSTED_TOOL_NAME = "web_search";

export type CodexWebSearchMode = "disabled" | "cached" | "indexed" | "live";

export function resolveCodexWebSearchMode(value = process.env.PI_WEB_SEARCH_MODE): CodexWebSearchMode {
  if (value === "disabled" || value === "indexed" || value === "live") return value;
  return "cached";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isWebSearchMarkerTool(value: unknown): boolean {
  return isRecord(value)
    && value.type === "function"
    && value.name === CODEX_HOSTED_WEB_SEARCH_MARKER;
}

export function supportsCodexHostedWebSearch(model: unknown): boolean {
  if (!isRecord(model)) return false;
  return model.provider === "openai-codex"
    && model.api === "openai-codex-responses"
    && typeof model.id === "string"
    && /^gpt(?:-|$)/i.test(model.id);
}

/** Replace Pi's registry marker with the provider-executed Responses tool. */
export function injectCodexHostedWebSearch(
  payload: unknown,
  mode: CodexWebSearchMode = "cached",
): unknown {
  if (!isRecord(payload) || !Array.isArray(payload.tools)) return payload;
  if (!payload.tools.some(isWebSearchMarkerTool)) return payload;

  const tools = payload.tools.filter((tool) => !isWebSearchMarkerTool(tool));
  if (mode === "disabled") return { ...payload, tools };

  return {
    ...payload,
    tools: [
      ...tools,
      {
        type: HOSTED_TOOL_NAME,
        external_web_access: mode !== "cached",
        ...(mode === "indexed" ? { indexed_web_access: true } : {}),
      },
    ],
  };
}

export function createCodexWebSearchExtension(
  mode: CodexWebSearchMode = resolveCodexWebSearchMode(),
): InlineExtension {
  return {
    name: "pi-web-codex-web-search",
    hidden: true,
    factory(pi: ExtensionAPI) {
      pi.registerTool({
        name: CODEX_HOSTED_WEB_SEARCH_MARKER,
        label: "Web Search",
        description: "Search the web for current or external information, open result pages, and find text in a page. The provider executes this tool directly.",
        parameters: Type.Object({}),
        async execute() {
          throw new Error("Native web search is only available through a compatible OpenAI Codex Responses GPT model.");
        },
      });

      pi.on("before_provider_request", (event, ctx) => (
        injectCodexHostedWebSearch(
          event.payload,
          supportsCodexHostedWebSearch(ctx.model) ? mode : "disabled",
        )
      ));
    },
  };
}
