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
const { proxy } = await jiti.import("../proxy.ts");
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

test("does not expose the Next.js image optimizer", () => {
  assert.equal(proxy(request("/_next/image?url=%2Ficons%2Ficon-192.png&w=64&q=75")).status, 404);
});
