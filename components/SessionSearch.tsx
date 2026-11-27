"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useI18n } from "@/hooks/useI18n";
import { formatRelativeTime } from "@/lib/i18n/format";
import { getFileName } from "@/lib/file-paths";
import { compileSearchQuery, rankSearchText } from "@/lib/search-ranking";
import type { SessionInfo } from "@/lib/types";
import type { SessionSearchResponse, SessionSearchScope } from "@/lib/session-search";
import { UiIcon } from "./UiIcon";

const SCOPES = ["all", "actions", "chats", "text"] as const;
type Scope = typeof SCOPES[number];
type Props = {
  sessions: readonly SessionInfo[];
  onClose: () => void;
  onSelectSession: (session: SessionInfo, entryId?: string, blockIndex?: number) => void;
  onNewChat: () => void;
  onAddProject: () => void;
  onSettings: () => void;
};

export function SessionSearch({ sessions, onClose, onSelectSession, onNewChat, onAddProject, onSettings }: Props) {
  const { t, locale } = useI18n();
  const [value, setValue] = useState("");
  const [scope, setScope] = useState<Scope>("all");
  const [active, setActive] = useState(0);
  const [state, setState] = useState<{ key: string; response?: SessionSearchResponse; failed?: boolean }>();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const listId = useId();
  const query = value.trim();
  const fetchKey = `${scope}:${query}`;
  const response = state?.key === fetchKey ? state.response : undefined;
  const failed = state?.key === fetchKey && state.failed;
  const searching = Boolean(query && scope !== "actions");
  const loading = searching && !response && !failed;

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => { dialog?.close(); };
  }, []);

  useEffect(() => {
    if (!searching) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ q: query, scope: scope as SessionSearchScope });
        const res = await fetch(`/api/sessions/search?${params}`, { signal: controller.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json() as SessionSearchResponse;
        if (!controller.signal.aborted) setState({ key: fetchKey, response: data });
      } catch {
        if (!controller.signal.aborted) setState({ key: fetchKey, failed: true });
      }
    }, 160);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [fetchKey, query, scope, searching]);

  const compiled = compileSearchQuery(query);
  const actions = (scope === "all" || scope === "actions" ? [
    { title: t("search.newChat"), icon: "edit", run: onNewChat },
    { title: t("projects.addProject"), icon: "folder", run: onAddProject },
    { title: t("common.settings"), icon: "settings", run: onSettings },
  ] as const : []).flatMap((action) => {
    const score = query ? rankSearchText(action.title, compiled)?.score : 100;
    return score === undefined ? [] : [{ ...action, score }];
  }).sort((a, b) => b.score - a.score);
  const recent = scope === "text" || scope === "actions" || query ? [] : sessions
    .filter((session) => session.relation?.kind !== "side" && !session.transient)
    .sort((a, b) => b.modified.localeCompare(a.modified))
    .slice(0, 7);
  const chats = query ? response?.results ?? [] : recent.map((session) => ({ session, entryId: undefined, blockIndex: 0, before: "", match: "", after: "" }));
  const count = actions.length + chats.length;
  const focused = Math.min(active, count - 1);

  useEffect(() => {
    if (focused < 0) return;
    document.getElementById(`${listId}-${focused}`)?.scrollIntoView({ block: "nearest" });
  }, [focused, listId]);

  const activate = (index: number) => {
    if (index < 0 || index >= count) return;
    const action = actions[index];
    onClose();
    if (action) action.run();
    else {
      const row = chats[index - actions.length];
      onSelectSession(row.session, row.entryId, row.blockIndex);
    }
  };

  return (
    <dialog ref={dialogRef} className="command-palette" aria-label={t("search.title")}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onKeyDownCapture={(event) => {
        if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}>
      <div className="command-palette-surface">
        <div className="command-palette-input">
          <UiIcon name="search" size={21} />
          <input autoFocus type="search" role="combobox" aria-label={t("search.title")} aria-expanded="true"
            aria-controls={listId} aria-activedescendant={focused >= 0 ? `${listId}-${focused}` : undefined}
            aria-autocomplete="list" placeholder={t("search.placeholder")} value={value} maxLength={200}
            onChange={(event) => { setActive(0); setValue(event.target.value); }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                if (count) setActive((focused + (event.key === "ArrowDown" ? 1 : -1) + count) % count);
              } else if (event.key === "Enter") {
                event.preventDefault();
                activate(focused);
              }
            }} />
          <button type="button" className="command-palette-close" onClick={onClose} aria-label={t("chat.close")}><UiIcon name="close" size={18} /></button>
        </div>

        <div className="command-palette-scroll">
          <div id={listId} role="listbox" aria-label={t("search.results")} aria-busy={loading}>
            {actions.length > 0 && <div role="group" aria-label={t("search.actions")}>
              <div aria-hidden="true" className="command-palette-group">{t("search.actions")}</div>
              {actions.map((action, index) => (
                <div key={action.title} id={`${listId}-${index}`} role="option" aria-selected={focused === index}
                  onClick={() => activate(index)} className="command-palette-result">
                  <UiIcon name={action.icon} /><span>{action.title}</span>
                </div>
              ))}
            </div>}
            {chats.length > 0 && <div role="group" aria-label={t(query ? "search.chats" : "projects.recents")}>
              <div aria-hidden="true" className="command-palette-group">{t(query ? "search.chats" : "projects.recents")}</div>
              {chats.map(({ session, before, match, after }, index) => {
                const position = index + actions.length;
                const project = getFileName(session.projectRoot || session.cwd);
                return (
                  <div key={session.id} role="option" aria-selected={focused === position}
                    id={`${listId}-${position}`} onClick={() => activate(position)} className="command-palette-result">
                    <UiIcon name="chat" />
                    <div className="command-palette-chat-copy">
                      <span className="command-palette-title">{session.name || session.firstMessage || t("session.title")}</span>
                      {!!match && <span className="command-palette-snippet">{before}<mark>{match}</mark>{after}</span>}
                    </div>
                    <div className="command-palette-meta">
                      <span>{project}</span><small>{formatRelativeTime(session.modified, locale)}</small>
                    </div>
                  </div>
                );
              })}
            </div>}
          </div>
          {(loading || failed || (!count && query) || response?.truncated) && (
            <div role="status" className="command-palette-status">
              {loading ? t("sidebar.sessionSearching") : failed ? t("sidebar.sessionSearchFailed")
                : !count && query ? t("sidebar.sessionSearchEmpty") : t("sidebar.sessionSearchPartial")}
            </div>
          )}
          {!query && scope === "text" && <div className="command-palette-status">{t("search.textHint")}</div>}
        </div>

        <div className="command-palette-footer">
          <div className="command-palette-filters" aria-label={t("search.scope")} role="group">
            {SCOPES.map((item) => (
              <button type="button" key={item} aria-pressed={scope === item} onClick={() => { setScope(item); setActive(0); }}>{t(`search.${item}`)}</button>
            ))}
          </div>
          <span className="command-palette-shortcuts"><kbd>↑</kbd><kbd>↓</kbd><kbd>↵</kbd></span>
        </div>
      </div>
    </dialog>
  );
}
