import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, {
  alias: { "@": process.cwd() },
  interopDefault: true,
  moduleCache: false,
});
const { POST } = await jiti.import("./route.ts");

function request(body) {
  return new Request("http://localhost/api/subagents", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("user subagent launch route validates required launch fields", async () => {
  let response = await POST(request({}));
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /parentSessionId/);

  response = await POST(request({ parentSessionId: "parent", profile: "explore", task: "Inspect" }));
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /runInBackground/);

  response = await POST(request({
    parentSessionId: "parent",
    profile: "explore",
    task: " ",
    runInBackground: true,
    inheritContext: false,
  }));
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /task/);
});
