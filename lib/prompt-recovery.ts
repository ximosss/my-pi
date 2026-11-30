import type { AgentMessage } from "@/lib/types";

function extractMessageText(message: Partial<AgentMessage>): string {
  const content = (message as { content?: unknown }).content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((block) =>
      block &&
      typeof block === "object" &&
      (block as { type?: string }).type === "text" &&
      typeof (block as { text?: unknown }).text === "string"
        ? (block as { text: string }).text
        : "",
    )
    .filter(Boolean)
    .join("\n");
}

function imageSignature(block: unknown): string {
  if (!block || typeof block !== "object" || (block as { type?: unknown }).type !== "image")
    return "";
  const source = (block as { source?: unknown }).source;
  if (source && typeof source === "object") {
    const src = source as { type?: unknown; media_type?: unknown; data?: unknown; url?: unknown };
    return [
      src.type === "url" ? "url" : "base64",
      typeof src.media_type === "string" ? src.media_type : "",
      typeof src.data === "string" ? src.data : "",
      typeof src.url === "string" ? src.url : "",
    ].join(":");
  }
  const flat = block as { data?: unknown; mimeType?: unknown };
  return [
    "base64",
    typeof flat.mimeType === "string" ? flat.mimeType : "",
    typeof flat.data === "string" ? flat.data : "",
    "",
  ].join(":");
}

export function userMessageKey(message: Partial<AgentMessage>): string {
  const content = (message as { content?: unknown }).content;
  if (typeof content === "string") return JSON.stringify({ text: content, images: [] });
  if (!Array.isArray(content)) return JSON.stringify({ text: "", images: [] });
  return JSON.stringify({
    text: extractMessageText(message),
    images: content.map(imageSignature).filter(Boolean),
  });
}

export function isNonRenderedSystemMessage(message: unknown): boolean {
  return Boolean(
    message && typeof message === "object" && (message as { role?: unknown }).role === "system",
  );
}

export function reconcileDeliveredUserMessage(
  prev: AgentMessage[],
  delivered: AgentMessage,
  optimisticKey: string | null,
): AgentMessage[] {
  if (optimisticKey) {
    let candidateIndex = prev.length - 1;
    while (candidateIndex >= 0 && isNonRenderedSystemMessage(prev[candidateIndex])) {
      candidateIndex -= 1;
    }
    const candidate = candidateIndex >= 0 ? prev[candidateIndex] : undefined;
    if (candidate?.role === "user" && userMessageKey(candidate) === optimisticKey) {
      const deliveredKey = userMessageKey(delivered);
      if (optimisticKey === deliveredKey) return prev;
      return [...prev.slice(0, candidateIndex), delivered, ...prev.slice(candidateIndex + 1)];
    }
  }
  return [...prev, delivered];
}
