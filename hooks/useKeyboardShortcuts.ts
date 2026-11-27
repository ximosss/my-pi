"use client";

import { useEffect } from "react";

// ---------------------------------------------------------------------------
// Module-level registry — ChatWindow registers the abort handler here so that
// the global Esc listener in AppShell can call it without prop-drilling.
// ---------------------------------------------------------------------------
let globalAbortHandler: (() => void) | null = null;

/**
 * Register (or clear) the abort handler for the global Esc shortcut.
 * Call this from ChatWindow whenever agentRunning or handleAbort changes.
 */
export function registerAbortHandler(handler: (() => void) | null): void {
  globalAbortHandler = handler;
}

// ---------------------------------------------------------------------------
// Hook: global keyboard shortcuts
// ---------------------------------------------------------------------------

interface UseGlobalKeyboardShortcutsOptions {
  /** Called when Ctrl+Alt+N is pressed. Allocates an independent Recent chat. */
  onNewSession?: () => void;
  /** Called when Ctrl+J is pressed. */
  onToggleTerminal?: () => void;
  onOpenSearch?: () => void;
}

export function isTerminalToggleShortcut(event: Pick<KeyboardEvent, "key" | "ctrlKey" | "altKey" | "metaKey" | "shiftKey" | "repeat">): boolean {
  return event.key.toLowerCase() === "j"
    && event.ctrlKey
    && !event.altKey
    && !event.metaKey
    && !event.shiftKey
    && !event.repeat;
}

/**
 * Register global keyboard shortcuts for the application.
 *
 * Shortcuts handled here:
 *   Esc          – stop the running agent (via module-level abort handler)
 *   Ctrl+Alt+N   – create a new unassigned chat with its own workspace
 *   Ctrl+J       – toggle the workspace terminal
 *
 * Note: Esc inside <textarea> or <input> is deliberately NOT handled here.
 * ChatInput manages its own Esc logic (closing slash / @ file menus, stopping
 * the agent when no menu is open) because it needs intimate knowledge of menu
 * state that is local to that component.
 */
export function useGlobalKeyboardShortcuts(
  options: UseGlobalKeyboardShortcutsOptions,
): void {
  const { onNewSession, onToggleTerminal, onOpenSearch } = options;

  useEffect(() => {
    if (!onOpenSearch) return;
    const open = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "k" || !(event.metaKey || event.ctrlKey) || event.altKey
        || event.shiftKey || event.repeat || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      onOpenSearch();
    };
    window.addEventListener("keydown", open, true);
    return () => window.removeEventListener("keydown", open, true);
  }, [onOpenSearch]);

  useEffect(() => {
    if (!onToggleTerminal) return;
    const handler = (event: KeyboardEvent): void => {
      if (!isTerminalToggleShortcut(event)) return;
      // Capture this before textarea or xterm can treat Ctrl+J as a newline.
      event.preventDefault();
      event.stopPropagation();
      onToggleTerminal();
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [onToggleTerminal]);

  useEffect(() => {
    const handler = (e: KeyboardEvent): void => {
      // ---- Esc: stop agent ----
      if (e.key === "Escape") {
        if (!globalAbortHandler) return;

        const tag = (e.target as HTMLElement)?.tagName;
        // Let textarea/input handle Esc internally (ChatInput menus / stop).
        if (tag === "TEXTAREA" || tag === "INPUT") return;

        e.preventDefault();
        globalAbortHandler();
        return;
      }

      // ---- Ctrl+Alt+N: new session ----
      if (e.key === "n" && e.ctrlKey && e.altKey) {
        if (!onNewSession) return;
        e.preventDefault();
        onNewSession();
      }
    };

    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onNewSession]);
}
