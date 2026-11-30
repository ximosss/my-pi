import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { WebSearchAction } from "./types";

const DEFAULT_CODEX_BASE_URL = "https://chatgpt.com/backend-api";
const DEFAULT_CODEX_TOOL_MODEL = "gpt-5.5";
const JWT_CLAIM_PATH = "https://api.openai.com/auth";
const DEFAULT_TIMEOUT_MS = 180_000;

export interface CodexUrlCitation {
  type: "url_citation";
  url: string;
  title?: string;
  start_index?: number;
  end_index?: number;
}

export interface CodexGeneratedImage {
  id: string;
  status?: string;
  resultBase64?: string;
  revisedPrompt?: string;
}

export interface CodexResponsesResult {
  text: string;
  annotations: CodexUrlCitation[];
  webSearchActions: WebSearchAction[];
  generatedImages: CodexGeneratedImage[];
}

export type CodexResponsesProgressEvent =
  | { type: "web_search"; action?: WebSearchAction; status?: string }
  | { type: "image_generation"; status?: string };

export interface CodexModelLike {
  provider?: unknown;
  api?: unknown;
  id?: unknown;
  baseUrl?: unknown;
  headers?: Record<string, string>;
}

export interface ResolvedCodexRuntime {
  modelId: string;
  url: string;
  headers: Headers;
}

export interface CodexResponsesRequestOptions {
  runtime: ResolvedCodexRuntime;
  instructions: string;
  input: Array<Record<string, unknown>>;
  tools: Array<Record<string, unknown>>;
  toolChoice?: unknown;
  signal?: AbortSignal;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  onProgress?: (event: CodexResponsesProgressEvent) => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function supportsCodexResponsesModel(model: unknown): model is {
  provider: "openai-codex";
  api: "openai-codex-responses";
  id: string;
  baseUrl?: string;
  headers?: Record<string, string>;
} {
  if (!isRecord(model)) return false;
  return (
    model.provider === "openai-codex" &&
    model.api === "openai-codex-responses" &&
    typeof model.id === "string" &&
    /^gpt(?:-|$)/i.test(model.id)
  );
}

export function resolveCodexResponsesUrl(baseUrl?: string): string {
  const raw = baseUrl && baseUrl.trim().length > 0 ? baseUrl.trim() : DEFAULT_CODEX_BASE_URL;
  const normalized = raw.replace(/\/+$/, "");
  if (normalized.endsWith("/codex/responses")) return normalized;
  if (normalized.endsWith("/codex")) return `${normalized}/responses`;
  return `${normalized}/codex/responses`;
}

export function extractCodexAccountId(token: string): string {
  try {
    const parts = token.split(".");
    if (parts.length !== 3 || !parts[1]) {
      throw new Error("Invalid JWT token");
    }
    const payloadJson = Buffer.from(parts[1], "base64url").toString("utf8");
    const payload = JSON.parse(payloadJson) as Record<string, unknown>;
    const authClaim = payload[JWT_CLAIM_PATH];
    const accountId = isRecord(authClaim) ? authClaim.chatgpt_account_id : undefined;
    if (typeof accountId !== "string" || accountId.trim().length === 0) {
      throw new Error("Missing chatgpt_account_id claim");
    }
    return accountId;
  } catch {
    throw new Error(
      "OpenAI Codex token is invalid or missing a ChatGPT account ID. Please reconnect OpenAI Codex in Settings.",
    );
  }
}

export function selectCodexToolModel(
  ctx: Pick<ExtensionContext, "model" | "modelRegistry">,
  explicitModelId?: string,
): {
  modelId: string;
  baseUrl?: string;
  headers?: Record<string, string>;
  registryModel?: unknown;
} {
  const allModels =
    typeof ctx.modelRegistry?.getAll === "function" ? ctx.modelRegistry.getAll() : [];
  const compatible = allModels.filter(supportsCodexResponsesModel);

  const override = (explicitModelId ?? process.env.PI_CODEX_TOOL_MODEL)?.trim();
  if (override) {
    const matched = compatible.find((m) => m.id === override);
    if (matched) {
      return {
        modelId: matched.id,
        baseUrl: matched.baseUrl,
        headers: matched.headers,
        registryModel: matched,
      };
    }
    return {
      modelId: override,
      baseUrl: compatible[0]?.baseUrl ?? DEFAULT_CODEX_BASE_URL,
    };
  }

  if (supportsCodexResponsesModel(ctx.model)) {
    return {
      modelId: ctx.model.id,
      baseUrl: ctx.model.baseUrl,
      headers: ctx.model.headers,
      registryModel: ctx.model,
    };
  }

  const preferred =
    compatible.find((m) => m.id === DEFAULT_CODEX_TOOL_MODEL) ??
    compatible.find((m) => !/spark/i.test(m.id)) ??
    compatible[0];

  if (preferred) {
    return {
      modelId: preferred.id,
      baseUrl: preferred.baseUrl,
      headers: preferred.headers,
      registryModel: preferred,
    };
  }

  return {
    modelId: DEFAULT_CODEX_TOOL_MODEL,
    baseUrl: DEFAULT_CODEX_BASE_URL,
  };
}

function applyHeaders(target: Headers, extra?: Record<string, string | null | undefined>): void {
  if (!extra) return;
  for (const [key, value] of Object.entries(extra)) {
    if (value === null) {
      target.delete(key);
    } else if (typeof value === "string") {
      target.set(key, value);
    }
  }
}

export async function resolveCodexToolRuntime(
  ctx: Pick<ExtensionContext, "model" | "modelRegistry">,
  options: { modelId?: string } = {},
): Promise<ResolvedCodexRuntime> {
  const selected = selectCodexToolModel(ctx, options.modelId);
  let apiKey: string | undefined;
  let baseUrl = selected.baseUrl;
  let extraHeaders: Record<string, string | null | undefined> | undefined;

  if (selected.registryModel && typeof ctx.modelRegistry?.getApiKeyAndHeaders === "function") {
    const auth = await ctx.modelRegistry.getApiKeyAndHeaders(selected.registryModel as never);
    if (auth.ok) {
      apiKey = auth.apiKey;
      if (auth.baseUrl) baseUrl = auth.baseUrl;
      extraHeaders = auth.headers as Record<string, string | null | undefined> | undefined;
    }
  }

  if (!apiKey && typeof ctx.modelRegistry?.getProviderAuth === "function") {
    const providerAuth = await ctx.modelRegistry.getProviderAuth("openai-codex");
    if (providerAuth?.auth) {
      apiKey = providerAuth.auth.apiKey;
      if (providerAuth.auth.baseUrl) baseUrl = providerAuth.auth.baseUrl;
      extraHeaders = providerAuth.auth.headers as
        Record<string, string | null | undefined> | undefined;
    }
  }

  if (!apiKey && typeof ctx.modelRegistry?.getApiKeyForProvider === "function") {
    apiKey = await ctx.modelRegistry.getApiKeyForProvider("openai-codex");
  }

  if (!apiKey) {
    throw new Error(
      "OpenAI Codex (ChatGPT Plus/Pro) is not signed in. Connect OpenAI Codex in Settings to use this tool.",
    );
  }

  const accountId = extractCodexAccountId(apiKey);
  const headers = new Headers();
  applyHeaders(headers, selected.headers);
  applyHeaders(headers, extraHeaders);
  headers.set("Authorization", `Bearer ${apiKey}`);
  headers.set("chatgpt-account-id", accountId);
  headers.set("originator", "pi");
  headers.set("User-Agent", `pi-web (${process.platform} ${process.arch})`);
  headers.set("OpenAI-Beta", "responses=experimental");
  headers.set("accept", "text/event-stream");
  headers.set("content-type", "application/json");

  return {
    modelId: selected.modelId,
    url: resolveCodexResponsesUrl(baseUrl),
    headers,
  };
}

function parseErrorBody(raw: string, status: number, statusText: string): string {
  let message = raw.trim() || statusText || `Codex request failed (HTTP ${status})`;
  try {
    const parsed = JSON.parse(raw) as { error?: Record<string, unknown> };
    const err = parsed?.error;
    if (isRecord(err)) {
      const code = String(err.code ?? err.type ?? "");
      if (
        /usage_limit_reached|usage_not_included|rate_limit_exceeded/i.test(code) ||
        status === 429
      ) {
        const plan =
          typeof err.plan_type === "string" ? ` (${err.plan_type.toLowerCase()} plan)` : "";
        const resetsAt = typeof err.resets_at === "number" ? err.resets_at : undefined;
        const mins =
          resetsAt !== undefined
            ? Math.max(0, Math.round((resetsAt * 1000 - Date.now()) / 60_000))
            : undefined;
        const when = mins !== undefined ? ` Try again in ~${mins} min.` : "";
        return `You have hit your ChatGPT usage limit${plan}.${when}`.trim();
      }
      if (typeof err.message === "string" && err.message.trim()) {
        message = err.message.trim();
      }
    }
  } catch {
    // Non-JSON error body; keep raw text.
  }
  return message;
}

function combineSignals(
  signal: AbortSignal | undefined,
  timeoutMs: number,
): {
  signal: AbortSignal;
  timedOut: () => boolean;
  cleanup: () => void;
} {
  const controller = new AbortController();
  let isTimeout = false;

  const onAbort = () => {
    controller.abort(signal?.reason ?? new Error("Request was aborted"));
  };
  if (signal) {
    if (signal.aborted) {
      onAbort();
    } else {
      signal.addEventListener("abort", onAbort, { once: true });
    }
  }

  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          isTimeout = true;
          controller.abort(new Error(`Codex request timed out after ${timeoutMs}ms`));
        }, timeoutMs)
      : null;

  return {
    signal: controller.signal,
    timedOut: () => isTimeout,
    cleanup: () => {
      if (timer) clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    },
  };
}

async function* parseSseEvents(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
): AsyncGenerator<Record<string, unknown>> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const parseBlock = (block: string): Record<string, unknown> | null => {
    const dataLines: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) return null;
    const payload = dataLines.join("\n").trim();
    if (!payload || payload === "[DONE]") return null;
    try {
      const parsed: unknown = JSON.parse(payload);
      return isRecord(parsed) ? parsed : null;
    } catch {
      return null;
    }
  };

  try {
    while (true) {
      if (signal.aborted) {
        throw new Error("Request was aborted");
      }
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");

      let sepIndex = buffer.indexOf("\n\n");
      while (sepIndex !== -1) {
        const block = buffer.slice(0, sepIndex);
        buffer = buffer.slice(sepIndex + 2);
        const event = parseBlock(block);
        if (event) yield event;
        sepIndex = buffer.indexOf("\n\n");
      }
    }

    buffer += decoder.decode().replace(/\r\n/g, "\n");
    if (buffer.trim()) {
      const event = parseBlock(buffer);
      if (event) yield event;
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Ignore release errors when stream already closed.
    }
  }
}

function toUrlCitation(value: unknown): CodexUrlCitation | null {
  if (
    !isRecord(value) ||
    value.type !== "url_citation" ||
    typeof value.url !== "string" ||
    !value.url
  ) {
    return null;
  }
  return {
    type: "url_citation",
    url: value.url,
    ...(typeof value.title === "string" && value.title ? { title: value.title } : {}),
    ...(typeof value.start_index === "number" ? { start_index: value.start_index } : {}),
    ...(typeof value.end_index === "number" ? { end_index: value.end_index } : {}),
  };
}

function toWebSearchAction(value: unknown): WebSearchAction | undefined {
  if (!isRecord(value) || typeof value.type !== "string") return undefined;
  return value as WebSearchAction;
}

export async function runCodexResponsesRequest(
  options: CodexResponsesRequestOptions,
): Promise<CodexResponsesResult> {
  const {
    runtime,
    instructions,
    input,
    tools,
    toolChoice = "auto",
    signal,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    fetchImpl = globalThis.fetch,
    onProgress,
  } = options;

  const combined = combineSignals(signal, timeoutMs);
  try {
    const body = {
      model: runtime.modelId,
      store: false,
      stream: true,
      instructions,
      input,
      tools,
      tool_choice: toolChoice,
      parallel_tool_calls: true,
      text: { verbosity: "medium" },
    };

    const response = await fetchImpl(runtime.url, {
      method: "POST",
      headers: runtime.headers,
      body: JSON.stringify(body),
      signal: combined.signal,
    });

    if (!response.ok) {
      const raw = await response.text();
      throw new Error(parseErrorBody(raw, response.status, response.statusText));
    }
    if (!response.body) {
      throw new Error("Codex response had no body.");
    }

    const messageTexts: string[] = [];
    const seenMessageIds = new Set<string>();
    let deltaText = "";
    const annotations: CodexUrlCitation[] = [];
    const seenCitationKeys = new Set<string>();
    const webSearchById = new Map<string, WebSearchAction>();
    const generatedImagesById = new Map<string, CodexGeneratedImage>();

    const recordCompletedItem = (item: Record<string, unknown>, indexHint: number) => {
      const itemType = item.type;
      if (itemType === "message" && Array.isArray(item.content)) {
        const msgId = typeof item.id === "string" && item.id ? item.id : `msg_${indexHint}`;
        if (seenMessageIds.has(msgId)) return;
        seenMessageIds.add(msgId);
        const parts: string[] = [];
        for (const part of item.content) {
          if (!isRecord(part)) continue;
          if (part.type === "output_text" && typeof part.text === "string") {
            parts.push(part.text);
            if (Array.isArray(part.annotations)) {
              for (const rawAnnotation of part.annotations) {
                const citation = toUrlCitation(rawAnnotation);
                if (!citation) continue;
                const key = `${citation.url}|${citation.title ?? ""}`;
                if (!seenCitationKeys.has(key)) {
                  seenCitationKeys.add(key);
                  annotations.push(citation);
                }
              }
            }
          } else if (part.type === "refusal" && typeof part.refusal === "string") {
            parts.push(part.refusal);
          }
        }
        const combinedText = parts.join("");
        if (combinedText) messageTexts.push(combinedText);
        return;
      }

      if (itemType === "web_search_call") {
        const id = typeof item.id === "string" && item.id ? item.id : `ws_${indexHint}`;
        const action = toWebSearchAction(item.action);
        if (action) webSearchById.set(id, action);
        onProgress?.({
          type: "web_search",
          action,
          status: typeof item.status === "string" ? item.status : undefined,
        });
        return;
      }

      if (itemType === "image_generation_call") {
        const id = typeof item.id === "string" && item.id ? item.id : `ig_${indexHint}`;
        const existing = generatedImagesById.get(id);
        const resultBase64 =
          typeof item.result === "string" && item.result.length > 0
            ? item.result
            : existing?.resultBase64;
        const revisedPrompt =
          typeof item.revised_prompt === "string" && item.revised_prompt.length > 0
            ? item.revised_prompt
            : existing?.revisedPrompt;
        const status = typeof item.status === "string" ? item.status : existing?.status;
        generatedImagesById.set(id, {
          id,
          ...(status !== undefined ? { status } : {}),
          ...(resultBase64 !== undefined ? { resultBase64 } : {}),
          ...(revisedPrompt !== undefined ? { revisedPrompt } : {}),
        });
        onProgress?.({ type: "image_generation", status });
      }
    };

    let itemCounter = 0;
    for await (const event of parseSseEvents(response.body, combined.signal)) {
      const type = typeof event.type === "string" ? event.type : "";
      if (!type) continue;

      if (type === "error") {
        const nested = isRecord(event.error) ? event.error : undefined;
        const message =
          typeof event.message === "string"
            ? event.message
            : typeof nested?.message === "string"
              ? nested.message
              : "Codex stream error";
        throw new Error(message);
      }

      if (type === "response.failed") {
        const resp = isRecord(event.response) ? event.response : undefined;
        const err = isRecord(resp?.error) ? resp.error : undefined;
        const message = typeof err?.message === "string" ? err.message : "Codex response failed";
        throw new Error(message);
      }

      if (type === "response.output_text.delta" && typeof event.delta === "string") {
        deltaText += event.delta;
        continue;
      }

      if (type === "response.output_item.added" && isRecord(event.item)) {
        if (event.item.type === "web_search_call") {
          onProgress?.({
            type: "web_search",
            action: toWebSearchAction(event.item.action),
            status: typeof event.item.status === "string" ? event.item.status : "in_progress",
          });
        } else if (event.item.type === "image_generation_call") {
          onProgress?.({
            type: "image_generation",
            status: typeof event.item.status === "string" ? event.item.status : "in_progress",
          });
        }
        continue;
      }

      if (type === "response.output_item.done" && isRecord(event.item)) {
        recordCompletedItem(event.item, itemCounter++);
        continue;
      }

      if (
        type === "response.completed" ||
        type === "response.done" ||
        type === "response.incomplete"
      ) {
        const resp = isRecord(event.response) ? event.response : undefined;
        if (Array.isArray(resp?.output)) {
          for (const outputItem of resp.output) {
            if (isRecord(outputItem)) {
              recordCompletedItem(outputItem, itemCounter++);
            }
          }
        }
        break;
      }
    }

    return {
      text: (messageTexts.length > 0 ? messageTexts.join("\n\n") : deltaText).trim(),
      annotations,
      webSearchActions: [...webSearchById.values()],
      generatedImages: [...generatedImagesById.values()],
    };
  } catch (error) {
    if (combined.timedOut() && !signal?.aborted) {
      throw new Error(`Codex tool request timed out after ${Math.round(timeoutMs / 1000)}s`);
    }
    throw error;
  } finally {
    combined.cleanup();
  }
}
