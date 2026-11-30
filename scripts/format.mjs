#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const FORMATTABLE_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".json",
  ".css",
  ".md",
  ".yml",
  ".yaml",
]);

function runGit(args, cwd = rootDir) {
  try {
    return execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return "";
  }
}

export function isFormattablePath(filePath) {
  return FORMATTABLE_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

export function parseStatusPaths(porcelainOutput) {
  const files = [];
  for (const rawLine of porcelainOutput.split("\n")) {
    if (!rawLine) continue;
    const status = rawLine.slice(0, 2);
    if (status.includes("D")) continue;
    let filePath = rawLine.slice(3).trim();
    if (!filePath) continue;
    if (filePath.includes(" -> ")) {
      filePath = filePath.split(" -> ").at(-1) ?? filePath;
    }
    if (filePath.startsWith('"') && filePath.endsWith('"')) {
      try {
        filePath = JSON.parse(filePath);
      } catch {
        filePath = filePath.slice(1, -1);
      }
    }
    files.push(filePath);
  }
  return files;
}

function collectFiles({ staged, baseRef, explicitPaths }, cwd = rootDir) {
  if (explicitPaths.length > 0) {
    return explicitPaths;
  }

  let rawFiles = [];
  if (staged) {
    rawFiles = runGit(["diff", "--cached", "--name-only", "--diff-filter=ACMR"], cwd)
      .split("\n")
      .filter(Boolean);
  } else if (baseRef) {
    rawFiles = runGit(["diff", "--name-only", "--diff-filter=ACMR", `${baseRef}...HEAD`], cwd)
      .split("\n")
      .filter(Boolean);
  } else {
    const workingTree = parseStatusPaths(runGit(["status", "--porcelain=v1", "-uall"], cwd));
    if (workingTree.length > 0) {
      rawFiles = workingTree;
    } else {
      rawFiles = runGit(
        ["diff-tree", "--no-commit-id", "--name-only", "--diff-filter=ACMR", "-r", "HEAD"],
        cwd,
      )
        .split("\n")
        .filter(Boolean);
    }
  }

  return [...new Set(rawFiles)].filter(
    (file) => isFormattablePath(file) && existsSync(path.resolve(cwd, file)),
  );
}

function parseCliArgs(argv) {
  const options = {
    check: false,
    staged: false,
    all: false,
    baseRef: "",
    explicitPaths: [],
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--check") {
      options.check = true;
    } else if (arg === "--write") {
      options.check = false;
    } else if (arg === "--staged") {
      options.staged = true;
    } else if (arg === "--all") {
      options.all = true;
    } else if (arg === "--base") {
      options.baseRef = argv[++i] ?? "";
    } else if (arg.startsWith("--base=")) {
      options.baseRef = arg.slice("--base=".length);
    } else if (arg === "--") {
      options.explicitPaths.push(...argv.slice(i + 1));
      break;
    } else {
      options.explicitPaths.push(arg);
    }
  }

  return options;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const options = parseCliArgs(process.argv.slice(2));
  const prettierBin = path.join(
    rootDir,
    "node_modules",
    ".bin",
    process.platform === "win32" ? "prettier.cmd" : "prettier",
  );
  if (!existsSync(prettierBin)) {
    console.error("[format] Prettier is not installed. Run: npm run setup");
    process.exit(1);
  }

  const targets = options.all ? ["."] : collectFiles(options, rootDir);
  if (targets.length === 0) {
    console.log(`[format] No changed formattable files to ${options.check ? "check" : "format"}.`);
    process.exit(0);
  }

  const prettierArgs = [options.check ? "--check" : "--write", "--ignore-unknown", ...targets];
  const result = spawnSync(prettierBin, prettierArgs, {
    cwd: rootDir,
    stdio: "inherit",
  });
  process.exit(result.status ?? 1);
}
