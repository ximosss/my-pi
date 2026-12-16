"use client";

import type { AttachedImage, QueuedMessages } from "@/hooks/useAgentSession";
import { useI18n } from "@/hooks/useI18n";
import { ImagePreview } from "../ImagePreview";

export function QueuedMessageRow({ kind, text }: { kind: "steer" | "follow-up"; text: string }) {
  return (
    <div
      title={text}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: "3px 10px",
        fontSize: 12,
        color: "var(--text-muted)",
        minWidth: 0,
      }}
    >
      <span
        style={{
          flexShrink: 0,
          fontSize: 10,
          fontFamily: "var(--font-mono)",
          padding: "1px 7px",
          borderRadius: 999,
          border: `1px solid ${kind === "steer" ? "color-mix(in srgb, var(--accent) 45%, transparent)" : "var(--border)"}`,
          color: kind === "steer" ? "var(--accent)" : "var(--text-dim)",
        }}
      >
        {kind}
      </span>
      <span
        style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
      >
        {text}
      </span>
    </div>
  );
}

export function ModelNoticeBanner({
  tone,
  title,
  body,
  onClose,
}: {
  tone: "error" | "warning";
  title: string;
  body: string;
  onClose?: () => void;
}) {
  const color = tone === "error" ? "239,68,68" : "234,179,8";
  return (
    <div
      role="alert"
      style={{
        display: "flex",
        alignItems: "flex-start",
        gap: 8,
        maxHeight: 120,
        marginBottom: 8,
        padding: "7px 10px",
        overflowY: "auto",
        border: `1px solid rgba(${color},0.3)`,
        borderRadius: 6,
        background: `rgba(${color},0.07)`,
        color: `rgb(${color})`,
        fontSize: 11,
        lineHeight: 1.45,
      }}
    >
      <svg
        width="13"
        height="13"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ flexShrink: 0, marginTop: 1 }}
        aria-hidden="true"
      >
        <path d="M10.3 2.9 1.8 17a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 2.9a2 2 0 0 0-3.4 0Z" />
        <line x1="12" y1="9" x2="12" y2="13" />
        <line x1="12" y1="17" x2="12.01" y2="17" />
      </svg>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ fontWeight: 600 }}>{title}</div>
        <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{body}</div>
      </div>
      {onClose && (
        <button
          type="button"
          onClick={onClose}
          aria-label="Dismiss"
          style={{
            flexShrink: 0,
            background: "none",
            border: "none",
            padding: "0 2px",
            cursor: "pointer",
            color: "inherit",
            opacity: 0.7,
            fontSize: 13,
            lineHeight: 1,
          }}
        >
          ×
        </button>
      )}
    </div>
  );
}

export function ModelErrorBanner({ error }: { error?: string | null }) {
  const { t } = useI18n();
  if (!error) return null;
  return <ModelNoticeBanner tone="error" title={t("chat.modelError")} body={error} />;
}

/** Surfaces `enabledModels` patterns that matched nothing, so a typo is visible (#307). */
export function ModelScopeWarningBanner({ warnings }: { warnings?: string[] }) {
  const { t } = useI18n();
  if (!warnings || warnings.length === 0) return null;
  return (
    <ModelNoticeBanner
      tone="warning"
      title={warnings.length > 1 ? t("chat.modelScopeWarnings") : t("chat.modelScopeWarning")}
      body={warnings.join("\n")}
    />
  );
}

export function QueuedMessagesPanel({
  queuedMessages,
  onRecallQueue,
}: {
  queuedMessages?: QueuedMessages | null;
  onRecallQueue?: () => void;
}) {
  const { t } = useI18n();
  const count = (queuedMessages?.steering.length ?? 0) + (queuedMessages?.followUp.length ?? 0);
  if (count === 0) return null;
  return (
    <div
      style={{
        marginBottom: 8,
        border: "1px solid var(--border)",
        borderRadius: 6,
        background: "var(--bg-panel)",
        padding: "5px 0",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          padding: "2px 8px 4px 10px",
        }}
      >
        <span
          style={{
            fontSize: 10,
            fontFamily: "var(--font-mono)",
            color: "var(--text-dim)",
            textTransform: "uppercase",
            letterSpacing: 0.4,
          }}
        >
          {t("chat.queued", { count })}
        </span>
        {onRecallQueue && (
          <button
            onClick={onRecallQueue}
            title={t("chat.recallTitle")}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              padding: "4px 12px",
              fontSize: 12,
              color: "var(--text)",
              background: "transparent",
              border: "1px solid var(--border)",
              borderRadius: 7,
              cursor: "pointer",
              transition: "background 0.12s, border-color 0.12s",
              whiteSpace: "nowrap",
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.background = "var(--bg-hover)";
              e.currentTarget.style.borderColor =
                "color-mix(in srgb, var(--accent) 45%, var(--border))";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = "transparent";
              e.currentTarget.style.borderColor = "var(--border)";
            }}
          >
            <svg
              width="13"
              height="13"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <polyline points="9 14 4 9 9 4" />
              <path d="M20 20v-7a4 4 0 0 0-4-4H4" />
            </svg>
            {t("chat.recall")}
          </button>
        )}
      </div>
      {queuedMessages?.steering.map((text, i) => (
        <QueuedMessageRow key={`steer-${i}`} kind="steer" text={text} />
      ))}
      {queuedMessages?.followUp.map((text, i) => (
        <QueuedMessageRow key={`followup-${i}`} kind="follow-up" text={text} />
      ))}
    </div>
  );
}

export function ComposerStatusBanners({
  retryInfo,
  compactResultText,
  compactError,
}: {
  retryInfo?: { attempt: number; maxAttempts: number; errorMessage?: string } | null;
  compactResultText?: string | null;
  compactError?: string | null;
}) {
  const { t } = useI18n();
  return (
    <>
      {retryInfo && (
        <div
          style={{
            marginBottom: 8,
            padding: "5px 10px",
            background: "rgba(234,179,8,0.08)",
            border: "1px solid rgba(234,179,8,0.25)",
            borderRadius: 6,
            fontSize: 12,
            color: "rgba(180,130,0,0.9)",
            display: "flex",
            alignItems: "center",
            gap: 6,
          }}
        >
          <svg
            width="11"
            height="11"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            style={{ flexShrink: 0 }}
          >
            <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
            <path d="M3 3v5h5" />
          </svg>
          {t("chat.retrying", { attempt: retryInfo.attempt, max: retryInfo.maxAttempts })}
          {retryInfo.errorMessage && (
            <span style={{ opacity: 0.7, marginLeft: 4 }}>— {retryInfo.errorMessage}</span>
          )}
        </div>
      )}
      {compactResultText && (
        <div
          style={{
            marginBottom: 8,
            padding: "5px 10px",
            background: "rgba(16,185,129,0.08)",
            border: "1px solid rgba(16,185,129,0.24)",
            borderRadius: 6,
            fontSize: 12,
            color: "rgba(5,150,105,0.95)",
            display: "flex",
            alignItems: "center",
            gap: 6,
          }}
        >
          <svg
            width="11"
            height="11"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            style={{ flexShrink: 0 }}
          >
            <polyline points="20 6 9 17 4 12" />
          </svg>
          {compactResultText}
        </div>
      )}
      {compactError && (
        <div
          role="alert"
          style={{
            marginBottom: 8,
            padding: "7px 10px",
            background: "rgba(239,68,68,0.07)",
            border: "1px solid rgba(239,68,68,0.3)",
            borderRadius: 6,
            color: "#ef4444",
            fontFamily: "var(--font-mono)",
            fontSize: 12,
            lineHeight: 1.5,
            whiteSpace: "pre-wrap",
            overflowWrap: "anywhere",
          }}
        >
          {compactError}
        </div>
      )}
    </>
  );
}

export function ImagePreviewStrip({
  images,
  onRemove,
}: {
  images: readonly AttachedImage[];
  onRemove: (index: number) => void;
}) {
  const { t } = useI18n();
  if (images.length === 0) return null;
  return (
    <div style={{ display: "flex", gap: 6, marginBottom: 6, flexWrap: "wrap" }}>
      {images.map((img, i) => (
        <div key={i} style={{ position: "relative", flexShrink: 0 }}>
          <ImagePreview src={img.previewUrl}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={img.previewUrl}
              alt=""
              style={{
                width: 56,
                height: 56,
                objectFit: "cover",
                borderRadius: 6,
                border: "1px solid var(--border)",
                display: "block",
              }}
            />
          </ImagePreview>
          <button
            type="button"
            aria-label={t("chat.removeAttachment", { name: `${i + 1}` })}
            onClick={() => onRemove(i)}
            style={{
              position: "absolute",
              top: -4,
              right: -4,
              width: 16,
              height: 16,
              borderRadius: "50%",
              background: "var(--bg-panel)",
              border: "1px solid var(--border)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
              padding: 0,
              color: "var(--text-muted)",
            }}
          >
            <svg
              width="8"
              height="8"
              viewBox="0 0 8 8"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            >
              <line x1="1" y1="1" x2="7" y2="7" />
              <line x1="7" y1="1" x2="1" y2="7" />
            </svg>
          </button>
        </div>
      ))}
    </div>
  );
}
