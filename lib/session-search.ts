import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import type { SessionInfo } from "./types";
import { compileSearchQuery, foldSearchText, rankSearchText, type SearchMatch } from "./search-ranking";

const MAX_FILES = 500;
const MAX_RESULTS = 30;
const MAX_FILE_BYTES = 16 * 1024 * 1024;
const MAX_LINE_CHARS = 1024 * 1024;
const TIME_BUDGET_MS = 3000;

export type SessionSearchScope = "all" | "chats" | "text";

export interface SessionSearchResult {
  session: SessionInfo;
  entryId?: string;
  blockIndex: number;
  before: string;
  match: string;
  after: string;
}

export interface SessionSearchResponse {
  results: SessionSearchResult[];
  truncated: boolean;
}

interface RankedResult {
  result: SessionSearchResult;
  score: number;
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function originalRange(text: string, match: SearchMatch) {
  if (foldSearchText(text).length === text.length) return match;
  let foldedEnd = 0;
  let start = -1;
  for (const { segment, index } of graphemes.segment(text)) {
    foldedEnd += foldSearchText(segment).length;
    if (start < 0 && foldedEnd > match.start) start = index;
    if (foldedEnd >= match.end) return { start: Math.max(0, start), end: index + segment.length };
  }
  return { start: Math.max(0, start), end: text.length };
}

function makeSnippet(text: string, start: number, end: number) {
  const previewEnd = Math.min(end, start + 120);
  return {
    before: (start > 70 ? "..." : "") + text.slice(Math.max(0, start - 70), start).replace(/\s+/g, " ").trimStart(),
    match: text.slice(start, previewEnd).replace(/\s+/g, " "),
    after: text.slice(previewEnd, previewEnd + 70).replace(/\s+/g, " ").trimEnd() + (previewEnd + 70 < text.length ? "..." : ""),
  };
}

export async function searchSessionContents(
  sessions: readonly SessionInfo[],
  query: string,
  requestSignal?: AbortSignal,
  scope: SessionSearchScope = "all",
): Promise<SessionSearchResponse> {
  const needle = query.trim();
  if (!needle) return { results: [], truncated: false };
  if (needle.length > 200) throw new RangeError("Search query exceeds 200 characters");
  if (requestSignal?.aborted) return { results: [], truncated: true };
  const compiled = compileSearchQuery(needle);
  const deadline = Date.now() + TIME_BUDGET_MS;
  const timeout = AbortSignal.timeout(TIME_BUDGET_MS);
  const signal = requestSignal ? AbortSignal.any([requestSignal, timeout]) : timeout;
  const candidates = sessions
    .filter((session) => !session.transient && session.relation?.kind !== "side" && session.path)
    .sort((a, b) => b.modified.localeCompare(a.modified));

  const ranked = new Map<string, RankedResult>();
  let truncated = false;
  if (scope !== "text") {
    for (const session of candidates) {
      if (signal.aborted || Date.now() >= deadline) { truncated = true; break; }
      const project = (session.projectRoot || session.cwd).split(/[/\\]/u).filter(Boolean).at(-1) ?? "";
      const fields = [
        { text: session.name || session.firstMessage, bonus: 42 },
        { text: project, bonus: 4 },
        { text: session.branch ?? "", bonus: 0 },
      ];
      for (const { text, bonus } of fields) {
        const match = rankSearchText(text, compiled);
        if (!match || (ranked.get(session.id)?.score ?? 0) >= match.score + bonus) continue;
        const { start, end } = originalRange(text, match);
        ranked.set(session.id, { result: { session, blockIndex: 0, ...makeSnippet(text, start, end) }, score: match.score + bonus });
      }
    }
  }

  if (scope !== "chats") for (const [index, session] of candidates.entries()) {
    if (index >= MAX_FILES || signal.aborted || Date.now() >= deadline) {
      truncated = true;
      break;
    }

    const stream = createReadStream(session.path, { encoding: "utf8", end: MAX_FILE_BYTES - 1, signal });
    const lines = createInterface({ input: stream, crlfDelay: Infinity });
    let best: { match: SearchMatch; score: number; text: string; blocks: { text: string; index: number }[]; entryId?: string } | undefined;
    try {
      for await (const line of lines) {
        if (signal.aborted || Date.now() >= deadline) {
          truncated = true;
          break;
        }
        if (line.length > MAX_LINE_CHARS) {
          truncated = true;
          continue;
        }
        let entry;
        try { entry = JSON.parse(line); } catch { continue; }
        const role = entry?.message?.role;
        if (entry?.type !== "message" || (role !== "user" && role !== "assistant")) continue;
        const content: unknown = entry.message.content;
        const blocks = typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? content : [];
        const textBlocks = blocks.flatMap((block, index) => block?.type === "text" && typeof block.text === "string"
          ? [{ text: block.text as string, index }] : []);
        const text = textBlocks.map((block) => block.text).join("\n");
        const match = rankSearchText(text, compiled);
        if (!match) continue;
        const score = match.score + (role === "user" ? 8 : 0);
        if (score <= (best?.score ?? ranked.get(session.id)?.score ?? 0)) continue;
        best = { match, score, text, blocks: textBlocks, entryId: typeof entry.id === "string" ? entry.id : undefined };
        if (score === 108) break;
      }
    } catch {
      truncated = true;
    } finally {
      lines.close();
      stream.destroy();
    }
    if (stream.bytesRead >= MAX_FILE_BYTES && best?.score !== 108) truncated = true;
    if (!best) continue;
    const { start, end } = originalRange(best.text, best.match);
    let offset = 0;
    const block = best.blocks.find(({ text }) => {
      const contains = start < offset + text.length;
      offset += text.length + 1;
      return contains;
    });
    ranked.set(session.id, {
      score: best.score,
      result: { session, ...(best.entryId ? { entryId: best.entryId } : {}), blockIndex: block?.index ?? 0, ...makeSnippet(best.text, start, end) },
    });
  }

  const results = [...ranked.values()]
    .sort((a, b) => b.score - a.score || b.result.session.modified.localeCompare(a.result.session.modified));
  return { results: results.slice(0, MAX_RESULTS).map(({ result }) => result), truncated: truncated || results.length > MAX_RESULTS };
}
