#!/usr/bin/env node

import { copyFile, mkdir, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const PATCHED_PI_AI_FILES = [
  "dist/api/openai-responses-shared.js",
  "dist/types.d.ts",
  "dist/utils/assistant-message-frame.js",
  "dist/utils/assistant-message-frame.d.ts",
];

async function packageVersion(packageRoot) {
  const value = JSON.parse(await readFile(join(packageRoot, "package.json"), "utf8"));
  return typeof value.version === "string" ? value.version : null;
}

/**
 * npm may install a second pi-ai under pi-coding-agent even when both packages
 * have the same version. patch-package patches only the top-level resolution,
 * so mirror the patched runtime files into the copy AgentSession actually loads.
 */
export async function syncPatchedPiAi(rootDir = process.cwd()) {
  const sourceRoot = join(rootDir, "node_modules/@earendil-works/pi-ai");
  const nestedRoots = [
    join(rootDir, "node_modules/@earendil-works/pi-coding-agent/node_modules/@earendil-works/pi-ai"),
  ];

  if (!existsSync(sourceRoot)) return [];
  const sourceVersion = await packageVersion(sourceRoot);
  const synced = [];

  for (const targetRoot of nestedRoots) {
    if (!existsSync(targetRoot)) continue;
    const targetVersion = await packageVersion(targetRoot);
    if (targetVersion !== sourceVersion) {
      throw new Error(`Refusing to copy pi-ai patch from ${sourceVersion} to ${targetVersion}`);
    }
    for (const relativePath of PATCHED_PI_AI_FILES) {
      const target = join(targetRoot, relativePath);
      await mkdir(dirname(target), { recursive: true });
      await copyFile(join(sourceRoot, relativePath), target);
    }
    synced.push(targetRoot);
  }

  return synced;
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : null;
if (invokedPath === fileURLToPath(import.meta.url)) {
  const synced = await syncPatchedPiAi();
  for (const packageRoot of synced) {
    console.log(`[pi-web] synchronized patched pi-ai into ${packageRoot}`);
  }
}
