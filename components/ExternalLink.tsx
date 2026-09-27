"use client";

import { useSyncExternalStore, type ComponentPropsWithoutRef } from "react";

const STANDALONE_QUERY = "(display-mode: standalone)";

type ExternalLinkProps = Omit<ComponentPropsWithoutRef<"a">, "target" | "rel">;

function subscribeToStandaloneMode(onStoreChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const mediaQuery = window.matchMedia(STANDALONE_QUERY);
  mediaQuery.addEventListener("change", onStoreChange);
  return () => mediaQuery.removeEventListener("change", onStoreChange);
}

function getStandaloneModeSnapshot(): boolean {
  return typeof window !== "undefined" && window.matchMedia(STANDALONE_QUERY).matches;
}

function getServerStandaloneModeSnapshot(): boolean {
  return false;
}

export function getExternalLinkTarget(isStandalone: boolean): "_self" | "_blank" {
  return isStandalone ? "_self" : "_blank";
}

export function ExternalLink({ children, ...props }: ExternalLinkProps) {
  const isStandalone = useSyncExternalStore(
    subscribeToStandaloneMode,
    getStandaloneModeSnapshot,
    getServerStandaloneModeSnapshot,
  );

  return (
    <a
      {...props}
      target={getExternalLinkTarget(isStandalone)}
      rel="noopener noreferrer"
    >
      {children}
    </a>
  );
}
