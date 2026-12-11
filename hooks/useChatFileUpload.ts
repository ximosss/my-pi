"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { isChatFileAttachment, type ChatFileAttachment } from "@/lib/chat-attachments";

export function uploadChatFiles(options: {
  cwd: string;
  sessionId: string;
  files: File[];
  signal: AbortSignal;
  onProgress: (progress: number) => void;
}): Promise<ChatFileAttachment[]> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const query = new URLSearchParams({ cwd: options.cwd, sessionId: options.sessionId });
    xhr.open("POST", `/api/chat-attachments?${query}`);
    xhr.timeout = 120_000;
    const abort = () => xhr.abort();
    options.signal.addEventListener("abort", abort, { once: true });
    const fail = (error: Error) => {
      options.signal.removeEventListener("abort", abort);
      reject(error);
    };
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable)
        options.onProgress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onerror = () => fail(new Error("Network error while uploading files"));
    xhr.ontimeout = () => fail(new Error("File upload timed out"));
    xhr.onabort = () => fail(new DOMException("Upload cancelled", "AbortError"));
    xhr.onload = () => {
      options.signal.removeEventListener("abort", abort);
      try {
        const result = JSON.parse(xhr.responseText);
        if (xhr.status < 200 || xhr.status >= 300)
          throw new Error(result.error ?? `Upload failed (HTTP ${xhr.status})`);
        if (
          !Array.isArray(result.attachments) ||
          result.attachments.length !== options.files.length ||
          !result.attachments.every(isChatFileAttachment)
        )
          throw new Error("Invalid upload response");
        resolve(result.attachments);
      } catch (error) {
        reject(error);
      }
    };
    if (options.signal.aborted) {
      fail(new DOMException("Upload cancelled", "AbortError"));
      return;
    }
    const data = new FormData();
    for (const file of options.files) data.append("files", file);
    xhr.send(data);
  });
}

export type EnsureUploadSessionResult = string | { sessionId: string; cwd?: string | null } | null;

export function useChatFileUpload(options: {
  cwd?: string | null;
  sessionId?: string | null;
  draftKey?: string;
  ensureSession?: () => Promise<EnsureUploadSessionResult>;
  onUploaded: (files: ChatFileAttachment[], targetDraftKey?: string) => void;
}) {
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [names, setNames] = useState<string[]>([]);
  const active = useRef<AbortController | null>(null);
  const mounted = useRef(false);
  const lastFiles = useRef<File[]>([]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      active.current?.abort();
    };
  }, []);
  // Uploads belong to one draft; never lend their results to a different chat.
  useEffect(() => {
    active.current?.abort();
    lastFiles.current = [];
    setError(null);
  }, [options.draftKey]);

  const upload = useCallback(
    async (files: File[]) => {
      if (!files.length || active.current) return;
      const controller = new AbortController();
      active.current = controller;
      lastFiles.current = files;
      setUploading(true);
      setProgress(0);
      setError(null);
      setNames(files.map((file) => file.name));
      try {
        const ensured = options.sessionId ? null : await options.ensureSession?.();
        controller.signal.throwIfAborted();
        const sessionId =
          options.sessionId ??
          (typeof ensured === "string" ? ensured : (ensured?.sessionId ?? null));
        const cwd =
          options.cwd ?? (typeof ensured === "object" && ensured ? (ensured.cwd ?? null) : null);
        if (!sessionId) throw new Error("Unable to initialize a session for file upload");
        if (!cwd) throw new Error("No workspace selected");
        const attachments = await uploadChatFiles({
          cwd,
          sessionId,
          files,
          signal: controller.signal,
          onProgress: (value) => {
            if (mounted.current) setProgress(value);
          },
        });
        // Persist successful uploads even if this composer has since unmounted.
        options.onUploaded(attachments, options.draftKey);
        lastFiles.current = [];
      } catch (cause) {
        if (mounted.current && !controller.signal.aborted)
          setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        if (active.current === controller) active.current = null;
        if (mounted.current) setUploading(false);
      }
    },
    [options],
  );
  return {
    uploading,
    progress,
    error,
    names,
    upload,
    canRetry: lastFiles.current.length > 0,
    retry: () => upload(lastFiles.current),
    cancel: () => active.current?.abort(),
    setError,
  };
}
