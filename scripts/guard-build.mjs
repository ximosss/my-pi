#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function hasActiveDevLock(projectRoot = rootDir) {
  const lockPath = path.join(projectRoot, ".next", "dev", "lock");
  if (!existsSync(lockPath)) return false;

  if (process.platform === "win32") return true;

  try {
    const out = execFileSync("lsof", ["-t", lockPath], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return out.length > 0;
  } catch (error) {
    // lsof exits with code 1 when no process holds the file; ENOENT means lsof is unavailable.
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
      return false;
    }
    return false;
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  if (process.env.ALLOW_BUILD_DURING_DEV === "1") {
    process.exit(0);
  }

  if (hasActiveDevLock(rootDir)) {
    console.error(
      [
        "[guard-build] Refusing to run `next build` while `next dev` is active in this checkout.",
        "Building overwrites `.next/` and breaks the running dev server.",
        "Stop `next dev` first, build in a clean worktree, or override with ALLOW_BUILD_DURING_DEV=1.",
      ].join("\n"),
    );
    process.exit(1);
  }
}
