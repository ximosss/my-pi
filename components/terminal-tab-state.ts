export interface TerminalTab {
  id: string;
  cwd: string;
  sessionId?: string;
  restored?: boolean;
  closing?: "close" | "restart";
}

export const TERMINAL_TABS_KEY = "pi-web:terminal-tabs";

export function resolveTerminalToggle(
  tabs: TerminalTab[],
  cwd: string,
  activeTabId: string | null,
  panelOpen: boolean,
): { action: "hide"; tab: TerminalTab } | { action: "show"; tab: TerminalTab | null } {
  const tab = tabs.find((candidate) => candidate.cwd === cwd) ?? null;
  return panelOpen && tab?.id === activeTabId
    ? { action: "hide", tab }
    : { action: "show", tab };
}

export function newTerminalTab(cwd: string, sessionId?: string): TerminalTab {
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return { id, cwd, ...(sessionId ? { sessionId } : {}) };
}

export function restoreTerminalTabs(raw: string | null): { tabs: TerminalTab[]; activeId: string | null; open: boolean } {
  try {
    const saved = JSON.parse(raw ?? "null");
    const tabs: TerminalTab[] = [];
    for (const tab of Array.isArray(saved?.tabs) ? saved.tabs : []) {
      if (tab && typeof tab.id === "string" && /^[a-f0-9]{32}$/.test(tab.id)
        && typeof tab.cwd === "string" && tab.cwd.trim()
        && !tabs.some((existing) => existing.id === tab.id || existing.cwd === tab.cwd)) {
        tabs.push({
          id: tab.id,
          cwd: tab.cwd,
          ...(typeof tab.sessionId === "string" && tab.sessionId ? { sessionId: tab.sessionId } : {}),
          restored: true,
        });
      }
    }
    return { tabs, activeId: tabs.some((tab) => tab.id === saved.activeId) ? saved.activeId : null, open: saved?.open === true };
  } catch {
    return { tabs: [], activeId: null, open: false };
  }
}
