import { readdirSync } from "fs";
import { homedir } from "os";
import path from "path";
import {
  getAdditionalAllowedRoots,
  getCachedAllowedFileRoots,
  normalizeSlashes,
  setCachedAllowedFileRoots,
} from "./allowed-roots";
import { getKernel } from "./kernel";
import { isExistingPathWithinRoots, isPathWithinRoots } from "./path-security";
export { allowFileRoot, normalizeSlashes } from "./allowed-roots";
export { isWindowsAbsolutePath } from "./paths";

const ALLOWED_ROOTS_TTL_MS = 5_000;

export async function getAllowedFileRoots(): Promise<Set<string>> {
  const now = Date.now();
  const cached = getCachedAllowedFileRoots();
  if (cached && cached.expiresAt > now) return cached.roots;

  const kernel = getKernel();
  const sessions = await kernel.sessionStore.listAllSessions();
  const roots = new Set<string>();
  for (const s of sessions) {
    if (s.cwd) roots.add(normalizeSlashes(s.cwd));
    // The project root (main repo shared by all worktrees) is browsable too —
    // the project dropdown lists it even when only worktrees have sessions.
    if (s.projectRoot) roots.add(normalizeSlashes(s.projectRoot));
  }

  try {
    for (const project of kernel.projectRegistry.listProjects()) {
      roots.add(normalizeSlashes(project.primaryRoot));
      for (const root of project.additionalRoots) roots.add(normalizeSlashes(root));
    }
  } catch {
    // A damaged project registry must not broaden access or break session roots.
  }

  // Also allow ~/pi-cwd-* directories created by the default-cwd endpoint.
  try {
    for (const name of readdirSync(homedir())) {
      if (/^pi-cwd-\d{8}$/.test(name)) {
        roots.add(normalizeSlashes(path.join(homedir(), name)));
      }
    }
  } catch {
    // ignore if home is unreadable
  }

  // Include allocated chat workspaces even before the first message persists
  // a session. Authorize individual UUID directories, never the whole parent.
  try {
    const chatRoot = path.join(homedir(), "pi-chats");
    for (const entry of readdirSync(chatRoot, { withFileTypes: true })) {
      if (
        entry.isDirectory() &&
        kernel.projectRegistry.isChatWorkspace(path.join(chatRoot, entry.name))
      ) {
        roots.add(normalizeSlashes(path.join(chatRoot, entry.name)));
      }
    }
  } catch {
    // No independently allocated chat workspaces yet.
  }

  for (const root of getAdditionalAllowedRoots()) roots.add(root);

  setCachedAllowedFileRoots({ roots, expiresAt: now + ALLOWED_ROOTS_TTL_MS });
  return roots;
}

/** Authorize a path lexically, without touching the filesystem. */
export function isFilePathAllowed(target: string, allowedRoots: Set<string>): boolean {
  return isPathWithinRoots(target, allowedRoots);
}

/** Authorize an existing path after resolving symbolic links. */
export function isExistingFilePathAllowed(target: string, allowedRoots: Set<string>): boolean {
  return isExistingPathWithinRoots(target, allowedRoots);
}
