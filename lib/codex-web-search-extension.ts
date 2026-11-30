import type {
  ExtensionAPI,
  InlineExtension,
  LoadExtensionsResult,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import {
  resolveCodexToolRuntime,
  runCodexResponsesRequest,
  type CodexResponsesProgressEvent,
  type CodexResponsesResult,
  type CodexUrlCitation,
} from "./codex-responses-client";
import type { WebSearchAction } from "./types";

export const CODEX_WEB_SEARCH_EXTENSION_NAME = "pi-web-codex-web-search";
export const CODEX_WEB_SEARCH_TOOL_NAME = "web_search";
const HOST_EXTENSION_PATH = `<inline:${CODEX_WEB_SEARCH_EXTENSION_NAME}>`;

export type CodexWebSearchMode = "disabled" | "cached" | "indexed" | "live";

export interface CodexWebSearchExtensionOptions {
  mode?: CodexWebSearchMode;
  modelId?: string;
  fetchImpl?: typeof fetch;
}

export interface CodexWebSearchToolDetails {
  kind: "pi-web-codex-web-search";
  query: string;
  mode: Exclude<CodexWebSearchMode, "disabled">;
  actions: WebSearchAction[];
  citations: CodexUrlCitation[];
}

export function resolveCodexWebSearchMode(
  value = process.env.PI_WEB_SEARCH_MODE,
): CodexWebSearchMode {
  if (value === "disabled" || value === "indexed" || value === "live") return value;
  return "cached";
}

function buildWebSearchToolSpec(
  mode: Exclude<CodexWebSearchMode, "disabled">,
): Record<string, unknown> {
  return {
    type: "web_search",
    external_web_access: mode !== "cached",
    ...(mode === "indexed" ? { indexed_web_access: true } : {}),
  };
}

function formatProgressText(event: CodexResponsesProgressEvent): string | null {
  if (event.type !== "web_search") return null;
  const action = event.action;
  if (action?.type === "search") {
    const query =
      typeof action.query === "string"
        ? action.query
        : Array.isArray(action.queries)
          ? action.queries.filter((q): q is string => typeof q === "string").join(", ")
          : "";
    return query ? `Searching the web: ${query}` : "Searching the web...";
  }
  if (action?.type === "open_page" && typeof action.url === "string") {
    return `Opening page: ${action.url}`;
  }
  if (action?.type === "find_in_page" && typeof action.url === "string") {
    const pattern = typeof action.pattern === "string" ? action.pattern : "";
    return pattern ? `Searching in ${action.url}: ${pattern}` : `Searching in ${action.url}`;
  }
  return "Searching the web...";
}

export function formatCodexWebSearchResult(result: CodexResponsesResult): string {
  const sections: string[] = [];
  if (result.text) {
    sections.push(result.text);
  }

  const sources: Array<{ url: string; title?: string }> = [];
  const seenUrls = new Set<string>();
  for (const citation of result.annotations) {
    if (!citation.url || seenUrls.has(citation.url)) continue;
    seenUrls.add(citation.url);
    sources.push({ url: citation.url, title: citation.title });
  }
  if (sources.length === 0) {
    for (const action of result.webSearchActions) {
      if (
        (action.type === "open_page" || action.type === "find_in_page") &&
        typeof action.url === "string" &&
        action.url &&
        !seenUrls.has(action.url)
      ) {
        seenUrls.add(action.url);
        sources.push({ url: action.url });
      }
    }
  }

  if (sources.length > 0) {
    const lines = sources.map((source) =>
      source.title ? `- [${source.title}](${source.url})` : `- ${source.url}`,
    );
    sections.push(`Sources:\n${lines.join("\n")}`);
  }

  if (sections.length === 0) {
    return "No web search results were returned.";
  }
  return sections.join("\n\n");
}

export function preferUserWebSearchExtension(base: LoadExtensionsResult): LoadExtensionsResult {
  const hostExtensionIndex = base.extensions.findIndex(
    (extension) => extension.path === HOST_EXTENSION_PATH,
  );
  if (hostExtensionIndex < 0) return base;

  const userOwner = base.extensions
    .slice(0, hostExtensionIndex)
    .find((extension) => extension.tools.has(CODEX_WEB_SEARCH_TOOL_NAME));
  if (!userOwner) return base;

  return {
    ...base,
    extensions: base.extensions.filter((_, index) => index !== hostExtensionIndex),
    errors: base.errors.filter(
      (error) =>
        !(
          error.path === HOST_EXTENSION_PATH &&
          error.error === `Tool "${CODEX_WEB_SEARCH_TOOL_NAME}" conflicts with ${userOwner.path}`
        ),
    ),
  };
}

export function createCodexWebSearchExtension(
  modeOrOptions: CodexWebSearchMode | CodexWebSearchExtensionOptions = resolveCodexWebSearchMode(),
): InlineExtension {
  const options: CodexWebSearchExtensionOptions =
    typeof modeOrOptions === "string" ? { mode: modeOrOptions } : modeOrOptions;
  const mode = options.mode ?? resolveCodexWebSearchMode();

  return {
    name: CODEX_WEB_SEARCH_EXTENSION_NAME,
    hidden: true,
    factory(pi: ExtensionAPI) {
      if (mode === "disabled") return;

      pi.registerTool({
        name: CODEX_WEB_SEARCH_TOOL_NAME,
        label: "Web Search",
        description:
          "Search the web for current or external information using OpenAI Codex's hosted web search. Returns a grounded answer with source URLs.",
        parameters: Type.Object({
          query: Type.String({
            description: "The search query or question to research on the web.",
          }),
          domains: Type.Optional(
            Type.Array(Type.String(), {
              description:
                'Optional list of domains to prioritize (for example, ["docs.python.org"]).',
            }),
          ),
        }),
        async execute(_toolCallId, params, signal, onUpdate, ctx) {
          const query = params.query.trim();
          if (!query) {
            throw new Error("web_search requires a non-empty query.");
          }

          const domains = (params.domains ?? []).map((domain) => domain.trim()).filter(Boolean);

          const runtime = await resolveCodexToolRuntime(ctx, { modelId: options.modelId });
          onUpdate?.({
            content: [{ type: "text", text: `Searching the web: ${query}` }],
            details: {
              kind: "pi-web-codex-web-search",
              query,
              mode,
              actions: [],
              citations: [],
            } satisfies CodexWebSearchToolDetails,
          });

          const prompt =
            domains.length > 0
              ? `Search the web to answer the following query. Prioritize these domains when relevant: ${domains.join(", ")}.\n\nQuery: ${query}`
              : query;

          const result = await runCodexResponsesRequest({
            runtime,
            instructions: [
              "You are a web search tool executing on behalf of a coding assistant.",
              "Always use the web_search tool to look up current, accurate information before answering.",
              "Return a concise, factual summary with relevant details, versions, dates, and URLs.",
              "Do not fabricate facts or sources that were not verified via web_search.",
            ].join(" "),
            input: [
              {
                role: "user",
                content: [{ type: "input_text", text: prompt }],
              },
            ],
            tools: [buildWebSearchToolSpec(mode)],
            toolChoice: "auto",
            signal,
            fetchImpl: options.fetchImpl,
            onProgress(event) {
              const progressText = formatProgressText(event);
              if (!progressText) return;
              onUpdate?.({
                content: [{ type: "text", text: progressText }],
                details: {
                  kind: "pi-web-codex-web-search",
                  query,
                  mode,
                  actions: event.type === "web_search" && event.action ? [event.action] : [],
                  citations: [],
                } satisfies CodexWebSearchToolDetails,
              });
            },
          });

          const text = formatCodexWebSearchResult(result);
          return {
            content: [{ type: "text", text }],
            details: {
              kind: "pi-web-codex-web-search",
              query,
              mode,
              actions: result.webSearchActions,
              citations: result.annotations,
            } satisfies CodexWebSearchToolDetails,
          };
        },
      });
    },
  };
}
