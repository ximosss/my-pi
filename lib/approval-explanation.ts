import { Agent } from "./pi-sdk/runtime";
import type { Agent as AgentType } from "./pi-sdk/types";
import { buildSessionTitleAgentOptions } from "./shadow-agent-options";

const EXPLANATION_TIMEOUT_MS = 15_000;
const MAX_INPUT_CHARS = 6_000;
const MAX_FIELD_CHARS = 500;

export interface ApprovalExplanationRequest {
  toolName: string;
  input: Record<string, unknown>;
  cwd: string;
  risk: "medium" | "high";
  reasons: string[];
}

export interface ApprovalExplanation {
  title: string;
  summary: string;
  impact: string;
  targets: string[];
  reversibility: string;
  riskNote: string;
  reversible: "yes" | "no" | "partial" | "unknown";
}

const SYSTEM_PROMPT = `You explain a proposed computer action to a non-technical user before they approve it.

Return one JSON object only with exactly these fields:
{"title":"...","summary":"...","impact":"...","targets":["..."],"reversibility":"...","riskNote":"...","reversible":"yes|no|partial|unknown"}

Rules:
- Use the same language as the user context when it is clear; otherwise use English.
- Explain the concrete intent and expected result, not shell syntax.
- Never reproduce or quote the raw command.
- Be precise about affected files, services, packages, hosts, or repositories.
- Do not claim facts that cannot be inferred. Say that the purpose is unclear when necessary.
- Do not expose credentials, tokens, environment-variable values, or other secrets.
- Keep title under 60 characters and every other text field under 240 characters.
- reversibility is a localized, user-facing explanation of whether and how the action can be undone.
- riskNote is a localized, user-facing explanation of the supplied deterministic risk signals; do not weaken or omit them.
- targets must contain at most 5 concise items.`;

function redactString(value: string): string {
  return value
    .replace(/\b(authorization\s*:\s*(?:bearer|basic)\s+)[^\s"']+/gi, "$1[REDACTED]")
    .replace(/\b([A-Z][A-Z0-9_]*)\s*=\s*(?:"[^"]*"|'[^']*'|\S+)/g, (assignment, name: string) =>
      /TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|PRIVATE_KEY/.test(name)
        ? `${name}=[REDACTED]`
        : assignment,
    )
    .replace(
      /([?&](?:access_token|api_key|token|key|secret|password)=)[^&\s"']+/gi,
      "$1[REDACTED]",
    );
}

function sanitizeValue(value: unknown, key = "", depth = 0): unknown {
  if (depth > 5) return "[TRUNCATED]";
  if (/token|secret|password|passwd|api.?key|authorization|cookie|private.?key/i.test(key))
    return "[REDACTED]";
  if (typeof value === "string") return redactString(value).slice(0, MAX_INPUT_CHARS);
  if (typeof value === "number" || typeof value === "boolean" || value === null) return value;
  if (Array.isArray(value))
    return value.slice(0, 20).map((item) => sanitizeValue(item, key, depth + 1));
  if (typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .slice(0, 40)
        .map(([childKey, child]) => [childKey, sanitizeValue(child, childKey, depth + 1)]),
    );
  }
  return String(value);
}

export function sanitizeApprovalInput(input: Record<string, unknown>): Record<string, unknown> {
  return sanitizeValue(input) as Record<string, unknown>;
}

function cleanText(value: unknown, maxLength = MAX_FIELD_CHARS): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim();
  if (!cleaned || cleaned.length > maxLength) return null;
  return cleaned;
}

export function parseApprovalExplanation(raw: string): ApprovalExplanation {
  let value = raw.trim();
  const fenced = value.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced) value = fenced[1].trim();
  const parsed = JSON.parse(value) as Record<string, unknown>;
  const title = cleanText(parsed.title, 120);
  const summary = cleanText(parsed.summary);
  const impact = cleanText(parsed.impact);
  const reversibility = cleanText(parsed.reversibility);
  const riskNote = cleanText(parsed.riskNote);
  const reversible = parsed.reversible;
  const targets = Array.isArray(parsed.targets)
    ? parsed.targets
        .slice(0, 5)
        .map((target) => cleanText(target, 240))
        .filter((target): target is string => Boolean(target))
    : [];
  if (
    !title ||
    !summary ||
    !impact ||
    !reversibility ||
    !riskNote ||
    !["yes", "no", "partial", "unknown"].includes(String(reversible))
  ) {
    throw new Error("The model returned an invalid approval explanation");
  }
  return {
    title,
    summary,
    impact,
    targets,
    reversibility,
    riskNote,
    reversible: reversible as ApprovalExplanation["reversible"],
  };
}

function latestUserContext(source: AgentType): string | undefined {
  for (let index = source.state.messages.length - 1; index >= 0; index -= 1) {
    const message = source.state.messages[index];
    if (message.role !== "user") continue;
    const text =
      typeof message.content === "string"
        ? message.content
        : message.content
            .filter((block) => block.type === "text")
            .map((block) => block.text)
            .join("\n");
    if (text.trim()) return redactString(text).slice(0, 1_200);
  }
  return undefined;
}

function assistantText(agent: Agent): string {
  for (let index = agent.state.messages.length - 1; index >= 0; index -= 1) {
    const message = agent.state.messages[index];
    if (message.role !== "assistant") continue;
    if (message.stopReason === "error" || message.stopReason === "aborted") {
      throw new Error(message.errorMessage || "Approval explanation failed");
    }
    const text = message.content
      .filter((block) => block.type === "text")
      .map((block) => block.text)
      .join("\n")
      .trim();
    if (text) return text;
  }
  throw new Error("The model returned no approval explanation");
}

export async function generateApprovalExplanation(
  source: AgentType,
  request: ApprovalExplanationRequest,
): Promise<ApprovalExplanation> {
  if (!source.state.model) throw new Error("No active model is available");
  const options = buildSessionTitleAgentOptions(source);
  options.initialState = {
    systemPrompt: SYSTEM_PROMPT,
    model: source.state.model,
    thinkingLevel: "off",
    tools: [],
    messages: [],
  };
  // Approval descriptions must not inherit session transforms that inject goals
  // or other conversation state into this small, isolated request.
  options.transformContext = undefined;
  options.sessionId = undefined;
  const agent = new Agent(options);
  const payload = JSON.stringify({
    userContext: latestUserContext(source),
    proposedAction: {
      tool: request.toolName,
      workingDirectory: request.cwd,
      input: sanitizeApprovalInput(request.input),
      detectedRisk: request.risk,
      detectedReasons: request.reasons,
    },
  }).slice(0, MAX_INPUT_CHARS);
  const run = agent.prompt(`Explain this proposed action:\n${payload}`);
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      run,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => {
          agent.abort();
          reject(new Error("Approval explanation timed out"));
        }, EXPLANATION_TIMEOUT_MS);
      }),
    ]);
  } catch (error) {
    agent.abort();
    await run.catch(() => {});
    throw error;
  } finally {
    if (timeout) clearTimeout(timeout);
  }
  return parseApprovalExplanation(assistantText(agent));
}
