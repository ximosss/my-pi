export type NoticeType = "info" | "success" | "warning" | "error";

export type NoticeItem = {
  id: string;
  message: string;
  type: NoticeType;
  exiting?: boolean;
};

export type NoticeState = {
  visible: NoticeItem[];
  pending: NoticeItem[];
};

export type NoticeAction =
  | { type: "add"; notice: NoticeItem }
  | { type: "mark_oldest_exiting" }
  | { type: "remove"; id: string }
  | { type: "clear" };

export interface CompactCommandResult {
  tokensBefore?: number;
  estimatedTokensAfter?: number;
}

export interface CompactResultInfo {
  reason: "manual" | "threshold" | "overflow" | "auto" | string;
  tokensBefore: number;
  estimatedTokensAfter: number;
}

export interface QueuedMessages {
  steering: string[];
  followUp: string[];
}

export const MAX_NOTICES = 5;
export const MAX_PENDING_NOTICES = 50;

export function createNoticeId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function normalizeQueuedMessages(
  q?: { steering?: string[]; followUp?: string[] } | null,
): QueuedMessages {
  return {
    steering: Array.isArray(q?.steering) ? q.steering : [],
    followUp: Array.isArray(q?.followUp) ? q.followUp : [],
  };
}

function markOldestNoticeExiting(notices: NoticeItem[]): NoticeItem[] {
  const index = notices.findIndex((notice) => !notice.exiting);
  if (index === -1) return notices;
  return notices.map((notice, i) => (i === index ? { ...notice, exiting: true } : notice));
}

function fillPendingNotices(visible: NoticeItem[], pending: NoticeItem[]): NoticeState {
  let nextVisible = visible;
  let nextPending = pending;
  while (nextPending.length > 0 && nextVisible.length < MAX_NOTICES) {
    const [next, ...rest] = nextPending;
    nextVisible = [...nextVisible, next];
    nextPending = rest;
  }
  if (nextPending.length > 0 && !nextVisible.some((notice) => notice.exiting)) {
    nextVisible = markOldestNoticeExiting(nextVisible);
  }
  return { visible: nextVisible, pending: nextPending };
}

export function noticeReducer(state: NoticeState, action: NoticeAction): NoticeState {
  switch (action.type) {
    case "add": {
      if (
        state.visible.some((notice) => notice.id === action.notice.id) ||
        state.pending.some((notice) => notice.id === action.notice.id)
      ) {
        return state;
      }
      if (state.visible.some((notice) => notice.exiting) || state.visible.length >= MAX_NOTICES) {
        const nextPending = [...state.pending, action.notice];
        const boundedPending =
          nextPending.length > MAX_PENDING_NOTICES
            ? nextPending.slice(nextPending.length - MAX_PENDING_NOTICES)
            : nextPending;
        return {
          visible: state.visible.some((notice) => notice.exiting)
            ? state.visible
            : markOldestNoticeExiting(state.visible),
          pending: boundedPending,
        };
      }
      return { ...state, visible: [...state.visible, action.notice] };
    }
    case "mark_oldest_exiting":
      return { ...state, visible: markOldestNoticeExiting(state.visible) };
    case "remove": {
      const hasVisible = state.visible.some((notice) => notice.id === action.id);
      const hasPending = state.pending.some((notice) => notice.id === action.id);
      if (!hasVisible && !hasPending) return state;
      const visible = hasVisible
        ? state.visible.filter((notice) => notice.id !== action.id)
        : state.visible;
      const pending = hasPending
        ? state.pending.filter((notice) => notice.id !== action.id)
        : state.pending;
      return fillPendingNotices(visible, pending);
    }
    case "clear":
      if (state.visible.length === 0 && state.pending.length === 0) return state;
      return { visible: [], pending: [] };
    default:
      return state;
  }
}

export function readCompactResult(result: unknown, reason: string): CompactResultInfo | null {
  if (!result || typeof result !== "object") return null;
  const r = result as { tokensBefore?: unknown; estimatedTokensAfter?: unknown };
  if (typeof r.tokensBefore !== "number" || typeof r.estimatedTokensAfter !== "number") {
    return null;
  }
  return { reason, tokensBefore: r.tokensBefore, estimatedTokensAfter: r.estimatedTokensAfter };
}
