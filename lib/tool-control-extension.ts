import type { ExtensionAPI, InlineExtension } from "@earendil-works/pi-coding-agent";

export const TOOL_CONTROL_EXTENSION_NAME = "my-pi-tool-control";
const TOOL_CONTROL_EXTENSION_PATH = `<inline:${TOOL_CONTROL_EXTENSION_NAME}>`;

export interface ToolControlController {
  /** Authoritative active tool names for this session. Null disables enforcement (e.g. subagents). */
  getAllowedToolNames(): ReadonlySet<string> | null;
}

/**
 * Keep the tool control extension at the very end of the extension pipeline so its
 * `before_agent_start` handler always runs after third-party extensions.
 */
export function ensureToolControlExtensionLast<T extends { extensions: Array<{ path?: string }> }>(
  base: T,
): T {
  const index = base.extensions.findIndex((ext) => ext.path === TOOL_CONTROL_EXTENSION_PATH);
  if (index < 0 || index === base.extensions.length - 1) return base;
  const next = [...base.extensions];
  const [control] = next.splice(index, 1);
  next.push(control);
  return { ...base, extensions: next };
}

/**
 * Host inline extension that enforces the session's active tool allowlist:
 * - In `before_agent_start`, strips any tool a third-party extension attempted to re-enable.
 * - In `tool_call`, blocks calls to disabled tools fail-closed.
 */
export function createToolControlExtension(controller: ToolControlController): InlineExtension {
  return {
    name: TOOL_CONTROL_EXTENSION_NAME,
    hidden: true,
    factory: (pi: ExtensionAPI) => {
      pi.on("before_agent_start", (event) => {
        const allowed = controller.getAllowedToolNames();
        if (!allowed) return;

        const currentActive = pi.getActiveTools();
        const filteredActive = currentActive.filter((name) => allowed.has(name));
        if (filteredActive.length !== currentActive.length) {
          pi.setActiveTools(filteredActive);
        }

        const selected = event.systemPromptOptions?.selectedTools;
        if (Array.isArray(selected)) {
          const filteredSelected = selected.filter((name) => allowed.has(name));
          if (filteredSelected.length !== selected.length) {
            selected.splice(0, selected.length, ...filteredSelected);
          }
        }
      });

      pi.on("tool_call", (event) => {
        const allowed = controller.getAllowedToolNames();
        if (!allowed) return undefined;
        if (!allowed.has(event.toolName)) {
          return {
            block: true,
            reason: `Tool "${event.toolName}" is disabled by the tool control layer.`,
          };
        }
        return undefined;
      });
    },
  };
}
