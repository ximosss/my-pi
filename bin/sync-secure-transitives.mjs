#!/usr/bin/env node

import { cpSync, existsSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const codingAgentModules = join(
  root,
  "node_modules",
  "@earendil-works",
  "pi-coding-agent",
  "node_modules",
);
const packages = [
  { name: "brace-expansion", version: "5.0.12" },
  { name: "minimatch", version: "11.0.13" },
  { name: "semver", version: "7.8.6" },
  { name: "undici", version: "8.12.4" },
];

function packageVersion(directory) {
  return JSON.parse(readFileSync(join(directory, "package.json"), "utf8")).version;
}

for (const dependency of packages) {
  const source = join(root, "node_modules", dependency.name);
  const target = join(codingAgentModules, dependency.name);
  if (!existsSync(target)) {
    continue;
  }
  const sourceVersion = packageVersion(source);
  if (sourceVersion !== dependency.version) {
    throw new Error(
      `[pi-web] expected ${dependency.name} ${dependency.version}, found ${sourceVersion}`,
    );
  }
  if (packageVersion(target) === dependency.version) {
    continue;
  }

  // If pi-coding-agent ships nested shrinkwrap copies whose versions lag behind
  // audited top-level overrides, replace those nested copies after clean install.
  rmSync(target, { recursive: true, force: true });
  cpSync(source, target, { recursive: true, force: true, preserveTimestamps: true });

  if (packageVersion(target) !== dependency.version) {
    throw new Error(`[pi-web] failed to synchronize ${dependency.name} ${dependency.version}`);
  }
  console.log(
    `[pi-web] synchronized secure ${dependency.name} ${dependency.version} into pi-coding-agent`,
  );
}
