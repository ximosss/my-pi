"use client";

import React, {
  useRef,
  useState,
  useCallback,
  useEffect,
  useLayoutEffect,
  useImperativeHandle,
  forwardRef,
  KeyboardEvent,
} from "react";
import type {
  BuiltinSlashCommandResult,
  CompactResultInfo,
  QueuedMessages,
  SlashCommandInfo,
} from "@/hooks/useAgentSession";
import type { SkillsResponse } from "@/lib/api-types";
import type { UserMessage } from "@/lib/types";
import {
  clearDraft,
  getDraft,
  mergeRestoredSubmissionDraft,
  mergeRestoredSubmissionText,
  rekeyDraft as rekeyStoredDraft,
  setDraft,
  type ChatDraftImage,
} from "@/lib/draft-store";
import { MAX_ATTACHED_IMAGE_BYTES, MAX_ATTACHED_IMAGES } from "@/lib/image-attachments";
import {
  buildEntriesFromFiles,
  buildAtInsertText,
  extractAtQuery,
  filterFileEntries,
  type AtQueryMatch,
  type FileIndexEntry,
} from "@/lib/file-fuzzy";
import { FolderIcon, getFileIcon } from "./FileIcons";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useI18n } from "@/hooks/useI18n";
import { useChatAppearance } from "@/hooks/useChatAppearance";
import {
  CORE_CODING_TOOL_NAMES,
  getToolSourceGroup,
  hasFileAccessTool,
  type ToolEntry,
} from "@/lib/tool-types";
import type { SandboxOverride, SandboxPolicy } from "@/lib/sandbox/types";
import { ModelSelector, type ModelSelectorOption } from "./ModelSelector";
import { OpenAICodexUsageBadge } from "./OpenAICodexUsageBadge";
import { ApprovalModeControl } from "./ApprovalModeControl";
import { ToolGroupToggle } from "./ToolGroupToggle";
import type { ApprovalMode } from "@/lib/session-approval";
import { DEFAULT_SESSION_APPROVAL_MODE } from "@/lib/session-defaults";
import { useChatFileUpload, type EnsureUploadSessionResult } from "@/hooks/useChatFileUpload";
import { ChatAttachmentCards } from "./ChatAttachmentCards";
import {
  buildAttachmentMessage,
  parseAttachmentMessage,
  mergeChatFiles,
  MAX_CHAT_ATTACHMENTS,
  MAX_CHAT_ATTACHMENT_BYTES,
  MAX_CHAT_ATTACHMENT_TOTAL_BYTES,
  type ChatFileAttachment,
} from "@/lib/chat-attachments";
import {
  BUILTIN_SLASH_COMMANDS,
  COMPOSITION_END_ENTER_GRACE_MS,
  SLASH_SOURCE_GROUP_LABEL_KEYS,
  SLASH_SOURCE_ORDER,
  TEXT_COLLATOR,
  THINKING_LEVELS,
  THINKING_LEVEL_DESC_KEYS,
  buildSlashCommandLayout,
  canClearBuiltinCommandInput,
  canRestoreUserMessage,
  canRunBuiltinSlashCommandWhileStreaming,
  compressImageFile,
  cycleListIndex,
  draftImagesToAttachedImages,
  formatTokenCount,
  getSlashDescription,
  getUserMessageDraftImages,
  getUserMessageText,
  imageToDraftImage,
  isBuiltinSlashCommandAvailable,
  isBuiltinSlashCommandVisible,
  isDormantSkillCommand,
  isExactSlashCommand,
  modelSupportsImageInput,
  replaceLinksWithMarkdown,
  revokeImagePreview,
  shouldUseCompactComposerLayout,
  slashMatchRank,
  subscribeUpwardMenuMaxHeight,
  type SlashCommandPaletteItem,
} from "./chat-input/helpers";
import {
  ComposerStatusBanners,
  ImagePreviewStrip,
  ModelErrorBanner,
  ModelNoticeBanner,
  ModelScopeWarningBanner,
  QueuedMessagesPanel,
} from "./chat-input/ComposerBanners";

export { filterModelOptions } from "./ModelSelector";
export {
  buildSlashCommandLayout,
  canClearBuiltinCommandInput,
  canRestoreUserMessage,
  canRunBuiltinSlashCommandWhileStreaming,
  compressImageFile,
  cycleListIndex,
  getUpwardMenuMaxHeight,
  getUserMessageDraftImages,
  getUserMessageText,
  isBuiltinSlashCommandAvailable,
  isBuiltinSlashCommandVisible,
  isExactSlashCommand,
  modelSupportsImageInput,
  replaceLinksWithMarkdown,
  shouldCompressImageFile,
  shouldUseCompactComposerLayout,
} from "./chat-input/helpers";
export { ModelErrorBanner, ModelScopeWarningBanner } from "./chat-input/ComposerBanners";

export interface AttachedImage {
  data: string; // base64, no prefix
  mimeType: string;
  previewUrl: string; // object URL for display
}

interface Props {
  onSend: (message: string, images?: AttachedImage[]) => void;
  onAbort: () => void;
  onSteer?: (message: string, images?: AttachedImage[]) => void;
  onFollowUp?: (message: string, images?: AttachedImage[]) => void;
  onPromptWithStreamingBehavior?: (
    message: string,
    behavior: "steer" | "followUp",
    images?: AttachedImage[],
  ) => void;
  isStreaming: boolean;
  /** Text-only composer without the session controls or outer spacing. */
  compact?: boolean;
  model?: { provider: string; modelId: string } | null;
  isAutoModelSelection?: boolean;
  modelNames?: Record<string, string>;
  modelList?: { id: string; name: string; provider: string; input?: string[] }[];
  modelError?: string | null;
  /** Diagnostics from resolving `enabledModels`, e.g. a pattern that matched nothing. */
  modelScopeWarnings?: string[];
  onModelChange?: (provider: string, modelId: string) => void;
  modelSwitching?: boolean;
  onCompact?: () => void;
  onAbortCompaction?: () => void;
  isCompacting?: boolean;
  compactError?: string | null;
  compactResult?: CompactResultInfo | null;
  tools?: ToolEntry[] | null;
  toolsLoading?: boolean;
  toolsChanging?: boolean;
  onLoadTools?: () => Promise<unknown> | void;
  onToolsChange?: (toolNames: string[] | null) => Promise<void> | void;
  sandbox?: { override: SandboxOverride; effective: SandboxPolicy } | null;
  sandboxChanging?: boolean;
  sandboxError?: string | null;
  onSandboxChange?: (override: SandboxOverride) => Promise<void> | void;
  approvalMode?: ApprovalMode;
  approvalChanging?: boolean;
  onApprovalModeChange?: (mode: ApprovalMode) => Promise<void> | void;
  thinkingLevel?: "auto" | "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
  onThinkingLevelChange?: (
    level: "auto" | "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max",
  ) => void;
  availableThinkingLevels?: string[] | null;
  thinkingLevelMap?: Record<string, string | null> | null;
  retryInfo?: { attempt: number; maxAttempts: number; errorMessage?: string } | null;
  queuedMessages?: QueuedMessages | null;
  inputHistory?: string[];
  onRecallQueue?: () => void;
  slashCommands?: SlashCommandInfo[];
  slashCommandsLoading?: boolean;
  onLoadSlashCommands?: () => Promise<SlashCommandInfo[]> | SlashCommandInfo[];
  onBuiltinCommand?: (message: string) => Promise<BuiltinSlashCommandResult>;
  soundEnabled?: boolean;
  onSoundToggle?: () => void;
  onAudioUnlock?: () => void;
  draftKey?: string;
  /** Session working directory — enables the @ file autocomplete menu */
  cwd?: string | null;
  sessionId?: string | null;
  onEnsureSession?: () => Promise<EnsureUploadSessionResult>;
  projectContext?: { name: string; primaryRoot: string } | null;
  hasActiveSession?: boolean;
}

export interface ChatInputHandle {
  insertText: (text: string) => void;
  insertIfEmpty: (text: string) => void;
  replaceMessage: (message: UserMessage) => void;
  prependText: (text: string) => void;
  addImages: (files: File[]) => void;
  addFiles: (files: File[]) => void;
  rekeyDraft: (previousKey: string, nextKey: string) => void;
  restoreSubmission: (text: string, images?: ChatDraftImage[], targetDraftKey?: string) => void;
}

export const ChatInput = forwardRef<ChatInputHandle, Props>(function ChatInput(
  {
    onSend,
    onAbort,
    onSteer,
    onFollowUp,
    isStreaming,
    model,
    isAutoModelSelection,
    modelNames,
    modelList,
    modelError,
    modelScopeWarnings,
    onModelChange,
    modelSwitching,
    onAbortCompaction,
    isCompacting,
    compactError,
    compactResult,
    tools,
    toolsLoading = false,
    toolsChanging = false,
    onLoadTools,
    onToolsChange,
    sandbox,
    sandboxChanging = false,
    sandboxError,
    onSandboxChange,
    approvalMode = DEFAULT_SESSION_APPROVAL_MODE,
    approvalChanging = false,
    onApprovalModeChange,
    thinkingLevel,
    onThinkingLevelChange,
    availableThinkingLevels,
    thinkingLevelMap,
    retryInfo,
    queuedMessages,
    inputHistory = [],
    onRecallQueue,
    slashCommands,
    slashCommandsLoading,
    onLoadSlashCommands,
    onBuiltinCommand,
    soundEnabled,
    onSoundToggle,
    onAudioUnlock,
    onPromptWithStreamingBehavior,
    draftKey,
    cwd,
    sessionId,
    onEnsureSession,
    projectContext,
    hasActiveSession = false,
    compact = false,
  }: Props,
  ref,
) {
  const { t } = useI18n();
  const { fontSize } = useChatAppearance();
  const isMobile = useIsMobile();
  const [value, setValue] = useState(() => (draftKey ? (getDraft(draftKey)?.value ?? "") : ""));
  const [toolDropdownOpen, setToolDropdownOpen] = useState(false);
  const [thinkingDropdownOpen, setThinkingDropdownOpen] = useState(false);
  const [sandboxDropdownOpen, setSandboxDropdownOpen] = useState(false);
  const [controlsMenuOpen, setControlsMenuOpen] = useState(false);
  const [composerWidth, setComposerWidth] = useState<number | null>(null);
  const [attachedImages, setAttachedImages] = useState<AttachedImage[]>(() =>
    draftKey ? draftImagesToAttachedImages(getDraft(draftKey)?.images) : [],
  );
  const [attachedFiles, setAttachedFiles] = useState<ChatFileAttachment[]>(() =>
    draftKey ? (getDraft(draftKey)?.files ?? []) : [],
  );
  const attachedFilesRef = useRef(attachedFiles);
  attachedFilesRef.current = attachedFiles;
  const trimmedValue = value.trimStart();
  const bashMode =
    attachedImages.length === 0 && attachedFiles.length === 0 && trimmedValue.startsWith("!");
  const bashExcluded = bashMode && trimmedValue.startsWith("!!");
  const [slashMenuOpen, setSlashMenuOpen] = useState(false);
  const [slashActiveIndex, setSlashActiveIndex] = useState(0);
  const [slashMenuMaxHeight, setSlashMenuMaxHeight] = useState<number | null>(null);
  const [atQuery, setAtQuery] = useState<AtQueryMatch | null>(null);
  const [atMenuOpen, setAtMenuOpen] = useState(false);
  const [atMenuMaxHeight, setAtMenuMaxHeight] = useState<number | null>(null);
  const [atActiveIndex, setAtActiveIndex] = useState(0);
  const [imageWarningDismissed, setImageWarningDismissed] = useState(false);
  const [historyMenuOpen, setHistoryMenuOpen] = useState(false);
  const [historyActiveIndex, setHistoryActiveIndex] = useState(0);
  const [builtinCommandPending, setBuiltinCommandPending] = useState(false);
  const builtinCommandPendingRef = useRef(false);
  const [fileIndex, setFileIndex] = useState<{
    cwd: string;
    entries: FileIndexEntry[];
    truncated: boolean;
  } | null>(null);
  const [fileIndexLoading, setFileIndexLoading] = useState(false);
  const [atServerResult, setAtServerResult] = useState<{
    cwd: string;
    query: string;
    matches: FileIndexEntry[];
  } | null>(null);
  const [skillDormancyState, setSkillDormancyState] = useState<{
    cwd: string;
    values: Record<string, boolean>;
  } | null>(null);
  const skillDormancy = cwd && skillDormancyState?.cwd === cwd ? skillDormancyState.values : {};

  const composerRef = useRef<HTMLFieldSetElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const toolDropdownRef = useRef<HTMLDivElement>(null);
  const thinkingDropdownRef = useRef<HTMLDivElement>(null);
  const sandboxDropdownRef = useRef<HTMLDivElement>(null);
  const controlsTriggerRef = useRef<HTMLButtonElement>(null);
  const controlsMenuRef = useRef<HTMLDivElement>(null);
  const historyMenuRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const isComposingRef = useRef(false);
  const lastCompositionEndAtRef = useRef(0);
  const slashCommandsRequestedRef = useRef(false);
  const slashMenuRef = useRef<HTMLDivElement>(null);
  const slashItemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const atMenuRef = useRef<HTMLDivElement>(null);
  const atItemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const historyItemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const fileIndexMetaRef = useRef<{ cwd: string; fetchedAt: number } | null>(null);
  const fileIndexFetchingRef = useRef<string | null>(null);

  useLayoutEffect(() => {
    const node = composerRef.current;
    if (!node || compact) return;

    const updateWidth = (width: number) => {
      setComposerWidth((current) => (current === width ? current : width));
    };
    const measure = () => updateWidth(Math.round(node.getBoundingClientRect().width));
    measure();

    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }

    const observer = new ResizeObserver(() => {
      measure();
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [compact]);
  const compactComposerLayout = shouldUseCompactComposerLayout(composerWidth, isMobile);
  const veryNarrowComposerLayout = composerWidth !== null && composerWidth < 420;

  useEffect(() => {
    setFileIndex(null);
    setAtServerResult(null);
    fileIndexMetaRef.current = null;
    fileIndexFetchingRef.current = null;
  }, [sessionId]);

  const draftKeyRef = useRef(draftKey);
  const valueRef = useRef(value);
  const attachedImagesRef = useRef(attachedImages);
  const pendingImageCountRef = useRef(0);
  valueRef.current = value;
  attachedImagesRef.current = attachedImages;

  const fileUpload = useChatFileUpload({
    cwd,
    sessionId,
    draftKey,
    ensureSession: onEnsureSession,
    onUploaded(files, targetDraftKey) {
      if (targetDraftKey !== draftKeyRef.current) {
        if (targetDraftKey) {
          const stored = getDraft(targetDraftKey) ?? { value: "", images: [] };
          setDraft(targetDraftKey, { ...stored, files: mergeChatFiles(stored.files, files) });
        }
        return;
      }
      const next = mergeChatFiles(attachedFilesRef.current, files);
      attachedFilesRef.current = next;
      if (targetDraftKey)
        setDraft(targetDraftKey, {
          value: valueRef.current,
          images: attachedImagesRef.current.map(imageToDraftImage),
          files: next,
        });
      setAttachedFiles(next);
    },
  });

  useImperativeHandle(ref, () => ({
    insertIfEmpty(text: string) {
      const ta = textareaRef.current;
      const current = ta ? ta.value : value;
      if (current.trim()) return;
      valueRef.current = text;
      setValue(text);
      setAtQuery(null);
      requestAnimationFrame(() => {
        if (!ta) return;
        ta.focus();
        ta.style.height = "auto";
        ta.style.height = `${Math.min(ta.scrollHeight, 200)}px`;
      });
    },
    replaceMessage(message: UserMessage) {
      const ta = textareaRef.current;
      const current = ta ? ta.value : value;
      if (
        !canRestoreUserMessage(
          current,
          attachedImagesRef.current.length + attachedFilesRef.current.length,
          pendingImageCountRef.current,
        ) ||
        fileUpload.uploading
      )
        return;

      const parsed = parseAttachmentMessage(getUserMessageText(message));
      const restoredText = parsed.text;
      attachedFilesRef.current = parsed.files;
      setAttachedFiles(parsed.files);
      const restoredImages = draftImagesToAttachedImages(getUserMessageDraftImages(message));
      valueRef.current = restoredText;
      attachedImagesRef.current = restoredImages;
      setValue(restoredText);
      setAtQuery(null);
      setHistoryMenuOpen(false);
      setAttachedImages((prev) => {
        prev.forEach(revokeImagePreview);
        return restoredImages;
      });
      requestAnimationFrame(() => {
        if (!ta) return;
        ta.focus();
        ta.style.height = "auto";
        ta.style.height = `${Math.min(ta.scrollHeight, 200)}px`;
      });
    },
    prependText(text: string) {
      if (!text.trim()) return;
      const ta = textareaRef.current;
      const current = ta ? ta.value : value;
      // Mirrors the TUI's queue restore: queued text first, then whatever
      // the user already typed, separated by a blank line.
      const parsed = parseAttachmentMessage(text);
      const nextFiles = mergeChatFiles(parsed.files, attachedFilesRef.current);
      attachedFilesRef.current = nextFiles;
      setAttachedFiles(nextFiles);
      const combined = [parsed.text, current].filter((t) => t.trim()).join("\n\n");
      valueRef.current = combined;
      setValue(combined);
      setAtQuery(null);
      requestAnimationFrame(() => {
        if (!ta) return;
        ta.focus();
        ta.setSelectionRange(combined.length, combined.length);
        ta.style.height = "auto";
        ta.style.height = `${Math.min(ta.scrollHeight, 200)}px`;
      });
    },
    rekeyDraft(previousKey: string, nextKey: string) {
      if (previousKey === nextKey) return;
      if (draftKeyRef.current !== previousKey) {
        rekeyStoredDraft(previousKey, nextKey);
        return;
      }

      const currentDraft = {
        value: valueRef.current,
        images: attachedImagesRef.current.map(imageToDraftImage),
        files: attachedFilesRef.current,
      };
      const moved = rekeyStoredDraft(previousKey, nextKey, currentDraft) ?? {
        value: "",
        images: [],
      };
      const unchanged =
        moved.value === currentDraft.value &&
        JSON.stringify(moved.files ?? []) === JSON.stringify(currentDraft.files) &&
        moved.images.length === currentDraft.images.length &&
        moved.images.every(
          (image, index) =>
            image.data === currentDraft.images[index]?.data &&
            image.mimeType === currentDraft.images[index]?.mimeType,
        );
      draftKeyRef.current = nextKey;
      if (unchanged) return;

      const movedImages = draftImagesToAttachedImages(moved.images);
      attachedFilesRef.current = moved.files ?? [];
      setAttachedFiles(moved.files ?? []);
      valueRef.current = moved.value;
      attachedImagesRef.current = movedImages;
      setValue(moved.value);
      setAttachedImages((current) => {
        current.forEach(revokeImagePreview);
        return movedImages;
      });
      setAtQuery(null);
      setHistoryMenuOpen(false);
    },
    restoreSubmission(text: string, images?: ChatDraftImage[], targetDraftKey?: string) {
      if (!text.trim() && !images?.length) return;

      // clearInput is queued before the submission handler runs. Compose with
      // that queued state so a fast rejection cannot observe stale DOM text and
      // then get overwritten by the clear.
      const currentDraftKey = draftKeyRef.current;
      const destinationDraftKey = targetDraftKey ?? currentDraftKey;
      const targetsCurrentComposer = destinationDraftKey === currentDraftKey;
      const storedDraft =
        !targetsCurrentComposer && destinationDraftKey ? getDraft(destinationDraftKey) : null;
      const parsedSubmission = parseAttachmentMessage(text);
      const restoredDraft = mergeRestoredSubmissionDraft(
        text,
        images,
        targetsCurrentComposer ? valueRef.current : (storedDraft?.value ?? ""),
        targetsCurrentComposer
          ? attachedImagesRef.current.map(imageToDraftImage)
          : (storedDraft?.images ?? []),
        targetsCurrentComposer ? attachedFilesRef.current : storedDraft?.files,
      );
      // The first optimistic message switches ChatWindow out of its empty-state
      // layout and remounts this component. Persist synchronously so recovery is
      // not lost if this instance is the one being unmounted.
      if (destinationDraftKey) setDraft(destinationDraftKey, restoredDraft);
      if (!targetsCurrentComposer) return;
      attachedFilesRef.current = restoredDraft.files ?? [];
      setAttachedFiles(restoredDraft.files ?? []);
      const restoredImages = images?.length
        ? [
            ...draftImagesToAttachedImages(images).slice(
              0,
              Math.max(0, MAX_ATTACHED_IMAGES - attachedImagesRef.current.length),
            ),
            ...attachedImagesRef.current,
          ].slice(0, MAX_ATTACHED_IMAGES)
        : attachedImagesRef.current;
      // Session promotion can rekey this composer before React flushes the
      // functional updates below, so update the imperative snapshot first.
      valueRef.current = restoredDraft.value;
      attachedImagesRef.current = restoredImages;
      setValue((current) => {
        const restored = mergeRestoredSubmissionText(parsedSubmission.text, current);
        valueRef.current = restored;
        return restored;
      });
      setAtQuery(null);
      setHistoryMenuOpen(false);
      if (images?.length) {
        setAttachedImages((current) => {
          const available = Math.max(0, MAX_ATTACHED_IMAGES - current.length);
          const restored = draftImagesToAttachedImages(images).slice(0, available);
          const next = restored.length > 0 ? [...restored, ...current] : current;
          attachedImagesRef.current = next;
          return next;
        });
      }
      requestAnimationFrame(() => {
        const ta = textareaRef.current;
        if (!ta) return;
        ta.focus();
        ta.setSelectionRange(ta.value.length, ta.value.length);
        ta.style.height = "auto";
        ta.style.height = `${Math.min(ta.scrollHeight, 200)}px`;
      });
    },
    insertText(text: string) {
      const ta = textareaRef.current;
      if (!ta) {
        setValue((v) => v + (v ? " " : "") + text);
        return;
      }
      const start = ta.selectionStart ?? ta.value.length;
      const end = ta.selectionEnd ?? ta.value.length;
      const before = ta.value.slice(0, start);
      const after = ta.value.slice(end);
      const sep = before.length > 0 && !before.endsWith(" ") ? " " : "";
      const newVal = before + sep + text + after;
      valueRef.current = newVal;
      setValue(newVal);
      setAtQuery(null);
      requestAnimationFrame(() => {
        if (!ta) return;
        const pos = start + sep.length + text.length;
        ta.setSelectionRange(pos, pos);
        ta.focus();
        ta.style.height = "auto";
        ta.style.height = `${Math.min(ta.scrollHeight, 200)}px`;
      });
    },
    addImages(files: File[]) {
      processImageFiles(files);
    },
    addFiles(files: File[]) {
      processFiles(files);
    },
  }));

  const processImageFiles = useCallback(
    async (files: File[]) => {
      if (compact) return;
      const remaining = Math.max(
        0,
        MAX_ATTACHED_IMAGES - attachedImagesRef.current.length - pendingImageCountRef.current,
      );
      const imageFiles = files
        .filter((f) => f.type.startsWith("image/") && f.size <= MAX_ATTACHED_IMAGE_BYTES)
        .slice(0, remaining);
      if (!imageFiles.length) return;
      pendingImageCountRef.current += imageFiles.length;
      try {
        const newImages = await Promise.all(
          imageFiles.map(async (file) => ({
            ...(await compressImageFile(file)),
            previewUrl: URL.createObjectURL(file),
          })),
        );
        setAttachedImages((prev) => {
          const accepted = newImages.slice(0, Math.max(0, MAX_ATTACHED_IMAGES - prev.length));
          newImages.slice(accepted.length).forEach(revokeImagePreview);
          const next = [...prev, ...accepted];
          attachedImagesRef.current = next;
          return next;
        });
      } finally {
        pendingImageCountRef.current -= imageFiles.length;
      }
    },
    [compact],
  );

  const processFiles = useCallback(
    (files: File[]) => {
      if (compact) return;
      const images = files.filter((file) => file.type.startsWith("image/"));
      if (images.length) void processImageFiles(images);
      const documents = files.filter((file) => !file.type.startsWith("image/"));
      if (!documents.length) return;
      if (!hasFileAccessTool(tools)) {
        fileUpload.setError(t("chat.fileToolsRequired"));
        return;
      }
      if (sandbox?.effective.mode === "read-only") {
        fileUpload.setError(t("chat.fileReadOnly"));
        return;
      }
      if (fileUpload.uploading) return;
      if (documents.length + attachedFilesRef.current.length > MAX_CHAT_ATTACHMENTS) {
        fileUpload.setError(t("chat.fileCountLimit"));
        return;
      }
      if (
        documents.some((file) => file.size > MAX_CHAT_ATTACHMENT_BYTES) ||
        documents.reduce((sum, file) => sum + file.size, 0) > MAX_CHAT_ATTACHMENT_TOTAL_BYTES
      ) {
        fileUpload.setError(t("chat.fileSizeLimit"));
        return;
      }
      void fileUpload.upload(documents);
    },
    [compact, processImageFiles, tools, sandbox?.effective.mode, fileUpload, t],
  );

  const removeFile = (id: string) => {
    const next = attachedFilesRef.current.filter((file) => file.id !== id);
    attachedFilesRef.current = next;
    setAttachedFiles(next);
  };

  const removeImage = useCallback((index: number) => {
    setAttachedImages((prev) => {
      const next = [...prev];
      const [removed] = next.splice(index, 1);
      if (removed) revokeImagePreview(removed);
      attachedImagesRef.current = next;
      return next;
    });
  }, []);

  const clearImages = useCallback(() => {
    attachedImagesRef.current = [];
    setAttachedImages((prev) => {
      prev.forEach(revokeImagePreview);
      return [];
    });
  }, []);

  const clearInput = useCallback(() => {
    valueRef.current = "";
    setValue("");
    setAtQuery(null);
    setHistoryMenuOpen(false);
    if (draftKey) clearDraft(draftKey);
    if (draftKeyRef.current && draftKeyRef.current !== draftKey) clearDraft(draftKeyRef.current);
    clearImages();
    attachedFilesRef.current = [];
    setAttachedFiles([]);
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
    }
  }, [clearImages, draftKey]);

  useEffect(() => {
    if (!draftKey || draftKeyRef.current !== draftKey) return;
    setDraft(draftKey, {
      value,
      images: attachedImages.map(imageToDraftImage),
      files: attachedFiles,
    });
  }, [attachedImages, attachedFiles, draftKey, value]);

  useEffect(() => {
    const previousDraftKey = draftKeyRef.current;
    if (previousDraftKey === draftKey) return;

    if (previousDraftKey) {
      setDraft(previousDraftKey, {
        value: valueRef.current,
        images: attachedImagesRef.current.map(imageToDraftImage),
        files: attachedFilesRef.current,
      });
    }

    const draft = draftKey ? getDraft(draftKey) : null;
    draftKeyRef.current = draftKey;
    const nextValue = draft?.value ?? "";
    const nextImages = draftImagesToAttachedImages(draft?.images);
    attachedFilesRef.current = draft?.files ?? [];
    setAttachedFiles(draft?.files ?? []);
    valueRef.current = nextValue;
    attachedImagesRef.current = nextImages;
    setValue(nextValue);
    setAtQuery(null);
    setHistoryMenuOpen(false);
    setAttachedImages((prev) => {
      prev.forEach(revokeImagePreview);
      return nextImages;
    });
  }, [draftKey]);

  const resizeTextarea = useCallback(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    if (ta.value) ta.style.height = `${Math.min(ta.scrollHeight, 200)}px`;
  }, []);

  useLayoutEffect(resizeTextarea, [value, fontSize, resizeTextarea]);

  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    let previousWidth = -1;
    const observer = new ResizeObserver(([entry]) => {
      // Height updates also notify the observer; only remeasure on width changes.
      if (entry.contentRect.width === previousWidth) return;
      previousWidth = entry.contentRect.width;
      resizeTextarea();
    });
    observer.observe(ta);
    return () => observer.disconnect();
  }, [resizeTextarea]);

  useEffect(() => {
    return () => {
      attachedImagesRef.current.forEach(revokeImagePreview);
    };
  }, []);

  const runBuiltinCommand = useCallback(
    async (msg: string): Promise<boolean> => {
      if (
        attachedImages.length ||
        attachedFiles.length ||
        !msg.startsWith("/") ||
        !onBuiltinCommand
      )
        return false;
      if (builtinCommandPendingRef.current) return true;
      builtinCommandPendingRef.current = true;
      setBuiltinCommandPending(true);
      try {
        const result = await onBuiltinCommand(msg);
        if (!result.handled) return false;
        if (
          !result.error &&
          canClearBuiltinCommandInput(valueRef.current, attachedImagesRef.current.length, msg)
        )
          clearInput();
        return true;
      } finally {
        builtinCommandPendingRef.current = false;
        setBuiltinCommandPending(false);
      }
    },
    [attachedImages.length, attachedFiles.length, clearInput, onBuiltinCommand],
  );

  const handleSend = useCallback(async () => {
    const msg = value.trim();
    if ((!msg && !attachedImages.length && !attachedFiles.length) || fileUpload.uploading) return;
    if (attachedFiles.length && !hasFileAccessTool(tools)) {
      fileUpload.setError(t("chat.fileToolsRequired"));
      return;
    }
    onAudioUnlock?.();
    const builtinAllowed = !isStreaming || canRunBuiltinSlashCommandWhileStreaming(msg);
    if (builtinAllowed && (await runBuiltinCommand(msg))) return;
    if (isStreaming) return;
    const message = buildAttachmentMessage(msg, attachedFiles);
    clearInput();
    onSend(message, attachedImages.length ? attachedImages : undefined);
  }, [
    value,
    attachedImages,
    attachedFiles,
    fileUpload,
    tools,
    t,
    isStreaming,
    runBuiltinCommand,
    onSend,
    clearInput,
    onAudioUnlock,
  ]);

  const slashQuery =
    !compact && value.startsWith("/") && !/\s/.test(value.slice(1))
      ? value.slice(1).toLowerCase()
      : null;

  const filteredSlashCommands = (() => {
    if (slashQuery === null) return [];
    const builtinCommands = BUILTIN_SLASH_COMMANDS.filter(
      (command) =>
        isBuiltinSlashCommandVisible(command.name) &&
        isBuiltinSlashCommandAvailable(command.name, isStreaming, hasActiveSession),
    );
    const commands = [...builtinCommands, ...(slashCommands ?? [])];
    return [...commands]
      .filter((command) => {
        const name = command.name.toLowerCase();
        const description = getSlashDescription(command, t).toLowerCase();
        return name.includes(slashQuery) || description.includes(slashQuery);
      })
      .sort((a, b) => {
        const rankDelta = slashMatchRank(a, slashQuery, t) - slashMatchRank(b, slashQuery, t);
        if (rankDelta !== 0) return rankDelta;
        return (
          SLASH_SOURCE_ORDER[a.source] - SLASH_SOURCE_ORDER[b.source] ||
          TEXT_COLLATOR.compare(a.name, b.name)
        );
      });
  })();

  const { commands: displayedSlashCommands, groups: groupedSlashCommands } =
    buildSlashCommandLayout(filteredSlashCommands, skillDormancy);

  const slashCommandCountLabel =
    filteredSlashCommands.length === 1
      ? t(slashQuery ? "chat.match" : "chat.command")
      : t(slashQuery ? "chat.matches" : "chat.commands", { count: filteredSlashCommands.length });
  const hasInputText = Boolean(value.trim());
  const canSubmit =
    !fileUpload.uploading &&
    (hasInputText || attachedImages.length > 0 || attachedFiles.length > 0);
  const canQueueStreamingMessage =
    !fileUpload.uploading &&
    (hasInputText || attachedImages.length > 0 || attachedFiles.length > 0);
  // Warn when images are attached but the selected model is known not to accept
  // image input (#584), including a resolved default. Unknown models stay silent.
  const showImageUnsupportedWarning =
    attachedImages.length > 0 &&
    !modelSupportsImageInput(model, modelList) &&
    !imageWarningDismissed;
  useEffect(() => {
    if (attachedImages.length === 0) setImageWarningDismissed(false);
  }, [attachedImages.length]);

  // ── @ file autocomplete ──────────────────────────────────────────────────
  // Recomputed from the text before the caret on every change/caret move.
  // Disabled entirely when there is no cwd (new session without a directory).
  const updateAtQuery = useCallback(
    (text: string, cursor: number | null) => {
      if (!cwd) {
        setAtQuery(null);
        return;
      }
      const pos = cursor ?? text.length;
      setAtQuery(extractAtQuery(text.slice(0, pos)));
    },
    [cwd],
  );

  const atQueryText = atQuery?.query ?? null;
  const atLocalMatches: FileIndexEntry[] = React.useMemo(
    () =>
      atQueryText !== null && fileIndex && fileIndex.cwd === cwd
        ? filterFileEntries(fileIndex.entries, atQueryText)
        : [],
    [atQueryText, fileIndex, cwd],
  );

  // When the client index is truncated (repo larger than the index cap),
  // local filtering cannot see deep files, so queries are also ranked
  // server-side against the full listing. Local matches render immediately
  // and are replaced when the (debounced) server result for the current
  // query arrives; stale responses are ignored via the query/cwd tag.
  const needsServerSearch = Boolean(atQueryText && fileIndex?.truncated && fileIndex.cwd === cwd);
  useEffect(() => {
    if (!needsServerSearch || !cwd || !atQueryText) return;
    const fetchCwd = cwd;
    const query = atQueryText;
    const timer = setTimeout(() => {
      fetch(
        `/api/file-index?cwd=${encodeURIComponent(fetchCwd)}&q=${encodeURIComponent(query)}${sessionId ? `&sessionId=${encodeURIComponent(sessionId)}` : ""}`,
      )
        .then((res) => {
          if (!res.ok) throw new Error(`file search failed: ${res.status}`);
          return res.json() as Promise<{ matches?: FileIndexEntry[] }>;
        })
        .then((data) => setAtServerResult({ cwd: fetchCwd, query, matches: data.matches ?? [] }))
        .catch(() => {
          // Keep showing local matches; the next keystroke retries.
        });
    }, 150);
    return () => clearTimeout(timer);
  }, [needsServerSearch, atQueryText, cwd, sessionId]);

  const serverResultInUse =
    needsServerSearch &&
    atServerResult !== null &&
    atServerResult.cwd === cwd &&
    atServerResult.query === atQueryText;
  const atMatches: FileIndexEntry[] = serverResultInUse ? atServerResult.matches : atLocalMatches;

  // Open/reset the menu whenever the @token appears or changes (mirrors the
  // slash menu: Escape closes it, the next keystroke re-opens it).
  const atTokenKey =
    atQuery === null ? null : `${atQuery.start}:${atQuery.quoted ? 1 : 0}:${atQuery.query}`;
  useEffect(() => {
    if (atTokenKey === null) {
      setAtMenuOpen(false);
      setAtActiveIndex(0);
      return;
    }
    setAtMenuOpen(true);
    setAtActiveIndex(0);
  }, [atTokenKey]);

  // Fetch the file index when the menu opens. The server caches per cwd for
  // ~10s, so re-opening refreshes cheaply; while typing nothing refetches.
  const atTokenActive = atQuery !== null;
  useEffect(() => {
    if (!atTokenActive || !cwd) return;
    const meta = fileIndexMetaRef.current;
    if (meta && meta.cwd === cwd && Date.now() - meta.fetchedAt < 10_000) return;
    if (fileIndexFetchingRef.current === cwd) return;
    fileIndexFetchingRef.current = cwd;
    const fetchCwd = cwd;
    setFileIndexLoading(true);
    fetch(
      `/api/file-index?cwd=${encodeURIComponent(fetchCwd)}${sessionId ? `&sessionId=${encodeURIComponent(sessionId)}` : ""}`,
    )
      .then((res) => {
        if (!res.ok) throw new Error(`file index failed: ${res.status}`);
        return res.json() as Promise<{ files?: string[]; truncated?: boolean }>;
      })
      .then((data) => {
        setFileIndex({
          cwd: fetchCwd,
          entries: buildEntriesFromFiles(data.files ?? []),
          truncated: !!data.truncated,
        });
        fileIndexMetaRef.current = { cwd: fetchCwd, fetchedAt: Date.now() };
      })
      .catch(() => {
        // Leave any previous index in place; next open retries.
        fileIndexMetaRef.current = null;
      })
      .finally(() => {
        fileIndexFetchingRef.current = null;
        setFileIndexLoading(false);
      });
  }, [atTokenActive, cwd, sessionId]);

  const applyAtCompletion = useCallback(
    (entry: FileIndexEntry) => {
      if (!atQuery) return;
      const ta = textareaRef.current;
      const cursor = ta?.selectionStart ?? value.length;
      const before = value.slice(0, atQuery.start);
      let after = value.slice(cursor);
      // Completing inside a quoted token (@"my dir/… with the caret before the
      // closing quote): the replacement carries its own closing quote, so drop
      // the old one right after the caret (mirrors the TUI's applyCompletion).
      if (atQuery.quoted && after.startsWith('"')) {
        after = after.slice(1);
      }
      const insert = buildAtInsertText(entry.path, entry.isDir, atQuery.quoted);
      const newValue = before + insert.text + after;
      const newPos = before.length + insert.cursorOffset;
      setValue(newValue);
      // setValue alone does not fire onChange — re-derive the token here. Files
      // end with a space (token closes, menu hides); directories end with "/"
      // before the caret (token stays open for drill-down into the directory).
      setAtQuery(extractAtQuery(newValue.slice(0, newPos)));
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(newPos, newPos);
        el.style.height = "auto";
        el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
      });
    },
    [atQuery, value],
  );

  useEffect(() => {
    if (atActiveIndex >= atMatches.length) {
      setAtActiveIndex(Math.max(0, atMatches.length - 1));
    }
  }, [atMatches.length, atActiveIndex]);

  useEffect(() => {
    atItemRefs.current.length = atMatches.length;
  }, [atMatches.length]);

  useEffect(() => {
    if (!atMenuOpen) return;
    atItemRefs.current[atActiveIndex]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [atActiveIndex, atMenuOpen]);

  useEffect(() => {
    if (historyActiveIndex >= inputHistory.length) {
      setHistoryActiveIndex(Math.max(0, inputHistory.length - 1));
    }
  }, [inputHistory.length, historyActiveIndex]);

  useEffect(() => {
    historyItemRefs.current.length = inputHistory.length;
  }, [inputHistory.length]);

  useEffect(() => {
    if (!historyMenuOpen) return;
    historyItemRefs.current[historyActiveIndex]?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
    });
  }, [historyActiveIndex, historyMenuOpen]);

  const applyHistoryInput = useCallback((text: string) => {
    setValue(text);
    setHistoryMenuOpen(false);
    setHistoryActiveIndex(0);
    setAtQuery(null);
    requestAnimationFrame(() => {
      const ta = textareaRef.current;
      if (!ta) return;
      ta.focus();
      ta.setSelectionRange(text.length, text.length);
      ta.style.height = "auto";
      ta.style.height = `${Math.min(ta.scrollHeight, 200)}px`;
    });
  }, []);

  const applySlashCommand = useCallback((command: SlashCommandPaletteItem) => {
    const nextValue = `/${command.name} `;
    setValue(nextValue);
    setSlashMenuOpen(false);
    setSlashActiveIndex(0);
    requestAnimationFrame(() => {
      const ta = textareaRef.current;
      if (!ta) return;
      ta.focus();
      ta.setSelectionRange(nextValue.length, nextValue.length);
      ta.style.height = "auto";
      ta.style.height = `${Math.min(ta.scrollHeight, 200)}px`;
    });
  }, []);

  const sendQueued = useCallback(
    (mode: "steer" | "followup") => {
      const text = value.trim();
      if ((!text && !attachedImages.length && !attachedFiles.length) || fileUpload.uploading)
        return;
      if (attachedFiles.length && !hasFileAccessTool(tools)) {
        fileUpload.setError(t("chat.fileToolsRequired"));
        return;
      }
      const msg = buildAttachmentMessage(text, attachedFiles);
      onAudioUnlock?.();
      if (
        !attachedImages.length &&
        !attachedFiles.length &&
        onBuiltinCommand &&
        canRunBuiltinSlashCommandWhileStreaming(msg)
      ) {
        void runBuiltinCommand(msg);
        return;
      }
      const streamingBehavior = mode === "steer" ? "steer" : "followUp";
      if (msg.startsWith("/") && onPromptWithStreamingBehavior) {
        clearInput();
        onPromptWithStreamingBehavior(
          msg,
          streamingBehavior,
          attachedImages.length ? attachedImages : undefined,
        );
        return;
      }
      clearInput();
      if (mode === "steer" && onSteer) {
        onSteer(msg, attachedImages.length ? attachedImages : undefined);
      } else if (mode === "followup" && onFollowUp) {
        onFollowUp(msg, attachedImages.length ? attachedImages : undefined);
      }
    },
    [
      value,
      attachedImages,
      attachedFiles,
      fileUpload,
      tools,
      t,
      onBuiltinCommand,
      onPromptWithStreamingBehavior,
      onSteer,
      onFollowUp,
      clearInput,
      onAudioUnlock,
      runBuiltinCommand,
    ],
  );

  const getNextSlashIndex = useCallback(
    (direction: "up" | "down" | "left" | "right") => {
      const lastIndex = displayedSlashCommands.length - 1;
      if (lastIndex < 0) return 0;

      if (direction === "left") return Math.max(0, slashActiveIndex - 1);
      if (direction === "right") return Math.min(lastIndex, slashActiveIndex + 1);

      const currentNode = slashItemRefs.current[slashActiveIndex];
      if (!currentNode) {
        return direction === "down"
          ? Math.min(lastIndex, slashActiveIndex + 1)
          : Math.max(0, slashActiveIndex - 1);
      }

      const currentRect = currentNode.getBoundingClientRect();
      const currentX = currentRect.left + currentRect.width / 2;
      const currentY = currentRect.top + currentRect.height / 2;
      let bestIndex = -1;
      let bestScore = Number.POSITIVE_INFINITY;

      for (let index = 0; index <= lastIndex; index += 1) {
        if (index === slashActiveIndex) continue;
        const node = slashItemRefs.current[index];
        if (!node) continue;
        const rect = node.getBoundingClientRect();
        const candidateY = rect.top + rect.height / 2;
        const verticalDelta = candidateY - currentY;
        if (direction === "down" ? verticalDelta <= 4 : verticalDelta >= -4) continue;

        const candidateX = rect.left + rect.width / 2;
        const score = Math.abs(verticalDelta) * 1000 + Math.abs(candidateX - currentX);
        if (score < bestScore) {
          bestIndex = index;
          bestScore = score;
        }
      }

      if (bestIndex >= 0) return bestIndex;
      return direction === "down"
        ? Math.min(lastIndex, slashActiveIndex + 1)
        : Math.max(0, slashActiveIndex - 1);
    },
    [displayedSlashCommands.length, slashActiveIndex],
  );

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>) => {
      const nativeEvent = e.nativeEvent;
      const sendShortcut =
        e.key === "Enter" && !e.shiftKey && (!isMobile || e.ctrlKey || e.metaKey);
      const recentlyComposed =
        Date.now() - lastCompositionEndAtRef.current < COMPOSITION_END_ENTER_GRACE_MS;
      const isComposing =
        isComposingRef.current || nativeEvent.isComposing || nativeEvent.keyCode === 229;

      if (sendShortcut && (isComposing || recentlyComposed)) {
        if (recentlyComposed) e.preventDefault();
        return;
      }

      if (historyMenuOpen && !isComposing) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setHistoryActiveIndex((i) => Math.min(Math.max(0, inputHistory.length - 1), i + 1));
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          setHistoryActiveIndex((i) => Math.max(0, i - 1));
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          setHistoryMenuOpen(false);
          return;
        }
        if ((e.key === "Tab" || sendShortcut) && inputHistory[historyActiveIndex]) {
          e.preventDefault();
          applyHistoryInput(inputHistory[historyActiveIndex]);
          return;
        }
      }

      if (slashMenuOpen && slashQuery !== null) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setSlashActiveIndex(getNextSlashIndex("down"));
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          setSlashActiveIndex(getNextSlashIndex("up"));
          return;
        }
        if (e.key === "ArrowRight") {
          e.preventDefault();
          setSlashActiveIndex(getNextSlashIndex("right"));
          return;
        }
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          setSlashActiveIndex(getNextSlashIndex("left"));
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          setSlashMenuOpen(false);
          return;
        }
        const selectedCommand = displayedSlashCommands[slashActiveIndex];
        if (e.key === "Tab" && selectedCommand) {
          e.preventDefault();
          applySlashCommand(selectedCommand);
          return;
        }
        if (sendShortcut && selectedCommand) {
          e.preventDefault();
          const canSubmitNow =
            !isStreaming ||
            (selectedCommand.source === "builtin" &&
              selectedCommand.availableWhileStreaming === true);
          if (canSubmitNow && isExactSlashCommand(value, selectedCommand)) {
            setSlashMenuOpen(false);
            void handleSend();
          } else {
            applySlashCommand(selectedCommand);
          }
          return;
        }
      }

      // @ file menu — skip while composing so IME candidate navigation
      // (arrows/Enter/Tab) is never intercepted.
      if (atMenuOpen && atQuery !== null && !isComposing) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setAtActiveIndex((i) => cycleListIndex(i, atMatches.length, 1));
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          setAtActiveIndex((i) => cycleListIndex(i, atMatches.length, -1));
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          setAtMenuOpen(false);
          return;
        }
        if ((e.key === "Tab" || sendShortcut) && atMatches[atActiveIndex]) {
          e.preventDefault();
          applyAtCompletion(atMatches[atActiveIndex]);
          return;
        }
      }

      if (
        e.key === "ArrowUp" &&
        !isComposing &&
        !isStreaming &&
        inputHistory.length > 0 &&
        value.trim().length === 0
      ) {
        e.preventDefault();
        setSlashMenuOpen(false);
        setAtMenuOpen(false);
        setHistoryActiveIndex(inputHistory.length - 1);
        setHistoryMenuOpen(true);
        return;
      }

      // Esc stops the agent when no slash/@/history menu or IME composition is active.
      if (e.key === "Escape" && !isComposing && isStreaming && onAbort) {
        e.preventDefault();
        onAbort();
        return;
      }

      if (sendShortcut) {
        e.preventDefault();
        if (isStreaming && (onSteer || onFollowUp)) {
          sendQueued((e.altKey && onFollowUp) || !onSteer ? "followup" : "steer");
        } else {
          handleSend();
        }
      }
    },
    [
      isMobile,
      isStreaming,
      onSteer,
      onFollowUp,
      onAbort,
      slashMenuOpen,
      slashQuery,
      displayedSlashCommands,
      slashActiveIndex,
      applySlashCommand,
      sendQueued,
      handleSend,
      getNextSlashIndex,
      atMenuOpen,
      atQuery,
      atMatches,
      atActiveIndex,
      applyAtCompletion,
      historyMenuOpen,
      inputHistory,
      historyActiveIndex,
      applyHistoryInput,
      value,
    ],
  );

  const handleInput = useCallback(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${Math.min(ta.scrollHeight, 200)}px`;
  }, []);

  const handlePaste = useCallback(
    (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
      const items = Array.from(e.clipboardData?.items ?? []);
      const fileItems = items.filter((item) => item.kind === "file");
      if (!compact && fileItems.length) {
        e.preventDefault();
        const files = fileItems
          .map((item) => item.getAsFile())
          .filter((f): f is File => f !== null);
        processFiles(files);
        return;
      }

      const html = e.clipboardData.getData("text/html");
      const text = e.clipboardData.getData("text/plain");
      if (!html || !text) return;
      const document = new DOMParser().parseFromString(html, "text/html");
      const links = Array.from(document.querySelectorAll("a[href]"), (link) => {
        const label = link.textContent ?? "";
        const range = document.createRange();
        range.setStart(document.body, 0);
        range.setEndBefore(link);
        return {
          label,
          href: link.getAttribute("href")?.trim() ?? "",
          occurrence: label ? range.toString().split(label).length - 1 : 0,
        };
      });
      const markdown = replaceLinksWithMarkdown(text, links);
      if (markdown === null) return;

      const ta = e.currentTarget;
      const start = ta.selectionStart;
      const nextValue = ta.value.slice(0, start) + markdown + ta.value.slice(ta.selectionEnd);
      e.preventDefault();
      valueRef.current = nextValue;
      setValue(nextValue);
      setHistoryMenuOpen(false);
      updateAtQuery(nextValue, start + markdown.length);
      requestAnimationFrame(() => {
        ta.focus();
        ta.setSelectionRange(start + markdown.length, start + markdown.length);
      });
    },
    [compact, processFiles, updateAtQuery],
  );

  useEffect(() => {
    if (slashQuery === null) {
      setSlashMenuOpen(false);
      setSlashActiveIndex(0);
      slashCommandsRequestedRef.current = false;
      return;
    }
    setSlashMenuOpen(true);
    setSlashActiveIndex(0);
    if (!slashCommandsRequestedRef.current && onLoadSlashCommands) {
      slashCommandsRequestedRef.current = true;
      Promise.resolve(onLoadSlashCommands()).catch(() => {
        slashCommandsRequestedRef.current = false;
      });
    }
  }, [slashQuery, onLoadSlashCommands]);

  // Lazy-load skill dormancy (disable-model-invocation) each time the slash
  // palette opens, so toggles made in the skills panel are reflected on the
  // next open. Failures degrade silently to the unannotated palette.
  useEffect(() => {
    if (!slashMenuOpen || !cwd) return;
    const requestCwd = cwd;
    let cancelled = false;
    setSkillDormancyState({ cwd: requestCwd, values: {} });
    fetch(`/api/skills?cwd=${encodeURIComponent(requestCwd)}`)
      .then((res) => {
        if (!res.ok) throw new Error(`skills fetch failed: ${res.status}`);
        return res.json() as Promise<Partial<SkillsResponse>>;
      })
      .then((data) => {
        if (cancelled) return;
        const dormancy: Record<string, boolean> = {};
        for (const skill of data.skills ?? []) dormancy[skill.name] = skill.disableModelInvocation;
        setSkillDormancyState({ cwd: requestCwd, values: dormancy });
      })
      .catch(() => {
        if (!cancelled) setSkillDormancyState({ cwd: requestCwd, values: {} });
      });
    return () => {
      cancelled = true;
    };
  }, [slashMenuOpen, cwd]);

  useEffect(() => {
    if (slashActiveIndex >= displayedSlashCommands.length) {
      setSlashActiveIndex(Math.max(0, displayedSlashCommands.length - 1));
    }
  }, [displayedSlashCommands.length, slashActiveIndex]);

  useEffect(() => {
    slashItemRefs.current.length = displayedSlashCommands.length;
  }, [displayedSlashCommands.length]);

  useEffect(() => {
    if (!slashMenuOpen) return;
    slashItemRefs.current[slashActiveIndex]?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
    });
  }, [slashActiveIndex, slashMenuOpen]);

  useLayoutEffect(() => {
    if (!slashMenuOpen || slashQuery === null) {
      setSlashMenuMaxHeight(null);
      return;
    }
    const menu = slashMenuRef.current;
    if (!menu) return;
    return subscribeUpwardMenuMaxHeight(menu, (nextHeight) => {
      setSlashMenuMaxHeight((current) => (current === nextHeight ? current : nextHeight));
    });
  }, [slashMenuOpen, slashQuery]);

  useLayoutEffect(() => {
    if (!atMenuOpen || atQuery === null) {
      setAtMenuMaxHeight(null);
      return;
    }
    const menu = atMenuRef.current;
    if (!menu) return;
    return subscribeUpwardMenuMaxHeight(menu, (nextHeight) => {
      setAtMenuMaxHeight((current) => (current === nextHeight ? current : nextHeight));
    });
  }, [atMenuOpen, atQuery]);

  // Build model options: prefer modelList (has provider info), fallback to modelNames
  const modelOptions: ModelSelectorOption[] = (() => {
    if (modelList && modelList.length > 0) {
      return modelList.map((m) => ({ provider: m.provider, modelId: m.id, name: m.name }));
    }
    return Object.entries(modelNames ?? {}).map(([modelId, name]) => ({
      provider: model?.provider ?? "unknown",
      modelId,
      name,
    }));
  })();

  const compactSavedTokens = compactResult
    ? Math.max(0, compactResult.tokensBefore - compactResult.estimatedTokensAfter)
    : 0;
  const compactResultText = compactResult
    ? `${compactResult.reason && compactResult.reason !== "manual" ? `${compactResult.reason[0].toUpperCase()}${compactResult.reason.slice(1)} ` : t("chat.compacted")} ${formatTokenCount(compactResult.tokensBefore)} -> ${formatTokenCount(compactResult.estimatedTokensAfter)} tokens (${t("chat.tokensSaved", { saved: formatTokenCount(compactSavedTokens) })})`
    : null;
  const thinkingDisplayLabel = (() => {
    const lvl = thinkingLevel ?? "auto";
    if (lvl === "auto" || !thinkingLevelMap) return lvl;
    return thinkingLevelMap[lvl] ?? lvl;
  })();
  const activeToolCount = tools ? tools.filter((tool) => tool.active).length : null;
  const totalToolCount = tools ? tools.length : null;
  const toolsSummaryLabel =
    activeToolCount !== null ? `${activeToolCount}/${totalToolCount}` : t("chat.tools");
  const groupedComposerTools = (() => {
    if (!tools) return [];
    const byGroup = new Map<
      string,
      { id: string; label: string; isBuiltIn: boolean; items: ToolEntry[] }
    >();
    for (const tool of tools) {
      const fallback = getToolSourceGroup(tool.name, tool.sourceInfo);
      const id = tool.sourceGroupId ?? fallback.id;
      const label = tool.sourceGroup ?? fallback.label;
      const isBuiltIn = tool.isBuiltIn ?? fallback.isBuiltIn;
      const existing = byGroup.get(id);
      if (existing) existing.items.push(tool);
      else byGroup.set(id, { id, label, isBuiltIn, items: [tool] });
    }
    return [...byGroup.values()].sort((a, b) => {
      if (a.isBuiltIn !== b.isBuiltIn) return a.isBuiltIn ? -1 : 1;
      return a.label.localeCompare(b.label);
    });
  })();
  const sandboxDisplayLabel = sandbox ? t(`sandbox.shortMode.${sandbox.effective.mode}`) : "";

  // Close dropdowns on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (toolDropdownRef.current && !toolDropdownRef.current.contains(e.target as Node)) {
        setToolDropdownOpen(false);
      }
      if (thinkingDropdownRef.current && !thinkingDropdownRef.current.contains(e.target as Node)) {
        setThinkingDropdownOpen(false);
      }
      if (sandboxDropdownRef.current && !sandboxDropdownRef.current.contains(e.target as Node)) {
        setSandboxDropdownOpen(false);
      }
      if (controlsMenuRef.current && !controlsMenuRef.current.contains(e.target as Node)) {
        setControlsMenuOpen(false);
      }
      if (
        historyMenuRef.current &&
        !historyMenuRef.current.contains(e.target as Node) &&
        !textareaRef.current?.contains(e.target as Node)
      ) {
        setHistoryMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  useEffect(() => {
    if (!isMobile || isCompacting) setControlsMenuOpen(false);
  }, [isCompacting, isMobile]);

  return (
    <fieldset
      ref={composerRef}
      disabled={builtinCommandPending}
      aria-busy={builtinCommandPending}
      style={{
        flexShrink: 0,
        minWidth: 0,
        margin: 0,
        border: 0,
        background: "transparent",
        padding: compact ? 0 : "0 16px 8px",
        paddingRight: compact ? 0 : compactComposerLayout ? 16 : 52, // wide desktop aligns with ChatMinimap; narrow split panes reclaim that space
        opacity: builtinCommandPending ? 0.5 : 1,
        transition: "opacity 0.15s",
      }}
    >
      {/* Hidden file input */}
      {!compact && (
        <input
          ref={fileInputRef}
          type="file"
          multiple
          style={{ display: "none" }}
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            processFiles(files);
            e.target.value = "";
          }}
        />
      )}
      <div style={{ maxWidth: "var(--chat-content-max-width, 820px)", margin: "0 auto" }}>
        <ModelErrorBanner error={modelError} />
        <ModelScopeWarningBanner warnings={modelScopeWarnings} />
        {sandboxError && (
          <ModelNoticeBanner tone="error" title={t("sandbox.error")} body={sandboxError} />
        )}
        {showImageUnsupportedWarning &&
          (() => {
            const entry = modelList?.find(
              (m) => m.provider === model?.provider && m.id === model?.modelId,
            );
            return (
              <ModelNoticeBanner
                tone="warning"
                title={t("chat.imageNotSupportedTitle")}
                body={t("chat.imageNotSupportedBody", {
                  model: entry?.name || model?.modelId || "",
                })}
                onClose={() => setImageWarningDismissed(true)}
              />
            );
          })()}
        {/* Queued steering / follow-up messages (delivered by pi on upcoming turns) */}
        <QueuedMessagesPanel queuedMessages={queuedMessages} onRecallQueue={onRecallQueue} />
        <ComposerStatusBanners
          retryInfo={retryInfo}
          compactResultText={compactResultText}
          compactError={compactError}
        />
        {fileUpload.error && (
          <ModelNoticeBanner
            tone="error"
            title={t("chat.fileUploadError")}
            body={fileUpload.error}
            onClose={() => fileUpload.setError(null)}
          />
        )}
        {(fileUpload.uploading || fileUpload.error) && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              fontSize: 12,
              color: "var(--text-muted)",
              marginBottom: 8,
            }}
          >
            {fileUpload.uploading ? (
              <>
                <span role="status">
                  {t("chat.fileUploading", { progress: fileUpload.progress })}
                </span>
                <progress max={100} value={fileUpload.progress} style={{ width: 100 }} />
                <button type="button" onClick={fileUpload.cancel}>
                  {t("files.cancel")}
                </button>
              </>
            ) : fileUpload.canRetry ? (
              <button type="button" onClick={() => void fileUpload.retry()}>
                {t("chat.fileRetry")}
              </button>
            ) : null}
          </div>
        )}
        <ChatAttachmentCards files={attachedFiles} onRemove={removeFile} sessionId={sessionId} />
        <ImagePreviewStrip images={attachedImages} onRemove={removeImage} />

        {/* Main input */}
        <div style={{ position: "relative", minWidth: 0 }}>
          {historyMenuOpen && inputHistory.length > 0 && (
            <div
              ref={historyMenuRef}
              style={{
                position: "absolute",
                left: 0,
                right: 0,
                bottom: "calc(100% + 8px)",
                zIndex: 120,
                background: "var(--bg)",
                border: "1px solid var(--border)",
                borderRadius: 8,
                boxShadow: "0 -6px 20px rgba(0,0,0,0.12)",
                overflow: "hidden",
                maxHeight: "min(44vh, 360px)",
              }}
            >
              <div
                title={t("chat.inputHistory")}
                style={{
                  height: 30,
                  padding: "0 10px",
                  borderBottom: "1px solid var(--border)",
                  display: "flex",
                  alignItems: "center",
                  color: "var(--text-dim)",
                }}
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M3 12a9 9 0 1 0 3-6.7" />
                  <path d="M3 4v5h5" />
                  <path d="M12 7v5l3 2" />
                </svg>
              </div>
              <div
                style={{
                  maxHeight: "calc(min(44vh, 360px) - 31px)",
                  overflowY: "auto",
                  padding: 4,
                }}
              >
                {inputHistory.map((item, index) => {
                  const active = index === historyActiveIndex;
                  return (
                    <button
                      key={`${index}:${item}`}
                      ref={(node) => {
                        historyItemRefs.current[index] = node;
                      }}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        applyHistoryInput(item);
                      }}
                      onMouseEnter={() => setHistoryActiveIndex(index)}
                      style={{
                        width: "100%",
                        display: "flex",
                        alignItems: "flex-start",
                        gap: 8,
                        padding: "7px 8px",
                        border: "none",
                        borderRadius: 6,
                        background: active ? "var(--bg-selected)" : "none",
                        color: "var(--text)",
                        cursor: "pointer",
                        textAlign: "left",
                        fontSize: 12.5,
                        lineHeight: 1.45,
                      }}
                    >
                      <span
                        style={{
                          flexShrink: 0,
                          fontFamily: "var(--font-mono)",
                          fontSize: 11,
                          color: "var(--text-dim)",
                          paddingTop: 1,
                        }}
                      >
                        {index + 1}
                      </span>
                      <span
                        style={{
                          minWidth: 0,
                          display: "-webkit-box",
                          WebkitBoxOrient: "vertical",
                          WebkitLineClamp: 2,
                          overflow: "hidden",
                          overflowWrap: "anywhere",
                        }}
                      >
                        {item}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {slashMenuOpen && slashQuery !== null && (
            <div
              ref={slashMenuRef}
              style={{
                position: "absolute",
                left: 0,
                right: 0,
                bottom: "calc(100% + 8px)",
                zIndex: 120,
                background: "var(--bg)",
                border: "1px solid var(--border)",
                borderRadius: 8,
                boxShadow: "0 -6px 20px rgba(0,0,0,0.12)",
                overflow: "hidden",
                boxSizing: "border-box",
                display: "flex",
                flexDirection: "column",
                maxHeight:
                  slashMenuMaxHeight === null
                    ? "min(72.8vh, 598px)"
                    : `min(72.8vh, 598px, ${slashMenuMaxHeight}px)`,
              }}
            >
              <div
                style={{
                  padding: "8px 10px",
                  borderBottom: "1px solid var(--border)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  fontSize: 11,
                  color: "var(--text-dim)",
                  flexShrink: 0,
                }}
              >
                <span>
                  {slashCommandsLoading
                    ? t("chat.loadingCommands")
                    : t("chat.slashCommands", { label: slashCommandCountLabel })}
                </span>
                <span style={{ fontFamily: "var(--font-mono)" }}>{t("chat.tabEnter")}</span>
              </div>
              <div style={{ flex: "1 1 auto", minHeight: 0, overflowY: "auto", padding: 10 }}>
                {!slashCommandsLoading && filteredSlashCommands.length === 0 ? (
                  <div style={{ padding: "2px 2px 4px", fontSize: 12, color: "var(--text-dim)" }}>
                    {t("chat.noCommands")}
                  </div>
                ) : (
                  groupedSlashCommands.map((group) => (
                    <section key={group.source} style={{ marginBottom: 12 }}>
                      <div
                        style={{
                          position: "sticky",
                          top: -10,
                          zIndex: 1,
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 8,
                          padding: "4px 0 6px",
                          background: "var(--bg)",
                          color: "var(--text-dim)",
                          fontSize: 10,
                          fontWeight: 600,
                          textTransform: "uppercase",
                        }}
                      >
                        <span>{t(SLASH_SOURCE_GROUP_LABEL_KEYS[group.source])}</span>
                        <span style={{ fontFamily: "var(--font-mono)", fontWeight: 500 }}>
                          {group.items.length}
                        </span>
                      </div>
                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                          gap: 8,
                        }}
                      >
                        {group.items.map(({ command, index }) => {
                          const active = index === slashActiveIndex;
                          const dormant = isDormantSkillCommand(command, skillDormancy);
                          return (
                            <button
                              key={`${command.source}:${command.name}`}
                              ref={(node) => {
                                slashItemRefs.current[index] = node;
                              }}
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                applySlashCommand(command);
                              }}
                              onMouseEnter={() => setSlashActiveIndex(index)}
                              style={{
                                width: "100%",
                                minWidth: 0,
                                minHeight: 58,
                                display: "flex",
                                flexDirection: "column",
                                gap: 4,
                                justifyContent: "center",
                                padding: "9px 10px",
                                border: `1px solid ${active ? "var(--accent)" : "var(--border)"}`,
                                borderRadius: 7,
                                background: active ? "var(--bg-selected)" : "var(--bg-panel)",
                                color: "var(--text)",
                                cursor: "pointer",
                                textAlign: "left",
                                boxShadow: active
                                  ? "0 0 0 1px color-mix(in srgb, var(--accent) 28%, transparent)"
                                  : "none",
                              }}
                            >
                              <span
                                style={{
                                  fontSize: 13,
                                  fontFamily: "var(--font-mono)",
                                  overflowWrap: "anywhere",
                                  wordBreak: "break-word",
                                  color: dormant ? "var(--text-dim)" : undefined,
                                }}
                              >
                                /{command.name}
                                {dormant && (
                                  <span
                                    style={{
                                      marginLeft: 6,
                                      padding: "0 4px",
                                      border: "1px solid var(--border)",
                                      borderRadius: 3,
                                      fontSize: 9,
                                      color: "var(--text-dim)",
                                      whiteSpace: "nowrap",
                                    }}
                                  >
                                    {t("chat.dormant")}
                                  </span>
                                )}
                              </span>
                              {command.description && (
                                <span
                                  style={{
                                    display: "-webkit-box",
                                    WebkitBoxOrient: "vertical",
                                    WebkitLineClamp: 2,
                                    overflow: "hidden",
                                    fontSize: 11,
                                    lineHeight: 1.35,
                                    color: "var(--text-dim)",
                                  }}
                                >
                                  {getSlashDescription(command, t)}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  ))
                )}
              </div>
            </div>
          )}
          {atMenuOpen &&
            atQuery !== null &&
            (() => {
              const indexLoading = fileIndexLoading && (!fileIndex || fileIndex.cwd !== cwd);
              const matchCountLabel =
                atMatches.length === 1
                  ? t("chat.match")
                  : t("chat.matches", { count: atMatches.length });
              // With a truncated index, local results are provisional — the
              // debounced server search over the full listing replaces them.
              const truncatedHint =
                fileIndex?.truncated && !serverResultInUse
                  ? atQuery.query
                    ? t("chat.searchingAll")
                    : t("chat.indexTruncated")
                  : "";
              return (
                <div
                  ref={atMenuRef}
                  style={{
                    position: "absolute",
                    left: 0,
                    right: 0,
                    bottom: "calc(100% + 8px)",
                    zIndex: 120,
                    background: "var(--bg)",
                    border: "1px solid var(--border)",
                    borderRadius: 8,
                    boxShadow: "0 -6px 20px rgba(0,0,0,0.12)",
                    overflow: "hidden",
                    boxSizing: "border-box",
                    display: "flex",
                    flexDirection: "column",
                    maxHeight:
                      atMenuMaxHeight === null
                        ? "min(48vh, 400px)"
                        : `min(48vh, 400px, ${atMenuMaxHeight}px)`,
                  }}
                >
                  <div
                    style={{
                      padding: "8px 10px",
                      borderBottom: "1px solid var(--border)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                      fontSize: 11,
                      color: "var(--text-dim)",
                      flexShrink: 0,
                    }}
                  >
                    <span>
                      {indexLoading
                        ? t("chat.loadingFiles")
                        : t("chat.files", { label: matchCountLabel, hint: truncatedHint })}
                    </span>
                    <span style={{ fontFamily: "var(--font-mono)" }}>{t("chat.tabEnter")}</span>
                  </div>
                  <div style={{ flex: "1 1 auto", minHeight: 0, overflowY: "auto", padding: 4 }}>
                    {!indexLoading && atMatches.length === 0 ? (
                      <div style={{ padding: "6px 8px", fontSize: 12, color: "var(--text-dim)" }}>
                        {needsServerSearch && !serverResultInUse
                          ? t("chat.searching")
                          : t("chat.noMatchingFiles")}
                      </div>
                    ) : (
                      atMatches.map((entry, index) => {
                        const active = index === atActiveIndex;
                        const name = entry.path.split("/").pop() ?? entry.path;
                        const dirPrefix = entry.path.slice(0, entry.path.length - name.length);
                        return (
                          <button
                            key={`${entry.isDir ? "d" : "f"}:${entry.path}`}
                            ref={(node) => {
                              atItemRefs.current[index] = node;
                            }}
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              applyAtCompletion(entry);
                            }}
                            onMouseEnter={() => setAtActiveIndex(index)}
                            style={{
                              width: "100%",
                              display: "flex",
                              alignItems: "center",
                              gap: 8,
                              padding: "6px 8px",
                              border: "none",
                              borderRadius: 6,
                              background: active ? "var(--bg-selected)" : "none",
                              color: "var(--text)",
                              cursor: "pointer",
                              textAlign: "left",
                              fontSize: 12.5,
                              fontFamily: "var(--font-mono)",
                            }}
                          >
                            <span style={{ flexShrink: 0, display: "flex", alignItems: "center" }}>
                              {entry.isDir ? <FolderIcon size={14} /> : getFileIcon(name, 14)}
                            </span>
                            <span
                              style={{
                                minWidth: 0,
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                whiteSpace: "nowrap",
                              }}
                            >
                              {dirPrefix && (
                                <span style={{ color: "var(--text-dim)" }}>{dirPrefix}</span>
                              )}
                              {name}
                              {entry.isDir && <span style={{ color: "var(--text-dim)" }}>/</span>}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              );
            })()}
          {projectContext && !compact && (
            <div
              title={projectContext.primaryRoot}
              aria-label={t("projects.currentProject", { name: projectContext.name })}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 7,
                minWidth: 0,
                margin: "0 4px 6px",
                color: "var(--text-muted)",
                fontSize: 12,
              }}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                style={{ flexShrink: 0 }}
              >
                <path d="M3 7.5h7l2 2h9v9.5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7.5Z" />
                <path d="M3 7.5V5a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v2.5" />
              </svg>
              <span
                style={{
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  fontWeight: 600,
                }}
              >
                {projectContext.name}
              </span>
            </div>
          )}
          <div
            className={`chat-composer-shell${compact ? " is-compact" : ""}${bashMode ? " is-bash" : isStreaming && (onSteer || onFollowUp) ? " is-steer" : ""}`}
            style={
              {
                minWidth: 0,
                display: "flex",
                flexDirection: compact ? "column" : "row",
                gap: 8,
                alignItems: compact ? "stretch" : "center",
                padding: compact ? 0 : "10px 10px 10px 14px",
              } as React.CSSProperties
            }
          >
            <textarea
              ref={textareaRef}
              className="chat-input-textarea"
              aria-label={compact ? t("chat.quoteQuestion") : undefined}
              value={value}
              onChange={(e) => {
                valueRef.current = e.target.value;
                setValue(e.target.value);
                setHistoryMenuOpen(false);
                updateAtQuery(e.target.value, e.target.selectionStart);
              }}
              onSelect={(e) => {
                const el = e.currentTarget;
                updateAtQuery(el.value, el.selectionStart);
              }}
              onKeyDown={handleKeyDown}
              onCompositionStart={() => {
                isComposingRef.current = true;
              }}
              onCompositionEnd={(e) => {
                isComposingRef.current = false;
                lastCompositionEndAtRef.current = Date.now();
                const el = e.currentTarget;
                updateAtQuery(el.value, el.selectionStart);
              }}
              onInput={handleInput}
              onPaste={handlePaste}
              placeholder={
                isStreaming && (onSteer || onFollowUp)
                  ? t("chat.steerPlaceholder")
                  : isStreaming
                    ? t("chat.agentPlaceholder")
                    : t("chat.messagePlaceholder")
              }
              rows={1}
              style={{
                flex: compact ? "none" : 1,
                minWidth: 0,
                width: "100%",
                background: "none",
                border: "none",
                outline: "none",
                resize: "none",
                color: "var(--text)",
                fontSize: "var(--chat-content-font-size, 14px)",
                lineHeight: 1.6,
                fontFamily: "inherit",
                minHeight: compact ? 96 : 24,
                maxHeight: 200,
                overflow: "auto",
              }}
            />

            {isStreaming || isCompacting ? (
              <div
                className="chat-composer-running-actions"
                data-compact={veryNarrowComposerLayout || undefined}
              >
                {isStreaming && !isCompacting && onSteer && (
                  <button
                    onClick={() => sendQueued("steer")}
                    aria-label={t("chat.steer")}
                    className="chat-composer-queued-action"
                    disabled={!canQueueStreamingMessage}
                    title={t("chat.steerHint")}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 5,
                      padding: veryNarrowComposerLayout ? "7px 6px" : "7px 12px",
                      background: canQueueStreamingMessage ? "rgba(234,179,8,0.12)" : "none",
                      border: "1px solid rgba(234,179,8,0.35)",
                      borderRadius: 8,
                      color: canQueueStreamingMessage ? "rgba(180,130,0,1)" : "var(--text-dim)",
                      cursor: canQueueStreamingMessage ? "pointer" : "not-allowed",
                      fontSize: 13,
                      fontWeight: 600,
                      letterSpacing: "-0.01em",
                      transition: "background 0.12s",
                    }}
                  >
                    <svg
                      width="12"
                      height="12"
                      viewBox="0 0 10 10"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M5 1 L9 5 L5 9" />
                      <line x1="1" y1="5" x2="9" y2="5" />
                    </svg>
                    <span>{t("chat.steer")}</span>
                  </button>
                )}
                {isStreaming && !isCompacting && onFollowUp && (
                  <button
                    onClick={() => sendQueued("followup")}
                    aria-label={t("chat.followUp")}
                    className="chat-composer-queued-action"
                    disabled={!canQueueStreamingMessage}
                    title={`${t("chat.followUpHint")} (${isMobile ? "Ctrl/Cmd+" : ""}Alt/Option+Enter)`}
                    aria-keyshortcuts={isMobile ? "Control+Alt+Enter Meta+Alt+Enter" : "Alt+Enter"}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 5,
                      padding: veryNarrowComposerLayout ? "7px 6px" : "7px 12px",
                      background: canQueueStreamingMessage ? "rgba(129,140,248,0.12)" : "none",
                      border: "1px solid rgba(129,140,248,0.35)",
                      borderRadius: 8,
                      color: canQueueStreamingMessage ? "rgba(99,102,241,1)" : "var(--text-dim)",
                      cursor: canQueueStreamingMessage ? "pointer" : "not-allowed",
                      fontSize: 13,
                      fontWeight: 600,
                      letterSpacing: "-0.01em",
                      transition: "background 0.12s",
                    }}
                  >
                    <svg
                      width="12"
                      height="12"
                      viewBox="0 0 10 10"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <line x1="5" y1="1" x2="5" y2="6" />
                      <polyline points="2.5 3.5 5 1 7.5 3.5" />
                      <line x1="2" y1="9" x2="8" y2="9" />
                    </svg>
                    <span>{t("chat.followUp")}</span>
                  </button>
                )}
                {!compact && (isCompacting ? onAbortCompaction : isStreaming) && (
                  <button
                    type="button"
                    className="chat-composer-stop"
                    onClick={isCompacting ? onAbortCompaction : onAbort}
                    aria-label={t(isCompacting ? "chat.stopCompaction" : "chat.stopAgent")}
                    title={t(isCompacting ? "chat.stopCompaction" : "chat.stopAgent")}
                  >
                    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                      <rect x="2" y="2" width="8" height="8" rx="1.5" fill="currentColor" />
                    </svg>
                    <span>{t(isCompacting ? "chat.stopCompaction" : "chat.stop")}</span>
                  </button>
                )}
              </div>
            ) : (
              <button
                onClick={handleSend}
                disabled={!canSubmit}
                style={{
                  flexShrink: 0,
                  alignSelf: "flex-end",
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  padding: "7px 14px",
                  background: canSubmit ? "var(--accent)" : "var(--bg-panel)",
                  border: "none",
                  borderRadius: 8,
                  color: canSubmit ? "var(--accent-contrast)" : "var(--text-dim)",
                  cursor: canSubmit ? "pointer" : "not-allowed",
                  fontSize: 13,
                  fontWeight: 600,
                  letterSpacing: "-0.01em",
                  boxShadow: canSubmit
                    ? "0 1px 3px color-mix(in srgb, var(--accent) 25%, transparent)"
                    : "none",
                  transition: "background 0.15s, box-shadow 0.15s",
                }}
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 14 14"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <line x1="2" y1="7" x2="11" y2="7" />
                  <polyline points="7.5 3 12 7 7.5 11" />
                </svg>
                {t("chat.send")}
              </button>
            )}
          </div>
        </div>

        {/* Bash mode status label */}
        {bashMode && (
          <div
            className="text-xs px-2 py-1"
            style={{ color: bashExcluded ? "var(--text-muted)" : "var(--accent)", marginTop: 4 }}
          >
            {t("chat.shell")} · {bashExcluded ? t("chat.outputLocal") : t("chat.outputModel")}
          </div>
        )}

        {/* Bottom bar: left | center (context) | right */}
        {!compact && (
          <div
            style={{
              marginTop: 8,
              display: "flex",
              alignItems: "center",
              gap: 6,
              minWidth: 0,
              maxWidth: "100%",
            }}
          >
            {/* LEFT: attach + model selector (idle) or steer/followup toggle (streaming) */}
            <div
              style={{
                flex: isMobile ? "1 1 auto" : compactComposerLayout ? "1 1 0" : "0 1 auto",
                minWidth: 0,
                maxWidth: "100%",
                display: "flex",
                alignItems: "center",
                gap: 2,
                overflow: "hidden",
              }}
            >
              <button
                onClick={() => fileInputRef.current?.click()}
                disabled={fileUpload.uploading}
                title={t("chat.attachFile")}
                aria-label={t("chat.attachFile")}
                style={{
                  flexShrink: 0,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  width: 32,
                  height: 32,
                  padding: 0,
                  background: "none",
                  border: "none",
                  borderRadius: 9,
                  color:
                    attachedImages.length || attachedFiles.length
                      ? "var(--accent)"
                      : "var(--text-muted)",
                  cursor: fileUpload.uploading ? "wait" : "pointer",
                  opacity: 1,
                  transition: "background 0.12s, color 0.12s",
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = "var(--bg-hover)";
                  e.currentTarget.style.color =
                    attachedImages.length || attachedFiles.length ? "var(--accent)" : "var(--text)";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = "none";
                  e.currentTarget.style.color =
                    attachedImages.length || attachedFiles.length
                      ? "var(--accent)"
                      : "var(--text-muted)";
                }}
              >
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="m21.4 11.6-9.2 9.2a6 6 0 0 1-8.5-8.5l10-10a4 4 0 0 1 5.7 5.7l-10 10a2 2 0 0 1-2.9-2.9l9.2-9.2" />
                </svg>
              </button>
              {/* Model selector - visible always, disabled while the session or switch is busy */}
              {(modelOptions.length > 0 || model || modelError) && onModelChange && (
                <ModelSelector
                  options={modelOptions}
                  value={model}
                  onChange={onModelChange}
                  disabled={isStreaming}
                  busy={modelSwitching}
                  isAutoSelection={isAutoModelSelection}
                />
              )}
            </div>

            {!isMobile && model?.provider === "openai-codex" && <OpenAICodexUsageBadge />}
            <ApprovalModeControl
              mode={approvalMode}
              disabled={isStreaming || isCompacting || approvalChanging}
              onChange={onApprovalModeChange}
            />

            {/* spacer */}
            {!compactComposerLayout && <div style={{ flex: 1 }} />}

            {/* RIGHT: session settings always live in one labeled menu. */}
            <div
              ref={controlsMenuRef}
              onKeyDown={(event) => {
                if (event.key !== "Escape" || !controlsMenuOpen) return;
                event.preventDefault();
                event.stopPropagation();
                if (thinkingDropdownOpen || toolDropdownOpen || sandboxDropdownOpen) {
                  setThinkingDropdownOpen(false);
                  setToolDropdownOpen(false);
                  setSandboxDropdownOpen(false);
                  const submenu = thinkingDropdownOpen
                    ? thinkingDropdownRef
                    : toolDropdownOpen
                      ? toolDropdownRef
                      : sandboxDropdownRef;
                  submenu.current?.querySelector("button")?.focus();
                  return;
                }
                setControlsMenuOpen(false);
                controlsTriggerRef.current?.focus();
              }}
              style={{
                flex: "0 0 auto",
                minWidth: 0,
                display: "flex",
                alignItems: "center",
                justifyContent: "flex-end",
                position: "relative",
                marginLeft: "auto",
              }}
            >
              {!isCompacting && (
                <button
                  type="button"
                  ref={controlsTriggerRef}
                  className="chat-composer-controls"
                  title={`${t("chat.controls")} · ${t("chat.tools")}: ${toolsSummaryLabel}`}
                  aria-label={t("chat.controls")}
                  aria-expanded={controlsMenuOpen}
                  onClick={() => {
                    setThinkingDropdownOpen(false);
                    setToolDropdownOpen(false);
                    setSandboxDropdownOpen(false);
                    setControlsMenuOpen((open) => !open);
                  }}
                  style={{ paddingInline: veryNarrowComposerLayout ? 5 : 10 }}
                >
                  <svg
                    width="13"
                    height="13"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <line x1="4" y1="7" x2="20" y2="7" />
                    <circle cx="9" cy="7" r="2" />
                    <line x1="4" y1="17" x2="20" y2="17" />
                    <circle cx="15" cy="17" r="2" />
                  </svg>
                  <span className="chat-composer-preset">{toolsSummaryLabel}</span>
                </button>
              )}
              <div
                style={{
                  display: controlsMenuOpen ? "flex" : "none",
                  alignItems: "stretch",
                  gap: 2,
                  position: "absolute",
                  right: 0,
                  bottom: "calc(100% + 6px)",
                  zIndex: 60,
                  padding: 6,
                  width: 220,
                  maxWidth: "calc(100vw - 16px)",
                  flexDirection: "column" as const,
                  border: "1px solid color-mix(in srgb, var(--border) 72%, transparent)",
                  borderRadius: 10,
                  background: "color-mix(in srgb, var(--bg-panel) 96%, var(--bg))",
                  boxShadow: "0 -8px 24px rgba(0,0,0,0.14)",
                  backdropFilter: "blur(10px)",
                }}
              >
                {!isStreaming && onThinkingLevelChange && (
                  <div ref={thinkingDropdownRef} style={{ position: "relative", width: "100%" }}>
                    <button
                      onClick={() => !isStreaming && setThinkingDropdownOpen((v) => !v)}
                      disabled={isStreaming}
                      title={t("chat.changeReasoning", { level: thinkingDisplayLabel })}
                      aria-label={t("chat.changeReasoningLabel")}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "flex-start",
                        gap: 5,
                        padding: "0 8px",
                        width: "100%",
                        height: 32,
                        background: thinkingDropdownOpen ? "var(--bg-hover)" : "none",
                        border: "none",
                        borderRadius: 9,
                        color: "var(--text-muted)",
                        cursor: isStreaming ? "not-allowed" : "pointer",
                        fontSize: 12,
                        opacity: isStreaming ? 0.5 : 1,
                        transition: "background 0.12s, color 0.12s",
                      }}
                      onMouseEnter={(e) => {
                        if (isStreaming) return;
                        e.currentTarget.style.background = "var(--bg-hover)";
                        e.currentTarget.style.color = "var(--text)";
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.background = thinkingDropdownOpen
                          ? "var(--bg-hover)"
                          : "none";
                        e.currentTarget.style.color = "var(--text-muted)";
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
                      >
                        <path d="M9.5 2A5.5 5.5 0 0 0 4 7.5c0 1.7.78 3.21 2 4.21V14a1 1 0 0 0 1 1h5a1 1 0 0 0 1-1v-2.29c1.22-1 2-2.51 2-4.21A5.5 5.5 0 0 0 9.5 2z" />
                        <line x1="7" y1="18" x2="12" y2="18" />
                        <line x1="8" y1="21" x2="11" y2="21" />
                      </svg>
                      <span style={{ whiteSpace: "nowrap" }}>
                        {t("chat.reasoning")}: {thinkingDisplayLabel}
                      </span>
                    </button>
                    {thinkingDropdownOpen && (
                      <div
                        style={{
                          position: "absolute",
                          bottom: "calc(100% + 6px)",
                          right: 0,
                          zIndex: 100,
                          background: "var(--bg)",
                          border: "1px solid var(--border)",
                          borderRadius: 8,
                          boxShadow: "0 -4px 16px rgba(0,0,0,0.10)",
                          overflow: "hidden",
                          minWidth: 180,
                        }}
                      >
                        {THINKING_LEVELS.filter((lvl) => {
                          if (!availableThinkingLevels) return true;
                          if (lvl === "auto") return true;
                          return availableThinkingLevels.includes(lvl);
                        }).map((lvl) => {
                          const isActive = (thinkingLevel ?? "auto") === lvl;
                          const desc = t(THINKING_LEVEL_DESC_KEYS[lvl]);
                          const mappedVal =
                            lvl !== "auto" && thinkingLevelMap ? thinkingLevelMap[lvl] : undefined;
                          const displayLabel =
                            mappedVal != null && mappedVal !== lvl ? mappedVal : lvl;
                          const showOriginal = mappedVal != null && mappedVal !== lvl;
                          return (
                            <button
                              key={lvl}
                              onClick={() => {
                                setThinkingDropdownOpen(false);
                                if (!isActive) onThinkingLevelChange(lvl);
                              }}
                              style={{
                                display: "flex",
                                alignItems: "center",
                                gap: 8,
                                width: "100%",
                                padding: "7px 12px",
                                background: isActive ? "var(--bg-selected)" : "none",
                                border: "none",
                                color: isActive ? "var(--text)" : "var(--text-muted)",
                                cursor: "pointer",
                                fontSize: 12,
                                textAlign: "left",
                                fontWeight: isActive ? 600 : 400,
                                whiteSpace: "nowrap",
                              }}
                              onMouseEnter={(e) => {
                                if (!isActive) e.currentTarget.style.background = "var(--bg-hover)";
                              }}
                              onMouseLeave={(e) => {
                                if (!isActive) e.currentTarget.style.background = "none";
                              }}
                            >
                              {isActive ? (
                                <svg
                                  width="10"
                                  height="10"
                                  viewBox="0 0 10 10"
                                  fill="none"
                                  stroke="var(--accent)"
                                  strokeWidth="2"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  style={{ flexShrink: 0 }}
                                >
                                  <polyline points="1.5 5 4 7.5 8.5 2.5" />
                                </svg>
                              ) : (
                                <span style={{ width: 10, flexShrink: 0 }} />
                              )}
                              <span style={{ flex: 1 }}>
                                {displayLabel}
                                {showOriginal && (
                                  <span
                                    style={{
                                      fontSize: 10,
                                      color: "var(--text-dim)",
                                      fontFamily: "var(--font-mono)",
                                      marginLeft: 5,
                                    }}
                                  >
                                    ({lvl})
                                  </span>
                                )}
                              </span>
                              <span
                                style={{ fontSize: 11, color: "var(--text-dim)", marginLeft: 8 }}
                              >
                                {desc}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
                {!isStreaming && onToolsChange && (
                  <div ref={toolDropdownRef} style={{ position: "relative", width: "100%" }}>
                    <button
                      onClick={() => {
                        if (isStreaming) return;
                        const opening = !toolDropdownOpen;
                        setToolDropdownOpen(opening);
                        if (opening && !tools && !toolsLoading) {
                          void onLoadTools?.();
                        }
                      }}
                      disabled={isStreaming}
                      title={`${t("chat.manageTools")}: ${toolsSummaryLabel}`}
                      aria-label={t("chat.manageTools")}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "flex-start",
                        gap: 5,
                        padding: "0 8px",
                        width: "100%",
                        height: 32,
                        background: toolDropdownOpen ? "var(--bg-hover)" : "none",
                        border: "none",
                        borderRadius: 9,
                        color: "var(--text-muted)",
                        cursor: isStreaming ? "not-allowed" : "pointer",
                        fontSize: 12,
                        opacity: isStreaming ? 0.5 : 1,
                        transition: "background 0.12s, color 0.12s",
                      }}
                      onMouseEnter={(e) => {
                        if (isStreaming) return;
                        e.currentTarget.style.background = "var(--bg-hover)";
                        e.currentTarget.style.color = "var(--text)";
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.background = toolDropdownOpen
                          ? "var(--bg-hover)"
                          : "none";
                        e.currentTarget.style.color = "var(--text-muted)";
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
                      >
                        <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
                      </svg>
                      <span style={{ whiteSpace: "nowrap" }}>
                        {t("chat.tools")}
                        {activeToolCount !== null ? `: ${activeToolCount}/${totalToolCount}` : ""}
                      </span>
                    </button>
                    {toolDropdownOpen && (
                      <div
                        style={{
                          position: "absolute",
                          bottom: "calc(100% + 6px)",
                          right: 0,
                          zIndex: 100,
                          background: "var(--bg)",
                          border: "1px solid var(--border)",
                          borderRadius: 10,
                          boxShadow: "0 -6px 20px rgba(0,0,0,0.14)",
                          width: 268,
                          maxWidth: "calc(100vw - 24px)",
                          maxHeight: 340,
                          display: "flex",
                          flexDirection: "column",
                          overflow: "hidden",
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 4,
                            padding: "7px 10px",
                            borderBottom: "1px solid var(--border)",
                            background: "var(--bg-panel)",
                          }}
                        >
                          <button
                            type="button"
                            disabled={toolsChanging || !tools?.length}
                            onClick={() => {
                              if (!tools) return;
                              const registered = new Set(tools.map((tool) => tool.name));
                              void onToolsChange(
                                CORE_CODING_TOOL_NAMES.filter((name) => registered.has(name)),
                              );
                            }}
                            style={{
                              padding: "2px 7px",
                              border: "1px solid var(--border)",
                              borderRadius: 5,
                              background: "var(--bg)",
                              color: "var(--text-muted)",
                              fontSize: 10,
                              cursor: "pointer",
                            }}
                          >
                            {t("tools.coreCoding")}
                          </button>
                          <button
                            type="button"
                            disabled={toolsChanging || !tools?.length}
                            onClick={() => void onToolsChange([])}
                            style={{
                              padding: "2px 7px",
                              border: "1px solid var(--border)",
                              borderRadius: 5,
                              background: "var(--bg)",
                              color: "var(--text-muted)",
                              fontSize: 10,
                              cursor: "pointer",
                            }}
                          >
                            {t("tools.disableAll")}
                          </button>
                          <button
                            type="button"
                            disabled={toolsChanging || !tools?.length}
                            onClick={() => void onToolsChange(null)}
                            style={{
                              padding: "2px 7px",
                              border: "1px solid var(--border)",
                              borderRadius: 5,
                              background: "var(--bg)",
                              color: "var(--text-muted)",
                              fontSize: 10,
                              cursor: "pointer",
                            }}
                          >
                            {t("tools.resetDefault")}
                          </button>
                        </div>
                        <div style={{ overflowY: "auto", padding: "4px 0" }}>
                          {toolsLoading && !tools ? (
                            <div
                              style={{
                                padding: "12px 12px",
                                fontSize: 12,
                                color: "var(--text-dim)",
                              }}
                            >
                              {t("tools.loading")}
                            </div>
                          ) : groupedComposerTools.length === 0 ? (
                            <div
                              style={{
                                padding: "12px 12px",
                                fontSize: 12,
                                color: "var(--text-dim)",
                              }}
                            >
                              {t("tools.noTools")}
                            </div>
                          ) : (
                            groupedComposerTools.map((group) => {
                              const groupLabel = group.isBuiltIn
                                ? t("tools.builtInGroup")
                                : group.label;
                              const activeCount = group.items.filter((item) => item.active).length;
                              const allOn = activeCount === group.items.length;
                              return (
                                <div key={group.id} style={{ paddingBottom: 4 }}>
                                  <div
                                    style={{
                                      display: "flex",
                                      alignItems: "center",
                                      justifyContent: "space-between",
                                      gap: 8,
                                      padding: "5px 10px 3px",
                                      fontSize: 10,
                                      fontWeight: 600,
                                      color: "var(--text-dim)",
                                      textTransform: "uppercase",
                                      letterSpacing: "0.03em",
                                    }}
                                  >
                                    <span
                                      title={groupLabel}
                                      style={{
                                        minWidth: 0,
                                        overflow: "hidden",
                                        textOverflow: "ellipsis",
                                        whiteSpace: "nowrap",
                                      }}
                                    >
                                      {groupLabel}
                                    </span>
                                    <ToolGroupToggle
                                      activeCount={activeCount}
                                      totalCount={group.items.length}
                                      groupLabel={groupLabel}
                                      actionLabel={allOn ? t("tools.turnOff") : t("tools.turnOn")}
                                      disabled={toolsChanging}
                                      onToggle={() => {
                                        if (!tools) return;
                                        const next = new Set(
                                          tools
                                            .filter((item) => item.active)
                                            .map((item) => item.name),
                                        );
                                        for (const item of group.items) {
                                          if (allOn) next.delete(item.name);
                                          else next.add(item.name);
                                        }
                                        void onToolsChange([...next]);
                                      }}
                                    />
                                  </div>
                                  {group.items.map((tool) => (
                                    <label
                                      key={tool.name}
                                      style={{
                                        display: "flex",
                                        alignItems: "center",
                                        gap: 8,
                                        padding: "5px 10px",
                                        cursor: toolsChanging ? "wait" : "pointer",
                                        fontSize: 12,
                                        color: tool.active ? "var(--text)" : "var(--text-muted)",
                                      }}
                                    >
                                      <input
                                        type="checkbox"
                                        checked={tool.active}
                                        disabled={toolsChanging}
                                        style={{ accentColor: "var(--accent)", cursor: "pointer" }}
                                        onChange={(event) => {
                                          if (!tools) return;
                                          const next = new Set(
                                            tools
                                              .filter((item) => item.active)
                                              .map((item) => item.name),
                                          );
                                          if (event.target.checked) next.add(tool.name);
                                          else next.delete(tool.name);
                                          void onToolsChange([...next]);
                                        }}
                                      />
                                      <code
                                        style={{
                                          fontSize: 11,
                                          fontWeight: tool.active ? 600 : 400,
                                          overflow: "hidden",
                                          textOverflow: "ellipsis",
                                          whiteSpace: "nowrap",
                                        }}
                                      >
                                        {tool.name}
                                      </code>
                                    </label>
                                  ))}
                                </div>
                              );
                            })
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {!isStreaming && onSandboxChange && sandbox && (
                  <div ref={sandboxDropdownRef} style={{ position: "relative", width: "100%" }}>
                    <button
                      type="button"
                      aria-label={t("sandbox.chatOverride")}
                      aria-expanded={sandboxDropdownOpen}
                      disabled={sandboxChanging}
                      title={
                        sandboxError ??
                        t("sandbox.chatEffective", {
                          mode: t(`sandbox.mode.${sandbox.effective.mode}`),
                        })
                      }
                      onClick={() => setSandboxDropdownOpen((open) => !open)}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "flex-start",
                        gap: 5,
                        width: "100%",
                        height: 32,
                        padding: "0 8px",
                        background: sandboxDropdownOpen ? "var(--bg-hover)" : "none",
                        border: "none",
                        borderRadius: 9,
                        color: sandboxError
                          ? "#ef4444"
                          : sandbox.effective.mode === "off"
                            ? "var(--text-muted)"
                            : "var(--accent)",
                        cursor: sandboxChanging ? "wait" : "pointer",
                        fontSize: 12,
                        opacity: sandboxChanging ? 0.55 : 1,
                        transition: "background 0.12s, color 0.12s",
                      }}
                      onMouseEnter={(event) => {
                        if (!sandboxChanging)
                          event.currentTarget.style.background = "var(--bg-hover)";
                      }}
                      onMouseLeave={(event) => {
                        event.currentTarget.style.background = sandboxDropdownOpen
                          ? "var(--bg-hover)"
                          : "none";
                      }}
                    >
                      <svg
                        width="13"
                        height="13"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.9"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M12 3 20 6v5c0 5-3.4 8.5-8 10-4.6-1.5-8-5-8-10V6l8-3Z" />
                        <path d="m9 12 2 2 4-4" />
                      </svg>
                      <span style={{ whiteSpace: "nowrap" }}>
                        {t("chat.sandbox")}: {sandboxDisplayLabel}
                      </span>
                    </button>
                    {sandboxDropdownOpen && (
                      <div
                        style={{
                          position: "absolute",
                          bottom: "calc(100% + 6px)",
                          right: 0,
                          zIndex: 100,
                          minWidth: 190,
                          background: "var(--bg)",
                          border: "1px solid var(--border)",
                          borderRadius: 8,
                          boxShadow: "0 -4px 16px rgba(0,0,0,0.10)",
                          overflow: "hidden",
                        }}
                      >
                        {(["inherit", "off", "read-only", "workspace-write"] as const).map(
                          (override) => {
                            const isActive = sandbox.override === override;
                            const label =
                              override === "inherit"
                                ? t("sandbox.override.inherit")
                                : t(`sandbox.mode.${override}`);
                            return (
                              <button
                                key={override}
                                type="button"
                                onClick={() => {
                                  setSandboxDropdownOpen(false);
                                  if (!isActive)
                                    void Promise.resolve(onSandboxChange(override)).catch(() => {});
                                }}
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  gap: 8,
                                  width: "100%",
                                  padding: "7px 12px",
                                  background: isActive ? "var(--bg-selected)" : "none",
                                  border: "none",
                                  color: isActive ? "var(--text)" : "var(--text-muted)",
                                  cursor: "pointer",
                                  fontSize: 12,
                                  textAlign: "left",
                                  fontWeight: isActive ? 600 : 400,
                                  whiteSpace: "nowrap",
                                }}
                                onMouseEnter={(event) => {
                                  if (!isActive)
                                    event.currentTarget.style.background = "var(--bg-hover)";
                                }}
                                onMouseLeave={(event) => {
                                  if (!isActive) event.currentTarget.style.background = "none";
                                }}
                              >
                                {isActive ? (
                                  <svg
                                    width="10"
                                    height="10"
                                    viewBox="0 0 10 10"
                                    fill="none"
                                    stroke="var(--accent)"
                                    strokeWidth="2"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    style={{ flexShrink: 0 }}
                                  >
                                    <polyline points="1.5 5 4 7.5 8.5 2.5" />
                                  </svg>
                                ) : (
                                  <span style={{ width: 10, flexShrink: 0 }} />
                                )}
                                <span>{label}</span>
                              </button>
                            );
                          },
                        )}
                      </div>
                    )}
                  </div>
                )}

                {onSoundToggle !== undefined && (
                  <button
                    onClick={onSoundToggle}
                    title={soundEnabled ? t("chat.disableSound") : t("chat.enableSound")}
                    aria-label={soundEnabled ? t("chat.disableSound") : t("chat.enableSound")}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "flex-start",
                      gap: 5,
                      width: "100%",
                      height: 32,
                      padding: "0 8px",
                      background: "none",
                      border: "none",
                      borderRadius: 9,
                      color: soundEnabled ? "var(--text-muted)" : "var(--text-dim)",
                      cursor: "pointer",
                      fontSize: 12,
                      opacity: soundEnabled ? 1 : 0.55,
                      transition: "background 0.12s, color 0.12s, opacity 0.12s",
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.background = "var(--bg-hover)";
                      e.currentTarget.style.color = "var(--text)";
                      e.currentTarget.style.opacity = "1";
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.background = "none";
                      e.currentTarget.style.color = soundEnabled
                        ? "var(--text-muted)"
                        : "var(--text-dim)";
                      e.currentTarget.style.opacity = soundEnabled ? "1" : "0.55";
                    }}
                  >
                    {soundEnabled ? (
                      <svg
                        width="12"
                        height="12"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                        <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                        <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                      </svg>
                    ) : (
                      <svg
                        width="12"
                        height="12"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                        <line x1="23" y1="9" x2="17" y2="15" />
                        <line x1="17" y1="9" x2="23" y2="15" />
                      </svg>
                    )}
                    <span style={{ whiteSpace: "nowrap" }}>
                      {t("chat.sound")}: {t(soundEnabled ? "chat.on" : "chat.off")}
                    </span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </fieldset>
  );
});
