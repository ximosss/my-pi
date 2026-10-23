---
name: visualize
description: Create readable static charts, diagrams, and standalone interactive visualizations. Use for data plots, relationship diagrams, simulations, and visual explanations. Display static SVG/PNG images or Mermaid directly in my-pi; deliver interactive work as independent HTML for an external browser.
license: MIT
compatibility: File-writing tools for SVG/HTML; no required packages, API keys, or services. Optional plotting libraries or browser automation only when already available or separately approved.
---

# Visualize for my-pi

## Choose the output

- Use a normal Markdown table for tabular answers.
- Use a fenced `mermaid` block for static flows, trees, sequences, and relationship diagrams that Mermaid can express. my-pi already renders these; do not create an HTML wrapper.
- Use a standalone SVG image for ordinary static charts and spatial diagrams. Use PNG for raster images or plots produced by an available plotting tool. Show these in the conversation with Markdown image syntax.
- Use a complete standalone HTML document only when the user needs filters, adjustable parameters, animation, simulation, or another meaningful interaction. The document is intended for an external browser, not an embedded my-pi visualization surface.
- A requested change to an existing website or application belongs in that project, not in an unrelated visualization file.

## Files and permissions

1. Use the current task's authorized workspace. Unless the user specifies another allowed location, create `output/visualizations/` beneath the chat cwd. Use descriptive ASCII lowercase-hyphenated filenames.
2. Do not write to the skill installation directory, the Codex cache, another chat's workspace, or system temporary storage. Do not relax Sandbox policy or file access rules.
3. Prefer one self-contained file per visual. Never overwrite an unrelated file. For updates, retain the existing task-owned filename only when updating that visualization.
4. Read the finished file back and validate the output before replying. Do not claim browser testing unless a browser actually ran.

## Static images in the conversation

Create a real image file, then emit an ordinary Markdown image referencing its absolute filesystem path. For example, if the chat cwd is `/work/project`:

```markdown
![Monthly revenue in USD; March is the highest month.](/work/project/output/visualizations/monthly-revenue.svg)
```

Replace the example with the actual path and an informative description. Percent-encode spaces and URL delimiters in filenames when necessary. Keep the file inside the session's readable roots. Relative paths under cwd also work, but absolute paths avoid ambiguity.

- Do not output bare SVG/XML or an `svg` code fence and expect image rendering.
- Do not output Codex visualization markers, `sandbox:` URLs, or host-specific APIs.
- SVG must be a complete document with the SVG namespace, a responsive `viewBox`, explicit width/height or aspect ratio, and accessible `title`/`desc`. It must not contain scripts, event handlers, foreign HTML, or external resources.
- An SVG displayed as an image cannot inherit my-pi's CSS variables. Define all colors and fonts within the SVG; use a legible opaque background and explicit contrasting text and mark colors. Do not rely on `--foreground`, `--background`, or other host tokens.
- Use the user's real data; never invent observations. Label synthetic examples as examples. Include units, categories, a sensible baseline, and a legend only when necessary. Distinguish series by more than color.
- Keep labels readable at chat width, avoid clipping, and summarize the main finding in the alternative text. For dense plots, aggregate only with explanation or split into legible figures.
- Prefer handwritten SVG for simple plots. Reuse an available plotting library for complex scientific figures; do not install dependencies without approval. Browser screenshot/export is optional, never a prerequisite for SVG.

## Standalone interactive HTML

Read `templates/interactive.html` relative to this skill directory for a dependency-free working example. Adapt it to the actual request; its oscillation data is explicitly illustrative, not user data.

- Write a full document with `<!doctype html>`, charset, viewport, title, inline styles, inline scripts, and inline data. It must work when opened directly with `file://`.
- Do not require a development server, npm install, build step, Python runtime, backend, or access to my-pi. Do not use `window.openai`, `Tweak`, conversation state bridges, or private app endpoints.
- Keep the default output fully offline. Use native SVG, Canvas, and browser controls. If a specialist library is genuinely needed, use an already available distributable when its license permits, or ask before adding/downloading it. Disclose any remaining network requirement; never promise offline operation with CDN imports.
- Do not fetch sibling JSON files: inline the data so local-file origin restrictions do not break the result. Do not send user data to external services.
- Keep a restrictive CSP. The template allows inline script/style but blocks network connections, frames, objects, and form submission. Do not remove restrictions just to hide errors. Treat data and labels as text (`textContent`), not executable HTML.
- Use semantic, labeled native controls with visible current values, keyboard support, responsive layout, and reduced-motion support where animation is needed. Make the initial view useful before any input.
- Keep state local to the page. Do not assume storage is available for `file://`. Add persistence only when requested, with a graceful fallback.
- Check JavaScript syntax, all queried elements, initial rendering, and every primary control. When an existing browser tool is available, open the file directly, check narrow and wide layouts, test the interaction, and inspect console/page errors. Do not install a browser merely to validate without approval.

Deliver the HTML as a file link plus its absolute path in inline code and a short instruction to open it in an external browser. In my-pi, clicking a local file link may open the existing file viewer; do not promise it launches a browser. Do not launch a browser or server on the user's machine unless requested (an automated isolated validation browser is fine).

```markdown
[Interactive visualization](./output/visualizations/oscillation.html)

Open `/actual/workspace/output/visualizations/oscillation.html` in your browser. No server is required.
```

## Final check

- Static: real SVG/PNG file plus Markdown image, or a rendered Mermaid block.
- Interactive: complete HTML plus file link and external-browser path; no new my-pi preview integration.
- No unapproved installations, global settings changes, hosting, or deployment.
- Keep the response concise and describe what the visual helps the user understand.
