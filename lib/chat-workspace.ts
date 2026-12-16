import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { getKernel } from "./kernel";
import { samePath } from "./paths";

/** Recognize only an individual allocated workspace, never its parent. */
export function isChatWorkspace(cwd: string, home = homedir()): boolean {
  const absolute = resolve(cwd);
  return (
    samePath(dirname(absolute), join(home, "pi-chats")) &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      basename(absolute),
    )
  );
}

/** Resolve an allocated workspace identity for a file/Explorer request. */
export function chatWorkspaceRootForPath(target: string, home = homedir()): string | undefined {
  const parent = join(home, "pi-chats");
  const first = relative(parent, resolve(target)).split(sep)[0];
  const root = join(parent, first);
  return isChatWorkspace(root, home) ? root : undefined;
}

/** Allocate a private workspace for a new unassigned chat, never reuse a cwd. */
export function createChatWorkspace(home = homedir()): string {
  const cwd = join(home, "pi-chats", randomUUID());
  mkdirSync(cwd, { recursive: true });
  return cwd;
}

export function registerChatWorkspaceKernelPort(): void {
  getKernel().registerProjectRegistry({
    chatWorkspaceRootForPath: (target) => chatWorkspaceRootForPath(target) ?? null,
    isChatWorkspace: (target) => isChatWorkspace(target),
  });
}

registerChatWorkspaceKernelPort();
