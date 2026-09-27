import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import {
  PATCHED_PI_AI_FILES,
  syncPatchedPiAi,
} from "../bin/sync-patched-pi-ai.mjs";

async function makePackage(root, version, prefix) {
  await mkdir(root, { recursive: true });
  await writeFile(join(root, "package.json"), JSON.stringify({ version }));
  for (const relativePath of PATCHED_PI_AI_FILES) {
    const path = join(root, relativePath);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, `${prefix}:${relativePath}`);
  }
}

test("copies the patched top-level pi-ai runtime into coding-agent's nested copy", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-web-pi-ai-sync-"));
  try {
    const source = join(root, "node_modules/@earendil-works/pi-ai");
    const target = join(root, "node_modules/@earendil-works/pi-coding-agent/node_modules/@earendil-works/pi-ai");
    await makePackage(source, "0.85.1", "patched");
    await makePackage(target, "0.85.1", "original");

    assert.deepEqual(await syncPatchedPiAi(root), [target]);
    for (const relativePath of PATCHED_PI_AI_FILES) {
      assert.equal(await readFile(join(target, relativePath), "utf8"), `patched:${relativePath}`);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("refuses to copy runtime patches across pi-ai versions", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-web-pi-ai-sync-"));
  try {
    await makePackage(join(root, "node_modules/@earendil-works/pi-ai"), "0.85.1", "patched");
    await makePackage(
      join(root, "node_modules/@earendil-works/pi-coding-agent/node_modules/@earendil-works/pi-ai"),
      "0.86.0",
      "original",
    );
    await assert.rejects(() => syncPatchedPiAi(root), /Refusing to copy pi-ai patch/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
