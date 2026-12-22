/** Bounded fallback readers for deployments without the inbox aggregate RPCs. */
export async function mapInboxReads<T, R>(
  values: readonly T[],
  read: (value: T) => Promise<R>,
  concurrency = 4,
): Promise<R[]> {
  const results = new Array<R>(values.length);
  let next = 0;
  let failed = false;
  const workers = Number.isFinite(concurrency) ? Math.min(8, Math.max(1, Math.floor(concurrency))) : 4;
  await Promise.all(Array.from({ length: Math.min(workers, values.length) }, async () => {
    while (!failed && next < values.length) {
      const index = next++;
      try {
        results[index] = await read(values[index]);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  }));
  return results;
}

/** A transport/auth failure must not disable a supported RPC for five minutes. */
export function missingInboxRpc(error: { code?: string }): boolean {
  return error.code === "PGRST202" || error.code === "42883";
}
