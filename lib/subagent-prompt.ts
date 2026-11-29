export interface SubagentPromptPlan {
  chatOnly: boolean;
  appendSystemPrompt: string[];
  delegatedTask: string;
  exactSystemPrompt?: string;
}

/**
 * Pi 0.86+ stores system prompts as transcript messages; older SDK message
 * unions omit that role. Inspect the shared structural shape so both SDKs work.
 * Do not insert system messages into legacy transcripts or mutate SDK messages.
 */
export function replaceLeadingSystemPrompt<T extends { role: string }>(messages: T[], prompt: string): T[] {
  const [leading, ...rest] = messages;
  if (leading?.role !== "system") return messages;
  return [{ ...leading, content: prompt, sections: undefined }, ...rest];
}

export function buildSubagentPromptPlan(options: {
  profileSystemPrompt: string;
  tools: readonly string[];
  loadSkills?: boolean;
  loadExtensions?: boolean;
  promptMode?: "replace" | "append";
  task: string;
  inheritedParentContext?: string;
}): SubagentPromptPlan {
  const chatOnly = options.tools.length === 0 && !options.loadSkills && !options.loadExtensions;
  const replacePrompt = options.promptMode === "replace";
  const appendSystemPrompt = [options.profileSystemPrompt];
  if (options.inheritedParentContext && !chatOnly) {
    appendSystemPrompt.push(options.inheritedParentContext);
  }
  return {
    chatOnly,
    appendSystemPrompt,
    delegatedTask: options.inheritedParentContext && chatOnly
      ? `${options.task}\n\n${options.inheritedParentContext}`
      : options.task,
    ...(chatOnly || replacePrompt ? { exactSystemPrompt: options.profileSystemPrompt } : {}),
  };
}
