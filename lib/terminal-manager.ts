import { randomUUID } from "crypto";
import { realpathSync } from "fs";
import { homedir } from "os";
import { createStateSlot, getKernel } from "./kernel";
import { isAbsolute, relative, resolve } from "path";
import type { IPty } from "node-pty";
import { samePath } from "./paths";
import type { WrappedCommand } from "./sandbox/types";

export type TerminalEvent =
  | { type: "output"; data: string; offset: number; reset?: boolean }
  | { type: "exit"; exitCode: number }
  | { type: "closed" };

type TerminalListener = (event: TerminalEvent) => void;

interface TerminalRecord {
  pty: IPty;
  cwd: string;
  listeners: Set<TerminalListener>;
  backlog: string;
  offset: number;
  exited: boolean;
  exitCode: number | null;
  cleanupTimer: ReturnType<typeof setTimeout> | null;
  cleanup?: () => void | Promise<void>;
  cleaned: boolean;
}

const terminalsSlot = createStateSlot<Map<string, TerminalRecord>>("web-terminals");
const terminalsShutdownBoundSlot = createStateSlot<boolean>("web-terminals-shutdown-bound");

// ponytail: bounded replay; use terminal serialization if full-screen snapshots become necessary.
const MAX_BACKLOG = 128 * 1024;
export const TERMINAL_RECONNECT_MS = 120_000;

function registry(): Map<string, TerminalRecord> {
  return terminalsSlot.get(
    () => {
      const map = new Map<string, TerminalRecord>();
      if (!terminalsShutdownBoundSlot.peek()) {
        terminalsShutdownBoundSlot.set(true);
        const shutdown = () => {
          const current = terminalsSlot.peek();
          if (!current) return;
          for (const id of [...current.keys()]) killTerminal(id, true);
        };
        process.once("exit", shutdown);
        process.once("SIGINT", shutdown);
        process.once("SIGTERM", shutdown);
      }
      return map;
    },
    (map) => {
      for (const id of [...map.keys()]) killTerminal(id, true);
    },
  );
}

function shellEnvironment(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  env.TERM = "xterm-256color";
  env.COLORTERM = "truecolor";
  // Windows shells (Git Bash / MSYS2, cmd, PowerShell) otherwise inherit the
  // system ANSI codepage (e.g. GBK on zh-CN) and mangle non-ASCII filenames.
  if (!process.env.LANG && !process.env.LC_ALL && !process.env.LC_CTYPE) env.LANG = "C.UTF-8";
  return env;
}

function emit(record: TerminalRecord, event: TerminalEvent): void {
  for (const listener of record.listeners) listener(event);
}

function scheduleCleanup(id: string, record: TerminalRecord): void {
  if (record.cleanupTimer || record.listeners.size || registry().get(id) !== record) return;
  record.cleanupTimer = setTimeout(() => killTerminal(id), TERMINAL_RECONNECT_MS);
  record.cleanupTimer.unref?.();
}

function dimension(value: number, fallback: number): number {
  return Math.min(1000, Math.max(2, Number.isFinite(value) ? Math.floor(value) : fallback));
}

function cleanupTerminalResources(record: TerminalRecord): void {
  if (record.cleaned) return;
  record.cleaned = true;
  void Promise.resolve(record.cleanup?.()).catch((error) => {
    console.error("[pi-web] failed to clean up terminal sandbox:", error);
  });
}

export function getTerminalShell(): { command: string; args: string[] } {
  return process.platform === "win32"
    ? { command: process.env.ComSpec ?? "cmd.exe", args: [] }
    : { command: process.env.SHELL || "/bin/sh", args: ["-l"] };
}

export function createTerminal(
  cwd: string,
  cols: number,
  rows: number,
  id: string = randomUUID(),
  wrapped?: WrappedCommand,
): string {
  const existing = registry().get(id);
  if (existing) {
    void Promise.resolve(wrapped?.cleanup?.()).catch(() => {});
    if (!samePath(existing.cwd, cwd)) throw new Error("Terminal belongs to a different workspace");
    return id;
  }
  let spawn: typeof import("node-pty").spawn;
  try {
    // Load inside creation so native module failures reach the API's JSON error handler.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    ({ spawn } = require("node-pty") as typeof import("node-pty"));
  } catch (error) {
    void Promise.resolve(wrapped?.cleanup?.()).catch(() => {});
    throw new Error(
      `Cannot load the node-pty native terminal module for ${process.platform}-${process.arch}. ` +
        "The binary may be missing or incompatible. In the My-Pi installation directory " +
        "(the npx cache directory when using npx), run: npm rebuild node-pty --build-from-source --ignore-scripts=false --foreground-scripts. " +
        "On Debian/Ubuntu, install build tools first: sudo apt-get install -y python3 build-essential. " +
        `Then restart My-Pi. Original error: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  const shell = getTerminalShell();
  let pty: IPty;
  try {
    pty = spawn(wrapped?.command ?? shell.command, wrapped?.args ?? shell.args, {
      name: "xterm-256color",
      cols: dimension(cols, 80),
      rows: dimension(rows, 24),
      cwd: cwd || homedir(),
      env: { ...shellEnvironment(), ...wrapped?.env },
    });
  } catch (error) {
    void Promise.resolve(wrapped?.cleanup?.()).catch(() => {});
    throw error;
  }
  const record: TerminalRecord = {
    pty,
    cwd,
    listeners: new Set(),
    backlog: "",
    offset: 0,
    exited: false,
    exitCode: null,
    cleanupTimer: null,
    cleanup: wrapped?.cleanup,
    cleaned: false,
  };
  registry().set(id, record);
  // Includes creations whose response or initial SSE connection never arrives.
  scheduleCleanup(id, record);

  pty.onData((data) => {
    record.backlog = (record.backlog + data).slice(-MAX_BACKLOG);
    record.offset += data.length;
    emit(record, { type: "output", data, offset: record.offset });
  });
  pty.onExit(({ exitCode }) => {
    if (record.cleanupTimer) clearTimeout(record.cleanupTimer);
    record.cleanupTimer = null;
    record.exited = true;
    record.exitCode = exitCode;
    cleanupTerminalResources(record);
    emit(record, { type: "exit", exitCode });
    scheduleCleanup(id, record);
  });
  return id;
}

export function hasTerminal(id: string): boolean {
  return registry().has(id);
}

export function getTerminalCwd(id: string): string | undefined {
  return registry().get(id)?.cwd;
}

export function subscribeTerminal(
  id: string,
  listener: TerminalListener,
  after?: number,
): {
  output: Extract<TerminalEvent, { type: "output" }>;
  exited: boolean;
  exitCode: number | null;
  unsubscribe: () => void;
} | null {
  const record = registry().get(id);
  if (!record) return null;
  record.listeners.add(listener);
  if (record.cleanupTimer) clearTimeout(record.cleanupTimer);
  record.cleanupTimer = null;
  const start = record.offset - record.backlog.length;
  const reset = after === undefined || after < start || after > record.offset;
  return {
    output: {
      type: "output",
      data: reset ? record.backlog : record.backlog.slice(after - start),
      offset: record.offset,
      reset,
    },
    exited: record.exited,
    exitCode: record.exitCode,
    unsubscribe: () => {
      record.listeners.delete(listener);
      scheduleCleanup(id, record);
    },
  };
}

export function writeTerminal(id: string, data: string): boolean {
  const record = registry().get(id);
  if (!record || record.exited) return false;
  record.pty.write(data);
  return true;
}

export function resizeTerminal(id: string, cols: number, rows: number): boolean {
  const record = registry().get(id);
  if (!record || record.exited) return false;
  record.pty.resize(dimension(cols, 80), dimension(rows, 24));
  return true;
}

export function killTerminalsWithinRoots(roots: Set<string>): number {
  const canonical = (value: string) => {
    try {
      return realpathSync(resolve(value));
    } catch {
      return resolve(value);
    }
  };
  const isWithinRoots = (cwd: string) =>
    Array.from(roots).some((root) => {
      const canonicalRoot = canonical(root);
      const canonicalCwd = canonical(cwd);
      if (samePath(canonicalRoot, canonicalCwd)) return true;
      const rel = relative(canonicalRoot, canonicalCwd);
      return (
        rel !== ".." &&
        !rel.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`) &&
        !isAbsolute(rel)
      );
    });
  const ids = Array.from(registry())
    .filter(([, record]) => isWithinRoots(record.cwd))
    .map(([id]) => id);
  for (const id of ids) killTerminal(id, true);
  return ids.length;
}

export function killTerminal(id: string, force = false): boolean {
  const record = registry().get(id);
  if (!record) return false;
  if (record.cleanupTimer) clearTimeout(record.cleanupTimer);
  registry().delete(id);
  if (!record.exited) {
    record.pty.kill(force ? "SIGKILL" : undefined);
    if (force) {
      cleanupTerminalResources(record);
    } else {
      // A shell may trap SIGHUP; explicit close and lease expiry must still finish.
      record.cleanupTimer = setTimeout(() => {
        if (!record.exited) record.pty.kill("SIGKILL");
        cleanupTerminalResources(record);
      }, 2000);
      record.cleanupTimer.unref?.();
    }
  }
  emit(record, { type: "closed" });
  record.listeners.clear();
  return true;
}

export function registerTerminalManagerKernelHandlers(): void {
  const kernel = getKernel();
  kernel.subscribeOnce("project.sandbox.changed", "terminal-manager", (event) => {
    killTerminalsWithinRoots(new Set(event.affectedRoots));
  });
  kernel.subscribeOnce("session.sandbox.changed", "terminal-manager", (event) => {
    killTerminalsWithinRoots(new Set(event.affectedRoots));
  });
}

registerTerminalManagerKernelHandlers();
