import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, {
  jsx: { runtime: "automatic" },
  tsconfigPaths: true,
});
const { MarkdownBody } = await jiti.import("./MarkdownBody.tsx");
const { normalizeDisplayMath } = await jiti.import("../lib/markdown.ts");
const { I18nProvider } = await jiti.import("@/hooks/useI18n");

function renderMarkdown(markdown, props = {}) {
  return renderToStaticMarkup(
    React.createElement(
      I18nProvider,
      null,
      React.createElement(MarkdownBody, {
        cwd: "/home/me/project",
        onOpenFile() {},
        ...props,
      }, markdown),
    ),
  );
}

test("opens non-file markdown links in a safe new tab", () => {
  const html = renderMarkdown("[docs](https://example.com/docs)");

  assert.match(
    html,
    /<a (?=[^>]*href="https:\/\/example\.com\/docs")(?=[^>]*target="_blank")(?=[^>]*rel="noopener noreferrer")[^>]*>docs<\/a>/,
  );
  assert.doesNotMatch(html, /\snode=/);
});

test("keeps local file markdown links in the app", () => {
  const relativeHtml = renderMarkdown("[file](components/MarkdownBody.tsx)");
  const fileUrlHtml = renderMarkdown("[report](file:///home/me/project/report.html)");

  assert.match(relativeHtml, /<a href="components\/MarkdownBody\.tsx">file<\/a>/);
  assert.doesNotMatch(relativeHtml, /target=|rel=|\snode=/);
  assert.match(fileUrlHtml, /<a href="file:\/\/\/home\/me\/project\/report\.html">report<\/a>/);
  assert.doesNotMatch(fileUrlHtml, /target=|rel=|\snode=/);
});

test("keeps file URLs inert without an in-app file handler", () => {
  const html = renderMarkdown("[report](file:///home/me/project/report.html)", { onOpenFile: undefined });

  assert.match(html, /<a href="" target="_blank" rel="noopener noreferrer">report<\/a>/);
});

test("keeps single-tilde CJK numeric ranges literal instead of striking them", () => {
  const html = renderMarkdown("5~7U 保证金 × 100~200倍杠杆");

  assert.doesNotMatch(html, /<del>/);
  assert.match(html, /5~7U/);
  assert.match(html, /100~200倍/);
});

test("still renders double-tilde strikethrough", () => {
  const html = renderMarkdown("~~gone~~");

  assert.match(html, /<del>gone<\/del>/);
});

test("renders backslash-escaped backticks inside inline code", () => {
  const html = renderMarkdown("`AudioManager\\`1.cs`");

  assert.match(html, /<code[^>]*>AudioManager`1\.cs<\/code>/);
  assert.doesNotMatch(html, /<\/code>1\.cs`/);
});

test("renders LaTeX parenthesis delimiters as inline math", () => {
  const html = renderMarkdown(String.raw`射线为 \(r_c = K^{-1}p\)。`);

  assert.match(html, /class="katex"/);
  assert.match(html, /r_c/);
});

test("renders paired LaTeX bracket delimiters as display math", () => {
  const html = renderMarkdown(String.raw`\[
P(\lambda)=o_b+\lambda r_b
\]`);
  const oneLineHtml = renderMarkdown(String.raw`\[P(\lambda)=o_b+\lambda r_b\]`);

  assert.match(html, /class="katex-display"/);
  assert.match(html, /lambda/);
  assert.match(oneLineHtml, /class="katex-display"/);
});

test("renders model-emitted bracket-only formula lines as display math", () => {
  const html = renderMarkdown(String.raw`平均一致性：

[ C(x) = \frac{2}{T(T-1)} \sum_{i<j} S(\hat{y}^{(i)}, \hat{y}^{(j)}) ]`);

  assert.match(html, /class="katex-display"/);
  assert.match(html, /\\sum/);
});

test("leaves an unmatched LaTeX bracket delimiter unchanged", () => {
  const markdown = String.raw`before
\[
x + y
after`;

  assert.equal(normalizeDisplayMath(markdown), markdown);
});

test("does not normalize LaTeX delimiters inside Markdown code", () => {
  const markdown = "    \\(indented\\)\n\n`code\n\\(inline\\)`\n\n```text\n\\[\nfenced\n\\]\n```";

  assert.equal(normalizeDisplayMath(markdown), markdown);
});

test("does not normalize LaTeX delimiters inside raw HTML code", () => {
  const markdown = "<code>\\(inline\\)</code>\n\n<pre>\n\\(block\\)\n</pre>";

  assert.equal(normalizeDisplayMath(markdown), markdown);
});

test("does not normalize escaped delimiters or link destinations", () => {
  const escaped = String.raw`Literal: \\(x+y\\).`;
  const link = String.raw`[docs](https://example.com/\(manual\))`;

  assert.equal(normalizeDisplayMath(escaped), escaped);
  assert.equal(normalizeDisplayMath(link), link);
});

test("renders formulas beside citations, URLs, and inline code", () => {
  for (const markdown of [
    String.raw`有限期望存在的条件是 \(\int_{-\infty}^{+\infty}|x|p_X(x)\,dx<\infty\)。([来源](https://example.com))`,
    String.raw`密度 \(p_X(x)\,dx\)，变量 \(X\)，位置 \(x\)。([来源](https://example.com))`,
    String.raw`\(X\) 与 ` + "`code`" + String.raw` 和 \(Y\)`,
    String.raw`https://example.com/manual 与 \(X\)`,
    String.raw`[变量 \(X\)](https://example.com)`,
    String.raw`<em>变量 \(X\)</em>`,
  ]) {
    const html = renderMarkdown(markdown);
    const expected = (markdown.match(/\\\(/g) ?? []).length;
    assert.equal((html.match(/class="katex"/g) ?? []).length, expected, markdown);
    assert.doesNotMatch(html, /katex-error/);
  }
});

test("protects code and link destinations without disabling adjacent math", () => {
  const markdown = String.raw`\(X\) ` + "`\\(code\\)`" + String.raw` [source](https://example.com/\(manual\)) \(Y\)`;
  const normalized = normalizeDisplayMath(markdown);
  assert.equal(normalized, String.raw`$X$ ` + "`\\(code\\)`" + String.raw` [source](https://example.com/\(manual\)) $Y$`);
  const html = renderMarkdown(markdown);
  assert.equal((html.match(/class="katex"/g) ?? []).length, 2);
  assert.match(html, /<code[^>]*>\\\(code\\\)<\/code>/);
  assert.match(html, /href="https:\/\/example\.com\/\(manual\)"/);
});

test("normalizes math after a multi-line code span closes", () => {
  const markdown = "\\(X\\) ``code\n\\(literal\\) ` nested\nend`` \\(Y\\)";
  assert.equal(normalizeDisplayMath(markdown), "$X$ ``code\n\\(literal\\) ` nested\nend`` $Y$");
  assert.equal((renderMarkdown(markdown).match(/class="katex"/g) ?? []).length, 2);
});

test("protects angle-bracket link destinations and titles containing parentheses", () => {
  for (const path of ["manual)", "manual("]) {
    const link = String.raw`[source](<https://example.com/${path}> "\(literal\)")`;
    const markdown = String.raw`${link} \(X\)`;

    assert.equal(normalizeDisplayMath(markdown), `${link} $X$`);
    const html = renderMarkdown(markdown);
    assert.match(html, /title="\(literal\)"/);
    assert.equal((html.match(/class="katex"/g) ?? []).length, 1);
  }
});

test("preserves protected syntax and is idempotent", () => {
  for (const protectedText of [
    String.raw`[source](relative/\(manual\) "title \(literal\)")`,
    String.raw`[source](relative/nested(\(manual\)))`,
    String.raw`https://example.com/\(manual\)`,
    String.raw`C:\Users\(manual\)`,
    String.raw`<span title="\(literal\)">text</span>`,
    "``\\(literal\\) ` nested``",
    String.raw`\\(escaped\\)`,
  ]) {
    const input = String.raw`\(X\) ` + protectedText + String.raw` \(Y\)`;
    const expected = "$X$ " + protectedText + " $Y$";
    assert.equal(normalizeDisplayMath(input), expected);
    assert.equal(normalizeDisplayMath(expected), expected);
  }
});

test("keeps reference definitions unchanged while rendering adjacent paragraphs", () => {
  const input = "\\(X\\)\n\n[ref]: relative/\\(manual\\) \"title\"\n\n\\(Y\\)";
  assert.equal(normalizeDisplayMath(input), "$X$\n\n[ref]: relative/\\(manual\\) \"title\"\n\n$Y$");
});

test("keeps nested display formulas and the following list item intact", () => {
  const input = "- formula:\n  \\[\n  \\mathbb E[X]=\\int x p_X(x)\\,dx\n  \\]\n- next \\(Y\\) [source](https://example.com)";
  const html = renderMarkdown(input);
  assert.match(html, /class="katex-display"/);
  assert.equal((html.match(/class="katex"/g) ?? []).length, 2);
  assert.match(html, /next/);
  assert.doesNotMatch(html, /katex-error/);
});

test("previews completed Mermaid diagrams by default", () => {
  const html = renderMarkdown("```mermaid\ngraph TD\n  A --> B\n```");

  assert.match(html, /mermaid-block-loading/);
  assert.match(html, />Source</);
  assert.doesNotMatch(html, /A --&gt; B/);
});

test("keeps Mermaid source visible while the response is streaming", () => {
  const html = renderMarkdown("```mermaid\ngraph TD\n  A --> B\n```", { isStreaming: true });

  assert.doesNotMatch(html, /mermaid-block-loading/);
  assert.match(html, />Preview</);
  assert.match(html, /A --&gt; B/);
});
