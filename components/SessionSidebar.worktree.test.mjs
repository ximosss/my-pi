import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = await readFile(new URL("./SessionSidebar.tsx", import.meta.url), "utf8");

test("uses the server-resolved current worktree identity", () => {
  assert.match(source, /currentWorktreePath: string \| null/);
  assert.match(
    source,
    /const currentWorktree =[\s\S]*?worktreeState\.currentWorktreePath[\s\S]*?worktree\.path === worktreeState\.currentWorktreePath/,
  );
  assert.match(source, /currentWorktreePath=\{currentWorktreePath\}/);
  assert.doesNotMatch(source, /const isCurrent = wt\.path === selectedCwd/);
});

test("Git overview is read-only and refreshes when opened", () => {
  assert.match(source, /branches: d\.branches \?\? \[\]/);
  assert.match(source, /if \(!wtDropdownOpen\) setWtRefreshKey/);
  assert.match(source, /aria-expanded=\{wtDropdownOpen\}/);
  assert.match(source, /<GitOverview/);
  assert.doesNotMatch(source, /handleCreateWorktree|handleRemoveWorktree|wtNewOpen|wtConfirmRemove/);
  assert.doesNotMatch(source, /t\("sidebar\.main"\)/);
});
