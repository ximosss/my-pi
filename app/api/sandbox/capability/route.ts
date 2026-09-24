import { NextResponse } from "next/server";
import { detectSandboxCapability } from "@/lib/sandbox/backend";

export async function GET() {
  try {
    return NextResponse.json(await detectSandboxCapability());
  } catch (error) {
    return NextResponse.json({
      available: false,
      backend: null,
      reason: error instanceof Error ? error.message : String(error),
    });
  }
}
