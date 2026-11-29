/** Chunked, atomic credential storage. Native keys never sit beside ciphertext. */
const options = () => {
  const S = require("expo-secure-store") as typeof import("expo-secure-store");
  return {
    S,
    opts: { keychainAccessible: S.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY },
  };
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
  let value = "";
  for (let i = 0; i < p.count; i++) {
    const chunk = await S.getItemAsync(
      `${name(key)}.${p.generation}.${i}`,
      opts
    );
    if (chunk === null) throw new Error("Secure session is incomplete.");
    value += chunk;
  }
  return value;
}
export function writeSecureSession(key: string, value: string): Promise<void> {
  const task = tail.then(async () => {
    const { S, opts } = options();
    const old = await pointer(key);
    const generation = `${Date.now().toString(36)}-${sequence++}`;
    const chunks = value.match(/[\s\S]{1,400}/g) ?? [""];
    if (chunks.length > 100)
      throw new Error("Session is too large to store securely.");
    for (let i = 0; i < chunks.length; i++)
      await S.setItemAsync(`${name(key)}.${generation}.${i}`, chunks[i], opts);
    await S.setItemAsync(
      name(key),
      JSON.stringify({ generation, count: chunks.length }),
      opts
    );
    if (old)
      for (let i = 0; i < old.count; i++)
        await S.deleteItemAsync(`${name(key)}.${old.generation}.${i}`, opts);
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
      for (let i = 0; i < old.count; i++)
        await S.deleteItemAsync(`${name(key)}.${old.generation}.${i}`, opts);
  });
  tail = task.catch(() => {});
  return task;
}
