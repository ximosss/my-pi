#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findDependencyMismatches, runEnvCheck } from "./check-env.mjs";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = new Set(process.argv.slice(2));
const skipInstall = args.has("--skip-install");
const forceInstall = args.has("--force-install");
const withPlaywright = args.has("--with-playwright");

function runStep(command, commandArgs, label) {
  console.log(`[setup] ${label}...`);
  const result = spawnSync(command, commandArgs, {
    cwd: rootDir,
    stdio: "inherit",
  });
  if ((result.status ?? 1) !== 0) {
    process.exit(result.status ?? 1);
  }
}

function enableGitHooks() {
  const hooksDir = path.join(rootDir, ".githooks");
  if (!existsSync(hooksDir)) return;

  for (const entry of readdirSync(hooksDir)) {
    const filePath = path.join(hooksDir, entry);
    try {
      chmodSync(filePath, 0o755);
    } catch {
      // Ignore chmod errors on platforms/filesystems that do not support POSIX modes.
    }
  }

  try {
    execFileSync("git", ["config", "core.hooksPath", ".githooks"], {
      cwd: rootDir,
      stdio: "inherit",
    });
    console.log("[setup] Git hooks enabled (core.hooksPath=.githooks)");
  } catch {
    console.warn("[setup] Skipped git core.hooksPath configuration (not a git repository?)");
  }
}

const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
const npxCmd = process.platform === "win32" ? "npx.cmd" : "npx";

if (!skipInstall) {
  const mismatches = findDependencyMismatches(rootDir);
  if (forceInstall || mismatches.length > 0) {
    runStep(npmCmd, ["ci"], "Installing dependencies with npm ci");
  } else {
    console.log(
      "[setup] Dependencies already match package.json (pass --force-install to reinstall)",
    );
  }
}

enableGitHooks();

if (withPlaywright) {
  runStep(npxCmd, ["playwright", "install", "chromium"], "Installing Playwright Chromium");
}

const env = runEnvCheck({ checkHooks: true });
if (!env.ok) {
  process.exit(1);
}
