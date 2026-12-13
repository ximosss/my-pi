import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = await readFile(new URL("./SubagentLaunchDialog.tsx", import.meta.url), "utf8");
const route = await readFile(new URL("../app/api/subagents/route.ts", import.meta.url), "utf8");
const runtime = await readFile(
  new URL("../lib/workflows/subagent-service.ts", import.meta.url),
  "utf8",
);

test("subagent launch dialog uses effective profiles and existing runtime options", () => {
  assert.match(source, /profiles\?cwd=.*effective=1/);
  assert.match(source, /Unknown or disabled subagent profile/);
  assert.match(source, /inheritContext/);
  assert.match(source, /runInBackground/);
  assert.match(source, /fetch\(`\/api\/subagents\?sessionId=/);
  assert.match(source, /background: "var\(--accent\)", color: "var\(--accent-contrast\)"/);
  assert.doesNotMatch(source, /background: "var\(--accent\)", color: "white"/);
});

test("user launch route delegates to the shared controller and preserves isolation boundaries", () => {
  assert.match(route, /startUserSubagent/);
  assert.match(runtime, /getSubagentController\(\)\.extensionRuntime\.start/);
  assert.match(runtime, /readSideRelation\(entries\)/);
  assert.match(runtime, /readSubagentRun\(entries, parentSessionId/);
  assert.match(runtime, /parentToolCallId: `ui:\$\{randomUUID\(\)\}`/);
});
