"use client";

import { useEffect } from "react";
import { reportClientDiagnostic } from "@/lib/client-diagnostics";

function linkDetail(target: EventTarget | null) {
  const element = target instanceof Element ? target.closest("a") : null;
  if (!(element instanceof HTMLAnchorElement)) return {};
  return {
    linkHref: element.href,
    linkTarget: element.target || null,
    linkText: element.textContent?.slice(0, 160) ?? null,
  };
}

export function ClientDiagnostics() {
  useEffect(() => {
    reportClientDiagnostic("diagnostics_mounted", {
      userAgent: navigator.userAgent.slice(0, 240),
    });

    const originalOpen = window.open;
    window.open = function diagnosticWindowOpen(url, target, features) {
      reportClientDiagnostic("window_open", {
        url: typeof url === "string" ? url : url?.toString() ?? null,
        target: target ?? null,
        features: features ?? null,
        stack: new Error().stack?.slice(0, 1200) ?? null,
      });
      return originalOpen.call(window, url, target, features);
    };

    const reportEvent = (event: Event) => {
      reportClientDiagnostic(event.type, {
        trusted: event.isTrusted,
        ...linkDetail(event.target),
      });
    };
    const reportLifecycle = (event: Event) => reportClientDiagnostic(event.type);
    const reportVisibility = () => reportClientDiagnostic("visibilitychange");

    for (const type of ["click", "auxclick", "pointerdown", "pointerup"]) {
      document.addEventListener(type, reportEvent, true);
    }
    for (const type of ["focus", "blur", "pageshow", "pagehide", "beforeunload"]) {
      window.addEventListener(type, reportLifecycle, true);
    }
    document.addEventListener("visibilitychange", reportVisibility, true);

    return () => {
      window.open = originalOpen;
      for (const type of ["click", "auxclick", "pointerdown", "pointerup"]) {
        document.removeEventListener(type, reportEvent, true);
      }
      for (const type of ["focus", "blur", "pageshow", "pagehide", "beforeunload"]) {
        window.removeEventListener(type, reportLifecycle, true);
      }
      document.removeEventListener("visibilitychange", reportVisibility, true);
    };
  }, []);

  return null;
}
