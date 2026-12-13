export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs" || !process.env.NEXT_RUNTIME) {
    const { ensureWorkflowsRegistered } = await import("@/lib/workflows/register");
    ensureWorkflowsRegistered();
  }
}
