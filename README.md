# Pi Web

[中文文档](./README.zh-CN.md) | [日本語](./README.ja.md) | [Русский](./README.ru.md)

Local browser UI for the [pi coding agent](https://github.com/earendil-works/pi). Pi Web uses the same local configuration and session files as pi, so you can browse and resume conversations, run agent turns, configure models and resources, and inspect project files from a browser.

![Pi Web displaying a pi session with structured Markdown, tool calls, and project navigation](https://raw.githubusercontent.com/agegr/pi-web/main/docs/screenshot2.png)

## Features

- **Session workspace**: browse, resume, rename, export, and delete conversations grouped by project, with running state, context usage, cost, and compaction details.
- **Two ways to branch**: **New session** creates an independent session file from an earlier message; **Edit from here** creates a branch inside the current session.
- **Project file tools**: browse and upload files, inspect Git diffs, and preview source, Markdown, images, audio, PDFs, and DOCX files with automatic refresh.
- **Git worktrees**: switch checkouts from the sidebar while keeping sessions from the same repository grouped together.
- **Web-based configuration**: manage provider login and API keys, models, model tests, plugin packages, and skills without leaving Pi Web.
- **English, Simplified Chinese, and Traditional Chinese UI**: Pi Web follows the browser language initially and provides a language switcher in the top bar.

## Quick Start

Pi Web requires Node.js 22.19.0 or newer. Check your version with `node --version`, then run:

```bash
npx @agegr/pi-web@latest
```

The CLI opens a browser after the server is ready. If it does not, open [http://127.0.0.1:30141](http://127.0.0.1:30141). Pi Web listens only on `127.0.0.1` by default.

If no model provider is configured yet, open the **Models** panel to sign in or add an API key.

To install the `pi-web` command globally:

```bash
npm install -g @agegr/pi-web@latest
pi-web
```

To update, stop the running process with `Ctrl+C` and run the same install command again. To uninstall, run `npm uninstall -g @agegr/pi-web`.

## Configuration

For port and hostname, command-line options override the corresponding environment variables. Either `--no-open` or `PI_WEB_NO_OPEN=1` disables automatic browser opening. Run `pi-web --help` (or `-h`) to print startup options and exit without starting the server. Unknown options exit with an error.

| Option or environment variable                         | Purpose                                                                                                                                                   | Default                 |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `--help`, `-h`                                         | Print startup options and exit                                                                                                                            | —                       |
| `--port <port>`, `-p <port>`, or `PORT`                | Server port                                                                                                                                               | `30141`                 |
| `--hostname <host>`, `-H <host>`, or `PI_WEB_HOSTNAME` | Bind hostname                                                                                                                                             | `127.0.0.1`             |
| `--no-open` or `PI_WEB_NO_OPEN=1`                      | Do not open a browser automatically                                                                                                                       | Browser opens           |
| `PI_WEB_VERSION_CHECK=1`                               | Enable Pi Web update checks                                                                                                                               | Disabled                |
| `PI_WEB_SKIP_VERSION_CHECK=1`                          | Legacy override that disables update checks                                                                                                               | Unset                   |
| `PI_WEB_ALLOWED_HOSTS`                                 | Additional exact proxy or custom hostnames, comma-separated                                                                                               | Unset                   |
| `PI_WEB_PASSWORD`                                      | Enable browser password login; API clients may use Basic Auth with username `pi`                                                                          | Authentication disabled |
| `PI_WEB_LOCAL_FILE_ACTIONS=1`                          | Opt in to Finder/Explorer reveal on this same desktop computer; never enable on remote/forwarded servers. See [file artifacts](./docs/file-artifacts.md). | Disabled                |
| `PI_WEB_IDLE_TIMEOUT_MS`                               | Session idle timeout in milliseconds, up to `2147483647`; `0` disables idle shutdown; invalid or out-of-range values use the default                      | `600000` (10 min)       |
| `PI_WEB_SEARCH_MODE`                                   | OpenAI Codex native web-search mode: `disabled`, `cached`, `indexed`, or `live`                                                                           | `cached`                |

For example:

```bash
pi-web --help
pi-web -p 8080 -H 0.0.0.0 --no-open
```

### Remote Access

Prefer keeping Pi Web on loopback and reaching it through a private SSH or VS Code port forward. Ensure VS Code's forwarded-port visibility is **Private**, not Public. Binding to a non-loopback address exposes an agent that can execute high-privilege actions and is refused unless a password is configured. On a trusted LAN, require a long random password:

```bash
PI_WEB_PASSWORD='a-long-random-password' pi-web --hostname 0.0.0.0
```

Password authentication does not encrypt the connection. Do not expose Pi Web over plain HTTP to the internet; use HTTPS through a trusted reverse proxy or a trusted VPN. If a reverse proxy sends an external hostname, add that exact name to `PI_WEB_ALLOWED_HOSTS`. This allow-list does not change the address Pi Web binds to.

### High-risk action approval

My pi includes a host-level approval guard for agent tool calls. Ordinary reads and edits inside the workspace proceed silently. Reads outside the workspace, access to credential files, destructive shell commands, privilege escalation, outbound data transfer, and writes outside the workspace require an explicit browser decision. You can allow once, allow the exact action for the current session, or deny it. Missing UI responses and timeouts deny by default; catastrophic disk or root/home deletion commands are blocked without an override.

Approvals are scoped to an exact tool call and are never persisted across sessions. They reduce accidental damage but are not a sandbox; approved commands still run with the server user's permissions.

### Optional Sandbox

Sandbox is off by default. Open a Project's `…` menu and choose **Sandbox…** to select read-only or workspace-write access and optionally allow network access. An existing Chat can inherit the Project setting or select a stricter/different mode from its composer controls. Policy changes are rejected while the affected Chat is running and rebuild policy-bound runtimes; related terminals are closed.

Linux uses Bubblewrap (`bwrap`). Install it with your distribution package manager, for example `sudo apt install bubblewrap` or `sudo dnf install bubblewrap`. macOS uses the system `/usr/bin/sandbox-exec`. Windows is not supported. Pi Web probes the backend before enabling Sandbox and fails closed when it is unavailable.

Sandbox covers built-in shell/file tools, direct shell commands, terminals, Git/file-index/worktree operations, Explorer uploads, and built-in subagents. Package/plugin/skill administration is an explicit user-initiated control-plane operation and is not governed by a Chat Sandbox.

> Sandbox protects built-in tools and commands. Third-party extensions execute in the Pi Web process and may not be fully isolated.

### HTTP Proxy

Server-side model and API requests honor the standard `HTTP_PROXY`, `HTTPS_PROXY`, and `NO_PROXY` environment variables.

On macOS or Linux:

```bash
HTTP_PROXY=http://127.0.0.1:7890 \
HTTPS_PROXY=http://127.0.0.1:7890 \
NO_PROXY=localhost,127.0.0.1 \
npx @agegr/pi-web@latest
```

On Windows PowerShell:

```powershell
$env:HTTP_PROXY = "http://127.0.0.1:7890"
$env:HTTPS_PROXY = "http://127.0.0.1:7890"
$env:NO_PROXY = "localhost,127.0.0.1"
npx @agegr/pi-web@latest
```

## Notes

- **Agent data**: Pi Web reads pi data from `~/.pi/agent` by default, including session files under `sessions/<encoded-cwd>/<timestamp>_<uuid>.jsonl`. Set `PI_CODING_AGENT_DIR` to use another pi agent directory.
- **Filesystem access**: Pi Web must be able to read the agent data directory and the working directories recorded by its sessions. Run Pi Web in the same filesystem environment as pi when sharing existing sessions.
- **Shared configuration**: the Models panel uses pi's model, settings, and credential storage, so changes are visible to both interfaces.
- **File access boundary**: the file browser is limited to working directories selected in Pi Web and project or session roots it already knows about; it is not a general filesystem browser.
- **Git worktrees**: see [Worktrees in Pi Web](./docs/worktrees.md) for switcher visibility, worktree creation, and removal behavior.

### Downstream Session Context Menu

Electron wrappers and other downstream integrations can provide a session-row
context menu without patching `SessionSidebar`. Listen for the cancelable
`pi-web:session-row-contextmenu` browser event and call `preventDefault()`
synchronously when the integration will handle it:

```js
window.addEventListener("pi-web:session-row-contextmenu", (event) => {
  event.preventDefault();
  const { id, path, cwd, name, clientX, clientY, refresh } = event.detail;

  void openSessionMenu({ id, path, cwd, name, clientX, clientY }).then((changed) => {
    if (changed) refresh();
  });
});
```

The detail object contains `id`, `path`, `cwd`, optional `name`, pointer
coordinates, and a `refresh()` callback for actions that change the session
list. If no listener cancels the extension event, Pi Web preserves the
browser's native context menu. This hook is browser-side and independent of
Pi agent extensions.

### Extension Session Liveness

Server-side Pi extensions with detached work can prevent automatic idle
session eviction through the versioned global registry:

```js
const liveness = globalThis[Symbol.for("@agegr/pi-web/session-liveness/v1")];
const release =
  liveness?.version === 1
    ? liveness.register({
        name: "my-extension",
        sessionId,
        sessionFile: sessionFile || undefined,
        isActive: () => detachedJobs.size > 0,
      })
    : () => {};
```

Register once per active extension session and call the returned idempotent
`release` function on session shutdown, replacement, or reload. `isActive`
must be synchronous, cheap, and scoped to the supplied exact session id or
file. Provider errors fail safe by preserving that session. This lease only
affects automatic idle eviction; explicit shutdown and Stop fallback cleanup
still take precedence.

## Development

```bash
npm run setup
npm run dev
```

The development server runs at [http://127.0.0.1:30141](http://127.0.0.1:30141) (override with `PORT=30142 npm run dev` when running parallel worktrees). Run checks with the unified entry points:

```bash
npm run check         # env check + format:check + lint + typecheck + unit tests
npm run format        # format changed files with Prettier
npm run lint          # ESLint
npm run typecheck     # TypeScript (tsc --noEmit)
npm test              # unit tests
npm run test:e2e      # Playwright browser regression suite
```

For branch isolation (one branch per worktree), use `npm run wt:new -- <branch>`, `npm run wt:list`, `npm run wt:rm -- <branch>`, and `npm run wt:doctor`. Equivalent `Makefile` shortcuts (`make setup`, `make dev`, `make check`, `make test`) are also available.

Do not run `next build` or `npm run build` during normal development. It writes to `.next/` and can interfere with the development server; leave builds for release work.

Documentation index: [Knowledge Base](./docs/README.md) (including [ADRs](./docs/adr/), [Internationalization](./docs/i18n.md), and [Release process](./docs/release.md)).

## Repository Layout

```text
app/             Next.js UI and API routes
components/      React UI components
hooks/           Client state and interaction hooks
lib/             Session, agent, model, file, Git, and security logic
public/          Static assets and PWA files
bin/             npm CLI entrypoint and launch option parsing
scripts/         Developer setup, format, dev/build guards, and worktree CLI
.githooks/       Versioned Git hooks enabled by `npm run setup`
e2e/             Playwright browser regression and smoke tests
docs/            Knowledge base index, ADRs, and user/contributor guides
```

See [AGENTS.md](./AGENTS.md) for architecture notes, development conventions, and key design traps.

## License

[MIT](./LICENSE)
