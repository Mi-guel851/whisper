/** Give urgent press feedback its commit before mounting a destination. Only
 * the latest accepted tab tap in a frame dispatches; no fixed time delay. */
export function createLatestFrameTask(
  requestFrame: (task: () => void) => number = requestAnimationFrame,
  cancelFrame: (id: number) => void = cancelAnimationFrame,
) {
  let frame: number | null = null;
  let pending: (() => void) | null = null;
  return {
    schedule(task: () => void) {
      pending = task;
      if (frame !== null) return;
      frame = requestFrame(() => { frame = null; const next = pending; pending = null; next?.(); });
    },
    cancel() { if (frame !== null) cancelFrame(frame); frame = null; pending = null; },
  };
}
