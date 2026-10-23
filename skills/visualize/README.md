# Visualize for my-pi (staged, not installed)

An independently authored MIT skill using my-pi's existing Markdown image and Mermaid renderers. No Codex proprietary source, styles, scripts, or assets are included. No frontend changes, special output protocol, MCP server, or new runtime dependencies are needed.

## Outputs

| Need | Output | Delivery |
| --- | --- | --- |
| Static flow / relationship | Mermaid | Fenced block in chat |
| Static chart / diagram | SVG or PNG | Markdown image in chat |
| Interactive exploration | Self-contained HTML | File link + absolute path for an external browser |

`templates/static-chart.svg` is a static example. `templates/interactive.html` is a working, offline, local-file example with two sliders and a responsive SVG plot. Both use explicitly illustrative data. They are starting points, not an automatic chart conversion tool. The model authors the requested visualization following `SKILL.md`.

Direct SVG authoring and the HTML template require no Python, npm packages, API keys, CDN, or server. Complex plots may optionally use tools already available in the task environment. Rasterizing an HTML visualization is not required and is not bundled.

The interactive document uses only native browser APIs and inline data. Its CSP blocks network connections and remote resources. It intentionally does not persist state or communicate with the chat. A local file link in my-pi may open FileViewer; use the supplied absolute path to open the document in an external browser. There is no new inline interactive renderer.

## Installation status

This directory is deliberately outside Pi's automatic project skill locations. No global/project settings were changed, and nothing was copied into the installed My pi app. The main application's npm package allowlist does not include this directory. Merely checking out this change does not activate or deploy the skill.

When deployment is explicitly requested, either copy this whole directory to `~/.pi/agent/skills/visualize/`, or add its absolute directory to the existing `skills` settings array, preserving other entries. Avoid registering a second skill with the same name. Reload the relevant session after installation. Do not perform these steps as part of the staged implementation.

## Validation

From the repository root:

```sh
node --experimental-strip-types --test lib/visualize-skill.test.mjs lib/file-links.test.mjs
node e2e/visualize.mjs
```

The first command checks skill metadata, offline template contracts, script syntax, and existing local image-path resolution. The second uses the repository's existing Playwright installation and browser; it opens the HTML via `file://`, checks both sliders, keyboard input, narrow layout, network silence, and the static SVG's ability to load as an image. It starts no application server. If the Playwright browser is absent, report that limitation instead of installing one without approval.
