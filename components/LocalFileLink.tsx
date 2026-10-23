"use client";

import type { AnchorHTMLAttributes, MouseEvent, ReactNode } from "react";
import { shouldOpenLocalFileInApp } from "@/lib/file-links";
import { FileActions } from "./FileActions";

export function LocalFileLink({ filePath, sessionId, onOpenFile, children, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & {
  filePath: string;
  sessionId?: string | null;
  onOpenFile: (filePath: string) => void;
  children?: ReactNode;
}) {
  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!shouldOpenLocalFileInApp(event) || (props.target && props.target !== "_self")) return;
    event.preventDefault();
    onOpenFile(filePath);
  };
  return <span className="local-file-link">
    <a {...props} onClick={onClick}>{children}</a>
    <FileActions filePath={filePath} sessionId={sessionId} />
  </span>;
}
