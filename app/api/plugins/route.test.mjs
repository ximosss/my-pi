import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { createJiti } from "jiti";

const root = await mkdtemp(join(tmpdir(), "pi-web-plugin-route-"));
const agentDir = join(root, "agent");
const cwd = join(root, "project");
const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
process.env.PI_CODING_AGENT_DIR = agentDir;
await mkdir(join(agentDir, "extensions"), { recursive: true });
await mkdir(cwd);
await writeFile(join(agentDir, "extensions", "rtk.ts"), "export default () => {};\n");

const jiti = createJiti(import.meta.url, { alias: { "@": process.cwd() } });
const { ensureKernelRegistered } = await jiti.import("../../../lib/bootstrap.ts");
ensureKernelRegistered();
const { allowFileRoot } = await jiti.import("../../../lib/file-access.ts");
const { GET, POST } = await jiti.import("./route.ts");
allowFileRoot(cwd);

after(async () => {
  if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
  await rm(root, { recursive: true, force: true });
});

test("lists auto-discovered top-level extensions", async () => {
  const response = await GET(
    new Request(`http://localhost/api/plugins?cwd=${encodeURIComponent(cwd)}`),
  );
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.deepEqual(body.packages, []);
  assert.deepEqual(body.standaloneExtensions, [
    {
      kind: "extension",
      name: "rtk",
      path: join(agentDir, "extensions", "rtk.ts"),
      relativePath: "extensions/rtk.ts",
      scope: "global",
      enabled: true,
    },
  ]);
  assert.equal(body.totals.extensions, 1);
});

test("removes a relative local global package and flushes settings before responding", async () => {
  const localPkgDir = join(agentDir, "local-packages", "demo-plugin");
  await mkdir(localPkgDir, { recursive: true });
  await writeFile(
    join(localPkgDir, "package.json"),
    JSON.stringify({ name: "demo-plugin", version: "1.0.0" }),
  );
  await writeFile(
    join(agentDir, "settings.json"),
    JSON.stringify({ packages: ["local-packages/demo-plugin"] }, null, 2),
  );

  const beforeRes = await GET(
    new Request(`http://localhost/api/plugins?cwd=${encodeURIComponent(cwd)}`),
  );
  const before = await beforeRes.json();
  assert.equal(before.packages.length, 1);
  assert.equal(before.packages[0].source, "local-packages/demo-plugin");

  const removeRes = await POST(
    new Request("http://localhost/api/plugins", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost",
        Host: "localhost",
      },
      body: JSON.stringify({
        action: "remove",
        source: "local-packages/demo-plugin",
        scope: "global",
        cwd,
      }),
    }),
  );
  const afterRemove = await removeRes.json();
  assert.equal(removeRes.status, 200);
  assert.deepEqual(afterRemove.packages, []);

  const savedSettings = JSON.parse(await readFile(join(agentDir, "settings.json"), "utf8"));
  assert.deepEqual(savedSettings.packages ?? [], []);
});
