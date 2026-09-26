export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const [{ configureHttpDispatcher }, { getSchedulerService }] = await Promise.all([
    import("@/lib/http-dispatcher"),
    import("@/lib/scheduler/service"),
  ]);
  configureHttpDispatcher();
  getSchedulerService();
}
