import type { ExtensionAPI, InlineExtension } from "./pi-sdk/types";
import { homedir } from "node:os";
import { basename, isAbsolute, relative, resolve, sep } from "node:path";
import { canReadPath, canWritePath } from "./sandbox/path-policy";
import { sandboxTemporaryRoots } from "./sandbox/policy";
import { sandboxProtectedRelativePaths } from "./sandbox/protected-paths";
import type { SandboxPolicy } from "./sandbox/types";
import { isResolvedPathWithinRoots } from "./path-security";
import type { ApprovalModeController } from "./session-approval";
import type { ApprovalExplanation, ApprovalExplanationRequest } from "./approval-explanation";

export type ApprovalRisk = "medium" | "high" | "critical";
export type ApprovalDecision =
  | { action: "allow" }
  | { action: "ask"; risk: Exclude<ApprovalRisk, "critical">; reasons: string[] }
  | { action: "deny"; risk: "critical"; reasons: string[] };

const HOST_EXTENSION_NAME = "my-pi-approval-guard";
const APPROVAL_TIMEOUT_MS = 5 * 60 * 1000;
const ALLOW_ONCE = "Allow once";
const ALLOW_SESSION = "Allow this exact action for this session";
const DENY = "Deny";

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

function isInside(path: string, cwd: string): boolean {
  const rel = relative(resolve(cwd), resolve(path));
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel));
}

function resolveToolPath(raw: unknown, cwd: string): string | null {
  if (typeof raw !== "string" || raw.trim() === "") return null;
  const expanded = raw.startsWith("~/") ? resolve(homedir(), raw.slice(2)) : raw;
  return resolve(cwd, expanded);
}

function isSensitivePath(path: string): boolean {
  const normalized = path.replaceAll("\\", "/").toLowerCase();
  const name = basename(normalized);
  return (
    /(^|\/)\.ssh(\/|$)/.test(normalized) ||
    /(^|\/)\.aws(\/|$)/.test(normalized) ||
    /(^|\/)\.gnupg(\/|$)/.test(normalized) ||
    /(^|\/)\.kube(\/|$)/.test(normalized) ||
    /(^|\/)\.config\/(gcloud|gh)(\/|$)/.test(normalized) ||
    /(^|\/)\.pi\/agent\/(auth\.json|models\.json)$/.test(normalized) ||
    /^\.env(?:\.|$)/.test(name) ||
    /^(credentials?|secrets?|auth)\.json$/.test(name) ||
    /(^|[_-])(id_rsa|id_ed25519|private[_-]?key)(\.|$)/.test(name) ||
    /\.(pem|p12|pfx|key)$/.test(name)
  );
}

function shellWords(value: string): string[] {
  const words: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  let escaped = false;
  for (const character of value) {
    if (escaped) {
      current += character;
      escaped = false;
    } else if (character === "\\" && quote !== "'") {
      escaped = true;
    } else if (quote) {
      if (character === quote) quote = null;
      else current += character;
    } else if (character === "'" || character === '"') {
      quote = character;
    } else if (/\s/.test(character)) {
      if (current) words.push(current);
      current = "";
    } else {
      current += character;
    }
  }
  if (escaped) current += "\\";
  if (current) words.push(current);
  return words;
}

function unquoteShellWord(value: string): string {
  return value.replace(/[),]+$/, "");
}

function pathIsAncestorOrSame(ancestor: string, child: string): boolean {
  const rel = relative(resolve(ancestor), resolve(child));
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/** Return fail-closed reasons for rm/rmdir targets that can erase a boundary. */
export function criticalDeleteReasons(command: string, cwd: string): string[] {
  const reasons: string[] = [];
  const deletion = /\b(?:rm|rmdir)\b\s+([^;&|\n)]*)/g;
  let match: RegExpExecArray | null;
  while ((match = deletion.exec(command))) {
    let optionsDone = false;
    // The tokenizer preserves shell-concatenated fragments such as
    // "${DIR:?}"/* as one deletion target without splitting quoted spaces.
    for (const token of shellWords(match[1])) {
      const raw = unquoteShellWord(token);
      if (!optionsDone && raw === "--") {
        optionsDone = true;
        continue;
      }
      if (!optionsDone && raw.startsWith("-")) continue;
      if (!raw) continue;

      // An empty variable followed by a slash can become an absolute target:
      // "$DIR"/* becomes /*. `${DIR:?}` is the fail-closed spelling because
      // the shell aborts before rm when the variable is unset or empty.
      const variablePrefixes = raw.match(/\$(?:[A-Za-z_][A-Za-z0-9_]*|\{[^}]+\})(?=\/|\\)/g) ?? [];
      if (variablePrefixes.some((value) => !/^\$\{[A-Za-z_][A-Za-z0-9_]*:\?/.test(value))) {
        reasons.push("unguarded variable deletion target");
        continue;
      }

      let expanded = raw.replace(/^\$\{?HOME\}?/, homedir()).replace(/^~(?=\/|$)/, homedir());
      if (/\$(?:[A-Za-z_]\w*|\{[^}]+\})/.test(expanded)) continue;

      const globIndex = expanded.search(/[?*[]/);
      if (globIndex >= 0) expanded = expanded.slice(0, globIndex);
      expanded = expanded.replace(/[\\/]$/, "") || "/";
      const target = resolve(cwd, expanded);
      const relativeToRoot = relative(resolve("/"), target);
      const topLevelSystemPath =
        relativeToRoot !== "" &&
        !relativeToRoot.startsWith(`..${sep}`) &&
        !relativeToRoot.includes(sep);

      if (
        target === resolve("/") ||
        target === resolve(homedir()) ||
        pathIsAncestorOrSame(target, cwd) ||
        topLevelSystemPath
      )
        reasons.push("critical path deletion");
    }
  }
  return unique(reasons);
}

function shellDecision(command: string, cwd: string): ApprovalDecision {
  // Remove shell quoting, not quoted contents: quoting a dangerous target must
  // not bypass the guard (for example: rm -rf "$HOME").
  const scan = command.replace(/["']/g, "");
  const catastrophic: string[] = [];
  const risky: string[] = [];

  if (/:\(\)\s*\{[^}]*\};\s*:/.test(command)) catastrophic.push("fork bomb");
  if (/\bmkfs(?:\.\w+)?\b|\bwipefs\b/.test(scan)) catastrophic.push("filesystem destruction");
  if (/\bdd\b[^\n;&|]*\bof=\/dev\/(?:sd|nvme|hd|vd|disk)/.test(scan))
    catastrophic.push("raw disk overwrite");
  if (/\brm\b[^\n;&|]*--no-preserve-root/.test(scan)) catastrophic.push("root protection disabled");
  catastrophic.push(...criticalDeleteReasons(command, cwd));
  if (catastrophic.length)
    return { action: "deny", risk: "critical", reasons: unique(catastrophic) };

  if (/\b(?:sudo|doas|su)\b/.test(scan)) risky.push("privilege escalation");
  if (/\b(?:rm|rmdir|shred|unlink)\b|\bfind\b[^\n;&|]*\s-delete\b/.test(scan))
    risky.push("deletion");
  if (
    /\bgit\s+(?:clean\b|reset\s+--hard\b|push\b[^\n;&|]*(?:--force|-f\b)|branch\s+-D\b)/.test(scan)
  )
    risky.push("destructive Git operation");
  if (/\b(?:systemctl|service|shutdown|reboot|poweroff|mount|umount|killall|pkill)\b/.test(scan))
    risky.push("system or process control");
  if (
    /\b(?:apt(?:-get)?|dnf|yum|pacman|apk)\s+(?:install|remove|purge|upgrade)\b/.test(scan) ||
    /\b(?:npm|pnpm|yarn)\s+(?:install|add|remove|uninstall)\b/.test(scan) ||
    /\bpip(?:3)?\s+(?:install|uninstall)\b/.test(scan)
  )
    risky.push("software installation or removal");
  if (/\b(?:curl|wget)\b[^\n]*(?:\||>)\s*(?:sh|bash|zsh|python|node)\b/.test(scan))
    risky.push("download and execute");
  if (
    /\b(?:curl|wget)\b[^\n;&|]*(?:--upload-file|-T\s|--data|-d\s|--form|-F\s)/.test(scan) ||
    /\b(?:scp|sftp|rsync|nc|ncat|netcat)\b/.test(scan)
  )
    risky.push("outbound data transfer");
  if (/\b(?:chmod|chown|chgrp|setfacl)\b/.test(scan)) risky.push("permission or ownership change");
  if (
    /\b(?:cp|mv|install)\b[^\n;&|]*\s(?:\/|~\/)/.test(scan) ||
    /\b(?:sed\s+-i|perl\s+-pi)\b[^\n;&|]*(?:\/|~\/)/.test(scan)
  )
    risky.push("file mutation at an absolute or home path");
  if (
    /(?:^|[\s/])(?:\.ssh|\.aws|\.gnupg|\.kube)(?:\/|\s|$)/i.test(scan) ||
    /(?:^|[\s/])\.env(?:\.[\w-]+)?(?:\s|$)/i.test(scan) ||
    /(?:auth\.json|credentials\.json|id_rsa|id_ed25519|\.pem)(?:\s|$)/i.test(scan)
  ) {
    risky.push("access to sensitive credentials or configuration");
  }
  if (
    /\b(?:Remove-Item|Clear-Content|Set-Content|Add-Content|Stop-Process|Stop-Service|Restart-Service|Set-Acl)\b/i.test(
      scan,
    )
  ) {
    risky.push("destructive PowerShell operation");
  }
  if (
    /\b(?:Invoke-Expression|iex)\b/i.test(scan) &&
    /\b(?:Invoke-WebRequest|iwr|curl|wget)\b/i.test(scan)
  ) {
    risky.push("download and execute");
  }

  const redirect = /(?:^|[^<])(?:&>|\d*>{1,2})\s*([^\s;|&]+)/g;
  let match: RegExpExecArray | null;
  while ((match = redirect.exec(scan))) {
    const raw = match[1].replace(/^['"]|['"]$/g, "");
    if (
      raw.includes("$") ||
      /^\/dev\/(?:null|stdout|stderr)$/.test(raw) ||
      /^\/tmp(?:\/|$)/.test(raw)
    )
      continue;
    const target = resolveToolPath(raw, cwd);
    if (target && (!isInside(target, cwd) || isSensitivePath(target)))
      risky.push("shell write outside the workspace or to sensitive data");
  }
  if (/\btee\b[^\n;&|]*\s(?:\/|~\/)/.test(scan) || /\bdd\b[^\n;&|]*\bof=(?:\/|~\/)/.test(scan)) {
    risky.push("shell write to an absolute or home path");
  }

  return risky.length
    ? { action: "ask", risk: "high", reasons: unique(risky) }
    : { action: "allow" };
}

export function classifyToolCall(
  toolName: string,
  input: Record<string, unknown>,
  cwd: string,
): ApprovalDecision {
  if (toolName === "bash" || toolName === "powershell") {
    return shellDecision(String(input.command ?? ""), cwd);
  }

  const pathValue = input.path ?? input.file_path;
  const path = resolveToolPath(pathValue, cwd);
  if (!path) return { action: "allow" };

  const mutation = toolName === "write" || toolName === "edit" || toolName === "apply_patch";
  const read =
    toolName === "read" || toolName === "grep" || toolName === "find" || toolName === "ls";
  if (!mutation && !read) return { action: "allow" };

  const reasons: string[] = [];
  if (!isInside(path, cwd))
    reasons.push(mutation ? "write outside the workspace" : "read outside the workspace");
  if (isSensitivePath(path))
    reasons.push(
      mutation
        ? "modify sensitive credentials or configuration"
        : "read sensitive credentials or configuration",
    );
  if (!reasons.length) return { action: "allow" };
  return { action: "ask", risk: mutation || isSensitivePath(path) ? "high" : "medium", reasons };
}

type SandboxToolOperation = "read" | "write" | "unverifiable-write";

function sandboxToolOperation(toolName: string): SandboxToolOperation | null {
  const normalized = toolName.toLowerCase();
  const matches = (name: string) => normalized === name || normalized.endsWith(`:${name}`);
  if (matches("write") || matches("edit")) return "write";
  if (matches("read") || matches("grep") || matches("find") || matches("ls")) return "read";
  if (matches("apply_patch")) return "unverifiable-write";
  return null;
}

export function sandboxToolCallDenial(
  policy: SandboxPolicy | undefined,
  toolName: string,
  input: Record<string, unknown>,
  cwd: string,
): string | null {
  if (!policy || policy.mode === "off") return null;
  const operation = sandboxToolOperation(toolName);
  if (!operation) return null;
  if (operation === "unverifiable-write") {
    return "Sandbox denied a file mutation whose target paths cannot be verified";
  }
  const rawPath = input.path ?? input.file_path;
  const path =
    rawPath === undefined && operation === "read" ? resolve(cwd) : resolveToolPath(rawPath, cwd);
  if (!path) return `Sandbox denied ${operation} access because the target path is missing`;
  const allowed = operation === "write" ? canWritePath(policy, path) : canReadPath(policy, path);
  return allowed ? null : `Sandbox denied ${operation} access to path: ${path}`;
}

export function sandboxProtectedShellDenial(
  policy: SandboxPolicy | undefined,
  toolName: string,
  input: Record<string, unknown>,
): string | null {
  if (!policy || policy.mode === "off" || (toolName !== "bash" && toolName !== "powershell"))
    return null;
  const command = String(input.command ?? "");
  const scan = command.replace(/["']/g, "");
  const gitConfigMutation =
    /\bgit\s+config\b(?![^\n]*(?:--get|--get-all|--get-regexp|--list|-l\b))/i.test(scan);
  const protectedGitConfigMutation =
    gitConfigMutation && !/\bgit\s+config\b[^\n]*(?:--file|-f\b|--global|--system)\b/i.test(scan);
  const mutates =
    /(?:^|[;&|]\s*|\b)(?:rm|rmdir|mv|cp|install|touch|mkdir|truncate|chmod|chown|sed\s+-i|perl\s+-pi|tee|Set-Content|Add-Content|Clear-Content|Remove-Item)\b/i.test(
      scan,
    ) ||
    /(?:^|[^<])(?:&>|\d*>{1,2})/.test(scan) ||
    /\b(?:python|node|ruby|bash|zsh|sh)\b[^\n]*(?:writeFile|write_text|open\s*\()/i.test(scan) ||
    gitConfigMutation;
  if (!mutates) return null;

  const normalized = scan.replaceAll("\\", "/");
  const mentionsProtectedPath = sandboxProtectedRelativePaths().some(({ path, directory }) => {
    const token = path.replaceAll("\\", "/");
    return directory
      ? normalized.includes(token) &&
          new RegExp(`${token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:/|\\s|$)`).test(normalized)
      : normalized.includes(token);
  });
  if (mentionsProtectedPath || protectedGitConfigMutation) {
    return "Sandbox denied a shell mutation of a protected project path";
  }
  return null;
}

function usesNetwork(toolName: string, input: Record<string, unknown>): boolean {
  if (toolName !== "bash" && toolName !== "powershell") return false;
  const command = String(input.command ?? "");
  return (
    /\b(?:curl|wget|fetch|scp|sftp|ssh|rsync|nc|ncat|netcat|telnet|ftp|ping|dig|nslookup)\b/i.test(
      command,
    ) ||
    /\b(?:git|gh)\s+(?:clone|fetch|pull|push|remote|api)\b/i.test(command) ||
    /\b(?:npm|pnpm|yarn|pip3?|gem|cargo|go)\s+(?:install|add|update|publish|get)\b/i.test(
      command,
    ) ||
    /\b(?:Invoke-WebRequest|Invoke-RestMethod|iwr|irm)\b/i.test(command)
  );
}

const SEMANTIC_ACTIONS: Record<string, string> = {
  "privilege escalation": "use administrator privileges",
  deletion: "delete files or directories",
  "destructive Git operation": "rewrite or force-update Git history",
  "system or process control": "control system services or processes",
  "software installation or removal": "install or remove software",
  "download and execute": "download and run code",
  "outbound data transfer": "send data over the internet",
  "permission or ownership change": "change file permissions or ownership",
  "file mutation at an absolute or home path": "change files outside the workspace",
  "access to sensitive credentials or configuration":
    "access sensitive credentials or configuration",
  "destructive PowerShell operation": "perform a destructive system operation",
  "shell write outside the workspace or to sensitive data":
    "change files outside the workspace or sensitive data",
  "shell write to an absolute or home path": "change files outside the workspace",
  "write outside the workspace": "change files outside the workspace",
  "read outside the workspace": "read files outside the workspace",
  "modify sensitive credentials or configuration": "change sensitive credentials or configuration",
  "read sensitive credentials or configuration": "read sensitive credentials or configuration",
  "internet access": "access the internet",
};

function semanticApprovalMessage(risk: "medium" | "high", reasons: string[]): string {
  const actions = unique(reasons).map((reason) => SEMANTIC_ACTIONS[reason] ?? reason);
  return `Approval required · ${risk} risk\n\nThe agent wants to:\n\n${actions.map((action) => `- ${action}`).join("\n")}`;
}

export function formatApprovalExplanation(explanation: ApprovalExplanation): string {
  return [
    explanation.title,
    explanation.summary,
    explanation.impact,
    explanation.targets.length > 0
      ? explanation.targets.map((target) => `- ${target}`).join("\n")
      : "",
    explanation.reversibility,
    explanation.riskNote,
  ]
    .filter(Boolean)
    .join("\n\n");
}

export type ApprovalExplanationProvider = (
  request: ApprovalExplanationRequest,
) => Promise<ApprovalExplanation | null>;

function callKey(toolName: string, input: Record<string, unknown>, cwd: string): string {
  return JSON.stringify([cwd, toolName, input]);
}

export function createApprovalGuardExtension(
  sandboxPolicy?: SandboxPolicy,
  approval: ApprovalModeController = { mode: "ask" },
  explain?: ApprovalExplanationProvider,
): InlineExtension {
  return {
    name: HOST_EXTENSION_NAME,
    hidden: true,
    factory: (pi: ExtensionAPI) => {
      const allowedForSession = new Set<string>();
      const deniedForSession = new Set<string>();
      const explanationCache = new Map<string, string>();

      pi.on("tool_call", async (event, ctx) => {
        const input = (event.input ?? {}) as Record<string, unknown>;
        const sandboxDenial = sandboxToolCallDenial(sandboxPolicy, event.toolName, input, ctx.cwd);
        if (sandboxDenial) return { block: true, reason: sandboxDenial };
        const protectedShellDenial = sandboxProtectedShellDenial(
          sandboxPolicy,
          event.toolName,
          input,
        );
        if (protectedShellDenial) return { block: true, reason: protectedShellDenial };
        const key = callKey(event.toolName, input, ctx.cwd);
        if (deniedForSession.has(key))
          return {
            block: true,
            reason: "Approval guard: this exact action was previously denied.",
          };
        if (allowedForSession.has(key)) return undefined;

        let decision = classifyToolCall(event.toolName, input, ctx.cwd);
        if (
          decision.action === "allow" &&
          approval.mode === "ask" &&
          usesNetwork(event.toolName, input)
        ) {
          decision = { action: "ask", risk: "medium", reasons: ["internet access"] };
        }
        if (decision.action === "deny") {
          return {
            block: true,
            terminate: true,
            reason: `Approval guard blocked a critical-risk action (${decision.reasons.join(", ")}).`,
          };
        }

        // An enforced OS sandbox is the approval boundary for shell commands:
        // routine commands may run without a second heuristic prompt, while
        // filesystem and network access remain constrained by the backend.
        // Critical actions above are still blocked. When Sandbox is off, keep
        // the existing risk-based approval behavior.
        const sandboxActive = sandboxPolicy?.mode !== undefined && sandboxPolicy.mode !== "off";
        const sandboxedShell =
          sandboxActive && (event.toolName === "bash" || event.toolName === "powershell");
        if (sandboxedShell) return undefined;

        // The persistent temporary roots are part of the Sandbox workspace,
        // so built-in file tools should not re-prompt merely because /tmp is
        // outside the Project cwd. Path-policy enforcement above has already
        // verified the requested operation and resolves symlinked ancestors.
        const operation = sandboxToolOperation(event.toolName);
        const toolPath = resolveToolPath(input.path ?? input.file_path, ctx.cwd);
        if (
          sandboxActive &&
          operation !== null &&
          operation !== "unverifiable-write" &&
          toolPath &&
          isResolvedPathWithinRoots(toolPath, sandboxTemporaryRoots(sandboxPolicy))
        )
          return undefined;

        // "Approve for me" treats ordinary reads beyond the workspace as
        // low-friction discovery. Sensitive paths are classified high-risk
        // above and still require explicit consent.
        const autoApprovedExternalRead =
          approval.mode === "approve-for-me" &&
          decision.action === "ask" &&
          decision.risk === "medium" &&
          decision.reasons.every((reason) => reason === "read outside the workspace");
        if (
          approval.mode === "full-access" ||
          decision.action === "allow" ||
          autoApprovedExternalRead
        )
          return undefined;
        if (!ctx.hasUI) {
          return {
            block: true,
            reason: `Approval guard requires interactive approval (${decision.reasons.join(", ")}), but no UI is available.`,
          };
        }

        let approvalMessage = explanationCache.get(key);
        if (!approvalMessage && explain) {
          try {
            const generated = await explain({
              toolName: event.toolName,
              input,
              cwd: ctx.cwd,
              risk: decision.risk,
              reasons: decision.reasons,
            });
            if (generated) {
              approvalMessage = formatApprovalExplanation(generated);
              explanationCache.set(key, approvalMessage);
            }
          } catch {
            // Explanation is best-effort. Security decisions never depend on it.
          }
        }
        approvalMessage ??= semanticApprovalMessage(decision.risk, decision.reasons);

        let choice: string | undefined;
        try {
          choice = await ctx.ui.select(approvalMessage, [ALLOW_ONCE, ALLOW_SESSION, DENY], {
            timeout: APPROVAL_TIMEOUT_MS,
          });
        } catch {
          choice = undefined;
        }
        if (choice === ALLOW_ONCE) return undefined;
        if (choice === ALLOW_SESSION) {
          allowedForSession.add(key);
          return undefined;
        }
        deniedForSession.add(key);
        return {
          block: true,
          reason: `Approval guard denied or timed out (${decision.reasons.join(", ")}).`,
        };
      });
    },
  };
}
