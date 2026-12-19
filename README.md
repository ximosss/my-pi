<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/logo-inverse.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./assets/logo.svg" />
    <img src="./assets/logo.svg" width="96" height="96" alt="my-pi logo" />
  </picture>
</p>

<h1 align="center">my-pi</h1>

<p align="center">
  <strong>Yes, another agent harness — a transparent local control plane for pi.</strong>
</p>

<p align="center">
  <a href="https://github.com/ximosss/my-pi/releases"><img src="https://img.shields.io/github/v/release/ximosss/my-pi?color=0f766e" alt="Release" /></a>
  <img src="https://img.shields.io/badge/node-22.19%2B-339933" alt="Node 22.19+" />
  <img src="https://img.shields.io/badge/next.js-16-000000" alt="Next.js 16" />
  <img src="https://img.shields.io/badge/pi--sdk-1.10-2563eb" alt="Pi SDK 1.10" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-green" alt="License: MIT" /></a>
</p>

<p align="center">
  <a href="#design--walkthroughs">Design &amp; Demos</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#capabilities">Capabilities</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#layout">Layout</a> ·
  <a href="./docs/README.md">Docs</a> ·
  <a href="./README.zh-CN.md">中文文档</a>
</p>

---

> Check out [pi-web](https://github.com/agegr/pi-web) first. `pi-web` is a very thin Web UI layer over [pi](https://github.com/earendil-works/pi) — if you mostly live in the `pi` CLI, `pi-web` is already enough. `my-pi` adds the daily infrastructure I actually needed.

`my-pi` is a refactor and extension built on top of `pi-web`, shaped around Codex App and Claude Code workflows while keeping `pi`'s biggest advantage: **open-source transparency and full hackability** without opaque black-box agent behavior.

## Design & Walkthroughs

Where `pi-web` stays a thin UI wrapper around the `pi` CLI, `my-pi` is built around four concrete motivations from daily agent engineering — all demonstrated below on real local repositories and sessions:

### 1. Structured history, zero lock-in

Instead of a flat chronological session list, `my-pi` organizes work with Codex-style **Projects + Recents**, automatic **Git worktree grouping** (e.g., 30 branches & 13 linked worktrees unified under one repo), instant **SQLite WAL search (`⌘K`)**, and in-session **tree branching** — while remaining 100% compatible with `~/.pi/agent` `.jsonl` transcripts.

<p align="center">
  <img src="./assets/demo-01-structured-history.gif" width="100%" alt="my-pi structured history: Projects + Recents, Git worktrees grouping, SQLite WAL search, in-session tree branching, and ~/.pi/agent .jsonl transparency" />
</p>

### 2. Host & OS guardrails

Safety boundaries belong in the host and OS layers rather than prompt instructions alone: fail-closed **host approvals** intersected with optional **OS sandboxes** (Linux Bubblewrap / macOS Seatbelt) across Project defaults and per-session overrides (`off` / `read-only` / `workspace-write` to constrain smaller models while protecting `.git/hooks`, `.git/config`, `.pi`, and `.mcp.json`), paired with **opt-in plugin tool policies**.

<p align="center">
  <img src="./assets/demo-02-guardrails-sandbox.gif" width="100%" alt="my-pi host and OS guardrails: fail-closed approvals, Bubblewrap Project Sandbox workspace-write, per-session override, and opt-in plugin tool policy" />
</p>

### 3. First-class context control & open transparency

Rather than hiding prompts and tool bloat in a black box, `my-pi` treats context as a first-class resource: ephemeral **side conversations (`/side`)**, background **handoffs (`/handoff`)**, persistent **goals (`/goal`)**, **profile-scoped sub-agents (`/subagent`)** with isolated contexts and read-only tool allowlists, plus live inspection of **tool schema token budgets** (toggleable in place down to 0 tools) and the **exact live System Prompt**.

<p align="center">
  <img src="./assets/demo-03-context-control.gif" width="100%" alt="my-pi context control and transparency: slash commands, ephemeral /side conversation, isolated sub-agent runs, tool token budget inspector, and live System Prompt" />
</p>

### 4. Layered local workbench & control plane

Beyond chat, `my-pi` turns `pi` into a layered local engineering workbench: an allow-listed **file explorer** with inline **Git diffs**, a workspace-scoped **PTY terminal (`Ctrl+J`)**, scoped **Skills** (toggled without editing `SKILL.md`), shared Markdown **Sub-agent profiles**, **Scheduled project tasks** with multi-model fan-out, and strict-tunnel **OpenSSH multi-host federation** — backed by an 11-layer lower-triangular architecture (`npm run arch:check`).

<p align="center">
  <img src="./assets/demo-04-workbench-control-plane.gif" width="100%" alt="my-pi layered local workbench: file explorer, inline Git diff, workspace PTY terminal, scoped Skills, Sub-agent profiles, Scheduled tasks, and OpenSSH Connections" />
</p>

## Quick start

Requires **Node.js `>= 22.19.0`** (see [.node-version](./.node-version)) and a local `~/.pi/agent` configuration:

```bash
# 1. Clone and sync dependencies + git hooks
git clone https://github.com/ximosss/my-pi.git && cd my-pi
npm run setup

# 2. Start the local control plane (http://127.0.0.1:30141)
npm run dev
```

For persistent production usage (`npm run build && npm run start`) or running `my-pi` as a standalone macOS Dock app via `launchd` + Safari Web App, see [docs/macos-launchd-safari.md](./docs/macos-launchd-safari.md).

## Capabilities

Everything is built directly over `pi`'s in-process `AgentSession` and persisted in transparent local files under `~/.pi/agent`:

**Workspace, Context & Automation**

| Area                   | Capabilities                                                                                                                                  | Entrypoints & Primitives                                    |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| **History & Projects** | Projects + Recents · Cross-project move & safe `Fork into project` · In-session tree branches · Git worktree grouping · SQLite WAL read index | Sidebar · `BranchNavigator` · `~/.pi/agent/sessions/`       |
| **Context Control**    | Side conversations · Editable continuation handoffs · Hidden persistent goals · Profile-scoped isolated sub-agents (steer / abort / resume)   | `/side`, `/btw` · `/handoff` · `/goal` · `/subagent`        |
| **Prompt & Runtime**   | Extension slash commands & prompt templates · Shared Markdown agent profiles · Live system prompt, tool schema char budget & token inspector  | `/` palette · `~/.pi/agent/agents/*.md` · `.pi/agents/*.md` |
| **Scheduled Tasks**    | Daily & weekly recurring project workflows · Multi-model fan-out · Bounded run history & completion notifications                             | Project Schedules · `lib/scheduler/`                        |

**Security, Policy & Workbench**

| Area                      | Capabilities                                                                                                                                                                                             | Entrypoints & Primitives                                                          |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| **Guardrails & Sandbox**  | Catastrophic-delete hard blocks · Fail-closed host approvals · Optional OS sandbox (`off` / `read-only` / `workspace-write` + network toggle) protecting `.git/hooks`, `.git/config`, `.pi`, `.mcp.json` | macOS Seatbelt · Linux Bubblewrap · [SECURITY.md](./SECURITY.md)                  |
| **Tool & Skill Policy**   | Unified Global / Project / Session control for built-in & plugin tools (opt-in plugins, in-place toggle including 0 tools) · Scoped skill enablement                                                     | `pi-web-tool-policy.json` · `pi-web-skill-policy.json`                            |
| **Multi-Host Federation** | Connect remote `my-pi` hosts over strict loopback-only OpenSSH tunnels (`BatchMode=yes`, `StrictHostKeyChecking=yes`) with remote files & sandboxes kept remote                                          | Settings → Connections · [docs/connections.zh-CN.md](./docs/connections.zh-CN.md) |
| **Local Workbench**       | Allow-listed file browser & uploads · Git diff viewer · Code / Markdown / Image / Audio / PDF / DOCX previews · Workspace-scoped PTY terminals                                                           | Right panel · `Ctrl+J` terminal                                                   |

## Architecture

`my-pi` separates read-only session browsing from active in-process `AgentSession` runtimes and enforces a strictly lower-triangular dependency graph across 11 subsystems (`DP0` → `DP9`, zero file or subsystem cycles, single `globalThis.__myPiKernel` container):

```text
Browser (Zustand + SessionRunFsm + SSE)
  ├── GET  /api/sessions          ──▶ SQLite WAL index + ~/.pi/agent/sessions/*.jsonl
  ├── POST /api/agent/[id]        ──▶ EffectiveSessionPolicy ──▶ in-process AgentSession
  └── GET  /api/agent/[id]/events ◀── live SSE stream + idle grace-window reconciliation
```

Run the full verification gate locally:

```bash
npm run check          # check:env + arch:check + format:check + lint + typecheck + unit tests
npm run arch:check     # lower-triangular layering, cycle, and single-kernel gate
npm run test:e2e       # Playwright browser regression suite
npm run test:terminal  # workspace PTY terminal E2E suite
```

## Layout

```text
app/         Next.js App Router pages & REST/SSE route handlers (sessions, agent, sandbox, schedules, connections, files, terminal)
lib/         Layered domain logic: pi-sdk/ (ACL), kernel/, storage/ (SQLite WAL), policy/, runtime/, workflows/, federation/, sandbox/, client/
components/  React UI workbench (AppShell, SessionSidebar, ChatWindow, SettingsPanel, FileExplorer, FileViewer, TerminalPanel)
hooks/       Client session, streaming, scroll, notice, appearance, and i18n hooks
e2e/         Playwright browser & workspace PTY terminal regression suites
docs/        Architecture Decision Records (ADR 0004–0010) and operational guides
```

## Learn more

- [SECURITY.md](./SECURITY.md) · [docs/README.md](./docs/README.md) · [AGENTS.md](./AGENTS.md) · [docs/macos-launchd-safari.md](./docs/macos-launchd-safari.md) · [docs/connections.zh-CN.md](./docs/connections.zh-CN.md) · [MIT License](./LICENSE)
