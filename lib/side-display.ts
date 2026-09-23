import type { AgentMessage } from "./types";

export function visibleSideConversationContext(
  messages: AgentMessage[],
  entryIds: string[],
): { messages: AgentMessage[]; entryIds: string[] } {
  let boundaryIndex = -1;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.role === "custom" && message.customType === "my-pi:side-boundary") {
      boundaryIndex = index;
      break;
    }
  }
  if (boundaryIndex < 0) return { messages, entryIds };
  return {
    messages: messages.slice(boundaryIndex + 1),
    entryIds: entryIds.slice(boundaryIndex + 1),
  };
}
