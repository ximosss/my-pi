import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, {
  alias: { "@": new URL("../../..", import.meta.url).pathname.replace(/\/$/, "") },
});

const { ensureKernelRegistered } = await jiti.import("../../../lib/bootstrap.ts");
ensureKernelRegistered();
const { allowFileRoot } = await jiti.import("../../../lib/file-access.ts");
const { GET, PATCH } = await jiti.import("./route.ts");

function makeRequest(method, url, body) {
  return new Request(url, {
    method,
    headers: {
      origin: "http://127.0.0.1:30141",
      host: "127.0.0.1:30141",
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

test("GET and PATCH /api/tools list tools and persist global and project policy overrides", async () => {
  const root = mkdtempSync(join(tmpdir(), "pi-tools-route-"));
  const agentDir = join(root, "agent");
  const projectDir = join(root, "workspace");
  mkdirSync(agentDir, { recursive: true });
  mkdirSync(projectDir, { recursive: true });
  const prevAgentDir = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentDir;
  allowFileRoot(projectDir);

  try {
    const getRes = await GET(
      makeRequest("GET", `http://127.0.0.1:30141/api/tools?cwd=${encodeURIComponent(projectDir)}`),
    );
    assert.equal(getRes.status, 200);
    const initial = await getRes.json();
    assert.equal(initial.defaultPluginEnabled, false);
    const bash = initial.tools.find((t) => t.name === "bash");
    const webSearch = initial.tools.find((t) => t.name === "web_search");
    assert.ok(bash);
    assert.equal(bash.policy.effectiveEnabled, true);
    assert.ok(webSearch);
    assert.equal(webSearch.policy.effectiveEnabled, false);

    // Enable web_search for this project only.
    const patchRes = await PATCH(
      makeRequest("PATCH", "http://127.0.0.1:30141/api/tools", {
        cwd: projectDir,
        toolName: "web_search",
        scope: "project",
        enabled: true,
      }),
    );
    assert.equal(patchRes.status, 200);
    const patched = await patchRes.json();
    assert.equal(patched.success, true);
    assert.equal(patched.reloadRequired, true);
    const updatedWebSearch = patched.catalog.tools.find((t) => t.name === "web_search");
    assert.equal(updatedWebSearch.policy.globalEnabled, false);
    assert.equal(updatedWebSearch.policy.projectOverride, "enabled");
    assert.equal(updatedWebSearch.policy.effectiveEnabled, true);

    // Reject unknown tools.
    const badToolRes = await PATCH(
      makeRequest("PATCH", "http://127.0.0.1:30141/api/tools", {
        cwd: projectDir,
        toolName: "nonexistent_tool_xyz",
        scope: "global",
        enabled: true,
      }),
    );
    assert.equal(badToolRes.status, 404);
  } finally {
    if (prevAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = prevAgentDir;
    rmSync(root, { recursive: true, force: true });
  }
});

test("GET /api/tools rejects unauthorized directories", async () => {
  const outside = mkdtempSync(join(tmpdir(), "pi-tools-unauth-"));
  try {
    const res = await GET(
      makeRequest("GET", `http://127.0.0.1:30141/api/tools?cwd=${encodeURIComponent(outside)}`),
    );
    assert.equal(res.status, 403);
  } finally {
    rmSync(outside, { recursive: true, force: true });
  }
});
