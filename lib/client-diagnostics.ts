export type ClientDiagnosticDetail = Record<string, string | number | boolean | null | undefined>;

export function reportClientDiagnostic(type: string, detail: ClientDiagnosticDetail = {}): void {
  if (typeof window === "undefined") return;
  const payload = JSON.stringify({
    type,
    detail,
    clientTimestamp: new Date().toISOString(),
    href: window.location.href,
    visibility: document.visibilityState,
    focused: document.hasFocus(),
    standalone: window.matchMedia("(display-mode: standalone)").matches,
  });

  try {
    if (navigator.sendBeacon("/api/client-diagnostics", new Blob([payload], { type: "application/json" }))) return;
  } catch {
    // Fall through to keepalive fetch.
  }

  void fetch("/api/client-diagnostics", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: payload,
    keepalive: true,
  }).catch(() => {});
}
