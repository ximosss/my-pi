# Project and chat sandbox boundaries

Pi Web provides an optional, fail-closed sandbox for built-in commands and file
operations. It is intended to reduce accidental access outside the active
project and accidental network access. It is not a security boundary around the
Pi Web Node.js process or third-party extensions.

## Scope and threat model

The sandbox covers the SDK shell tool, direct `!` shell commands, terminals, Git
and worktree subprocesses, and shell commands started by built-in subagents. The
same policy also gates built-in `read`, `write`, and `edit` operations, Explorer
file operations and uploads, Git/worktree paths, and subagent input files.

Third-party extensions execute in the Pi Web process and can create their own
subprocesses or access Node.js APIs. They are outside this boundary. The sandbox
also does not defend against a compromised Pi Web process, malicious kernels, or
resource-exhaustion attacks.

## Modes

A policy has a mode, the registered Project primary root, an optional active
worktree root, and one network boolean:

- `off` preserves existing behavior. Existing file allow-lists and approval
  checks still apply. Legacy Projects with no persisted Sandbox setting remain
  off.
- `read-only` exposes the Project/worktree read-only. The host's temporary
  roots remain writable scratch space, matching Codex's `/tmp`/`$TMPDIR`
  convention, so files survive separate tool calls.
- `workspace-write` exposes the Project primary root and active worktree as
  writable, including Git metadata. System/runtime paths required to launch
  programs are read-only and other user directories are not exposed.

Newly registered Projects default to `workspace-write` with network disabled
when the host has an available Sandbox backend. If no backend is available,
registration falls back to `off` and reports a warning so ordinary approval
checks remain active. Existing Projects are not migrated implicitly.

Network is independent of the mode and defaults to disabled when a Project first
enables sandboxing. It is either inherited from the host or denied completely;
there is no host/domain allow-list and approval cannot enable it temporarily.

Linux uses Bubblewrap and macOS uses Seatbelt through `sandbox-exec`. Bubblewrap
binds persistent host temporary roots instead of creating a fresh `/tmp` for
each command; Seatbelt points `$TMPDIR` at the canonical host temporary root.
If a Project itself is nested under a temporary root, that broad root is not
exposed because it would silently widen the Project boundary; the command gets
an ephemeral `/tmp` instead. Backend availability is tested by actually
launching a minimal sandbox, not just by
looking for an executable. Enabling a policy when its backend is unavailable
fails with an installation or platform diagnostic. Commands never silently run
on the host as a fallback. Windows and other platforms are unsupported in this
phase.

## Persistence and inheritance

Each registered Project stores its default mode and network setting. A Chat
stores a versioned custom entry whose override is `inherit`, `off`, `read-only`,
or `workspace-write`; enough effective policy identity is retained to recover
and diagnose an existing Session. New Chats inherit their Project by default.
Changing policy rebuilds command resources rather than mutating a running
process boundary.

New unassigned Chats created in managed `~/pi-chats/<uuid>` workspaces default
to `workspace-write` with network disabled, rooted at that individual directory.
Their initial policy is persisted before tools are constructed, and `inherit`
restores this independent-workspace default rather than borrowing a Project's
settings. Unsent Chat Explorer/file requests use the same individual workspace
boundary. Existing Chats retain their persisted policies; legacy Chats without
a snapshot are not implicitly migrated. If the backend is unavailable, enabled
Sandbox commands fail closed instead of silently running on the host.

A built-in subagent receives the parent's effective policy and cannot request a
broader one. For ordinary sessions, the primary checkout and active linked
worktree follow the selected mode. An isolated-worktree subagent receives a
narrowed policy whose writable workspace is only its isolated worktree; creating
that worktree does not grant writes to the original checkout. Input files are
checked against the parent read policy before they are copied into the prompt.
Side conversations inherit the source Chat policy.

## Path and approval semantics

Sandbox path checks add a read/write permission layer to Pi Web's existing file
allow-list. They reuse the shared canonical containment implementation, including
symlink resolution for existing paths and nearest-existing-parent resolution for
new write targets. Sandbox code must not maintain a second, subtly different
containment algorithm.

Workspace-write keeps only the core authority-bearing Project paths read-only:
`.git/hooks`, `.git/config`, `.pi`, and `.mcp.json`. Common source-controlled
configuration such as `.gitmodules`, Husky hooks, shell and package-manager
configuration, and IDE settings/tasks remains writable. Built-in file tools
reject both existing and prospective protected targets. Seatbelt enforces the
same list at the OS boundary; Bubblewrap re-mounts existing protected targets
read-only and the approval guard blocks recognizable shell mutations of
prospective targets.

The approval guard separately hard-blocks deletion of filesystem roots, home,
system top-level directories, the workspace root or its parents, including
nested command substitutions. Variable-derived deletion targets followed by a
slash are blocked unless they use the shell's `${VAR:?}` non-empty guard.

The effective authorization is the intersection of the sandbox and approval
guard. Sandbox denial is final and returns a clear error; no approval prompt can
broaden roots or open the network. An enabled OS Sandbox substitutes for routine
shell approval: sandboxed Bash/PowerShell commands run without heuristic prompts,
while the guard still terminates catastrophic operations such as recursive root
or home deletion. With Sandbox off, the existing risk-based approval classifier
continues to apply. Built-in file tools remain subject to path checks before they
run.

> Sandbox protects built-in tools and commands. Third-party extensions execute
> in the Pi Web process and may not be fully isolated.
