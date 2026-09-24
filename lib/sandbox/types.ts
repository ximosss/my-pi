export const SANDBOX_MODES = ["off", "read-only", "workspace-write"] as const;

export type SandboxMode = typeof SANDBOX_MODES[number];
export type SandboxOverride = "inherit" | SandboxMode;

export interface SandboxProjectSettings {
  mode: SandboxMode;
  network: boolean;
}

/** Effective policy for one Chat. Paths are absolute, canonical workspace roots. */
export interface SandboxPolicy {
  mode: SandboxMode;
  projectRoot: string;
  worktreeRoot?: string;
  network: boolean;
}

export type SandboxBackendKind = "bubblewrap" | "seatbelt";

export interface SandboxCapability {
  available: boolean;
  backend: SandboxBackendKind | null;
  reason?: string;
  installHint?: string;
}

export interface WrappedCommand {
  command: string;
  args: string[];
  env?: Partial<NodeJS.ProcessEnv>;
  cleanup?: () => void | Promise<void>;
}

export interface SandboxBackend {
  available(): Promise<SandboxCapability>;
  wrapCommand(command: string, args: readonly string[], policy: SandboxPolicy, cwd?: string): Promise<WrappedCommand>;
}
