import { Agent } from "./pi-sdk/runtime";
import type { AgentMessage } from "./pi-sdk/types";
import type { SessionManager } from "./pi-sdk/types";
import { existsSync, mkdirSync, writeFileSync } from "fs";
import { dirname } from "path";
import { buildSessionTitleAgentOptions } from "./shadow-agent-options";
import { TranscriptMetaCodec } from "./storage";
import type { SessionEntry } from "./types";

export const HANDOFF_RELATION_TYPE = "my-pi:handoff-relation";
export const HANDOFF_CONTEXT_TYPE = "my-pi:handoff-context";
const HANDOFF_SUMMARY_TIMEOUT_MS = 180_000;

export interface HandoffRelationData {
  version: 1;
  role: "source" | "successor";
  peerSessionId: string;
  createdAt: string;
}

function parseHandoffRelationData(value: unknown): HandoffRelationData | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const data = value as Partial<HandoffRelationData>;
  if (
    data.version !== 1 ||
    (data.role !== "source" && data.role !== "successor") ||
    typeof data.peerSessionId !== "string" ||
    !data.peerSessionId ||
    typeof data.createdAt !== "string"
  )
    return null;
  return data as HandoffRelationData;
}

const handoffRelationCodec = new TranscriptMetaCodec<HandoffRelationData>({
  customType: HANDOFF_RELATION_TYPE,
  version: 1,
  parse: (data) => parseHandoffRelationData(data) ?? undefined,
  serialize: (relation) => relation as unknown as Record<string, unknown>,
});

export function readHandoffRelation(
  entries: readonly SessionEntry[],
  role?: HandoffRelationData["role"],
): HandoffRelationData | null {
  return (
    handoffRelationCodec.readMatching(entries, role ? (item) => item.role === role : undefined) ??
    null
  );
}

export function appendHandoffRelation(
  sessionManager: SessionManager,
  role: HandoffRelationData["role"],
  peerSessionId: string,
  createdAt: string,
): void {
  handoffRelationCodec.append(sessionManager, {
    version: 1,
    role,
    peerSessionId,
    createdAt,
  } satisfies HandoffRelationData);
}

export async function generateHandoffSummary(
  sourceAgent: Agent,
  prompt: string,
  sourceMessages: AgentMessage[] = sourceAgent.state.messages,
): Promise<string> {
  const history = [...sourceMessages];
  const options = buildSessionTitleAgentOptions(sourceAgent);
  options.initialState = {
    ...options.initialState!,
    tools: [],
    messages: history,
  };
  const temporaryAgent = new Agent(options);
  const run = temporaryAgent.prompt(prompt);
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      run,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => {
          temporaryAgent.abort();
          reject(new Error("Handoff summary generation timed out"));
        }, HANDOFF_SUMMARY_TIMEOUT_MS);
      }),
    ]);
  } catch (error) {
    temporaryAgent.abort();
    await run.catch(() => {});
    throw error;
  } finally {
    if (timeout) clearTimeout(timeout);
  }

  for (let index = temporaryAgent.state.messages.length - 1; index >= history.length; index -= 1) {
    const message = temporaryAgent.state.messages[index];
    if (message.role !== "assistant") continue;
    if (message.stopReason === "error") {
      throw new Error(message.errorMessage || "The handoff summary request failed");
    }
    const summary = message.content
      .filter((block) => block.type === "text")
      .map((block) => block.text)
      .join("\n")
      .trim();
    if (summary) return summary;
  }
  throw new Error("The agent did not produce a handoff summary");
}

export function materializeHandoffSession(
  sessionManager: SessionManager,
  sessionPath: string,
): void {
  if (existsSync(sessionPath)) return;
  const contents =
    [sessionManager.getHeader(), ...sessionManager.getEntries()]
      .filter(Boolean)
      .map((entry) => JSON.stringify(entry))
      .join("\n") + "\n";
  mkdirSync(dirname(sessionPath), { recursive: true, mode: 0o700 });
  writeFileSync(sessionPath, contents, { encoding: "utf8", flag: "wx", mode: 0o600 });
}

export function appendHandoffContext(
  sessionManager: SessionManager,
  sourceSessionId: string,
  summary: string,
): void {
  sessionManager.appendCustomMessageEntry(
    HANDOFF_CONTEXT_TYPE,
    `This session continues work handed off from session ${sourceSessionId}.\n\n<handoff>\n${summary}\n</handoff>`,
    true,
    { version: 1, sourceSessionId },
  );
}
