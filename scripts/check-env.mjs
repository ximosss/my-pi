#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const {
  getUnsupportedNodeVersionMessage,
  isNodeVersionSupported,
} = require("../bin/node-version.js");

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, "utf8"));
}

function isExactVersion(spec) {
  return typeof spec === "string" && /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(spec);
}

export function findDependencyMismatches(projectRoot = rootDir) {
  const pkgPath = path.join(projectRoot, "package.json");
  const nodeModulesDir = path.join(projectRoot, "node_modules");
  if (!existsSync(nodeModulesDir)) {
    return [{ name: "node_modules", expected: "installed", actual: "missing" }];
  }

  const pkg = readJson(pkgPath);
  const allDeps = {
    ...(pkg.dependencies ?? {}),
    ...(pkg.devDependencies ?? {}),
  };

  const mismatches = [];
  for (const [name, spec] of Object.entries(allDeps)) {
    if (!isExactVersion(spec)) continue;
    const installedPkgPath = path.join(nodeModulesDir, ...name.split("/"), "package.json");
    if (!existsSync(installedPkgPath)) {
      mismatches.push({ name, expected: spec, actual: "missing" });
      continue;
    }
    try {
      const installed = readJson(installedPkgPath);
      if (installed.version !== spec) {
        mismatches.push({ name, expected: spec, actual: installed.version ?? "unknown" });
      }
    } catch {
      mismatches.push({ name, expected: spec, actual: "unreadable" });
    }
  }
  return mismatches;
}

function getConfiguredHooksPath(projectRoot) {
  try {
    return execFileSync("git", ["config", "--get", "core.hooksPath"], {
      cwd: projectRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

export function runEnvCheck(options = {}) {
  const { warnOnly = false, quiet = false, checkHooks = true, projectRoot = rootDir } = options;
  const issues = [];
  const warnings = [];

  if (!isNodeVersionSupported(process.version)) {
    issues.push(getUnsupportedNodeVersionMessage(process.version));
  }

  const mismatches = findDependencyMismatches(projectRoot);
  if (mismatches.length > 0) {
    const details = mismatches
      .slice(0, 8)
      .map((item) => `  - ${item.name}: installed ${item.actual}, expected ${item.expected}`)
      .join("\n");
    const extra = mismatches.length > 8 ? `\n  ... and ${mismatches.length - 8} more` : "";
    issues.push(
      `Dependencies are out of sync with package.json:\n${details}${extra}\nRun: npm run setup`,
    );
  }

  if (checkHooks && existsSync(path.join(projectRoot, ".githooks"))) {
    const hooksPath = getConfiguredHooksPath(projectRoot);
    if (hooksPath !== ".githooks") {
      warnings.push(
        `Git hooks are not enabled (core.hooksPath=${hooksPath || "<unset>"}). Run: npm run setup`,
      );
    }
  }

  if (issues.length > 0) {
    const prefix = warnOnly ? "[check-env warning]" : "[check-env error]";
    console.error(`${prefix}\n${issues.join("\n\n")}`);
  }
  if (warnings.length > 0 && !quiet) {
    console.warn(`[check-env notice]\n${warnings.join("\n")}`);
  }
  if (issues.length === 0 && warnings.length === 0 && !quiet) {
    console.log(`[check-env] OK (Node ${process.version}, dependencies & git hooks synced)`);
  }

  return { ok: issues.length === 0, issues, warnings };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = new Set(process.argv.slice(2));
  const result = runEnvCheck({
    warnOnly: args.has("--warn"),
    quiet: args.has("--quiet"),
    checkHooks: !args.has("--no-hooks"),
  });
  if (!result.ok && !args.has("--warn")) {
    process.exit(1);
  }
}
