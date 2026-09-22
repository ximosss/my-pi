import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { interopDefault: true, moduleCache: false });
const {
  LOGIN_BLOCK_MS,
  LOGIN_FAILURE_LIMIT,
  LOGIN_FAILURE_WINDOW_MS,
  clearLoginFailures,
  loginRetryAfterSeconds,
  recordFailedLogin,
} = await jiti.import("./login-rate-limit.ts");

afterEach(() => clearLoginFailures());

test("blocks the global login bucket after repeated failures", () => {
  const now = 1_000_000;
  for (let attempt = 1; attempt < LOGIN_FAILURE_LIMIT; attempt++) {
    assert.equal(recordFailedLogin(now + attempt), 0);
  }
  assert.equal(recordFailedLogin(now + LOGIN_FAILURE_LIMIT), Math.ceil(LOGIN_BLOCK_MS / 1000));
  assert.ok(loginRetryAfterSeconds(now + LOGIN_FAILURE_LIMIT + 1) > 0);
});

test("clears failures after successful authentication", () => {
  const now = 2_000_000;
  for (let attempt = 0; attempt < LOGIN_FAILURE_LIMIT; attempt++) recordFailedLogin(now);
  clearLoginFailures();
  assert.equal(loginRetryAfterSeconds(now), 0);
});

test("expires an incomplete failure window", () => {
  const now = 3_000_000;
  recordFailedLogin(now);
  assert.equal(loginRetryAfterSeconds(now + LOGIN_FAILURE_WINDOW_MS + 1), 0);
});
