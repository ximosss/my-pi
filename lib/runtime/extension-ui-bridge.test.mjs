import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { ExtensionUiBridge } = await jiti.import("./extension-ui-bridge.ts");

function createBridge() {
  const events = [];
  let alive = true;
  const bridge = new ExtensionUiBridge({
    emit: (event) => events.push(event),
    isAlive: () => alive,
  });
  return {
    bridge,
    events,
    setAlive: (next) => {
      alive = next;
    },
  };
}

test("ExtensionUiBridge resolves select/confirm dialogs and emits close events", async () => {
  const { bridge, events } = createBridge();
  const ui = bridge.createUiContext();

  const selectPromise = ui.select("Pick one", ["a", "b"]);
  assert.equal(events.length, 1);
  assert.equal(events[0].type, "extension_ui_request");
  assert.equal(events[0].method, "select");
  assert.equal([...bridge.getPendingRequests()].length, 1);

  bridge.resolveResponse({ type: "extension_ui_response", id: events[0].id, value: "b" });
  assert.equal(await selectPromise, "b");
  assert.equal([...bridge.getPendingRequests()].length, 0);
  assert.equal(events[1].type, "extension_ui_closed");
  assert.equal(events[1].id, events[0].id);

  const confirmPromise = ui.confirm("Proceed?", "Continue?");
  const confirmReq = events[2];
  bridge.resolveResponse({ type: "extension_ui_response", id: confirmReq.id, confirmed: true });
  assert.equal(await confirmPromise, true);
});

test("ExtensionUiBridge abortPending unwinds in-flight dialogs and can be re-armed", async () => {
  const { bridge } = createBridge();
  const ui = bridge.createUiContext();

  const pending = ui.input("Enter value");
  bridge.abortPending(new DOMException("Stopped", "AbortError"));
  await assert.rejects(pending, /Stopped/);

  bridge.ensureActiveAbortController();
  const next = ui.confirm("Retry?", "Again?");
  const [req] = [...bridge.getPendingRequests()];
  bridge.resolveResponse({ type: "extension_ui_response", id: req.id, confirmed: false });
  assert.equal(await next, false);
});

test("ExtensionUiBridge isolates widget render errors and disposes factories on reload", () => {
  const { bridge, events } = createBridge();
  const ui = bridge.createUiContext();

  let disposed = 0;
  ui.setWidget("live", () => ({
    render: () => ["line-1"],
    dispose: () => {
      disposed += 1;
    },
  }));
  assert.deepEqual(bridge.getWidgets(), [
    { key: "live", lines: ["line-1"], placement: "aboveEditor" },
  ]);

  ui.setWidget("broken", () => ({
    render: () => {
      throw new Error("widget crashed");
    },
  }));
  assert.ok(
    events.some(
      (e) => e.type === "extension_error" && e.extensionPath === "extension-widget:broken",
    ),
  );

  bridge.resetForReload();
  assert.equal(disposed, 1);
  assert.deepEqual(bridge.getWidgets(), []);
});

test("ExtensionUiBridge mounts custom UI, forwards input, and closes cleanly", async () => {
  const { bridge, events } = createBridge();
  const ui = bridge.createUiContext();

  let closedByDone;
  const customPromise = ui.custom((_tui, _theme, _kb, done) => {
    closedByDone = done;
    let label = "initial";
    return {
      render: () => [label],
      handleInput: (data) => {
        if (data === "x") label = "updated";
        if (data === "\r") done("accepted");
      },
    };
  });

  await new Promise((resolve) => setTimeout(resolve, 10));
  const customReq = events.find((e) => e.method === "custom");
  assert.ok(customReq);
  assert.deepEqual(customReq.lines, ["initial"]);

  bridge.handleCustomUiInput(customReq.id, "x");
  assert.deepEqual(events.at(-1).lines, ["updated"]);

  bridge.handleCustomUiInput(customReq.id, "\r");
  assert.equal(await customPromise, "accepted");
  assert.equal(typeof closedByDone, "function");
  assert.equal(events.at(-1).closed, true);
});
