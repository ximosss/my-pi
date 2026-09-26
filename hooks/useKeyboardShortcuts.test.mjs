import assert from "node:assert/strict";
import test from "node:test";
import { isTerminalToggleShortcut } from "./useKeyboardShortcuts.ts";

function keyEvent(overrides = {}) {
  return {
    key: "j",
    ctrlKey: true,
    altKey: false,
    metaKey: false,
    shiftKey: false,
    repeat: false,
    ...overrides,
  };
}

test("recognizes a single Ctrl+J terminal toggle", () => {
  assert.equal(isTerminalToggleShortcut(keyEvent()), true);
  assert.equal(isTerminalToggleShortcut(keyEvent({ key: "J" })), true);
});

test("rejects modified, repeated, and unrelated terminal shortcuts", () => {
  assert.equal(isTerminalToggleShortcut(keyEvent({ ctrlKey: false })), false);
  assert.equal(isTerminalToggleShortcut(keyEvent({ altKey: true })), false);
  assert.equal(isTerminalToggleShortcut(keyEvent({ metaKey: true })), false);
  assert.equal(isTerminalToggleShortcut(keyEvent({ shiftKey: true })), false);
  assert.equal(isTerminalToggleShortcut(keyEvent({ repeat: true })), false);
  assert.equal(isTerminalToggleShortcut(keyEvent({ key: "k" })), false);
});
