export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const [{ configureHttpDispatcher }, { getSchedulerService }, { ensureKernelRegistered }] =
    await Promise.all([
      import("@/lib/http-dispatcher"),
      import("@/lib/scheduler/service"),
      import("@/lib/bootstrap"),
    ]);
  configureHttpDispatcher();
  ensureKernelRegistered();
  getSchedulerService();
}
