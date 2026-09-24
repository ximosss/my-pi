import { BubblewrapBackend } from "./linux-bwrap";
import { SeatbeltBackend } from "./mac-seatbelt";
import type { SandboxBackend, SandboxCapability } from "./types";

export function sandboxBackendForPlatform(platform: NodeJS.Platform = process.platform): SandboxBackend | null {
  if (platform === "linux") return new BubblewrapBackend();
  if (platform === "darwin") return new SeatbeltBackend();
  return null;
}

export async function detectSandboxCapability(
  platform: NodeJS.Platform = process.platform,
): Promise<SandboxCapability> {
  const backend = sandboxBackendForPlatform(platform);
  if (backend) return backend.available();
  return {
    available: false,
    backend: null,
    reason: `Sandbox is not supported on ${platform}`,
    installHint: "Sandbox currently requires Linux with Bubblewrap or macOS with sandbox-exec.",
  };
}
