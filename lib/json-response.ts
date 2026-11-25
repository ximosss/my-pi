/** Return plain JSON and let Next.js negotiate transport compression.
 * Next 16.4 strips Content-Encoding from route-handler responses, so manually
 * gzipping here would send a double-compressed body with only one gzip header.
 */
export function jsonResponse(
  _request: Request,
  data: unknown,
  init: ResponseInit = {},
): Response {
  const headers = new Headers(init.headers);
  headers.set("Content-Type", "application/json; charset=utf-8");
  const vary = headers.get("Vary");
  if (!vary?.split(",").some((value) => value.trim().toLowerCase() === "accept-encoding")) {
    headers.set("Vary", vary ? `${vary}, Accept-Encoding` : "Accept-Encoding");
  }
  return new Response(JSON.stringify(data), { ...init, headers });
}
