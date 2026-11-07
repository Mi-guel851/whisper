/** Bound a read's wait without allowing its eventual result to commit twice.
 * The underlying transport may still complete; callers commit only the winner.
 */
export async function withReadDeadline<T>(load: () => Promise<T>, timeoutMs = 15000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve().then(load),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Read timed out. Pull to refresh to retry.")), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
