# Security Policy

My pi is a **local-first, single-user control plane** for the [pi coding agent](https://github.com/earendil-works/pi) (forked from [agegr/pi-web](https://github.com/agegr/pi-web)). Because an interactive coding agent can read files, run shell commands, open PTYs, and manage credentials on the host where the server runs, treat every My pi instance as a privileged developer tool.

## Security Model & Boundaries

- **Loopback by default**: My pi binds to `127.0.0.1:30141` by default and refuses to listen on a non-loopback address unless `PI_WEB_PASSWORD` is configured.
- **Transport security**: `PI_WEB_PASSWORD` does not encrypt traffic. Never expose My pi directly over plain HTTP on untrusted networks; prefer loopback + private SSH/VS Code port forwarding, a trusted VPN, or HTTPS behind a trusted reverse proxy (with `PI_WEB_ALLOWED_HOSTS` set to the exact external hostname).
- **Single-user scope**: My pi is not a multi-tenant service. All browser clients authenticated to a server share access to that host's agent runtime and workspaces.
- **High-risk action approval**: Host-level approval guards require an explicit browser decision for high-risk reads/writes outside the workspace, credential access, destructive commands, privilege escalation, and outbound transfers; missing UI or timeouts fail closed, and catastrophic root/home/disk deletion commands are hard-blocked. Approvals reduce accidental damage but are not an OS sandbox.
- **Optional OS Sandbox**: On Linux (Bubblewrap) and macOS (Seatbelt), Project/Chat sandboxing isolates built-in shell/file tools, terminals, Git/worktree operations, Explorer uploads, and built-in subagents, failing closed when the backend is unavailable. Windows sandboxing is not supported.
- **Third-party extensions & plugins**: **Sandbox protects built-in tools and commands. Third-party Pi extensions execute inside the My pi Node.js process and are not fully isolated.** Only install extensions/plugins you trust.
- **SSH Connections**: Remote SSH tunnels enforce `BatchMode=yes` and `StrictHostKeyChecking=yes` (unknown or changed host keys are rejected) and never store SSH private key contents or passphrases.
- **Local data permissions**: Agent data directories (`~/.pi/agent`) and private registries/SQLite index files are hardened to owner-only permissions (`0700` / `0600`) on POSIX platforms.

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Instead, report vulnerabilities privately through GitHub Security Advisories:

- <https://github.com/ximosss/my-pi/security/advisories/new>

When reporting an issue, please include:

1. Affected version or commit SHA and operating system / Node.js version.
2. Clear reproduction steps or a minimal proof of concept.
3. Expected security boundary vs. observed behavior (for example, sandbox escape, approval bypass, path traversal, auth/Host/Origin bypass, or SSH option injection).

If the issue also affects upstream [agegr/pi-web](https://github.com/agegr/pi-web) or the underlying `@earendil-works/pi-*` packages, we will coordinate disclosure accordingly.
