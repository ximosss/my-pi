# Session-scoped goals

## Status

Accepted for the first My pi goal workflow.

## Decision

A goal belongs to one persisted session. It is not project-global and it is not
shared mutable state between related sessions. The current value is reconstructed
from the latest valid `my-pi:goal` custom entry.

Each entry is a versioned, self-contained snapshot with an action (`set`, `pause`,
`resume`, `complete`) and these fields:

- `version: 1`
- `goalId`
- `objective`
- `status: active | paused | completed`
- `createdAt`, `updatedAt`, and optional `completedAt`
- optional `inheritedFromSessionId`

Clearing appends a versioned `clear` tombstone instead of rewriting the JSONL.
Malformed entries are ignored. Mutations may include `expectedUpdatedAt`; a stale
writer receives `409` and the current value. Writes are synchronous after session
resolution, so requests in one server process cannot interleave between the
compare and append steps.

An active objective is injected as a hidden custom message into model context for
each provider request. It is not inserted into the visible transcript or persisted
as a chat message. Paused and completed goals are UI metadata only.

## Commands and UI

`/goal` reports the current value. `/goal <objective>` creates or edits it.
`/goal edit <objective>`, `/goal pause`, `/goal resume`, `/goal complete`, and
`/goal clear` perform the corresponding explicit operation. The composer shows a
card for the current goal with the same controls.

Goal changes are rejected while the session is running. This prevents an update
from changing model context halfway through a tool loop. Empty/transient sessions
must first become persisted sessions. Side conversations cannot own or mutate a
goal.

## Relationship rules

- **In-session branches:** the goal is session metadata and therefore applies to
  every branch. Branch navigation does not roll it backward.
- **Fork and clone:** an active or paused goal is copied as a new independent goal
  with a new `goalId` and `inheritedFromSessionId`. Completed goals are not copied.
- **Handoff:** the same active/paused inheritance rule applies. The successor may
  edit or finish its copy without changing the source session.
- **Side conversation:** inherited goal entries from the fork are immediately
  cleared. Goal context is also excluded at runtime.
- **Subagent:** a child does not inherit the goal as its own objective. The
  subagent's explicit delegated task remains authoritative. Its metadata records
  `parentGoalId` at dispatch time for navigation and future result grouping.

## Consequences

Append-only snapshots make recovery and forward migration straightforward and do
not require a second registry. Session-level state means project-wide goals and
cross-session aggregate progress remain out of scope. Token/time budgets and
model-driven completion are also intentionally deferred; completion is currently
an explicit user operation.
