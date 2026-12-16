# Pi Web / My pi Knowledge Base

Central index of project documentation, architecture decisions, operations runbooks, and verification guides.

## Core Project Docs

| Document                              | Purpose                                                                                            |
| ------------------------------------- | -------------------------------------------------------------------------------------------------- |
| [README.md](../README.md)             | Project overview, fork attribution, quick start, configuration, and dev commands                   |
| [README.zh-CN.md](../README.zh-CN.md) | 简体中文说明、Fork 来源与开发指南                                                                  |
| [SECURITY.md](../SECURITY.md)         | Security model, threat boundaries, and private vulnerability reporting                             |
| [AGENTS.md](../AGENTS.md)             | Agent & contributor handbook: unified commands, worktree discipline, architecture, and key traps   |
| [CONTEXT.md](../CONTEXT.md)           | Ubiquitous domain language (Host Runtime vs Project Command Environment vs Built-in Project Shell) |
| [TODO.md](../TODO.md)                 | `my-pi` branch roadmap, completed milestones, and deferred enhancements                            |

## Architecture Decision Records (`docs/adr/`)

| ADR                                                                                                | Summary                                                                                  |
| -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| [0001-isolate-project-command-environments.md](./adr/0001-isolate-project-command-environments.md) | Strip Next.js host env vars (`PORT`, `NODE_ENV`, `NEXT_*`) from built-in project shells  |
| [0002-chat-only-tool-selection.md](./adr/0002-chat-only-tool-selection.md)                         | Persist empty tool selection as an explicit Chat-only resource policy                    |
| [0003-built-in-subagent-toggle.md](./adr/0003-built-in-subagent-toggle.md)                         | Global built-in subagent activation toggle and legacy extension precedence               |
| [0004-side-conversations.md](./adr/0004-side-conversations.md)                                     | Ephemeral `/side` and `/btw` side-conversation panel forks                               |
| [0005-session-goals.md](./adr/0005-session-goals.md)                                               | Session-scoped goal workflow                                                             |
| [0006-subagent-command-ui.md](./adr/0006-subagent-command-ui.md)                                   | User-launched subagent command and UI controls                                           |
| [0007-project-and-chat-sandbox.md](./adr/0007-project-and-chat-sandbox.md)                         | Fail-closed Bubblewrap/Seatbelt Project and Chat sandbox boundaries                      |
| [0008-ssh-remote-my-pi-connections.md](./adr/0008-ssh-remote-my-pi-connections.md)                 | SSH remote My pi backend connections                                                     |
| [0009-unified-tool-control-layer.md](./adr/0009-unified-tool-control-layer.md)                     | Unified Global/Project/Session tool control layer for built-in and plugin tools          |
| [0010-decoupled-kernel-and-policy-layer.md](./adr/0010-decoupled-kernel-and-policy-layer.md)       | Axiomatic Design decoupled kernel substrate, event-driven invalidation, and policy layer |

## Feature & Subsystem Guides

| Document                                                                    | Topic                                                                            |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| [design-system.md](./design-system.md)                                      | Frontend design tokens, layout grammar, and settings/UI component contracts      |
| [worktrees.md](./worktrees.md) / [worktrees.zh-CN.md](./worktrees.zh-CN.md) | Git worktree sidebar workflow and `<repo>-worktrees/<branch>` convention         |
| [skill-scopes.md](./skill-scopes.md)                                        | Skill installation sources, global/project enablement policy, and auto-discovery |
| [terminal.md](./terminal.md)                                                | Workspace terminal tabs, PTY lifecycle, and cwd isolation                        |
| [file-artifacts.md](./file-artifacts.md)                                    | Copy path and opt-in local Finder/Explorer reveal actions                        |
| [connections.zh-CN.md](./connections.zh-CN.md)                              | Setting up SSH remote My pi connections                                          |
| [local-codex-documents.md](./local-codex-documents.md)                      | Opt-in local Codex document importer and viewer adapter                          |
| [i18n.md](./i18n.md)                                                        | Internal internationalization layer and translation workflow                     |

## Operations, Deployment & Testing

| Document                                             | Topic                                                                            |
| ---------------------------------------------------- | -------------------------------------------------------------------------------- |
| [macos-launchd-safari.md](./macos-launchd-safari.md) | Running My pi as a macOS Dock app via `launchd` + Safari Web App                 |
| [release.md](./release.md)                           | npm & GitHub Release checklist                                                   |
| [e2e/README.md](../e2e/README.md)                    | CI browser regression suite (`npm run test:e2e`) and Playwright trace inspection |

### E2E & Verification Script Inventory (`e2e/`)

| Script                                                         | Invocation                                      | Scope                                                                                          |
| -------------------------------------------------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `e2e/run.mjs`                                                  | `npm run test:e2e`                              | Main CI Playwright regression suite (imports `extension-dialog.mjs` and `chat-appearance.mjs`) |
| `e2e/terminal.mjs`                                             | `npm run test:terminal`                         | Workspace terminal PTY integration test                                                        |
| `e2e/settings-ui.mjs`                                          | `node e2e/settings-ui.mjs`                      | Settings modal layout & navigation checks against a running server                             |
| `e2e/themes.mjs`                                               | `node e2e/themes.mjs`                           | Multi-theme visual & token checks against a running server                                     |
| `e2e/math-rendering.mjs`                                       | `node e2e/math-rendering.mjs <url> <sessionId>` | Read-only KaTeX rendering smoke check                                                          |
| `e2e/chat-attachments.mjs`                                     | `node e2e/chat-attachments.mjs`                 | Attachment upload & preview verification                                                       |
| `e2e/file-actions.mjs`                                         | `node e2e/file-actions.mjs`                     | File artifact copy/reveal verification                                                         |
| `e2e/codex-documents.mjs`                                      | `node e2e/codex-documents.mjs`                  | Opt-in local Codex document integration test                                                   |
| `e2e/deployed-documents.mjs` / `deployed-document-viewers.mjs` | `node e2e/deployed-documents.mjs`               | Deployed document pipeline & viewer checks                                                     |
| `e2e/deployed-skills.mjs`                                      | `node e2e/deployed-skills.mjs`                  | Deployed skill enablement/discovery smoke check                                                |
| `e2e/visualize.mjs`                                            | `node e2e/visualize.mjs`                        | Local static validation of `skills/visualize` HTML/SVG templates                               |
