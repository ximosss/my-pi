# ADR 0006: User-launched subagents

## Status

Accepted

## Context

Pi Web already has a built-in subagent runtime, persistent child sessions, profile discovery, queueing, and steer/abort APIs. The `Agent` tool exposes those capabilities to the model, but users need an explicit `/subagent` workflow and a central place to inspect and control runs.

A second execution system would diverge from the `Agent` tool in profile precedence, isolation, approvals, persistence, and concurrency behavior. Side conversations and subagent sessions also intentionally exclude all subagent control tools.

## Decision

### Runtime and API

User launches call the existing `SubagentController.start()` path. A server helper opens the persisted parent wrapper and supplies its session context; it does not construct a separate agent implementation or bypass the normal tool approval guard.

`POST /api/subagents` accepts a persisted main session id plus a profile, explicit delegated task, context-inheritance choice, and foreground/background choice. It rejects side conversations and subagent sessions. The response returns the persistent child run immediately, including when queueing applies.

The existing `/api/subagents/[id]` endpoint is the state, steer, abort, and resume endpoint. Every mutating action requires the owning main-session id, rejects side/subagent controllers, and verifies child ownership before delegating to the existing controller. Resume reopens the persistent child session and appends a versioned resume snapshot so its latest task, description, background mode, and tool-call relation survive restart.

### Command parsing

- `/subagent` opens the launch dialog.
- `/subagent <profile> <task>` preselects an enabled profile and fills the task.
- Arguments are profile-first. An unknown first token opens the dialog with a validation error; it is not sent to the main model.
- A selected profile without a task opens the dialog and focuses task entry.

The launch dialog uses profile configuration as its source of truth. The first UI exposes only context inheritance and foreground/background, both of which already exist in profile/runtime semantics. It does not add ad-hoc model, tool, skill, or isolation overrides.

### Presentation

The top-bar Agents dropdown is the control center for a main-session family. It shows persistent child sessions and offers **Start subagent** and **Manage profiles**. Starting is unavailable from a side conversation. Selecting a child continues to navigate to its full-width persistent session rather than opening it beside the chat.

Background launch returns control immediately. Foreground launch also uses the same queued runtime, then navigates to the child session so its full transcript and approval UI are visible. User-launched runs do not copy the child transcript into the parent.

The control center exposes status-specific actions: queued runs can be cancelled; running runs can be opened, steered, or aborted; terminal runs can be opened, resumed/retried, or copied. Steer and resume use application dialogs rather than browser prompts. Full child sessions show a breadcrumb and the same lifecycle controls. Agent tool calls render a bounded summary card and poll the child state while it remains active; the full transcript stays in the child session.

### Goals

The existing runtime records the active or paused parent goal id in child metadata. The delegated task remains the child’s only objective; parent goal text is not injected into the child.

## Consequences

- Model-launched and user-launched agents share profile resolution, queue limits, worktree isolation, resource snapshots, and approval behavior.
- A parent session must already be persisted.
- Resume, status actions, breadcrumbs, and live tool-card summaries are UI projections over the same persistent runtime.
- Persisted queued/running markers are treated as interrupted unless the current process has a matching active-run marker; a restart can never leave a phantom live task.
- Copy actions are exposed only when the latest terminal run persisted non-empty result text.
- Side conversations cannot launch or control subagents through either tools or the new UI route.
