# My pi

[中文文档](./README.zh-CN.md) | [日本語 (Upstream Archive)](./README.ja.md) | [Русский (Upstream Archive)](./README.ru.md) | [Security Policy](./SECURITY.md)

**My pi** is a local-first, single-user web control plane for the [pi coding agent](https://github.com/earendil-works/pi).

> **Fork attribution:** My pi is forked from [agegr/pi-web](https://github.com/agegr/pi-web) (MIT License) and shares pi's local configuration and `.jsonl` session format (`~/.pi/agent`). Building on upstream `pi-web`, My pi adds hardened local control-plane security, host-level approval guards, optional OS sandboxing (Linux Bubblewrap / macOS Seatbelt), explicit Projects & Recents management, `/side`, `/handoff`, `/goal`, and `/subagent` workflows, SSH remote host federation, scheduled tasks, a unified tool control layer, and a decoupled kernel/policy architecture with a rebuildable SQLite WAL session index.

![My pi displaying a pi session with structured Markdown, tool calls, and project navigation](./docs/screenshot2.png)

## Features

- **Projects & Recents workspace**: explicitly register local projects, separate project membership from session `cwd`, move or safely fork sessions across projects, and browse/resume/rename/export/delete conversations with running state, context usage, cost, and compaction details backed by a rebuildable SQLite WAL read-model index (`node:sqlite`, with automatic in-memory fallback).
- **Rich session workflows & branching**:
  - **New session** (fork): create an independent `.jsonl` session file from an earlier message.
  - **Edit from here** (in-session branch): branch inside the current session tree.
  - **Side conversations (`/side`, `/btw`)**: open an ephemeral side-by-side fork in the right panel without modifying the main chat.
  - **Handoff (`/handoff`)**: generate an editable continuation summary and launch a successor session in the background while keeping the source session active.
  - **Session goals (`/goal`)**: track session-scoped goals injected into context with explicit inheritance rules.
  - **Built-in subagents (`/subagent`)**: launch, inspect, steer, abort, and resume subagent runs with profile-scoped resource isolation.
- **Unified Tool Control Layer**: manage built-in and plugin tools uniformly across Global defaults, Project overrides, and per-session selections (opt-in plugin schemas by default, in-place tool updates including zero tools without restarting the session).
- **Project files, Git worktrees & terminals**: browse and upload files within allow-listed workspace roots, inspect Git diffs, preview source/Markdown/images/audio/PDF/DOCX, switch Git worktrees while grouping sessions by repository, and open workspace PTY terminals.
- **SSH Connections (Multi-Host Federation)**: connect to remote My pi backends over loopback-only OpenSSH tunnels (`BatchMode=yes`, `StrictHostKeyChecking=yes`), link explicit remote projects into the unified sidebar, and keep files, sessions, credentials, approvals, and sandboxes on the remote host.
- **Scheduled tasks**: run recurring daily/weekly project tasks (including multi-model fan-out) with bounded history and completion notifications.
- **Security controls**: loopback-only default, nonce CSP, login rate limiting, owner-only (`0700`/`0600`) data permissions, host-level high-risk action approval guards, and optional fail-closed OS sandboxing.
- **Web-based configuration & i18n**: manage provider OAuth/API keys, models and model tests, plugin packages, skill enablement scopes, and subagent profiles in English, Simplified Chinese, or Traditional Chinese.

## Platform Support

| Capability                                     | Linux                    | macOS                      | Windows                     |
| ---------------------------------------------- | ------------------------ | -------------------------- | --------------------------- |
| Core Web UI, Sessions, Models, Plugins, Skills | Supported                | Supported                  | Supported                   |
| Built-in Workspace Terminal (`node-pty`)       | Supported                | Supported                  | Supported                   |
| High-Risk Action Approval Guard                | Supported                | Supported                  | Supported                   |
| Optional OS Sandbox                            | Supported (`bubblewrap`) | Supported (`sandbox-exec`) | Not supported (fail-closed) |
| SSH Remote Connections                         | Supported (OpenSSH)      | Supported (OpenSSH)        | OpenSSH CLI required        |

Requires **Node.js `>= 22.19.0`**.

## Quick Start

### Run from Source (Recommended)

```bash
git clone https://github.com/ximosss/my-pi.git
cd my-pi
npm run setup
npm run dev
```

Open [http://127.0.0.1:30141](http://127.0.0.1:30141). My pi listens only on `127.0.0.1` by default.

For a local production run:

```bash
npm run build
npm start
```

### CLI Entrypoint

Once built or installed as a package, both `my-pi` and the compatibility alias `pi-web` invoke `bin/pi-web.js`:

```bash
my-pi --help
my-pi -p 30141 --no-open
```

If no model provider is configured yet, open **Settings → Models** to sign in or add an API key.

## Configuration

Command-line options take precedence over environment variables for port and hostname. Either `--no-open` or `PI_WEB_NO_OPEN=1` disables automatic browser opening.

| Option or environment variable                         | Purpose                                                                                                                                                   | Default                            |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| `--help`, `-h`                                         | Print startup options and exit                                                                                                                            | —                                  |
| `--port <port>`, `-p <port>`, or `PORT`                | Server port                                                                                                                                               | `30141`                            |
| `--hostname <host>`, `-H <host>`, or `PI_WEB_HOSTNAME` | Bind hostname                                                                                                                                             | `127.0.0.1`                        |
| `--no-open` or `PI_WEB_NO_OPEN=1`                      | Do not open a browser automatically                                                                                                                       | Browser opens                      |
| `PI_CODING_AGENT_DIR`                                  | Override the pi agent data directory                                                                                                                      | `~/.pi/agent`                      |
| `PI_WEB_PASSWORD`                                      | Enable browser password login; API clients may use Basic Auth (`pi`)                                                                                      | Authentication disabled            |
| `PI_WEB_ALLOWED_HOSTS`                                 | Additional exact proxy or custom hostnames, comma-separated                                                                                               | Unset                              |
| `PI_WEB_VERSION_CHECK=1`                               | Enable release update checks (off by default)                                                                                                             | Disabled                           |
| `PI_WEB_SKIP_VERSION_CHECK=1`                          | Legacy override that forces update checks off                                                                                                             | Unset                              |
| `PI_WEB_LOCAL_FILE_ACTIONS=1`                          | Opt in to Finder/Explorer reveal on this same desktop computer; never enable on remote/forwarded servers. See [file artifacts](./docs/file-artifacts.md). | Disabled                           |
| `PI_WEB_IDLE_TIMEOUT_MS`                               | Session idle timeout in ms (up to `2147483647`; `0` disables)                                                                                             | `600000` (10 min)                  |
| `PI_WEB_SEARCH_MODE`                                   | OpenAI Codex native web-search mode: `disabled`, `cached`, `indexed`, or `live`                                                                           | `cached`                           |
| `PI_WEB_PUSH_SUBJECT`                                  | Override VAPID subject URL/mailto for Web Push notifications                                                                                              | `https://github.com/ximosss/my-pi` |

## Security Boundaries

My pi is designed as a **single-user, local-first control plane**, not a multi-tenant service. See [SECURITY.md](./SECURITY.md) for the full threat model and vulnerability reporting instructions.

- **Remote access**: prefer keeping My pi on `127.0.0.1` and accessing it via private SSH or VS Code port forwarding (keep VS Code port visibility **Private**). Listening on a non-loopback address is refused unless `PI_WEB_PASSWORD` is set. Password auth does not encrypt traffic—use HTTPS via a trusted reverse proxy or VPN, and list external hostnames in `PI_WEB_ALLOWED_HOSTS`.
- **High-risk action approval**: ordinary workspace reads/edits proceed silently; out-of-workspace access, credential reads, destructive commands, privilege escalation, and outbound transfers require an explicit browser decision (missing UI/timeouts deny by default; catastrophic root/home/disk deletion commands are hard-blocked).
- **Optional Sandbox**: off by default; configurable per Project (read-only / workspace-write + network toggle) with per-Chat overrides. Linux uses `bubblewrap` (`bwrap`), macOS uses `/usr/bin/sandbox-exec`, and unavailable backends fail closed.
  > **Important:** Sandbox protects built-in tools and commands. Third-party extensions execute inside the My pi process and may not be fully isolated.
- **HTTP Proxy**: server-side model/API requests honor `HTTP_PROXY`, `HTTPS_PROXY`, and `NO_PROXY`.

## Architecture & Development

My pi enforces a **strictly lower-triangular layered architecture** ([ADR-0010](./docs/adr/0010-decoupled-kernel-and-policy-layer.md)) verified automatically by `npm run arch:check`:

- **Layer 0 (`lib/kernel/`, `lib/storage/`)**: single HMR-safe `MyPiKernel` container with typed `createStateSlot<T>` handles, `KernelEventBus`, `runPolicyTransition` coordinator, `JsonRepository<T>`, `TranscriptMetaCodec<T>`, and rebuildable SQLite WAL session index.
- **Layer 1 (`lib/policy/`)**: pure, synchronous `computeEffectiveSessionPolicy()` combining workspace, trust, sandbox, approval, and tool selection.
- **Layer 2–3 (`lib/runtime/`, `lib/rpc-manager.ts`, `lib/workflows/`)**: decoupled `SessionHostPool`, `ExtensionUiBridge`, `SessionExtensionPipeline`, declarative `AgentCommand` / `CommandDispatcher`, and inverted workflow hooks.
- **Federation (`lib/federation/`)**: polymorphic `ExecutionHost` (`LocalExecutionHost` / `SshExecutionHost`) with fault-isolated scatter-gather and typed DTO translation.
- **Client Core (`lib/client/`)**: headless pure-TypeScript `SessionRunFsm`, `SessionTransportEngine`, `notice-reducer`, and Zustand active-session store.

Unified project commands (also wrapped in `Makefile`):

```bash
npm run setup          # sync dependencies, enable .githooks, verify Node
npm run dev            # local dev server (127.0.0.1:30141; PORT=30142 for parallel worktrees)
npm run check          # check:env + arch:check + format:check + lint + typecheck + unit tests
npm run arch:check     # Axiomatic Design layer, cycle, and singleton fitness gate
npm run format         # format changed files with Prettier
npm run lint           # ESLint
npm run typecheck      # TypeScript (tsc --noEmit)
npm test               # unit tests
npm run test:e2e       # Playwright browser regression suite
```

For branch isolation (one branch per worktree), use `npm run wt:new -- <branch>`, `npm run wt:list`, `npm run wt:rm -- <branch>`, and `npm run wt:doctor`. Do not run `npm run build` while `npm run dev` is active.

Documentation index: [docs/README.md](./docs/README.md) (including [ADRs 0001–0010](./docs/adr/), [Internationalization](./docs/i18n.md), [Worktrees](./docs/worktrees.md), and [Release checklist](./docs/release.md)). Contributor/agent handbook: [AGENTS.md](./AGENTS.md).

## Repository Layout

```text
app/             Next.js UI and API routes
components/      React UI components
hooks/           Client state and interaction hooks
lib/             Layered domain logic (kernel/, policy/, storage/, runtime/,
                 workflows/, federation/, sandbox/, scheduler/, client/, ...)
public/          Static assets and PWA files
bin/             CLI entrypoint, Node version guard, and permission hardening
scripts/         Setup, arch:check, format, dev/build guards, and worktree CLI
.githooks/       Versioned Git hooks enabled by `npm run setup`
e2e/             Playwright browser regression and smoke tests
docs/            Knowledge base index, ADRs, and operational guides
```

## Upstream Attribution & License

My pi is forked from [agegr/pi-web](https://github.com/agegr/pi-web) and builds on the [pi coding agent](https://github.com/earendil-works/pi).

Licensed under the [MIT License](./LICENSE).
