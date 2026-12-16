import { registerAllowedRootsKernelHandlers } from "./allowed-roots";
import { registerChatWorkspaceKernelPort } from "./chat-workspace";
import { registerFileIndexCacheKernelHandlers } from "./file-index-cache";
import { registerModelsCacheKernelHandlers } from "./models-cache";
import { registerProjectsKernelPort } from "./projects";
import { registerRpcManagerKernelHandlers } from "./rpc-manager";
import { registerSessionContextUsageKernelPort } from "./session-context-usage";
import { registerSessionProjectKernelPort } from "./session-project";
import { registerSessionStoreKernelPort } from "./session-reader";
import { registerTerminalManagerKernelHandlers } from "./terminal-manager";
import { ensureWorkflowsRegistered } from "./workflows/register";
import { registerWorktreeKernelPort } from "./worktree";

/**
 * Composition root for server startup (`instrumentation.ts`) and integration
 * tests. Binds every Layer-0 port, domain-event subscriber, and workflow
 * contribution onto `MyPiKernel` before any route handler executes.
 */
export function ensureKernelRegistered(): void {
  registerAllowedRootsKernelHandlers();
  registerFileIndexCacheKernelHandlers();
  registerModelsCacheKernelHandlers();
  registerProjectsKernelPort();
  registerWorktreeKernelPort();
  registerChatWorkspaceKernelPort();
  registerSessionProjectKernelPort();
  registerSessionStoreKernelPort();
  registerSessionContextUsageKernelPort();
  registerRpcManagerKernelHandlers();
  registerTerminalManagerKernelHandlers();
  ensureWorkflowsRegistered();
}
