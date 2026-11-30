# Pi Web - Development Notes

## Quick Start & Unified Commands

Always use the fixed project entry points (`package.json` scripts, also wrapped in `Makefile`):

```bash
npm run setup          # sync dependencies (npm ci if drifted), enable .githooks, verify Node
npm run dev            # local dev server (127.0.0.1:30141; override with PORT=30142)
npm run check          # full gate: check:env + format:check + lint + typecheck + test
npm run format         # format changed files with Prettier (format:check to verify only)
npm run lint           # ESLint across the repository
npm run typecheck      # TypeScript strict type check (tsc --noEmit)
npm test               # unit tests (app/bin/components/hooks/lib/public/scripts)
npm run test:e2e       # Playwright browser regression suite (requires no active dev lock)
```

Equivalent `make` targets exist (`make setup`, `make dev`, `make check`, `make test`, `make wt-list`, `make wt-doctor`, `make help`).

**Never run `next build` during dev** — it pollutes `.next/` and breaks `npm run dev`. `npm run build` runs `scripts/guard-build.mjs` to block accidental builds while a `next dev` process holds `.next/dev/lock`.

### Version Control & Worktree Discipline

Follow **one branch = one worktree** under `<repo>-worktrees/<sanitized-branch>`:

```bash
npm run wt:list                             # inspect worktrees and unassigned local branches
npm run wt:new -- feat/my-change [base]     # create/attach a dedicated worktree
npm run wt:rm -- feat/my-change             # remove a finished worktree (add --delete-branch)
npm run wt:doctor                           # audit branch/worktree layout and git hooks
```

- Keep the primary checkout on the main integration branch (`my-pi` / `main`) whenever practical; start feature/fix branches in dedicated worktrees.
- When running multiple worktrees concurrently, pass a distinct port (`PORT=30142 npm run dev`).
- Git hooks live in `.githooks/` (`pre-commit`: staged Prettier + ESLint + private-dir guard; `pre-push`: `check:env` + `typecheck` + `test`; `post-checkout`/`post-merge`: stale-dependency reminder) and are enabled automatically by `npm run setup`.

### Dev server troubleshooting

- Before starting a server, `npm run dev` (`scripts/dev.mjs`) checks environment parity and port availability. You can still inspect listeners with `lsof -nP -iTCP:30141 -sTCP:LISTEN` and reuse an existing healthy dev process. A second `next dev` for the same checkout cannot use a different port because both processes contend for `.next/dev/lock`.
- A browser-only `Module ... factory is not available` overlay usually means that tab has a stale Turbopack/HMR graph; it does not prove the server or source is broken. First call the browser's explicit reload action, then compare the current server log and a direct HTTP/API request.
- Restart only after the failure reproduces from a fresh page and the server-side checks also fail. Stop the exact dev process gracefully, move `.next` into a `mktemp -d` backup, and restart with `npm run dev`.
- Do not use `next dev --webpack` as a fallback. This repository's development graph can fail on `undici` imports such as `node:console`; development is expected to use Turbopack.
- Next.js maintains the generated `BEGIN:nextjs-agent-rules` block at the bottom of `AGENTS.md` whenever `next dev` starts; keep that block committed so `git status` stays clean.

---

## Architecture

```
Browser                Next.js Server              AgentSession (in-process)
  │                        │                               │
  ├─ GET /api/sessions ────▶ reads ~/.pi/agent/sessions/   │
  ├─ GET /api/sessions/[id] reads .jsonl file directly     │
  ├─ GET /api/agent/running ───────▶ running id snapshot   │
  │                        │                               │
  ├─ send message ─────────▶ POST /api/agent/[id]          │
  │                        │   startRpcSession() ─────────▶│ createAgentSession()
  │                        │   session.send(cmd) ─────────▶│ session.prompt()
  │                        │                               │
  ├─ SSE connect ──────────▶ GET /api/agent/[id]/events    │
  │                        │   session.onEvent() ◀─────────│ session.subscribe()
  │◀── data: {...} ─────────│                               │
```

**Session browsing** (read-only): reads `.jsonl` files through SDK `SessionManager` helpers and `lib/session-reader.ts` — no AgentSession created.  
**Sending a message**: `startRpcSession()` in `lib/rpc-manager.ts` creates an AgentSession in-process.

---

## Repository Map & Knowledge Base

See [docs/README.md](./docs/README.md) for the complete index of ADRs (`docs/adr/0001`–`0008`), feature guides, and E2E scripts, and [CONTEXT.md](./CONTEXT.md) for core domain terminology.

```text
app/api/        Next.js route handlers (sessions, agent/SSE, auth, models, plugins, skills,
                projects, schedules, sandbox, subagents, connections, files, terminal, worktrees)
lib/            Server & shared domain logic:
                  rpc-manager.ts, session-reader.ts, session-list-scanner.ts, session-sandbox.ts,
                  sandbox/, projects.ts, worktree.ts, file-access.ts, path-security.ts,
                  model-scope.ts, provider-listing.ts, skill-policy.ts, subagent-settings.ts,
                  tool-presets.ts, session-defaults.ts, normalize.ts, agent-client.ts, types.ts
components/     React UI (AppShell, SessionSidebar, ChatWindow, ChatInput, MessageView,
                SettingsPanel, FileExplorer, FileViewer, TerminalPanel, TabBar, BranchNavigator)
hooks/          Client hooks (useAgentSession, useChatAppearance, useAudio, useTheme, useI18n, …)
bin/            Published CLI entrypoint, Node version guard, and postinstall sync scripts
scripts/        Developer automation (setup, dev, guard-build, check-env, format, worktree)
.githooks/      Versioned Git hooks (pre-commit, pre-push, post-checkout, post-merge)
e2e/            Playwright regression and smoke test scripts (see e2e/README.md)
docs/           Knowledge base index (docs/README.md), ADRs (docs/adr/), and operational guides
```

---

## Key Design Decisions & Traps

### AgentSession lifecycle (`lib/rpc-manager.ts`)

- One `AgentSessionWrapper` per session id, keyed in `globalThis.__piSessions`
- `globalThis` survives Next.js hot-reload; plain module-level Map does not
- Idle timeout: 10 minutes. Concurrent `startRpcSession()` calls share a single start Promise (`globalThis.__piStartLocks`)

### Fork must destroy the wrapper immediately

`AgentSession.fork()` **mutates the wrapper's inner state in-place** — after fork, `inner.sessionId` is the _new_ session's id. If the wrapper stays alive in the registry under the old id, the next request gets the already-forked state and subsequent forks produce a corrupt `parentSession` chain.

**Fix**: `send("fork")` captures `newSessionId`, then calls `this.destroy()` before returning. The next request for the original session reloads a clean AgentSession from the original file.

### Three kinds of branching — don't confuse them

- **Fork** ("New session" on user message): creates a new independent `.jsonl` file. Shown as a child in the sidebar tree via `parentSession` header field.
- **In-session branch** ("Edit from here" / BranchNavigator): calls `navigate_tree` within the same file. Multiple entries share the same `parentId`. Switching between them calls `/api/sessions/[id]/context?leafId=`.
- **Side conversation** (`/side` or `/btw`): creates a temporary independent fork of the active branch and renders it in the right panel without replacing or modifying the main chat. `my-pi:side-relation` keeps it out of Projects/Recents; closing aborts and deletes it. Side wrappers exclude subagent control tools and do not inherit temporary approval grants. See `docs/adr/0004-side-conversations.md`.

### Session files can be fully rewritten

`parentSession` in the header is **display metadata only** — has zero effect on chat content. Safe to `writeFileSync` the entire file (pi does this itself during migrations). Used when cascade-reparenting children on delete.

### ToolCall field normalization

Pi stores toolCall blocks as `{type:"toolCall", id, name, arguments}` but `ToolCallContent` uses `{toolCallId, toolName, input}`. `normalizeToolCalls()` in `lib/normalize.ts` handles this — called in both `session-reader.ts` (file load) and `handleAgentEvent` in `hooks/useAgentSession.ts` (streaming).

### New session tool preset

Tool names are passed at session creation (`POST /api/agent/new` -> `toolNames[]`) and persisted in versioned `pi-web:tool-selection` custom entries. No entry means a legacy session and keeps Pi's default behavior; an empty array means Chat only. Chat only resolves before services are created, loads no extensions/skills/prompts/themes, and replaces Pi's base prompt with the ordered contents of Pi's discovered context files. Crossing the Chat-only boundary rebuilds the wrapper; changing between nonempty presets updates it in place. Subagents persist their active tools plus profile-level skill and extension loading switches in `resourceSnapshot`; loaded extensions cannot expose the reserved `Agent`, `get_subagent_result`, or `steer_subagent` tools to a subagent. See `docs/adr/0002-chat-only-tool-selection.md`.

Global New (including Ctrl+Alt+N) allocates an independent local `~/pi-chats/<uuid>` workspace and creates an unassigned Recent chat, never inheriting the previously selected cwd. New independent chats persist a Sandbox-off snapshot before tool creation. Fresh sessions default to Full Access approval; explicitly enabled Sandbox policies still fail closed when backends are unavailable. Project + continues to use the Project root. Existing chats are not migrated.

Fresh-session composers always start with the Default tool preset. Existing sessions restore their persisted/live `get_tools` state and are never reset to that default.

### Model defaults for new sessions

`GET /api/models` returns `defaultModel` read from `~/.pi/agent/settings.json`. `ChatWindow` pre-selects this on mount for new sessions. Explicit browser model/thinking selections are applied atomically during AgentSession construction, then `lib/startup-preferences.ts` persists their effective values without replaying `set_model`/`set_thinking_level`; implicit `enabledModels` fallbacks and thinking pins are not persisted.

### `enabledModels` scoping

The `enabledModels` setting uses pi's `--models` syntax: minimatch globs against `provider/modelId` or a bare `modelId`, fuzzy matching for non-glob patterns, and an optional `:thinkingLevel` suffix. Never compare those patterns as literal strings — `lib/model-scope.ts` delegates to the SDK's `resolveModelScopeWithDiagnostics()` so pi-web and the TUI agree on the visible model list, and falls back to all available models when patterns resolve to nothing. `startRpcSession()` resolves that scope before creating an AgentSession and passes the selected initial model, thinking pin, and SDK-native `scopedModels` atomically; `GET /api/models` reuses the helper only for selector data, `thinkingLevelPins`, and `modelScopeWarnings` display.

### SSE reconnect on page refresh mid-stream

On `ChatWindow` mount, `GET /api/agent/[id]` is called. If `state.isStreaming === true`, SSE is reconnected automatically. `thinkingLevel` and `isCompacting` are also synced from this response.

### Compaction SSE events

Newer pi emits `compaction_start` / `compaction_end`; older versions emitted `auto_compaction_start` / `auto_compaction_end`. `handleAgentEvent` accepts both sets to keep `isCompacting` in sync. Manual compact is a blocking POST — the button stays disabled until the response returns.

### Running state polling + reconciliation

- The sidebar polls `/api/agent/running` every 2.5 seconds while the tab is visible and pauses polling in background tabs. The session-list response remains the initial fallback.
- `useAgentSession` treats per-session SSE as primary for chat events and opens it before each prompt. `prompt_done` completes the current UI stage and notification immediately, but the idle SSE stays open for a 30-second grace window and is reused by the next prompt. `agent_start` cancels that close timer; `agent_settled` finishes extension-injected runs that have no wrapper-level `prompt_done` and starts a fresh grace window. Do not close on the first `agent_end`: retries, compaction, and extension-queued messages can continue the same logical prompt.
- While a run is active, `useAgentSession` periodically calls `GET /api/agent/[id]` and also reconciles on `visibilitychange`/`online`. This fixes missed terminal events from background tabs or half-open connections.
- Prompt runs use a monotonic run id; late SSE or slow reconciliation responses from an old run must be ignored so they cannot resurrect stale streaming bubbles.

### Worktrees and project grouping

- `lib/worktree.ts` resolves linked worktree top-levels back to the main repo `projectRoot`; `listAllSessions()` attaches that to each `SessionInfo` so all worktrees for one repo are grouped together in the sidebar.
- Worktree operations are served by `/api/worktrees` and guarded by the same allowed-root rules as `/api/files`.
- New worktrees are created under `<repoRoot>-worktrees/<sanitized-branch>`. Existing branches are reused; otherwise `git worktree add -b` creates the branch.
- Removing a dirty worktree returns `409` with `{ dirty: true }` so the UI can ask before retrying with `force`.
- Sessions whose cwd points at a removed worktree are inferred back into the main project instead of becoming a phantom project row.
- git prints POSIX-style absolute paths even on Windows, so every path read out of git goes through `toNativePath()` (`lib/paths.ts`) before it is compared or returned. Compare paths with `samePath()`, never `===` — raw equality made `isTopLevel` permanently false on Windows and hid the worktree switcher entirely. Branch names are not paths and must keep their forward slashes. Browser code cannot apply Node path rules, so `/api/worktrees` resolves `currentWorktreePath` server-side; the sidebar must use that identity for highlighting and removal fallback.

### File access allow-list

- `/api/files` is intentionally not a general filesystem browser. Allowed roots come from session cwds, their resolved project roots, legacy `~/pi-cwd-*`, individual `~/pi-chats/<uuid>` workspaces, and roots explicitly added with `allowFileRoot()`.
- `/api/cwd/validate`, `/api/default-cwd`, and `/api/worktrees` call `allowFileRoot()` when they make a new location browsable.
- Allowed roots are stored slash-normalized, but that is a Set-key convention, not a correctness requirement: `isPathWithinRoots()` (`lib/path-security.ts`, the single implementation behind `isFilePathAllowed()`) re-resolves and case-folds both sides, so either path form authorizes correctly. Keep that one implementation — it is the security boundary.

### Plugins and skills

- `/api/plugins` uses pi's `SettingsManager` + `DefaultPackageManager` for global/project package install, remove, update, enable, and disable. Disabling writes empty `extensions/skills/prompts/themes` arrays for that package entry.
- `/api/skills` uses `DefaultResourceLoader` so settings paths, package skills, and project `.agents/skills` are listed the same way the runtime sees them.
- Skills enablement uses global defaults plus project inherit/on/off overrides in `<getAgentDir()>/pi-web-skill-policy.json`; `lib/skill-policy.ts` filters SDK resources for main sessions and subagents on creation/reload without editing source files. The management catalog retains disabled skills. The Advanced auto-discovery control still edits only `disable-model-invocation` in `SKILL.md`; keep that surgical so user formatting survives. See `docs/skill-scopes.md`.
- `/api/skills/install` shells through `npx skills add ... --agent pi`; project installs run with the selected cwd.

### Built-in subagents

- The global `builtInEnabled` switch is persisted in `~/.pi/agent/agents/settings.json` and defaults to `false` when the file or field is absent. Malformed settings fail closed; atomic updates preserve unknown fields.
- The inline built-in extension factory is always present so reloading an existing wrapper can apply setting changes, but it registers no tools while disabled. After changing the switch, the user must explicitly reload the current session.
- When enabled, only a recognized legacy `pi-subagents` extension that registers any reserved tool (`Agent`, `get_subagent_result`, or `steer_subagent`) is removed. Unrelated extensions remain loaded, and resolved conflict diagnostics are discarded.
- Runtime `Agent` dispatch checks the setting again so a stale tool call cannot start a subagent after the feature is switched off.
- See `docs/adr/0003-built-in-subagent-toggle.md` for the precedence and persistence rationale.
- Agent profile files (`~/.pi/agent/agents/*.md`, project `.pi/agents/*.md`) are shared with other runtimes, so a save round-trips the frontmatter keys this app does not own (`name`, `allowed_subagents`, `exclude_extensions`, `disallowed_tools`, …) and carries foreign `ext:` tool selectors through. Managed keys are exactly `description`, `display_name`, `tools`, `load_skills`, `load_extensions`, `enabled`, `inherit_context`, `run_in_background`, `model`, `thinking`, `max_turns`.
- The `skills` / `extensions` spellings pi-subagents reads are seeded on first save and kept in step while they are booleans; a hand-authored whitelist such as `extensions: pi-advisor-flow` is never rewritten, and the two flags fall back to those aliases when `load_skills` / `load_extensions` are absent.

### Auth and model config

- `ModelsConfig` combines models from `~/.pi/agent/models.json` with provider auth status from pi's `AuthStorage`/`ModelRegistry`.
- Provider listing is capability-driven, never id-driven: `lib/provider-listing.ts` decides membership from `auth.apiKey.login` / `auth.oauth` plus the stored credential type, so dual-auth providers (anthropic and github-copilot today — which providers declare both changes between SDK releases, so never assume it from an id) appear exactly once and never fall through both lists (#309). `lib/provider-listing-runtime.ts` adapts `ModelRuntime` to those pure helpers.
- auth.json holds **one** credential per provider and `ModelRuntime.logout()` deletes whichever it is. The delete routes therefore use `removeStoredCredentialIfType()` to compare and delete under the same file lock used by pi's auth storage. `ModelsConfig` also refreshes _both_ provider lists after any auth change — refreshing one leaves a dual-auth provider rendered twice.
- OAuth/device-code/manual-code flows are streamed by `GET /api/auth/login/[provider]`; manual code responses POST back with a short-lived token stored in `globalThis.__piLoginCallbacks`.
- API-key routes store and remove keys through `AuthStorage`. Status endpoints must never return the raw key.
- The model test route is `app/api/models-config/test/route.ts`; `app/api/models/test/` is not a real route.

### Optional Sandbox

- Newly registered local Projects and legacy Projects with no stored setting default to Sandbox off. Explicitly configured Project and Chat policies are preserved. Project settings provide the default mode/network policy; persisted Chat overrides can select inherit/off/read-only/workspace-write.
- Sandboxed Bash/PowerShell commands are auto-allowed because the OS boundary enforces filesystem/network access; catastrophic operations remain hard-blocked. With Sandbox off, risk-based approval prompts still apply.
- Workspace-write protects only the core authority-bearing Project paths `.git/hooks`, `.git/config`, `.pi`, and `.mcp.json`; `.gitmodules`, Husky hooks, shell/package-manager config, and IDE settings/tasks remain writable. Critical deletion guards cover roots, home, system top-level paths, workspace roots/parents, and unguarded variable-derived targets; `${VAR:?}` is the accepted non-empty shell guard.
- Linux uses Bubblewrap and macOS uses Seatbelt (`sandbox-exec`). Enabled policies expose persistent host `/tmp`/`$TMPDIR` scratch roots across tool calls, except when that broad root contains the Project itself; backend probing launches a real minimal sandbox and enabled policies fail closed when unavailable.
- Policy changes are rejected during active runs, rebuild affected Agent wrappers, close related terminals, and invalidate file-index state.
- Explorer/file APIs require the active `sessionId` so Chat overrides cannot be confused with Project defaults or lent across workspaces.
- Approval is intersected with Sandbox policy and can never widen it. Built-in subagents inherit and isolated worktrees narrow the parent policy.
- Package/plugin/skill administration is user-initiated control-plane work, not Chat Sandbox work.
- Security statement: Sandbox protects built-in tools and commands. Third-party extensions execute in the Pi Web process and may not be fully isolated.
- See `docs/adr/0007-project-and-chat-sandbox.md`.

### Completion sound

- `hooks/useAudio.ts` stores the toggle in `localStorage` as `pi-sound-enabled` and reuses one `AudioContext`.
- Browser autoplay policy means sound must be unlocked from a user gesture; `ChatInput` calls the unlock hook from interactive controls, and `ChatWindow` plays the tone from `onAgentEnd`.

### Exported session HTML

- `/api/sessions/[id]/export` delegates to pi's export helper, then patches recursive tree helpers in the generated HTML to iterative versions so very deep linear sessions do not overflow the browser call stack.

## Pi Session File Format

Location: `~/.pi/agent/sessions/<encoded-cwd>/<timestamp>_<uuid>.jsonl`

```jsonl
{"type":"session","version":3,"id":"<uuid>","timestamp":"...","cwd":"/path","parentSession":"/abs/path/to/parent.jsonl"}
{"type":"model_change","id":"<8hex>","parentId":null,"provider":"zenmux","modelId":"claude-sonnet-4-6","timestamp":"..."}
{"type":"message","id":"<8hex>","parentId":"<8hex>","message":{"role":"user","content":"..."}}
{"type":"message","id":"<8hex>","parentId":"<8hex>","message":{"role":"assistant","content":[...],...}}
{"type":"message","id":"<8hex>","parentId":"<8hex>","message":{"role":"toolResult","toolCallId":"...","content":[...]}}
{"type":"compaction","id":"<8hex>","parentId":"<8hex>","summary":"...","firstKeptEntryId":"<8hex>","tokensBefore":N}
{"type":"session_info","id":"...","parentId":"...","name":"user-defined name"}
```

`entryIds[]` in `SessionContext` is a parallel array to `messages[]` — maps each displayed message back to its `.jsonl` entry id, used for fork and navigate_tree calls.

---

## CSS Variables (`app/globals.css`)

```
--bg --bg-panel --bg-hover --bg-selected --border
--text --text-muted --text-dim
--accent --user-bg --tool-bg
--font-mono
```

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
