# Decoupled Kernel Substrate, Event-Driven Invalidation, and Pure Policy Layer

## Context

An Axiomatic Design audit of the codebase identified severe structural coupling across both backend and frontend layers:

1. **11 bidirectional subsystem dependency cycles** at the domain level (despite zero file-level TypeScript cycles), centered around a 7-subsystem coupled core (`rpc-manager`, `session-reader`, `sandbox/security`, `tools/skills/plugins`, `subagents`, `projects/worktrees/files/terminals`, `models/auth`).
2. **28 scattered `globalThis.__*` process singletons** with manual, non-transactional cross-module invalidation embedded directly inside Next.js API route handlers (for example, `app/api/agent/[id]/route.ts` and `app/api/projects/[id]/route.ts` directly calling `killTerminalsWithinRoots`, `invalidateFileIndexCache`, `invalidateAllowedFileRootsCache`, and `destroyRpcSessionsForProject`, and `app/api/project-trust/route.ts` directly calling `invalidateModelsCache` and `destroyRpcSessionsForCwd`).
3. **Upward runtime dependencies from policy/security code**: `lib/sandbox/request-policy.ts` imported `lib/rpc-manager.ts` directly just to read live sandbox snapshots, creating a `Runtime <-> Sandbox` cycle.
4. **Monolithic assembly and UI state**: `lib/rpc-manager.ts` (2,750L), `hooks/useAgentSession.ts` (3,051L), `components/AppShell.tsx` (3,092L), `components/ChatInput.tsx` (3,888L), `components/ChatWindow.tsx` (2,885L), and `components/SessionSidebar.tsx` (2,910L) fuse orthogonal functional requirements into single modules.

## Decision

Adopt a strictly lower-triangular (decoupled, acyclic) layered architecture governed by Axiomatic Design (Independence Axiom + Information Axiom), executed incrementally via the Strangler-Fig pattern across six phases:

### Target Architectural Decisions

- **Layer 0 — Single Kernel Container & Typed Event Bus (`lib/kernel/`)**:
  - Consolidate process-wide runtime coordination under a single `globalThis.__myPiKernel` container (`MyPiKernel`).
  - Provide a typed `KernelEventBus` with HMR-safe keyed subscriptions (`registerSubscriberOnce`) and narrow Layer-0 dependency-inversion ports (`RuntimeGuardPort`, `RuntimeSessionSnapshotPort`).
  - `lib/kernel/` has zero internal dependencies on any other `lib/*` or `app/*` module.
- **Layer 1 — Pure Policy Layer (`lib/policy/`)**:
  - Introduce a pure, stateless `resolveEffectiveSessionPolicy()` combining workspace boundaries, project trust, sandbox policy, approval mode, and tool selection into an immutable `EffectiveSessionPolicy` snapshot before runtime session creation.
  - `lib/policy/` must never import `lib/rpc-manager`, `lib/terminal-manager`, `lib/subagent-runtime`, or `app/*`.
- **Automated Architecture Fitness Check (`scripts/check-arch.mjs`, `npm run arch:check`)**:
  - Run as part of `npm run check` to enforce zero file-level cycles, Layer 0/Layer 1 import boundaries, a strict ratchet on `globalThis.__*` singletons, and a strict ratchet on bidirectional subsystem dependency cycles so resolved cycles can never regress.
- **Planned Subsequent Phases**:
  - **Phase 2**: Decompose `lib/rpc-manager.ts` into `ExtensionUiBridge`, `CommandDispatcher`, `SessionExtensionPipeline`, and `SessionHostPool`, inverting `SubagentOrchestrator` onto `SessionHostPort`.
  - **Phase 3**: Introduce a rebuildable SQLite WAL read-model index (`node:sqlite`, preserving `.jsonl` as the Pi TUI-compatible transcript log) and a unified typed `JsonRepository` base.
  - **Phase 4**: Replace scattered `remoteFetch` branches and regex session-ID rewriting with an explicit `ExecutionHost` abstraction (`LocalExecutionHost` / `SshExecutionHost`) and backward-compatible routing.
  - **Phase 5**: Extract a headless pure-TypeScript `SessionTransportEngine` + `zustand` external store to decompose `useAgentSession`, `AppShell`, `ChatWindow`, `ChatInput`, `SessionSidebar`, and `ModelsConfig`.

## Consequences

- Route handlers (`app/api/agent/[id]`, `app/api/projects/[id]`, `app/api/project-trust`) emit typed domain events instead of reaching across unrelated subsystems for teardown and cache invalidation.
- `lib/sandbox/request-policy.ts` reads live session policy snapshots through the Layer-0 port rather than importing `lib/rpc-manager.ts`, eliminating the `Runtime <-> Sandbox` cycle.
- Every subsequent phase reduces the architecture ratchet baseline monotonically while keeping existing unit and Playwright E2E suites green.

## Maintenance Guardrails (Data & Process Abstraction Infrastructure)

To keep future features from eroding the lower-triangular boundaries:

1. **Typed Kernel State Slots (`createStateSlot<T>` in `lib/kernel/runtime.ts`)**: Never add raw `globalThis` singletons or stringly-typed `peekState("...")` calls in new production modules. Declare a module-private `createStateSlot<T>("...")` handle with an explicit `dispose` callback. Unregistered Layer-0 read ports (`SessionStorePort`, `ProjectRegistryPort`, `SessionHostPort`) fail closed.
2. **Unified Transcript Metadata Codec (`TranscriptMetaCodec<T>` in `lib/storage/transcript-meta-codec.ts`)**: Every new versioned Pi `.jsonl` custom metadata entry must define a `TranscriptMetaCodec` rather than hand-rolling entry loops.
3. **Typed RPC Commands & Declarative Guard Table (`lib/runtime/agent-commands.ts`)**: Add new session commands to the `AgentCommand` discriminated union and `AGENT_COMMAND_POLICIES` table so replacement safety, idle resets, extension waits, and image validation remain declarative.
4. **Structured Policy Transitions (`runPolicyTransition` in `lib/kernel/coordinator.ts`)**: Cross-subsystem configuration mutations (Trust, Project/Session Sandbox) must run through `runPolicyTransition` so teardown errors from `KernelEventBus.emitAsync()` are never silently dropped.
5. **Explicit Federation DTOs (`lib/federation/dto.ts`)**: Known multi-host endpoints translate session IDs through typed DTO adapters inside `SshExecutionHost`; routes never import `remoteFetch` directly.
6. **Transitive Architecture Fitness Gate (`scripts/check-arch.mjs`)**: `npm run arch:check` enforces direct AND transitive runtime lower-triangularity across unclassified helper modules, plus aliased `globalThis` singleton detection.
7. **Pi SDK Anti-Corruption Layer (`lib/pi-sdk/`)**: All production imports of `@earendil-works/pi-*` are encapsulated inside Layer-0 `lib/pi-sdk/` (`env`, `sessions`, `models`, `runtime`, and client-safe `types`) so upstream Pi SDK upgrades isolate breaking changes to one directory (`npm run arch:check` rejects direct `@earendil-works/*` imports anywhere else under `app/`, `lib/`, `components/`, or `hooks/`).
