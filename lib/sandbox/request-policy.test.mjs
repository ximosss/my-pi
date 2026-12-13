import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { assertRequestSandboxPath, resolveRequestSandboxPolicy } =
  await jiti.import("./request-policy.ts");
const { SandboxPathError } = await jiti.import("./path-policy.ts");
const { getKernel } = await jiti.import("../kernel/index.ts");

function withLiveSession(policy, cwd, run) {
  const kernel = getKernel();
  const previous = kernel.sessionSnapshots;
  kernel.registerSessionSnapshots({
    getLiveSessionPolicy(sessionId) {
      return sessionId === "session-1" ? { cwd, sandboxPolicy: policy } : undefined;
    },
  });
  return Promise.resolve(run()).finally(() => {
    kernel.registerSessionSnapshots(previous);
  });
}

test("Explorer requests use a live Chat policy only inside that Chat workspace", async () => {
  const root = mkdtempSync(join(tmpdir(), "pi-web-request-policy-"));
  const other = mkdtempSync(join(tmpdir(), "pi-web-request-policy-other-"));
  try {
    const policy = { mode: "off", projectRoot: root, network: false };
    await withLiveSession(policy, root, async () => {
      assert.equal(
        await resolveRequestSandboxPolicy({ sessionId: "session-1", scopePath: join(root, "src") }),
        policy,
      );
      await assert.rejects(
        resolveRequestSandboxPolicy({ sessionId: "session-1", scopePath: other }),
        SandboxPathError,
      );
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(other, { recursive: true, force: true });
  }
});

test("read-only Chat policy rejects Explorer uploads before filesystem writes", async () => {
  const root = mkdtempSync(join(tmpdir(), "pi-web-request-policy-ro-"));
  const target = join(root, "uploads");
  mkdirSync(target);
  try {
    const policy = { mode: "read-only", projectRoot: root, network: false };
    await withLiveSession(policy, root, async () => {
      await assert.rejects(
        assertRequestSandboxPath(
          { sessionId: "session-1", scopePath: target },
          "write",
          join(target, "new.txt"),
        ),
        SandboxPathError,
      );
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
