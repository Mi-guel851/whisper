/** Bound optional reads without allowing late results to update the caller. */
export async function withRequestDeadline<T>(request: PromiseLike<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve(request),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Request timed out. Please retry.")), ms); }),
    ]);
  } finally { if (timer !== undefined) clearTimeout(timer); }
}
