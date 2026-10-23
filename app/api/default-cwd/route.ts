import { NextResponse } from "next/server";
import { createChatWorkspace } from "@/lib/chat-workspace";
import { allowFileRoot } from "@/lib/file-access";

// POST /api/default-cwd
// Creates a fresh ~/pi-chats/<uuid> workspace and returns its path.
export async function POST() {
  try {
    const dir = createChatWorkspace();
    allowFileRoot(dir);
    return NextResponse.json({ cwd: dir });
  } catch (error) {
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}
