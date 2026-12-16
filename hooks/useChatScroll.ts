"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import {
  CHAT_SCROLL_REATTACH_TOLERANCE,
  CHAT_SCROLL_TAIL_TOLERANCE,
  getLiveFollowAttached,
  isScrollAtTail,
} from "@/lib/chat-lazy-load";

export interface UseChatScrollOptions {
  readonly deferInitialScroll?: boolean;
  readonly agentRunningRef: RefObject<boolean>;
  readonly messages: readonly unknown[];
  readonly loading: boolean;
}

/**
 * Isolated viewport scroll & prompt-anchor controller extracted from
 * `useAgentSession` (ADR-0010 Phase 5 P0).
 *
 * Owns scroll-container refs, shrink-clamp protection, branch-switch tail
 * resets, new-prompt scroll-to-top anchoring, and live-follow tracking.
 */
export function useChatScroll({
  deferInitialScroll,
  agentRunningRef,
  messages,
  loading,
}: UseChatScrollOptions) {
  const [promptAnchorActive, setPromptAnchorActive] = useState(false);
  const promptAnchorIdRef = useRef(0);
  const initialScrollDoneRef = useRef(Boolean(deferInitialScroll));
  const lastUserMsgRef = useRef<HTMLDivElement | null>(null);
  const pendingScrollToUserRef = useRef(false);
  const pendingBranchScrollRef = useRef(false);
  const isNearBottomRef = useRef(true);
  const previousScrollTopRef = useRef(0);
  const previousScrollHeightRef = useRef(0);
  const liveFollowFrameRef = useRef<number | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  const cancelLiveFollow = useCallback(() => {
    if (liveFollowFrameRef.current !== null) {
      cancelAnimationFrame(liveFollowFrameRef.current);
      liveFollowFrameRef.current = null;
    }
  }, []);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = "smooth") => {
    const container = scrollContainerRef.current;
    if (!container) return;
    // Scroll the chat container itself instead of scrolling a sentinel element
    // into view: that propagates to every scrollable ancestor, and on mobile
    // the keyboard-shifted document layer visibly jumps the whole app while
    // streaming content follows the tail.
    container.scrollTo({ top: container.scrollHeight, behavior });
    previousScrollTopRef.current = container.scrollTop;
    previousScrollHeightRef.current = container.scrollHeight;
  }, []);

  const scrollToMessage = useCallback(
    (element: HTMLElement, viewportOffset = 16) => {
      const container = scrollContainerRef.current;
      if (!container) return;
      cancelLiveFollow();
      initialScrollDoneRef.current = true;
      pendingScrollToUserRef.current = false;
      isNearBottomRef.current = false;
      setPromptAnchorActive(false);
      container.scrollTo({
        top:
          element.getBoundingClientRect().top -
          container.getBoundingClientRect().top +
          container.scrollTop -
          viewportOffset,
        behavior: "instant",
      });
      previousScrollTopRef.current = container.scrollTop;
      previousScrollHeightRef.current = container.scrollHeight;
    },
    [cancelLiveFollow],
  );

  const scrollUserMsgToTop = useCallback(() => {
    const container = scrollContainerRef.current;
    const el = lastUserMsgRef.current;
    if (!container || !el) return;
    const elAbsTop =
      el.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
    const maxScrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
    const targetTop = Math.min(Math.max(0, elAbsTop - 16), maxScrollTop);

    cancelLiveFollow();
    isNearBottomRef.current = true;
    container.scrollTo({ top: targetTop, behavior: "auto" });
    previousScrollTopRef.current = container.scrollTop;
    previousScrollHeightRef.current = container.scrollHeight;
  }, [cancelLiveFollow]);

  const handleScrollPositionChange = useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const { scrollTop, clientHeight, scrollHeight } = container;
    // When process details or tool outputs collapse, the browser clamps
    // scrollTop upward before the prompt anchor spacer grows back. Ignore
    // that involuntary shrink-clamp so recovery sees the user's real pre-
    // collapse position instead of mistaking the clamp for manual upward scroll.
    const isShrinkClamp =
      scrollHeight < previousScrollHeightRef.current &&
      scrollTop < previousScrollTopRef.current &&
      isScrollAtTail(scrollTop, clientHeight, scrollHeight);
    if (isShrinkClamp) {
      previousScrollHeightRef.current = scrollHeight;
      return;
    }
    const isAgentRunning = agentRunningRef.current;
    const wasAttached = isNearBottomRef.current;
    const isAttached = getLiveFollowAttached(
      wasAttached,
      previousScrollTopRef.current,
      scrollTop,
      clientHeight,
      scrollHeight,
      isAgentRunning ? CHAT_SCROLL_REATTACH_TOLERANCE : CHAT_SCROLL_TAIL_TOLERANCE,
    );
    isNearBottomRef.current = isAttached;
    previousScrollTopRef.current = scrollTop;
    previousScrollHeightRef.current = scrollHeight;
    if (!isAttached) cancelLiveFollow();
  }, [agentRunningRef, cancelLiveFollow]);

  const hasRenderedMessages = messages.length > 0;
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    previousScrollTopRef.current = container.scrollTop;
    previousScrollHeightRef.current = container.scrollHeight;
    container.addEventListener("scroll", handleScrollPositionChange, { passive: true });
    return () => {
      container.removeEventListener("scroll", handleScrollPositionChange);
    };
  }, [hasRenderedMessages, loading, handleScrollPositionChange]);

  useLayoutEffect(() => {
    if (!pendingBranchScrollRef.current) return;
    pendingBranchScrollRef.current = false;
    isNearBottomRef.current = true;
    scrollToBottom("instant");
  }, [messages, scrollToBottom]);

  useLayoutEffect(() => {
    if (messages.length > 0) {
      if (pendingScrollToUserRef.current) {
        pendingScrollToUserRef.current = false;
        initialScrollDoneRef.current = true;
        scrollUserMsgToTop();
      } else if (!initialScrollDoneRef.current) {
        initialScrollDoneRef.current = true;
        scrollToBottom("instant");
      }
    }
  }, [messages.length, scrollToBottom, scrollUserMsgToTop]);

  useEffect(() => () => cancelLiveFollow(), [cancelLiveFollow]);

  return {
    promptAnchorActive,
    setPromptAnchorActive,
    promptAnchorIdRef,
    initialScrollDoneRef,
    lastUserMsgRef,
    pendingScrollToUserRef,
    pendingBranchScrollRef,
    isNearBottomRef,
    previousScrollTopRef,
    previousScrollHeightRef,
    scrollContainerRef,
    scrollToBottom,
    scrollToMessage,
    scrollUserMsgToTop,
    cancelLiveFollow,
  };
}
