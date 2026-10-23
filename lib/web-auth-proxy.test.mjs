import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { createJiti } from "jiti";
import { NextRequest } from "next/server.js";

const originalPassword = process.env.PI_WEB_PASSWORD;
const jiti = createJiti(import.meta.url, {
  alias: { "@": process.cwd() },
  interopDefault: true,
  moduleCache: false,
});
const { proxy, config } = await jiti.import("../proxy.ts");
const { createWebSessionToken } = await jiti.import("./web-auth.ts");

before(() => { process.env.PI_WEB_PASSWORD = "secret"; });
after(() => {
  if (originalPassword === undefined) delete process.env.PI_WEB_PASSWORD;
  else process.env.PI_WEB_PASSWORD = originalPassword;
});

function request(path, headers = {}) {
  return new NextRequest(`http://localhost${path}`, {
    headers: { Host: "localhost", ...headers },
  });
}

test("redirects page navigation to the login page and preserves its query", () => {
  const response = proxy(request("/?session=abc"));
  assert.equal(response.status, 307);
  assert.equal(response.headers.get("location"), "http://localhost/login?next=%2F%3Fsession%3Dabc");
});

test("accepts a signed session for pages and attaches a nonce CSP", () => {
  const token = createWebSessionToken("secret");
  const response = proxy(request("/", { Cookie: `pi_web_session=${token}` }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("x-middleware-next"), "1");
  assert.match(response.headers.get("content-security-policy"), /script-src[^;]*'nonce-[^']+'/);
  assert.doesNotMatch(
    response.headers.get("content-security-policy").match(/script-src[^;]*/)?.[0],
    /unsafe-inline/,
  );
});

test("keeps Basic Auth compatibility for APIs but not pages", () => {
  const authorization = `Basic ${Buffer.from("pi:secret").toString("base64")}`;
  assert.equal(proxy(request("/api/sessions", { Authorization: authorization })).status, 200);
  assert.equal(proxy(request("/", { Authorization: authorization })).status, 307);
  assert.equal(proxy(request("/api/sessions")).status, 401);
});

test("leaves the login endpoint reachable without a session", () => {
  assert.equal(proxy(request("/login")).status, 200);
  assert.equal(proxy(request("/api/web-auth")).status, 200);
});

test("routes origin-qualified remote Session APIs through their connection", () => {
  const token = createWebSessionToken("secret");
  const connectionId = "123e4567-e89b-42d3-a456-426614174000";
  const composite = `ssh:${connectionId}:123e4567-e89b-42d3-a456-426614174001`;
  const response = proxy(request(`/api/agent/${encodeURIComponent(composite)}/events`, {
    Cookie: `pi_web_session=${token}`,
    Origin: "http://localhost",
    "Sec-Fetch-Site": "same-origin",
  }));
  assert.equal(
    response.headers.get("x-middleware-rewrite"),
    `http://localhost/api/connections/${connectionId}/proxy/api/agent/123e4567-e89b-42d3-a456-426614174001/events`,
  );
  assert.equal(
    response.headers.get("x-middleware-request-x-my-pi-remote-proxy-rewrite"),
    connectionId,
  );
});

test("accepts only the connection-bound marker on the rewritten internal proxy request", () => {
  const token = createWebSessionToken("secret");
  const connectionId = "123e4567-e89b-42d3-a456-426614174000";
  const path = `/api/connections/${connectionId}/proxy/api/agent/123e4567-e89b-42d3-a456-426614174001`;
  const internalHeaders = {
    Cookie: `pi_web_session=${token}`,
    Host: "localhost",
    Origin: "http://127.0.0.1:30141",
    "Sec-Fetch-Site": "same-origin",
  };

  assert.equal(proxy(request(path, {
    ...internalHeaders,
    "X-My-Pi-Remote-Proxy-Rewrite": connectionId,
  })).status, 200);
  assert.equal(proxy(request(path, internalHeaders)).status, 403);
  assert.equal(proxy(request(path, {
    ...internalHeaders,
    "X-My-Pi-Remote-Proxy-Rewrite": "123e4567-e89b-42d3-a456-426614174099",
  })).status, 403);
});

test("protects history documents while allowing Safari web-app navigation headers", () => {
  assert.ok(config.matcher.includes("/history/:path*"));
  const path = "/history/session-id";
  const navigationHeaders = { Origin: "null", "Sec-Fetch-Site": "cross-site" };
  const unauthenticated = proxy(request(path, navigationHeaders));
  assert.equal(unauthenticated.status, 307);
  assert.equal(unauthenticated.headers.get("location"), "http://localhost/login?next=%2Fhistory%2Fsession-id");

  const token = createWebSessionToken("secret");
  const headers = { ...navigationHeaders, Cookie: `pi_web_session=${token}` };
  const response = proxy(request(path, headers));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("x-middleware-next"), "1");
  // The route supplies export-specific CSP; the app shell's nonce CSP would
  // prevent the standalone export's scripts from running.
  assert.equal(response.headers.get("content-security-policy"), null);
  assert.equal(proxy(request(path, { ...headers, Host: "attacker.example" })).status, 403);
  // No relaxation of Origin checks on the original API or unrelated APIs.
  assert.equal(proxy(request("/api/sessions/session-id/export?inline=1", headers)).status, 403);
  assert.equal(proxy(request("/api/sessions", headers)).status, 403);
});

test("allows history navigation without Fetch Metadata when web password is disabled", () => {
  delete process.env.PI_WEB_PASSWORD;
  try {
    const response = proxy(request("/history/session-id", { Origin: "null" }));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-middleware-next"), "1");
    assert.equal(response.headers.get("content-security-policy"), null);
    assert.equal(proxy(request("/history/session-id", { Host: "attacker.example" })).status, 403);
    assert.equal(proxy(request("/api/sessions", { Origin: "null" })).status, 403);
  } finally {
    process.env.PI_WEB_PASSWORD = "secret";
  }
});

test("does not expose the Next.js image optimizer", () => {
  assert.equal(proxy(request("/_next/image?url=%2Ficons%2Ficon-192.png&w=64&q=75")).status, 404);
});
