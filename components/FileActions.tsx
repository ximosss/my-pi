"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/hooks/useI18n";
import { getFileName } from "@/lib/file-paths";
import { fileDownloadUrl } from "@/lib/file-opening";
import { copyText } from "@/lib/clipboard";
import { isRemoteSessionId } from "@/lib/federation/session-id";
import { getLocalFileCapability, requestLocalFileAction } from "@/lib/local-file-client";

export function FileActions({
  filePath,
  sessionId,
  labels = false,
}: {
  filePath: string;
  sessionId?: string | null;
  labels?: boolean;
}) {
  const { t } = useI18n();
  const [capability, setCapability] = useState<{ available: boolean; platform: string } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const local = Boolean(sessionId && !isRemoteSessionId(sessionId));
  useEffect(() => {
    let active = true;
    if (local)
      void getLocalFileCapability()
        .then((next) => {
          if (active) setCapability(next);
        })
        .catch(() => {
          if (active) setCapability({ available: false, platform: "" });
        });
    return () => {
      active = false;
    };
  }, [local]);
  useEffect(() => {
    setFeedback(null);
  }, [filePath, sessionId]);
  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => setFeedback(null), 3_000);
    return () => clearTimeout(timer);
  }, [feedback]);
  const available = local && capability?.available;
  const copyLabel = t("files.copyPath");
  const revealLabel = t(
    capability?.platform === "darwin"
      ? "files.revealFinder"
      : capability?.platform === "win32"
        ? "files.revealExplorer"
        : "files.revealFile",
  );
  const copy = async () => {
    try {
      await copyText(filePath);
      setFeedback(t("i18n.copied"));
    } catch {
      setFeedback(t("files.copyPathFailed"));
    }
  };
  const reveal = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      await requestLocalFileAction(filePath, sessionId, "reveal");
    } catch {
      setFeedback(t("files.revealUnavailable"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <span
      className={`file-actions${labels ? " file-actions-labeled" : ""}`}
      role="group"
      aria-label={t("files.actionsFor", { name: getFileName(filePath) })}
    >
      <button
        type="button"
        className="file-viewer-icon-button"
        aria-label={copyLabel}
        title={copyLabel}
        onClick={() => void copy()}
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <rect x="8" y="8" width="12" height="12" rx="2" />
          <path d="M16 8V4H4v12h4" />
        </svg>
        {labels && copyLabel}
      </button>
      <button
        type="button"
        className="file-viewer-icon-button"
        aria-label={revealLabel}
        title={available ? revealLabel : t("files.revealUnavailable")}
        disabled={!available || busy}
        onClick={() => void reveal()}
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <path d="M3 7V4h7l2 3h9v13H3V7Z" />
          <path d="M8 13h8m-3-3 3 3-3 3" />
        </svg>
        {labels && revealLabel}
      </button>
      <a
        className="file-viewer-icon-button"
        href={fileDownloadUrl(filePath, sessionId)}
        download={getFileName(filePath)}
        title={t("i18n.downloadFile")}
        aria-label={t("i18n.downloadFile")}
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <path d="M21 15v6H3v-6M12 3v12m-5-5 5 5 5-5" />
        </svg>
        {labels && t("i18n.downloadFile")}
      </a>
      {feedback && (
        <span role="status" className="file-action-feedback">
          {feedback}
        </span>
      )}
    </span>
  );
}
