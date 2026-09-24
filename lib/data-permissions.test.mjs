import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { hardenAgentDataPermissions } = require("../bin/data-permissions.js");

test("makes the agent data boundary and credential files private", (t) => {
  if (process.platform === "win32") return t.skip("POSIX modes are not enforced on Windows");
  const root = mkdtempSync(join(tmpdir(), "pi-web-permissions-"));
  mkdirSync(join(root, "sessions"), { mode: 0o775 });
  mkdirSync(join(root, "pi-web"), { mode: 0o775 });
  // Test processes may inherit launchd's restrictive umask; establish the
  // intended pre-hardening modes explicitly.
  chmodSync(join(root, "sessions"), 0o775);
  chmodSync(join(root, "pi-web"), 0o775);
  writeFileSync(join(root, "pi-web", "projects.json"), "{}", { mode: 0o664 });
  writeFileSync(join(root, "auth.json"), "{}", { mode: 0o664 });
  writeFileSync(join(root, "trust.json"), "{}", { mode: 0o664 });

  hardenAgentDataPermissions(root);

  assert.equal(statSync(root).mode & 0o777, 0o700);
  assert.equal(statSync(join(root, "auth.json")).mode & 0o777, 0o600);
  assert.equal(statSync(join(root, "trust.json")).mode & 0o777, 0o600);
  assert.equal(statSync(join(root, "pi-web")).mode & 0o777, 0o700);
  assert.equal(statSync(join(root, "pi-web", "projects.json")).mode & 0o777, 0o600);
  // Other descendants need not be rewritten once their parent cannot be traversed.
  assert.equal(statSync(join(root, "sessions")).mode & 0o777, 0o775);
});
