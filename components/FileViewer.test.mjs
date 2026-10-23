import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import React from "react";
import ts from "typescript";
import { createJiti } from "jiti";

const source = await readFile(new URL("./FileViewer.tsx", import.meta.url), "utf8");

test("large source previews bypass the per-line syntax highlighter", () => {
  assert.match(source, /const SOURCE_HIGHLIGHT_MAX_LINES = 1_000;/);
  assert.match(source, /const useLightweightSource = sourceLines\.length > SOURCE_HIGHLIGHT_MAX_LINES/);

  // Both source trees are memoized so unrelated re-renders (panel open/close,
  // selection changes) reuse them instead of rebuilding every line element.
  assert.match(source, /const highlightedSource = useMemo\(/);

  const lightweightStart = source.indexOf("const lightweightSourceLines = useMemo(");
  const lightweightEnd = source.indexOf("[sourceLines, useLightweightSource, wrapLines]", lightweightStart);
  assert.notEqual(lightweightStart, -1);
  assert.notEqual(lightweightEnd, -1);

  const lightweightSource = source.slice(lightweightStart, lightweightEnd);
  assert.match(lightweightSource, /useLightweightSource \? sourceLines\.map\(\(line, lineIndex\) =>/);
  assert.match(lightweightSource, /className="file-source-line"/);
  assert.match(lightweightSource, /className="file-source-line-content"/);
  assert.match(lightweightSource, /style=\{FILE_LINE_NUMBER_STYLE\}/);

  // The lightweight branch still wins over the syntax highlighter in the JSX.
  const branchStart = source.indexOf(") : useLightweightSource ? (");
  assert.notEqual(branchStart, -1);
  assert.match(source.slice(branchStart), /className="file-source-view is-lightweight"/);
  assert.notEqual(source.indexOf("highlightedSource", branchStart), -1);
});

test("lightweight source rows are skipped for highlighted, diff, and preview views", () => {
  // Execute the source-view calculations without mounting the file-fetching component.
  const file = ts.createSourceFile("FileViewer.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const viewer = file.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === "TextFileViewer");
  const calculations = viewer.body.statements.filter((node) =>
    ts.isVariableStatement(node) && node.declarationList.declarations.some((declaration) =>
      ["viewerContent", "sourceLines", "language", "isHtml", "isMarkdown", "hasPreview", "effectiveDisplayMode", "useLightweightSource", "lightweightSourceLines"].includes(declaration.name.getText(file)),
    ),
  ).map((node) => node.getText(file)).join("\n");
  const { outputText } = ts.transpileModule(`
    return (data, displayMode, hasGitDiff = false, isDeletedDiff = false, wrapLines = false) => {
      const SOURCE_HIGHLIGHT_MAX_LINES = 1_000;
      const FILE_LINE_NUMBER_STYLE = {};
      ${calculations}
      return lightweightSourceLines;
    };
  `, { compilerOptions: { jsx: ts.JsxEmit.React } });
  const render = new Function("React", "useMemo", outputText)(React, (calculate) => calculate());
  const large = { content: "line\n".repeat(1_000), language: "text" };

  assert.equal(render({ ...large, content: "line\n".repeat(999) }, "source"), null);
  assert.equal(render(large, "diff", true), null);
  assert.equal(render(large, "source", true, true), null);
  for (const language of ["html", "markdown"]) {
    assert.equal(render({ ...large, language }, "preview"), null);
  }
  for (const mode of ["source", "diff", "preview"]) {
    const rows = render(large, mode);
    assert.equal(rows.length, 1_001, `${mode} must retain its source fallback`);
    assert.equal(rows[0].props["data-line-number"], 1);
    assert.equal(rows[0].props.children[1].props.children, "line");
  }
  assert.equal(render(large, "source", false, false, true)[0].props.children[1].props.style.whiteSpace, "pre-wrap");
});

test("binary spreadsheet view never reads ZIP bytes as text and pins downloads to the source Chat", async () => {
  const paths = await import("../lib/file-paths.ts");
  const { fileDownloadUrl } = await createJiti(import.meta.url).import("../lib/file-opening.ts");
  const { isBinarySpreadsheetPath } = await import("../lib/file-types.ts");
  const file = ts.createSourceFile("FileViewer.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const selected = file.statements.filter((node) => ts.isFunctionDeclaration(node) && ["getFileApiUrl", "SpreadsheetFileViewer", "FileViewer"].includes(node.name?.text));
  const code = selected.map((node) => node.getText(file).replace(/^export\s+/, "")).join("\n");
  const { outputText } = ts.transpileModule(code, { compilerOptions: { jsx: ts.JsxEmit.React } });
  const TextFileViewer = () => null;
  const FileActions = ({ filePath, sessionId }) => React.createElement("a", { href: fileDownloadUrl(filePath, sessionId), download: paths.getFileName(filePath) });
  const bindings = { React, FileActions, isBinarySpreadsheetPath, useI18n: () => ({ t: (key) => key }), ...paths, isImagePath: () => false, isAudioPath: () => false, isVideoPath: () => false, isDocumentPreviewPath: () => false, TextFileViewer };
  const { FileViewer } = new Function(...Object.keys(bindings), `${outputText}\nreturn { FileViewer };`)(...Object.values(bindings));
  const sourceSessionId = "ssh:12345678-1234-4123-8123-123456789abc:87654321-1234-4123-8123-123456789abc";
  const props = { filePath: "/work/预算 [1] #2.XLSX", cwd: "/work", sourceSessionId };
  const selectedView = FileViewer(props);
  assert.equal(selectedView.type.name, "SpreadsheetFileViewer");
  const view = selectedView.type(selectedView.props);
  assert.equal(view.props["data-testid"], "spreadsheet-download-view");
  const visit = (node) => Array.isArray(node) ? node.flatMap(visit) : React.isValidElement(node) ? typeof node.type === "function" ? visit(node.type(node.props)) : [node, ...visit(node.props.children)] : [];
  const links = visit(view).filter((node) => node.type === "a");
  assert.equal(links.length, 1);
  const url = new URL(links[0].props.href, "http://test");
  assert.equal(url.searchParams.get("sessionId"), sourceSessionId);
  assert.equal(url.searchParams.get("type"), "download");
  assert.equal(links[0].props.download, "预算 [1] #2.XLSX");
  assert.ok(!code.includes("fetch("), "Spreadsheet fallback must not fetch binary content for text decoding");
  assert.equal(FileViewer({ ...props, filePath: "/work/budget.csv" }).type, TextFileViewer);
  assert.equal(FileViewer({ ...props, filePath: "/work/demo.html" }).type, TextFileViewer);
  assert.equal(FileViewer({ ...props, initialDisplayMode: "diff" }).type.name, "SpreadsheetFileViewer");
});
