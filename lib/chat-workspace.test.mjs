import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const { createChatWorkspace, isChatWorkspace, chatWorkspaceRootForPath } = await createJiti(
  import.meta.url,
).import("./chat-workspace.ts");

test("each unassigned chat gets a distinct empty workspace without changing existing files", (t) => {
  const home = mkdtempSync(path.join(tmpdir(), "pi-web-chat-workspace-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const first = createChatWorkspace(home);
  writeFileSync(path.join(first, "keep.txt"), "existing chat");
  const second = createChatWorkspace(home);
  assert.notEqual(first, second);
  for (const cwd of [first, second]) {
    assert.equal(path.dirname(cwd), path.join(home, "pi-chats"));
    assert.match(path.basename(cwd), /^[0-9a-f-]{36}$/);
  }
  assert.deepEqual(readdirSync(second), []);
  assert.deepEqual(readdirSync(first), ["keep.txt"]);
});

test("workspace identities exclude the shared parent, siblings, malformed ids, and nested directories", () => {
  const home = path.join(tmpdir(), "pi-web-chat-home");
  const cwd = path.join(home, "pi-chats", "12345678-1234-4123-8123-123456789abc");
  assert.equal(isChatWorkspace(cwd, home), true);
  assert.equal(chatWorkspaceRootForPath(path.join(cwd, "nested", "file.txt"), home), cwd);
  for (const outside of [
    home,
    path.dirname(cwd),
    path.join(home, "pi-chats", "other"),
    path.join(home, "other", path.basename(cwd)),
  ]) {
    assert.equal(isChatWorkspace(outside, home), false);
    assert.equal(chatWorkspaceRootForPath(outside, home), undefined);
  }
  assert.equal(isChatWorkspace(path.join(cwd, "nested"), home), false);
});

test("the workspace endpoint allocates and authorizes a fresh directory", async () => {
  const source = await readFile(
    new URL("../app/api/default-cwd/route.ts", import.meta.url),
    "utf8",
  );
  assert.match(source, /const dir = createChatWorkspace\(\)/);
  assert.match(source, /allowFileRoot\(dir\)/);
  assert.doesNotMatch(source, /pi-cwd-|toISOString/);
});

test("keyboard New defers workspace allocation instead of inheriting the active cwd", async () => {
  const source = await readFile(new URL("../components/AppShell.tsx", import.meta.url), "utf8");
  const shortcut = source.slice(
    source.indexOf("  const createIndependentChat = useCallback"),
    source.indexOf("  const handleTerminalClosed"),
  );
  assert.doesNotMatch(shortcut, /fetch\("\/api\/default-cwd"/);
  assert.match(shortcut, /handleNewSession\(sessionId, null, null\)/);
  assert.match(shortcut, /onNewSession: createIndependentChat/);
  const hook = await readFile(new URL("../hooks/useKeyboardShortcuts.ts", import.meta.url), "utf8");
  assert.doesNotMatch(hook, /activeCwd/);
  assert.match(hook, /onNewSession\(\)/);
});

test("agent/new allocates a ~/pi-chats/<uuid> workspace lazily only when requested", async () => {
  const routeSource = await readFile(
    new URL("../app/api/agent/new/route.ts", import.meta.url),
    "utf8",
  );
  assert.match(
    routeSource,
    /allocateWorkspace === true && \(rawCwd === undefined \|\| rawCwd === null\)/,
  );
  assert.match(routeSource, /cwd = createChatWorkspace\(\);[\s\S]*?allowFileRoot\(cwd\);/);
  assert.match(routeSource, /Cannot allocate an independent workspace for a Project session/);
  assert.match(routeSource, /error: "cwd is required"/);
  assert.match(routeSource, /sessionId: realSessionId,\s*cwd,/);
});

test("deferred independent chats load global models without a workspace cwd and resolve upload cwd on demand", async () => {
  const modelsSource = await readFile(
    new URL("../app/api/models/route.ts", import.meta.url),
    "utf8",
  );
  assert.match(modelsSource, /const requestedCwd = url\.searchParams\.get\("cwd"\);/);
  assert.match(modelsSource, /if \(!requestedCwd\) \{[\s\S]*?resolve\(tmpdir\(\)\)/);

  const uploadSource = await readFile(
    new URL("../hooks/useChatFileUpload.ts", import.meta.url),
    "utf8",
  );
  assert.match(
    uploadSource,
    /const ensured = options\.sessionId \? null : await options\.ensureSession\?\.\(\)/,
  );
  assert.match(uploadSource, /ensured\.cwd \?\? null/);

  const hookSource = await readFile(
    new URL("../hooks/useAgentSession.ts", import.meta.url),
    "utf8",
  );
  assert.match(hookSource, /targetCwd \? \{ cwd: targetCwd \} : \{ allocateWorkspace: true \}/);
  assert.match(hookSource, /if \(result\.cwd\) \{[\s\S]*?setAllocatedNewSessionCwd\(result\.cwd\)/);
});
