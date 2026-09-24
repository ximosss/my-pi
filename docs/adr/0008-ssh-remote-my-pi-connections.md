# ADR 0008: SSH connections use a remote My pi backend

## Status

Accepted; implementation in progress.

## Context

A remote Project must behave like a local My pi Project while its files, Git repository, terminal, sessions, credentials, extensions, approval checks, and Sandbox remain on the remote host. Mounting files with SSHFS or replacing only the built-in file and shell operations would leave model/runtime state on the Mac and would not preserve My pi semantics. A bare `pi --mode rpc` process also dies with its SSH transport unless another supervisor is introduced and does not expose My pi's Project APIs.

## Decision

Each remote machine runs a compatible My pi backend bound to its own loopback interface. The Mac My pi process owns an OpenSSH local-forward process and reaches that backend through a random Mac loopback port. The browser never opens SSH or receives key material.

Connections are stored in the private `~/.pi/agent/pi-web/connections.json` registry. Authentication uses OpenSSH configuration, SSH Agent, and optional identity-file paths. SSH is always non-interactive (`BatchMode=yes`) and uses strict host-key checking. Passwords and private-key contents are never stored by My pi.

The remote backend exposes a versioned handshake. A missing handshake is accepted temporarily as a legacy My pi only after a stable API probe succeeds. An incompatible explicit protocol version is rejected.

Remote paths are never passed to local filesystem or Sandbox authorization. The eventual federated Project/Session layer carries an explicit SSH connection identity and dispatches Project, Session, Agent, Explorer, Git, Worktree, Terminal, model, approval, and Sandbox operations to the remote backend. Session and Project IDs are namespaced by connection identity in the Mac UI.

The local registry exposes only explicitly linked remote Projects. Their Sessions use connection-qualified IDs and are merged into the main sidebar; API commands and SSE are routed through the owning tunnel without changing where the Agent executes. A separate remote AppShell is intentionally not exposed.

## Security properties

- Both tunnel ends bind to loopback only.
- OpenSSH performs authentication and strict host-key validation.
- SSH arguments are constructed as argv; no shell interpolation is used.
- Connection mutation APIs use the existing same-origin request checks.
- A remote My pi applies its own Approval Guard and host-native Sandbox.
- Losing the browser or tunnel cannot turn an approval into an allow.
- Remote provider credentials and session files stay on the remote host.

## Consequences

Remote hosts need a running compatible My pi backend. This is acceptable because the intended hosts already install My pi; a later bootstrap command can install a matching headless bundle when only Pi is present. Remote tasks survive Mac UI and SSH tunnel disconnects because AgentSession is owned by the remote service.
