/**
 * Safe `expo-file-system/legacy` boundary.
 *
 * The legacy entry evaluates the native FileSystem module at import time;
 * a static import in a binary/host without it throws during evaluation and
 * can kill launch (dms/uploads/media ride the entry graph). This shim
 * lazy-requires the real legacy module on first use and degrades to inert
 * no-ops (null dirs, rejected-free empty results) when absent.
 */
type LegacyFs = typeof import("expo-file-system/legacy");

let cached: LegacyFs | null | undefined;
function load(): LegacyFs | null {
  if (cached !== undefined) return cached;
  try {
    cached = require("../node_modules/expo-file-system/src/legacy/index") as LegacyFs;
  } catch {
    try {
      cached = require("expo-file-system/legacy") as LegacyFs;
    } catch {
      cached = null;
    }
  }
  return cached;
}

const inertAsync = async (): Promise<never> => {
  throw new Error("File system unavailable in this binary.");
};

export const cacheDirectory: string | null = load()?.cacheDirectory ?? null;
export const documentDirectory: string | null = load()?.documentDirectory ?? null;
export const EncodingType = (load()?.EncodingType ?? { UTF8: "utf8", Base64: "base64" }) as LegacyFs["EncodingType"];
export const FileSystemUploadType = (load()?.FileSystemUploadType ?? {
  BINARY_CONTENT: 0,
  MULTIPART: 1,
}) as LegacyFs["FileSystemUploadType"];

export const getInfoAsync: LegacyFs["getInfoAsync"] = ((...args: unknown[]) =>
  load() ? (load()!.getInfoAsync as (...a: unknown[]) => unknown)(...args) : Promise.resolve({ exists: false, isDirectory: false })) as LegacyFs["getInfoAsync"];
export const readAsStringAsync: LegacyFs["readAsStringAsync"] = ((...args: unknown[]) =>
  load() ? (load()!.readAsStringAsync as (...a: unknown[]) => unknown)(...args) : inertAsync()) as LegacyFs["readAsStringAsync"];
export const writeAsStringAsync: LegacyFs["writeAsStringAsync"] = ((...args: unknown[]) =>
  load() ? (load()!.writeAsStringAsync as (...a: unknown[]) => unknown)(...args) : inertAsync()) as LegacyFs["writeAsStringAsync"];
export const deleteAsync: LegacyFs["deleteAsync"] = ((...args: unknown[]) =>
  load() ? (load()!.deleteAsync as (...a: unknown[]) => unknown)(...args) : Promise.resolve()) as LegacyFs["deleteAsync"];
export const moveAsync: LegacyFs["moveAsync"] = ((...args: unknown[]) =>
  load() ? (load()!.moveAsync as (...a: unknown[]) => unknown)(...args) : inertAsync()) as LegacyFs["moveAsync"];
export const copyAsync: LegacyFs["copyAsync"] = ((...args: unknown[]) =>
  load() ? (load()!.copyAsync as (...a: unknown[]) => unknown)(...args) : inertAsync()) as LegacyFs["copyAsync"];
export const makeDirectoryAsync: LegacyFs["makeDirectoryAsync"] = ((...args: unknown[]) =>
  load() ? (load()!.makeDirectoryAsync as (...a: unknown[]) => unknown)(...args) : Promise.resolve()) as LegacyFs["makeDirectoryAsync"];
export const readDirectoryAsync: LegacyFs["readDirectoryAsync"] = ((...args: unknown[]) =>
  load() ? (load()!.readDirectoryAsync as (...a: unknown[]) => unknown)(...args) : Promise.resolve([])) as LegacyFs["readDirectoryAsync"];
export const downloadAsync: LegacyFs["downloadAsync"] = ((...args: unknown[]) =>
  load() ? (load()!.downloadAsync as (...a: unknown[]) => unknown)(...args) : inertAsync()) as LegacyFs["downloadAsync"];
export const uploadAsync: LegacyFs["uploadAsync"] = ((...args: unknown[]) =>
  load() ? (load()!.uploadAsync as (...a: unknown[]) => unknown)(...args) : inertAsync()) as LegacyFs["uploadAsync"];
export const getFreeDiskStorageAsync: LegacyFs["getFreeDiskStorageAsync"] = ((...args: unknown[]) =>
  load() ? (load()!.getFreeDiskStorageAsync as (...a: unknown[]) => unknown)(...args) : Promise.resolve(0)) as LegacyFs["getFreeDiskStorageAsync"];
export const createDownloadResumable: LegacyFs["createDownloadResumable"] = ((...args: unknown[]) => {
  const mod = load();
  if (!mod) throw new Error("File system unavailable in this binary.");
  return (mod.createDownloadResumable as (...a: unknown[]) => unknown)(...args);
}) as LegacyFs["createDownloadResumable"];
