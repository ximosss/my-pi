import type { ExtensionAPI, InlineExtension } from "@earendil-works/pi-coding-agent";
import { homedir } from "node:os";
import { basename, isAbsolute, relative, resolve, sep } from "node:path";
import { canReadPath, canWritePath } from "./sandbox/path-policy";
import type { SandboxPolicy } from "./sandbox/types";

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
  return /(^|\/)\.ssh(\/|$)/.test(normalized)
    || /(^|\/)\.aws(\/|$)/.test(normalized)
    || /(^|\/)\.gnupg(\/|$)/.test(normalized)
    || /(^|\/)\.kube(\/|$)/.test(normalized)
    || /(^|\/)\.config\/(gcloud|gh)(\/|$)/.test(normalized)
    || /(^|\/)\.pi\/agent\/(auth\.json|models\.json)$/.test(normalized)
    || /^\.env(?:\.|$)/.test(name)
    || /^(credentials?|secrets?|auth)\.json$/.test(name)
    || /(^|[_-])(id_rsa|id_ed25519|private[_-]?key)(\.|$)/.test(name)
    || /\.(pem|p12|pfx|key)$/.test(name);
}

function shellDecision(command: string, cwd: string): ApprovalDecision {
  // Remove shell quoting, not quoted contents: quoting a dangerous target must
  // not bypass the guard (for example: rm -rf "$HOME").
  const scan = command.replace(/["']/g, "");
  const catastrophic: string[] = [];
  const risky: string[] = [];

  if (/:\(\)\s*\{[^}]*\};\s*:/.test(command)) catastrophic.push("fork bomb");
  if (/\bmkfs(?:\.\w+)?\b|\bwipefs\b/.test(scan)) catastrophic.push("filesystem destruction");
  if (/\bdd\b[^\n;&|]*\bof=\/dev\/(?:sd|nvme|hd|vd|disk)/.test(scan)) catastrophic.push("raw disk overwrite");
  if (/\brm\b[^\n;&|]*--no-preserve-root/.test(scan)) catastrophic.push("root protection disabled");
  if (/\brm\b[^\n;&|]*(?:-[a-z]*[rR][a-z]*|--recursive)[^\n;&|]*(?:\s\/\s*$|\s\/\*|\s~(?:\/\*)?(?:\s|$)|\s\$\{?HOME\}?(?:\/\*)?(?:\s|$))/.test(scan)) {
    catastrophic.push("recursive deletion of root or home");
  }
  if (catastrophic.length) return { action: "deny", risk: "critical", reasons: unique(catastrophic) };

  if (/\b(?:sudo|doas|su)\b/.test(scan)) risky.push("privilege escalation");
  if (/\b(?:rm|rmdir|shred|unlink)\b|\bfind\b[^\n;&|]*\s-delete\b/.test(scan)) risky.push("deletion");
  if (/\bgit\s+(?:clean\b|reset\s+--hard\b|push\b[^\n;&|]*(?:--force|-f\b)|branch\s+-D\b)/.test(scan)) risky.push("destructive Git operation");
  if (/\b(?:systemctl|service|shutdown|reboot|poweroff|mount|umount|killall|pkill)\b/.test(scan)) risky.push("system or process control");
  if (/\b(?:apt(?:-get)?|dnf|yum|pacman|apk)\s+(?:install|remove|purge|upgrade)\b/.test(scan)
    || /\b(?:npm|pnpm|yarn)\s+(?:install|add|remove|uninstall)\b/.test(scan)
    || /\bpip(?:3)?\s+(?:install|uninstall)\b/.test(scan)) risky.push("software installation or removal");
  if (/\b(?:curl|wget)\b[^\n]*(?:\||>)\s*(?:sh|bash|zsh|python|node)\b/.test(scan)) risky.push("download and execute");
  if (/\b(?:curl|wget)\b[^\n;&|]*(?:--upload-file|-T\s|--data|-d\s|--form|-F\s)/.test(scan)
    || /\b(?:scp|sftp|rsync|nc|ncat|netcat)\b/.test(scan)) risky.push("outbound data transfer");
  if (/\b(?:chmod|chown|chgrp|setfacl)\b/.test(scan)) risky.push("permission or ownership change");
  if (/\b(?:cp|mv|install)\b[^\n;&|]*\s(?:\/|~\/)/.test(scan)
    || /\b(?:sed\s+-i|perl\s+-pi)\b[^\n;&|]*(?:\/|~\/)/.test(scan)) risky.push("file mutation at an absolute or home path");
  if (/(?:^|[\s/])(?:\.ssh|\.aws|\.gnupg|\.kube)(?:\/|\s|$)/i.test(scan)
    || /(?:^|[\s/])\.env(?:\.[\w-]+)?(?:\s|$)/i.test(scan)
    || /(?:auth\.json|credentials\.json|id_rsa|id_ed25519|\.pem)(?:\s|$)/i.test(scan)) {
    risky.push("access to sensitive credentials or configuration");
  }
  if (/\b(?:Remove-Item|Clear-Content|Set-Content|Add-Content|Stop-Process|Stop-Service|Restart-Service|Set-Acl)\b/i.test(scan)) {
    risky.push("destructive PowerShell operation");
  }
  if (/\b(?:Invoke-Expression|iex)\b/i.test(scan) && /\b(?:Invoke-WebRequest|iwr|curl|wget)\b/i.test(scan)) {
    risky.push("download and execute");
  }

  const redirect = /(?:^|[^<])(?:&>|\d*>{1,2})\s*([^\s;|&]+)/g;
  let match: RegExpExecArray | null;
  while ((match = redirect.exec(scan))) {
    const raw = match[1].replace(/^['"]|['"]$/g, "");
    if (raw.includes("$") || /^\/dev\/(?:null|stdout|stderr)$/.test(raw) || /^\/tmp(?:\/|$)/.test(raw)) continue;
    const target = resolveToolPath(raw, cwd);
    if (target && (!isInside(target, cwd) || isSensitivePath(target))) risky.push("shell write outside the workspace or to sensitive data");
  }
  if (/\btee\b[^\n;&|]*\s(?:\/|~\/)/.test(scan) || /\bdd\b[^\n;&|]*\bof=(?:\/|~\/)/.test(scan)) {
    risky.push("shell write to an absolute or home path");
  }

  return risky.length ? { action: "ask", risk: "high", reasons: unique(risky) } : { action: "allow" };
}

export function classifyToolCall(toolName: string, input: Record<string, unknown>, cwd: string): ApprovalDecision {
  if (toolName === "bash" || toolName === "powershell") {
    return shellDecision(String(input.command ?? ""), cwd);
  }

  const pathValue = input.path ?? input.file_path;
  const path = resolveToolPath(pathValue, cwd);
  if (!path) return { action: "allow" };

  const mutation = toolName === "write" || toolName === "edit" || toolName === "apply_patch";
  const read = toolName === "read" || toolName === "grep" || toolName === "find" || toolName === "ls";
  if (!mutation && !read) return { action: "allow" };

  const reasons: string[] = [];
  if (!isInside(path, cwd)) reasons.push(mutation ? "write outside the workspace" : "read outside the workspace");
  if (isSensitivePath(path)) reasons.push(mutation ? "modify sensitive credentials or configuration" : "read sensitive credentials or configuration");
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
  const path = rawPath === undefined && operation === "read" ? resolve(cwd) : resolveToolPath(rawPath, cwd);
  if (!path) return `Sandbox denied ${operation} access because the target path is missing`;
  const allowed = operation === "write" ? canWritePath(policy, path) : canReadPath(policy, path);
  return allowed ? null : `Sandbox denied ${operation} access to path: ${path}`;
}

function describeCall(toolName: string, input: Record<string, unknown>): string {
  const primary = toolName === "bash" || toolName === "powershell"
    ? String(input.command ?? "")
    : String(input.path ?? input.file_path ?? JSON.stringify(input));
  return primary.length > 6000 ? `${primary.slice(0, 6000)}\n… (truncated)` : primary;
}

function callKey(toolName: string, input: Record<string, unknown>, cwd: string): string {
  return JSON.stringify([cwd, toolName, input]);
}

export function createApprovalGuardExtension(sandboxPolicy?: SandboxPolicy): InlineExtension {
  return {
    name: HOST_EXTENSION_NAME,
    hidden: true,
    factory: (pi: ExtensionAPI) => {
      const allowedForSession = new Set<string>();
      const deniedForSession = new Set<string>();

      pi.on("tool_call", async (event, ctx) => {
        const input = (event.input ?? {}) as Record<string, unknown>;
        const sandboxDenial = sandboxToolCallDenial(sandboxPolicy, event.toolName, input, ctx.cwd);
        if (sandboxDenial) return { block: true, reason: sandboxDenial };
        const key = callKey(event.toolName, input, ctx.cwd);
        if (deniedForSession.has(key)) return { block: true, reason: "Approval guard: this exact action was previously denied." };
        if (allowedForSession.has(key)) return undefined;

        const decision = classifyToolCall(event.toolName, input, ctx.cwd);
        if (decision.action === "allow") return undefined;
        const detail = describeCall(event.toolName, input);
        if (decision.action === "deny") {
          return {
            block: true,
            terminate: true,
            reason: `Approval guard blocked a critical-risk action (${decision.reasons.join(", ")}):\n${detail}`,
          };
        }
        if (!ctx.hasUI) {
          return {
            block: true,
            reason: `Approval guard requires interactive approval (${decision.reasons.join(", ")}), but no UI is available.`,
          };
        }

        let choice: string | undefined;
        try {
          choice = await ctx.ui.select(
            `Approval required · ${decision.risk} risk\n${decision.reasons.join(", ")}\n\n${detail}`,
            [ALLOW_ONCE, ALLOW_SESSION, DENY],
            { timeout: APPROVAL_TIMEOUT_MS },
          );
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
          reason: `Approval guard denied or timed out (${decision.reasons.join(", ")}):\n${detail}`,
        };
      });
    },
  };
}
