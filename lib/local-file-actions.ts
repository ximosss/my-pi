import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import type { LocalFileAction } from "./file-opening";
import { hasJsonContentType, isApiRequestAllowed } from "./request-security";

export interface LocalFileCapability {
  available: boolean;
  platform: string;
  reason?: "disabled" | "remote" | "unsupported";
}

function isLoopback(value: string): boolean {
  return ["localhost", "127.0.0.1", "[::1]", "::1"].includes(value.toLowerCase());
}

/** Opt-in is essential: loopback can also be an SSH tunnel to another machine. */
export function localFileCapability(
  request: Request,
  env: NodeJS.ProcessEnv = process.env,
  platform = process.platform,
): LocalFileCapability {
  if (env.PI_WEB_LOCAL_FILE_ACTIONS !== "1") return { available: false, platform, reason: "disabled" };
  if (!["darwin", "win32", "linux"].includes(platform)) return { available: false, platform, reason: "unsupported" };
  const host = request.headers.get("host");
  let localHost = false;
  try { localHost = !!host && isLoopback(new URL(`http://${host}`).hostname); } catch { /* fail closed */ }
  // Next itself supplies x-forwarded-* even for direct connections. Accept only
  // one loopback peer and values identical to the local authority/protocol.
  const peer = request.headers.get("x-forwarded-for")?.replace(/^::ffff:/i, "");
  const forwardedHost = request.headers.get("x-forwarded-host");
  const forwardedProto = request.headers.get("x-forwarded-proto");
  const forwarded = request.headers.has("forwarded") || request.headers.has("x-my-pi-remote-proxy-rewrite")
    || (peer !== undefined && peer !== null && !isLoopback(peer))
    || (forwardedHost !== null && forwardedHost.toLowerCase() !== host?.toLowerCase())
    || (forwardedProto !== null && `${forwardedProto}:` !== new URL(request.url).protocol);
  const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(request.headers.get("user-agent") ?? "")
    || request.headers.get("sec-ch-ua-mobile") === "?1";
  if (!localHost || !isLoopback(new URL(request.url).hostname) || forwarded || mobile
    || (env.PI_WEB_HOSTNAME && !isLoopback(env.PI_WEB_HOSTNAME))
    || request.headers.get("sec-fetch-site") === "cross-site") {
    return { available: false, platform, reason: "remote" };
  }
  return { available: true, platform };
}

export function isLocalFileMutationAllowed(request: Request): boolean {
  // Unlike read/download, native side effects always require a same-origin JSON POST.
  return request.method === "POST" && hasJsonContentType(request)
    && request.headers.has("origin") && isApiRequestAllowed(request);
}

export interface NativeCommand { command: string; args: string[] }

/** Structured argv only. Windows user paths are data, never PowerShell source. */
export function buildLocalFileCommand(filePath: string, action: LocalFileAction, platform = process.platform): NativeCommand {
  if (action !== "reveal") throw new Error("Invalid file action");
  const p = platform === "win32" ? path.win32 : path.posix;
  if (!p.isAbsolute(filePath) || /[\u0000-\u001f]/.test(filePath)) throw new Error("Invalid file path");
  // Network shares can invoke remote handlers or leak credentials.
  if (platform === "win32" && (/^[\\/]{2}/.test(filePath) || !/^[a-z]:[\\/]/i.test(filePath) || /[:"<>|?*]/.test(filePath.slice(2)))) throw new Error("Network/device paths are not supported");
  if (platform === "darwin") return { command: "/usr/bin/open", args: ["-R", filePath] };
  if (platform === "win32") {
    const data = Buffer.from(filePath, "utf8").toString("base64");
    const script = `$ErrorActionPreference='Stop'; $target=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${data}')); `
      + `Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class MyPiReveal {
  [DllImport("shell32.dll", CharSet=CharSet.Unicode)] public static extern int SHParseDisplayName(string name, IntPtr bind, out IntPtr pidl, uint attrs, out uint found);
  [DllImport("shell32.dll")] public static extern int SHOpenFolderAndSelectItems(IntPtr pidl, uint count, IntPtr items, uint flags);
}
'@\n$pidl=[IntPtr]::Zero; $attrs=[uint32]0; [Runtime.InteropServices.Marshal]::ThrowExceptionForHR([MyPiReveal]::SHParseDisplayName($target,[IntPtr]::Zero,[ref]$pidl,0,[ref]$attrs)); try { [Runtime.InteropServices.Marshal]::ThrowExceptionForHR([MyPiReveal]::SHOpenFolderAndSelectItems($pidl,0,[IntPtr]::Zero,0)) } finally { [Runtime.InteropServices.Marshal]::FreeCoTaskMem($pidl) }`;
    return { command: path.win32.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"), args: ["-NoProfile", "-NonInteractive", "-STA", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")] };
  }
  if (platform === "linux") return { command: "/usr/bin/xdg-open", args: [p.dirname(filePath)] };
  throw new Error("Local file actions are not supported on this platform");
}

const runFile = promisify(execFile);
export type NativeRunner = (command: string, args: string[]) => Promise<string>;
const defaultRunner: NativeRunner = async (command, args) => {
  const { stdout } = await runFile(command, args, { timeout: 10_000, maxBuffer: 64 * 1024, windowsHide: true });
  return stdout;
};

export async function performLocalFileAction(filePath: string, action: LocalFileAction, platform = process.platform, run: NativeRunner = defaultRunner): Promise<void> {
  const spec = buildLocalFileCommand(filePath, action, platform);
  await run(spec.command, spec.args);
}
