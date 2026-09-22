import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const { contentSecurityPolicy, applyPageSecurityHeaders } = await createJiti(import.meta.url, {
  interopDefault: true,
  moduleCache: false,
}).import("./response-security.ts");

test("CSP permits nonce-bearing application scripts without unsafe inline scripts", () => {
  const policy = contentSecurityPolicy("test-nonce", false);
  assert.match(policy, /script-src 'self' 'nonce-test-nonce' 'strict-dynamic'/);
  const scriptDirective = policy.split("; ").find((part) => part.startsWith("script-src"));
  assert.doesNotMatch(scriptDirective, /'unsafe-inline'/, "script policy must not allow unsafe inline scripts");
  assert.match(policy, /object-src 'none'/);
  assert.match(policy, /frame-ancestors 'none'/);
});

test("applies browser hardening headers to rendered pages", () => {
  const headers = new Headers();
  applyPageSecurityHeaders(headers, "nonce");
  assert.match(headers.get("content-security-policy"), /nonce-nonce/);
  assert.equal(headers.get("x-content-type-options"), "nosniff");
  assert.equal(headers.get("x-frame-options"), "DENY");
  assert.equal(headers.get("referrer-policy"), "no-referrer");
});
