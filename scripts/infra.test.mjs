import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { findDependencyMismatches } from "./check-env.mjs";
import { parseDevArgs } from "./dev.mjs";
import { isFormattablePath, parseStatusPaths } from "./format.mjs";
import {
  getManagedWorktreePath,
  parseWorktreeListPorcelain,
  sanitizeBranchForDir,
} from "./worktree.mjs";

test("findDependencyMismatches detects pinned version drift and passes when aligned", (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "pi-web-env-check-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({
      dependencies: {
        next: "16.4.6",
        react: "^19.2.4",
      },
      devDependencies: {
        prettier: "3.10.1",
      },
    }),
  );

  assert.deepEqual(findDependencyMismatches(dir), [
    { name: "node_modules", expected: "installed", actual: "missing" },
  ]);

  mkdirSync(path.join(dir, "node_modules", "next"), { recursive: true });
  mkdirSync(path.join(dir, "node_modules", "prettier"), { recursive: true });
  writeFileSync(
    path.join(dir, "node_modules", "next", "package.json"),
    JSON.stringify({ version: "16.3.5" }),
  );
  writeFileSync(
    path.join(dir, "node_modules", "prettier", "package.json"),
    JSON.stringify({ version: "3.10.1" }),
  );

  assert.deepEqual(findDependencyMismatches(dir), [
    { name: "next", expected: "16.4.6", actual: "16.3.5" },
  ]);

  writeFileSync(
    path.join(dir, "node_modules", "next", "package.json"),
    JSON.stringify({ version: "16.4.6" }),
  );
  assert.deepEqual(findDependencyMismatches(dir), []);
});

test("format helpers parse git porcelain paths and filter formattable extensions", () => {
  const status = [
    " M components/AppShell.tsx",
    "A  scripts/format.mjs",
    "R  old.ts -> lib/new.ts",
    " D removed.ts",
    "?? docs/README.md",
    "?? docs/screenshot.png",
  ].join("\n");

  const paths = parseStatusPaths(status);
  assert.deepEqual(paths, [
    "components/AppShell.tsx",
    "scripts/format.mjs",
    "lib/new.ts",
    "docs/README.md",
    "docs/screenshot.png",
  ]);
  assert.deepEqual(paths.filter(isFormattablePath), [
    "components/AppShell.tsx",
    "scripts/format.mjs",
    "lib/new.ts",
    "docs/README.md",
  ]);
});

test("parseDevArgs honors default loopback port, env overrides, and CLI flags", () => {
  assert.deepEqual(parseDevArgs([], {}), {
    host: "127.0.0.1",
    port: 30141,
    passthrough: [],
  });
  assert.deepEqual(parseDevArgs(["--lan", "--port", "30142", "--turbopack"], {}), {
    host: "0.0.0.0",
    port: 30142,
    passthrough: ["--turbopack"],
  });
  assert.deepEqual(parseDevArgs([], { PORT: "30200", PI_WEB_HOSTNAME: "localhost" }), {
    host: "localhost",
    port: 30200,
    passthrough: [],
  });
});

test("worktree helpers match Pi Web branch sanitization and porcelain parsing", () => {
  assert.equal(sanitizeBranchForDir("fix/composer-image-preview"), "fix-composer-image-preview");
  assert.equal(sanitizeBranchForDir("  feat/a:b*c  "), "feat-a-b-c");
  assert.equal(
    getManagedWorktreePath("/tmp/pi-web", "feat/new-ui"),
    path.join("/tmp/pi-web-worktrees", "feat-new-ui"),
  );

  const parsed = parseWorktreeListPorcelain(
    [
      "worktree /tmp/pi-web",
      "HEAD 1111111",
      "branch refs/heads/my-pi",
      "",
      "worktree /tmp/pi-web-worktrees/fix-bug",
      "HEAD 2222222",
      "branch refs/heads/fix/bug",
      "",
      "worktree /tmp/pi-web-worktrees/stale",
      "HEAD 3333333",
      "detached",
      "prunable gitdir file points to non-existent location",
      "",
    ].join("\n"),
  );

  assert.deepEqual(parsed, [
    { path: "/tmp/pi-web", branch: "my-pi", bare: false, prunable: false, isMain: true },
    {
      path: "/tmp/pi-web-worktrees/fix-bug",
      branch: "fix/bug",
      bare: false,
      prunable: false,
      isMain: false,
    },
    {
      path: "/tmp/pi-web-worktrees/stale",
      branch: null,
      bare: false,
      prunable: true,
      isMain: false,
    },
  ]);
});
