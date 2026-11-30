# Unified Tool Control Layer

## Context

Pi has no built-in MCP client and instead connects to external resources and services through plugins (extensions). Previously, Pi Web managed tools through two separate mechanisms:

1. A hardcoded first-party preset list (`none` / `read-only` / `default` / `full`) stored in `pi-web:tool-selection` that rejected extension tool names.
2. `withExtensionTools()` in `lib/rpc-manager.ts`, which unconditionally injected every plugin-registered tool's description, JSON schema, prompt snippet, and prompt guidelines into every non-empty session.

This caused context bloat whenever plugins were installed, prevented per-project or per-session control over plugin tools, and coupled `0 tools` to a special resource-unloading `Chat only` mode that tore down and rebuilt the session wrapper.

## Decision

Replace the legacy preset-based tool selection with a single, flat **Unified Tool Control Layer** governing every built-in and plugin tool identically:

1. **Flat tool model (`lib/tool-types.ts`)**: All tools discovered from Pi built-ins and loaded extensions/plugins are controlled by one unified mechanism. Source metadata (`sourceInfo`) is used only for UI grouping and display, never for privileged bypasses.
2. **Global + Project default policy (`lib/tool-policy.ts`, `app/api/tools/route.ts`)**:
   - Persisted atomically in `<getAgentDir()>/pi-web-tool-policy.json` (`0600`).
   - Core coding tools (`read`, `bash`, `edit`, `write`) default to enabled; extra built-in tools (`grep`, `find`, `ls`, `powershell`) and newly discovered plugin tools default to disabled (`defaultPluginEnabled: false`, opt-in) so plugins never inject schemas unless explicitly enabled globally, per project, or per session.
   - Project overrides (`inherit` / `enabled` / `disabled`) are keyed by canonical `resolveProject()` root so linked worktrees share one policy.
3. **Per-session selection (`lib/session-tool-selection.ts`)**:
   - Stored in `my-pi:tool-selection` custom entries (`{ version: 1, tools: string[] | null }`).
   - Absent or `null` inherits the effective Global + Project policy (and picks up changes on `reload`).
   - Any explicit `string[]` (including `[]` or plugin-only combinations) applies **in place** via `AgentSession.setActiveToolsByName()`.
   - **`0 tools` (`[]`) simply exposes zero tool schemas to the model** without unloading extensions/skills or rebuilding the session wrapper. (Subagent profiles continue to manage their own profile-scoped resource isolation.)
4. **Runtime enforcement (`lib/tool-control-extension.ts`)**:
   - A hidden host inline extension (`my-pi-tool-control`) is pinned last in the extension pipeline via `ensureToolControlExtensionLast()`.
   - `before_agent_start` strips any disallowed tool that a third-party extension attempts to re-enable.
   - `tool_call` fails closed if a disabled tool is invoked.
5. **Unified UI**:
   - **Settings → Tools** (`components/ToolsConfig.tsx`) configures Global defaults, Project overrides, and `defaultPluginEnabled`, showing approximate schema token footprint per tool.
   - **Top Tools panel** (`components/ToolDefinitionsPanel.tsx`) and **Composer controls** (`components/ChatInput.tsx`) manage the current session's active built-in and plugin tools directly, with batch convenience actions (`Core coding`, `Disable all`, `Reset default`) that remain pure UI shortcuts rather than backend presets.
   - **Scheduled tasks** (`lib/scheduler/`) replace `toolPreset` with optional `toolNames?: string[]` (inheriting the project's effective tool policy when omitted).

## Consequences

- Installed plugins no longer pollute every session's prompt/schema budget by default.
- Users can compose arbitrary tool sets (for example, `bash` only, plugin-only, or zero tools) in place without restarting sessions.
- Legacy `lib/tool-presets.ts`, `lib/chat-only.ts`, and `withExtensionTools()` are removed.
- Subagent profile resource snapshots and `excludeTools` invariants for `side`/`subagent` sessions remain intact.
