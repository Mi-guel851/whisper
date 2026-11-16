/** Bound background mutations and release their transport/timer on completion. */
export async function withOperationDeadline<T>(task: (signal: AbortSignal) => PromiseLike<T>, ms = 15000): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve().then(() => task(controller.signal)),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => { controller.abort(); reject(new Error("Request timed out")); }, ms);
      }),
    ]);
  } finally { if (timer !== undefined) clearTimeout(timer); }
}
