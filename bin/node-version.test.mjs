import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  MIN_NODE_VERSION,
  getUnsupportedNodeVersionMessage,
  isNodeVersionSupported,
} = require("./node-version.js");

test("isNodeVersionSupported accepts minimum and newer Node.js versions", () => {
  assert.equal(isNodeVersionSupported(`v${MIN_NODE_VERSION}`), true);
  assert.equal(isNodeVersionSupported("v22.20.0"), true);
  assert.equal(isNodeVersionSupported("v24.0.0"), true);
  assert.equal(isNodeVersionSupported("26.9.0"), true);
});

test("isNodeVersionSupported rejects older and malformed Node.js versions", () => {
  assert.equal(isNodeVersionSupported("v22.18.9"), false);
  assert.equal(isNodeVersionSupported("v20.19.0"), false);
  assert.equal(isNodeVersionSupported("invalid"), false);
});

test("getUnsupportedNodeVersionMessage includes minimum and current versions", () => {
  const message = getUnsupportedNodeVersionMessage("v20.11.0");
  assert.match(message, new RegExp(MIN_NODE_VERSION.replaceAll(".", "\\.")));
  assert.match(message, /v20\.11\.0/);
});
