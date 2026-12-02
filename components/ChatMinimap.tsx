"use client";

import { memo, useEffect, useLayoutEffect, useRef, useState, useMemo, type RefObject } from "react";
import ReactMarkdown, { type Options as ReactMarkdownOptions } from "react-markdown";
import rehypeKatex from "rehype-katex";
import { markdownPreviewRemarkPlugins, normalizeDisplayMath } from "@/lib/markdown";
import { isScrollAtTail } from "@/lib/chat-lazy-load";
import {
  findFinalAssistantIndex,
  isMessageGroupAnchor,
  splitFinalAssistantBlocks,
} from "@/lib/message-display";
import type {
  AgentMessage,
  AssistantMessage,
  CustomMessage,
  TextContent,
  UserMessage,
} from "@/lib/types";
import { useI18n } from "@/hooks/useI18n";
import styles from "./ChatMinimap.module.css";

interface Props {
  messages: AgentMessage[];
  entryIds: readonly (string | undefined)[];
  scrollContainer: RefObject<HTMLDivElement | null>;
  messageRefs: RefObject<(HTMLDivElement | null)[]>;
  onRevealHistory: () => void;
  onLoadEarlier?: () => Promise<void>;
}

interface Turn {
  message: AgentMessage;
  index: number;
  answerIndex: number;
  question: string;
  answer: string;
}

function getUserPreview(message: UserMessage | CustomMessage): string {
  if (typeof message.content === "string") return message.content.trim();
  return message.content
    .filter((block): block is TextContent => block.type === "text")
    .map((block) => block.text)
    .join("\n")
    .trim();
}

function getAssistantAnswerMarkdown(message: AgentMessage | undefined): string {
  if (message?.role !== "assistant") return "";
  const { answerBlocks } = splitFinalAssistantBlocks(message as AssistantMessage);
  return answerBlocks
    .filter((block): block is TextContent => block.type === "text")
    .map((block) => block.text)
    .join("\n\n")
    .trim();
}

function PreviewHeading({
  level,
  children,
  headingIndex,
  onClick,
}: {
  level: 1 | 2 | 3;
  children: React.ReactNode;
  headingIndex: number | null;
  onClick?: (headingIndex: number) => void;
}) {
  return (
    <button
      type="button"
      className={styles.heading}
      data-level={level}
      data-preview-heading-index={headingIndex ?? undefined}
      disabled={headingIndex === null || !onClick}
      onClick={(event) => {
        event.stopPropagation();
        if (headingIndex !== null) onClick?.(headingIndex);
      }}
    >
      {children}
    </button>
  );
}

interface PreviewAstNode {
  type?: string;
  children?: PreviewAstNode[];
  depth?: number;
  data?: {
    hProperties?: Record<string, unknown>;
  };
}

function remarkPreviewOutline() {
  return (tree: { children?: PreviewAstNode[] }) => {
    if (!Array.isArray(tree.children)) return;
    const headings = tree.children.filter(
      (node) => node.type === "heading" && typeof node.depth === "number" && node.depth <= 3,
    );
    if (headings.length > 0) {
      headings.forEach((node, headingIndex) => {
        node.data = {
          ...node.data,
          hProperties: {
            ...node.data?.hProperties,
            "data-preview-heading-index": headingIndex,
          },
        };
      });
      tree.children = headings;
      return;
    }
    const firstParagraph =
      tree.children.find((node) => node.type === "paragraph") ??
      tree.children
        .find((node) => node.type === "list")
        ?.children?.[0]?.children?.find((node) => node.type === "paragraph");
    tree.children = firstParagraph ? [firstParagraph] : [];
  };
}

const previewRemarkPlugins = [...(markdownPreviewRemarkPlugins ?? []), remarkPreviewOutline];
const previewRehypePlugins: ReactMarkdownOptions["rehypePlugins"] = [
  [rehypeKatex, { throwOnError: false, strict: false }],
];

function getPreviewHeadingIndex(node: unknown): number | null {
  const properties = (node as { properties?: Record<string, unknown> } | undefined)?.properties;
  const value = properties?.dataPreviewHeadingIndex ?? properties?.["data-preview-heading-index"];
  if (typeof value === "number") return value;
  if (typeof value === "string" && /^\d+$/.test(value)) return Number(value);
  return null;
}

export const AssistantOutline = memo(function AssistantOutline({
  markdown,
  onHeadingClick,
  onAnswerClick,
}: {
  markdown: string;
  onHeadingClick?: (headingIndex: number) => void;
  onAnswerClick?: () => void;
}) {
  const normalizedMarkdown = useMemo(() => normalizeDisplayMath(markdown), [markdown]);
  if (!markdown) return null;
  return (
    <div className={styles.outline}>
      <ReactMarkdown
        remarkPlugins={previewRemarkPlugins}
        rehypePlugins={previewRehypePlugins}
        components={{
          h1: ({ children, node }) => (
            <PreviewHeading
              level={1}
              headingIndex={getPreviewHeadingIndex(node)}
              onClick={onHeadingClick}
            >
              {children}
            </PreviewHeading>
          ),
          h2: ({ children, node }) => (
            <PreviewHeading
              level={2}
              headingIndex={getPreviewHeadingIndex(node)}
              onClick={onHeadingClick}
            >
              {children}
            </PreviewHeading>
          ),
          h3: ({ children, node }) => (
            <PreviewHeading
              level={3}
              headingIndex={getPreviewHeadingIndex(node)}
              onClick={onHeadingClick}
            >
              {children}
            </PreviewHeading>
          ),
          h4: () => null,
          h5: () => null,
          h6: () => null,
          p: ({ children }) => (
            <button type="button" className={styles.paragraph} onClick={onAnswerClick}>
              {children}
            </button>
          ),
          blockquote: () => null,
          ul: () => null,
          ol: () => null,
          pre: () => null,
          table: () => null,
          hr: () => null,
          a: ({ children }) => <>{children}</>,
          code: ({ children }) => <>{children}</>,
        }}
      >
        {normalizedMarkdown}
      </ReactMarkdown>
    </div>
  );
});

export function ChatMinimap({
  messages,
  entryIds,
  scrollContainer,
  messageRefs,
  onRevealHistory,
  onLoadEarlier,
}: Props) {
  const { t } = useI18n();
  const railRef = useRef<HTMLDivElement>(null);
  const markersRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<{
    message: AgentMessage;
    heading?: number;
    fallback: AgentMessage;
  } | null>(null);
  const [active, setActive] = useState<number>();
  const [overflowing, setOverflowing] = useState(false);
  const [preview, setPreview] = useState<{ message: AgentMessage; top: number }>();
  const [loadingEarlier, setLoadingEarlier] = useState(false);

  const turns = useMemo(() => {
    const result: Turn[] = [];
    for (let index = 0; index < messages.length;) {
      const message = messages[index];
      if (!isMessageGroupAnchor(message)) {
        index++;
        continue;
      }
      let end = index + 1;
      while (end < messages.length && !isMessageGroupAnchor(messages[end])) end++;
      const answerIndex = findFinalAssistantIndex(messages, index, end);
      result.push({
        message,
        index,
        answerIndex,
        question: getUserPreview(message as UserMessage | CustomMessage).replace(/\s+/g, " "),
        answer: getAssistantAnswerMarkdown(messages[answerIndex]),
      });
      index = end;
    }
    return result;
  }, [messages]);

  useLayoutEffect(() => {
    const scroll = scrollContainer.current;
    if (!scroll) return;
    let positions: { index: number; top: number }[] = [];

    const updateActive = () => {
      if (
        positions.length > 0 &&
        scroll.scrollHeight - scroll.clientHeight > 20 &&
        isScrollAtTail(scroll.scrollTop, scroll.clientHeight, scroll.scrollHeight)
      ) {
        setActive(positions[positions.length - 1]?.index);
        return;
      }
      const focus = scroll.scrollTop + scroll.clientHeight * 0.3 + 1;
      const previous = positions.findLast((position) => position.top <= focus);
      setActive((previous ?? positions[0])?.index);
    };

    const measure = () => {
      const offset = scroll.getBoundingClientRect().top - scroll.scrollTop;
      positions = turns.flatMap(({ index }) => {
        const element = messageRefs.current[index];
        return element ? [{ index, top: element.getBoundingClientRect().top - offset }] : [];
      });
      setOverflowing(scroll.scrollHeight - scroll.clientHeight > 20);
      updateActive();
    };

    const observer = new ResizeObserver(measure);
    observer.observe(scroll);
    if (scroll.firstElementChild) observer.observe(scroll.firstElementChild);
    scroll.addEventListener("scroll", updateActive, { passive: true });
    measure();
    return () => {
      observer.disconnect();
      scroll.removeEventListener("scroll", updateActive);
    };
  }, [messageRefs, scrollContainer, turns]);

  const jump = ({ message, heading, fallback }: NonNullable<typeof pending.current>) => {
    const scroll = scrollContainer.current;
    if (!scroll) return false;
    const element = messageRefs.current[messages.indexOf(message)];
    const anchor = messageRefs.current[messages.indexOf(fallback)];
    if (!element && !anchor) return false;
    const target =
      (heading === undefined
        ? null
        : element
            ?.querySelectorAll("[data-message-text] .markdown-body > :is(h1, h2, h3)")
            .item(heading)) ??
      element ??
      anchor;
    if (!target) return false;
    const top =
      target.getBoundingClientRect().top - scroll.getBoundingClientRect().top + scroll.scrollTop;
    scroll.scrollTo({ top: top - scroll.clientHeight * 0.3, behavior: "instant" });
    return true;
  };

  // React attaches the target ref in the commit that reveals the older messages.
  useLayoutEffect(() => {
    const target = pending.current;
    if (!target) return;
    if (jump(target) || !messages.includes(target.fallback)) pending.current = null;
  });

  const navigate = (turn: Turn, answer = false, heading?: number) => {
    const message = answer ? messages[turn.answerIndex] : turn.message;
    const target = { message, heading, fallback: turn.message };
    pending.current = null;
    if (jump(target)) return;
    pending.current = target;
    onRevealHistory();
  };

  useLayoutEffect(() => {
    const markers = markersRef.current;
    if (!markers || preview || railRef.current?.matches(":focus-within")) return;
    const marker = markers.querySelector<HTMLElement>('[aria-current="true"]');
    if (!marker) return;
    if (marker.offsetTop < markers.scrollTop) markers.scrollTop = marker.offsetTop;
    const bottom = marker.offsetTop + marker.offsetHeight;
    if (bottom > markers.scrollTop + markers.clientHeight) {
      markers.scrollTop = bottom - markers.clientHeight;
    }
  }, [active, overflowing, preview, turns]);

  useEffect(
    () => () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
    },
    [],
  );

  const cancelHide = () => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
  };
  const showPreview = (turn: Turn, marker: HTMLButtonElement) => {
    cancelHide();
    const rail = railRef.current;
    if (!rail) return;
    const top = marker.getBoundingClientRect().top - rail.getBoundingClientRect().top;
    setPreview({ message: turn.message, top });
  };
  const selected = preview && turns.find(({ message }) => message === preview.message);
  if (!onLoadEarlier && (turns.length === 0 || (!overflowing && turns.length === 1))) return null;

  return (
    <nav
      ref={railRef}
      className={styles.rail}
      aria-label={t("chatMinimap.title")}
      onPointerLeave={() => {
        cancelHide();
        hideTimer.current = setTimeout(() => {
          if (!previewRef.current?.contains(document.activeElement)) setPreview(undefined);
        }, 180);
      }}
      onPointerEnter={cancelHide}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setPreview(undefined);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !selected) return;
        event.stopPropagation();
        markersRef.current
          ?.querySelector<HTMLButtonElement>(`[data-message-index="${selected.index}"]`)
          ?.focus();
        setPreview(undefined);
      }}
    >
      {onLoadEarlier && (
        <button
          type="button"
          className={styles.earlier}
          aria-label={t("chatMinimap.loadEarlier")}
          title={t("chatMinimap.loadEarlier")}
          disabled={loadingEarlier}
          onClick={async () => {
            setLoadingEarlier(true);
            setPreview(undefined);
            try {
              await onLoadEarlier();
              if (markersRef.current) markersRef.current.scrollTop = 0;
            } finally {
              setLoadingEarlier(false);
            }
          }}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            aria-hidden="true"
          >
            <path d="M4 8l4-4 4 4M4 12l4-4 4 4" />
          </svg>
        </button>
      )}
      <div ref={markersRef} className={styles.markers}>
        {turns.map((turn, index) => (
          <button
            key={entryIds[turn.index] ?? turn.index}
            type="button"
            data-message-index={turn.index}
            data-minimap-node-index={index}
            aria-current={turn.index === active ? true : undefined}
            aria-label={turn.question.slice(0, 160) || t("chatMinimap.attachment")}
            onPointerEnter={(event) => showPreview(turn, event.currentTarget)}
            onFocus={(event) => showPreview(turn, event.currentTarget)}
            aria-keyshortcuts="ArrowLeft"
            onKeyDown={(event) => {
              if (event.key !== "ArrowLeft") return;
              const firstLink = previewRef.current?.querySelector("button");
              if (!firstLink) return;
              event.preventDefault();
              firstLink.focus();
            }}
            onClick={() => navigate(turn)}
          >
            <span />
          </button>
        ))}
      </div>
      {selected && preview && (
        <div
          ref={previewRef}
          className={styles.preview}
          data-minimap-preview-box=""
          style={{ top: `clamp(6px, ${preview.top - 30}px, 100% - var(--preview-height) - 6px)` }}
        >
          <button type="button" className={styles.user} onClick={() => navigate(selected)}>
            {selected.question.slice(0, 240) || t("chatMinimap.attachment")}
          </button>
          <AssistantOutline
            markdown={selected.answer}
            onAnswerClick={() => navigate(selected, true)}
            onHeadingClick={(heading) => navigate(selected, true, heading)}
          />
        </div>
      )}
    </nav>
  );
}
