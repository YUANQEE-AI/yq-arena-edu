/**
 * Yield to the browser main thread to keep Interaction to Next Paint (INP) responsive
 * during heavy synchronous workloads (50Hz physics simulation, WebGL photo capture, large exports).
 * Uses the Scheduler API (`scheduler.yield()`) when available, falling back to a macrotask timer.
 */
export async function yieldToMain(): Promise<void> {
  if (typeof window !== 'undefined' && 'scheduler' in window) {
    const sched = (window as Window & { scheduler?: { yield?: () => Promise<void> } }).scheduler;
    if (typeof sched?.yield === 'function') {
      await sched.yield();
      return;
    }
  }
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}
