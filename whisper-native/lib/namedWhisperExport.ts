import * as FileSystem from "expo-file-system/legacy";

let sequence = 0;
/** Gallery names come from the input basename, not the React component name.
 * Keep snapshot ownership with the caller and always clean up our extra copy. */
export async function withWhisperImageName<T>(uri: string, save: (namedUri: string) => Promise<T>): Promise<T> {
  if (!FileSystem.cacheDirectory) throw new Error("Local photo storage is unavailable.");
  const folder = `${FileSystem.cacheDirectory}whisper-exports/`;
  await FileSystem.makeDirectoryAsync(folder, { intermediates: true });
  const extension = /\.(png|webp|heic|heif|jpg|jpeg)(?:\?|$)/i.exec(uri)?.[1]?.toLowerCase() ?? "jpg";
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const named = `${folder}Whispers-${stamp}-${++sequence}.${extension}`;
  try {
    await FileSystem.copyAsync({ from: uri, to: named });
    return await save(named);
  } finally {
    await FileSystem.deleteAsync(named, { idempotent: true }).catch(() => {});
  }
}
