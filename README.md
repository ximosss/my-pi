# my-pi

[中文文档](./README.zh-CN.md) | [Security Policy](./SECURITY.md) | [Docs Index](./docs/README.md)

> Yes, another agent harness, but my own (really)

> Check out [pi-web](https://github.com/agegr/pi-web) first. `pi-web` is a very thin Web UI layer over [pi](https://github.com/earendil-works/pi) — if you mostly use the `pi` CLI, `pi-web` is already enough. `my-pi` adds a substantial set of infrastructure I wanted for daily agent workflows.

`my-pi` is a refactor and extension built on top of `pi-web`. After using `pi-web` for a while, I drew inspiration from Codex App and Claude Code and shaped it around my own workflow into a fuller, modern local control plane.

For people who like controlling the exact mechanics of their coding agent, `pi`'s biggest advantage is open-source transparency. Codex App and Claude Code pack in too much opaque behavior and are hard to customize. If you want a capable, transparent coding agent, `pi` is the best foundation — paired with a Web UI tailored to how you actually work.

## Core Pillars

### 1. Organizing Conversation History

Structured history management inspired by Codex App's **Projects + Recents** model:

- **Projects & Recents**: Register explicit local or remote projects with project membership decoupled from session `cwd`. Global quick chats stay in Recents while project work stays grouped cleanly.
- **Move & Safe Fork**: Move compatible sessions across projects, or safely `Fork into project` when `cwd` differs while preserving the original conversation.
- **Branches & Git Worktrees**: In-session tree branching, independent forks, and automatic grouping across linked Git worktrees — backed by a rebuildable SQLite WAL read-model index (`node:sqlite`) while remaining 100% compatible with `pi`'s `~/.pi/agent` `.jsonl` transcripts.

### 2. Security Guardrails & OS Sandbox

Enforce boundaries at the host and OS layers instead of relying solely on prompt instructions:

- **Hard Blocks & Host Approval Guard**: Catastrophic root/home/disk deletion commands are hard-blocked; high-risk reads/writes outside the workspace, credential access, destructive Git commands, privilege escalation, installs, and outbound transfers require explicit browser approval (fail-closed on timeout or missing UI).
- **Optional OS Sandbox (`workspace-write` for smaller models)**: Linux Bubblewrap and macOS Seatbelt isolation with Project defaults and per-session overrides (`off` / `read-only` / `workspace-write` + network toggle) — ideal for constraining smaller models or untrusted tasks to workspace writes while protecting `.git/hooks`, `.git/config`, `.pi`, and `.mcp.json`.
- **Hardened Local Control Plane**: Loopback-only (`127.0.0.1:30141`) by default, mandatory `PI_WEB_PASSWORD` on non-loopback binds, nonce CSP, and `0700`/`0600` local data permissions. See [SECURITY.md](./SECURITY.md).

### 3. Context Control

Treat context budget, tool schemas, and parallel exploration as first-class primitives:

- **Side Conversations (`/side`, `/btw`)**: Open an ephemeral side-by-side fork in the right panel for quick questions without polluting the main chat; closing aborts and deletes it.
- **Session Handoff (`/handoff`)**: Generate an editable continuation summary and launch a clean successor session in the background while keeping the source session active.
- **Persistent Session Goals (`/goal`)**: Store session objectives as hidden metadata injected into model context without cluttering the transcript.
- **Built-in Sub-agents (`/subagent`)**: Profile-scoped isolated sub-agents (tool allowlists, model, thinking level, skill/extension toggles) with background runs, live steering, abort, and resume.
- **Unified Tool Control & Scoped Skills**: Manage built-in and plugin tools uniformly across Global / Project / Session scopes (plugin schemas are opt-in by default; per-session edits including 0 tools apply in place without restart), plus global/project skill enablement to keep unused schemas and instructions out of context.

### 4. Prompt Management

- **Slash Commands & Prompt Templates**: Browse and invoke `pi` extension commands, prompt templates, and skills directly from the `/` palette.
- **Reusable Sub-agent Profiles**: Author global (`~/.pi/agent/agents/*.md`) and project (`.pi/agents/*.md`) Markdown frontmatter profiles shared cleanly across `pi` runtimes.
- **Live Runtime Inspection**: Inspect the effective System Prompt, active tool definitions and schema char budget, context usage, and compaction details for any session.

### 5. Scheduled Tasks

- **Recurring Project Tasks**: Run daily or weekly project workflows (code audits, idea radar, weekly digests) directly from `my-pi`.
- **Multi-model Fan-out & History**: Execute a single task across multiple models with bounded run history and completion notifications.

### Additional Workbench Features

- **SSH Multi-Host Federation**: Connect to remote `my-pi` instances over strict loopback-only OpenSSH tunnels (`BatchMode=yes`, `StrictHostKeyChecking=yes`) and manage remote projects in the same sidebar while keeping files, credentials, and sandboxes on the remote host. See [docs/connections.zh-CN.md](./docs/connections.zh-CN.md).
- **Workspace Files, Git Diffs & Terminals**: Allow-listed file browser/uploader, Git diff viewer, previews for code/Markdown/images/audio/PDF/DOCX, and workspace-scoped PTY terminals (`Ctrl+J`).

---

## Quick Start

### Requirements

- Node.js `>= 22.19.0` (see [.node-version](./.node-version))
- Local `pi` configuration (shares `~/.pi/agent` settings, credentials, and session transcripts)

### Run from Source

```bash
git clone https://github.com/ximosss/my-pi.git
cd my-pi
npm run setup
npm run dev
```

Open `http://127.0.0.1:30141` (override port with `PORT=30142 npm run dev`).

### Production Build & Persistent Deployment

```bash
npm run build
npm run start
```

On macOS, you can run `my-pi` as a standalone Dock app via `launchd` + Safari Web App — see [docs/macos-launchd-safari.md](./docs/macos-launchd-safari.md).

### Development Commands

```bash
npm run check          # Full gate: check:env + arch:check + format:check + lint + typecheck + test
npm run arch:check     # Lower-triangular architecture, zero-cycle, and single-kernel check
npm test               # Unit tests
npm run test:e2e       # Playwright browser E2E suite
npm run test:terminal  # Workspace terminal PTY E2E suite
```

---

## Documentation

See [docs/README.md](./docs/README.md) for the complete index:

- [SECURITY.md](./SECURITY.md) — Security model, boundaries, and vulnerability reporting
- [docs/macos-launchd-safari.md](./docs/macos-launchd-safari.md) — macOS LaunchAgent + Safari Dock app guide
- [docs/connections.zh-CN.md](./docs/connections.zh-CN.md) — SSH remote multi-host connections guide
- [docs/skill-scopes.md](./docs/skill-scopes.md) — Scoped skill enablement policy
- [docs/adr/](./docs/adr/) — `my-pi` Architecture Decision Records (ADR 0004–0010)
- [AGENTS.md](./AGENTS.md) — Contributor handbook, layering rules, and key design traps

---

## Contributors

- **ximosss** ([@ximosss](https://github.com/ximosss)) — Design, workflow architecture, and core development
- **Antigravity** — AI pair engineering, architecture refactoring, testing, and security audits

## Attribution & License

`my-pi` is refactored and extended from [agegr/pi-web](https://github.com/agegr/pi-web) (MIT License) and built on the [pi coding agent](https://github.com/earendil-works/pi).

Licensed under the [MIT License](./LICENSE).
