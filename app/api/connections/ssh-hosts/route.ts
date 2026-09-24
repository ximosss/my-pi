import { NextResponse } from "next/server";
import { listSshConfigHosts } from "@/lib/ssh-config-hosts";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({ hosts: listSshConfigHosts() }, {
    headers: { "Cache-Control": "no-store" },
  });
}
