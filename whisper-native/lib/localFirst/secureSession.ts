/** Chunked, atomic credential storage. Native keys never sit beside ciphertext. */
let cachedOptions: { S: typeof import("expo-secure-store"); opts: { keychainAccessible: number } } | null | undefined;
const options = () => {
  if (cachedOptions !== undefined) {
    if (!cachedOptions) throw new Error("SecureStore unavailable in this binary.");
    return cachedOptions;
  }
  try {
    const S = require("expo-secure-store") as typeof import("expo-secure-store");
    cachedOptions = { S, opts: { keychainAccessible: S.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY } };
  } catch {
    cachedOptions = null;
    throw new Error("SecureStore unavailable in this binary.");
  }
  return cachedOptions;
};
let sequence = 0;
let tail: Promise<unknown> = Promise.resolve();
function name(key: string) {
  return `whisper.auth.${key.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
}
type Pointer = { generation: string; count: number };
async function pointer(key: string): Promise<Pointer | null> {
  const { S, opts } = options();
  const raw = await S.getItemAsync(name(key), opts);
  if (!raw) return null;
  try {
    const p = JSON.parse(raw);
    return typeof p.generation === "string" &&
      Number.isInteger(p.count) &&
      p.count > 0 &&
      p.count <= 100
      ? p
      : null;
  } catch {
    return null;
  }
}
export async function readSecureSession(key: string): Promise<string | null> {
  await tail;
  const { S, opts } = options();
  const p = await pointer(key);
  if (!p) return null;
  /* Chunks in parallel: a session is ~10-20 serialized bridge trips read one
     at a time, and this read is on the cold-start path twice over (primary
     + mirror). Order is restored by index, completeness still enforced. */
  const chunks = await Promise.all(
    Array.from({ length: p.count }, (_, i) =>
      S.getItemAsync(`${name(key)}.${p.generation}.${i}`, opts)
    )
  );
  /* Incomplete chunk set (interrupted write / partial restore): treat as
     absent so callers fall back to the legacy mirror instead of crashing
     startup/headless paths on a throw. */
  if (chunks.some((chunk) => chunk === null)) return null;
  return chunks.join("");
}
export function writeSecureSession(key: string, value: string): Promise<void> {
  const task = tail.then(async () => {
    const { S, opts } = options();
    const old = await pointer(key);
    const generation = `${Date.now().toString(36)}-${sequence++}`;
    const chunks = value.match(/[\s\S]{1,400}/g) ?? [""];
    if (chunks.length > 100)
      throw new Error("Session is too large to store securely.");
    await Promise.all(
      chunks.map((chunk, i) =>
        S.setItemAsync(`${name(key)}.${generation}.${i}`, chunk, opts)
      )
    );
    await S.setItemAsync(
      name(key),
      JSON.stringify({ generation, count: chunks.length }),
      opts
    );
    if (old)
      await Promise.all(
        Array.from({ length: old.count }, (_, i) =>
          S.deleteItemAsync(`${name(key)}.${old.generation}.${i}`, opts)
        )
      );
  });
  tail = task.catch(() => {});
  return task;
}
export function deleteSecureSession(key: string): Promise<void> {
  const task = tail.then(async () => {
    const { S, opts } = options();
    const old = await pointer(key);
    await S.deleteItemAsync(name(key), opts);
    if (old)
      await Promise.all(
        Array.from({ length: old.count }, (_, i) =>
          S.deleteItemAsync(`${name(key)}.${old.generation}.${i}`, opts)
        )
      );
  });
  tail = task.catch(() => {});
  return task;
}
