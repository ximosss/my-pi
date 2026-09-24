import { hostname, platform } from "node:os";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextResponse } from "next/server";
import { detectSandboxCapability } from "@/lib/sandbox/backend";

export const dynamic = "force-dynamic";

function appVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8")) as { version?: unknown };
    return typeof pkg.version === "string" ? pkg.version : "unknown";
  } catch {
    return "unknown";
  }
}

export async function GET() {
  const sandbox = await detectSandboxCapability();
  return NextResponse.json({
    protocolVersion: 1,
    appVersion: appVersion(),
    platform: platform(),
    hostname: hostname(),
    capabilities: {
      projects: true,
      sessions: true,
      terminal: true,
      git: true,
      worktrees: true,
      sandbox,
      subagents: true,
    },
  }, { headers: { "Cache-Control": "no-store" } });
}
