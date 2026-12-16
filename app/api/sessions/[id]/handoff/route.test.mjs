import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, {
  alias: { "@": process.cwd() },
  interopDefault: true,
  moduleCache: false,
});
const { POST } = await jiti.import("./route.ts");
const { getKernel } = await jiti.import("../../../../../lib/kernel/index.ts");

function request(body, headers = { "Content-Type": "application/json" }) {
  return new Request("http://localhost/api/sessions/source/handoff", {
    method: "POST",
    headers: { Host: "localhost", ...headers },
    body: JSON.stringify(body),
  });
}

async function withRegistry(entries, run) {
  const kernel = getKernel();
  const previous = kernel.peekState("rpc-sessions");
  kernel.setState("rpc-sessions", new Map(entries));
  try {
    await run();
  } finally {
    if (previous !== undefined) kernel.setState("rpc-sessions", previous);
    else kernel.deleteState("rpc-sessions");
  }
}

const context = { params: Promise.resolve({ id: "source" }) };

test("handoff route rejects untrusted media types and malformed input", async () => {
  let response = await POST(
    request({ summary: "Ready" }, { "Content-Type": "text/plain" }),
    context,
  );
  assert.equal(response.status, 415);

  response = await POST(request({ summary: " " }), context);
  assert.equal(response.status, 400);

  response = await POST(request({ summary: "Ready", command: "/side nope" }), context);
  assert.equal(response.status, 400);

  response = await POST(request({ summary: "Ready", command: "/handoff\n/injected" }), context);
  assert.equal(response.status, 400);
});

test("handoff route rejects a running source without mutating it", async () => {
  let touched = false;
  await withRegistry(
    [
      [
        "source",
        {
          isAlive: () => true,
          isRunning: () => true,
          inner: {
            sessionManager: {
              appendMessage: () => {
                touched = true;
              },
            },
          },
        },
      ],
    ],
    async () => {
      const response = await POST(
        request({ summary: "Ready", command: "/handoff continue" }),
        context,
      );
      assert.equal(response.status, 409);
      assert.match((await response.json()).error, /finish/);
    },
  );
  assert.equal(touched, false);
});

test("handoff route rejects a persisted but empty source without creating a successor", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pi-web-empty-handoff-"));
  const sourcePath = join(dir, "source.jsonl");
  writeFileSync(
    sourcePath,
    `${JSON.stringify({ type: "session", version: 3, id: "source", timestamp: new Date().toISOString(), cwd: dir })}\n`,
  );
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let touched = false;
  const manager = {
    getEntries: () => [],
    appendMessage: () => {
      touched = true;
    },
  };

  await withRegistry(
    [
      [
        "source",
        {
          isAlive: () => true,
          isRunning: () => false,
          sessionFile: sourcePath,
          inner: { sessionManager: manager },
        },
      ],
    ],
    async () => {
      const response = await POST(request({ summary: "Ready" }), context);
      assert.equal(response.status, 409);
      assert.match((await response.json()).error, /empty session/);
    },
  );
  assert.equal(touched, false);
});
