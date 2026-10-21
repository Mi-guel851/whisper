import { requireOptionalNativeModule } from "expo-modules-core";

import type * as ModernFileSystem from "../node_modules/expo-file-system/src/index";

/**
 * Safe `expo-file-system` boundary (modern `File` / `Directory` / `Paths` API).
 *
 * `expo-file-system`'s root entry calls `requireNativeModule('FileSystem')` at
 * module evaluation time. When that native module is linked (custom dev builds,
 * production builds, and SDK 57 Expo Go), every export forwards straight to the
 * real `File` / `Directory` / `Paths` classes. If a host environment lacks the
 * modern `FileSystem` JSI module (e.g. web or an older preview container), this
 * prevents top-level module evaluation from crashing the root route graph.
 */

export {
  DEFAULT_DEBOUNCE_MS,
  EncodingType,
  FileMode,
  UploadType,
} from "../node_modules/expo-file-system/src/FileSystem.types";

export type * from "../node_modules/expo-file-system/src/index";

let cachedModule: typeof ModernFileSystem | null | undefined;

function getNativeFs(): typeof ModernFileSystem | null {
  if (cachedModule !== undefined) return cachedModule;
  try {
    if (!requireOptionalNativeModule("FileSystem")) {
      cachedModule = null;
      return null;
    }
    cachedModule = require("../node_modules/expo-file-system/src/index") as typeof ModernFileSystem;
  } catch {
    cachedModule = null;
  }
  return cachedModule;
}

function joinUri(...parts: Array<string | { uri?: string }>): string {
  const segments = parts
    .map((part) => (typeof part === "string" ? part : part?.uri ?? ""))
    .filter(Boolean);
  if (segments.length === 0) return "";
  return segments.reduce((acc, part) => {
    const left = acc.endsWith("/") ? acc.slice(0, -1) : acc;
    const right = part.startsWith("/") ? part.slice(1) : part;
    return `${left}/${right}`;
  });
}

class FallbackDirectory {
  uri: string;
  exists = false;

  constructor(...uris: Array<string | { uri?: string }>) {
    this.uri = joinUri(...uris);
  }

  create(): void {
    throw new Error("Local file system directory creation is unavailable in this environment.");
  }

  delete(): void {}
}

class FallbackFile {
  uri: string;
  exists = false;

  constructor(...uris: Array<string | { uri?: string }>) {
    this.uri = joinUri(...uris);
  }

  copy(_destination: FallbackFile | FallbackDirectory): void {
    throw new Error("Local file copy is unavailable in this environment.");
  }

  delete(): void {}

  async bytes(): Promise<Uint8Array> {
    throw new Error("Local file read is unavailable in this environment.");
  }
}

export const Directory: typeof ModernFileSystem.Directory = new Proxy(
  FallbackDirectory as unknown as typeof ModernFileSystem.Directory,
  {
    construct(_target, args) {
      const native = getNativeFs();
      if (native) {
        return Reflect.construct(native.Directory, args);
      }
      return new FallbackDirectory(...(args as Array<string | { uri?: string }>));
    },
    get(target, prop, receiver) {
      const native = getNativeFs();
      if (native) {
        return Reflect.get(native.Directory, prop, native.Directory);
      }
      return Reflect.get(target, prop, receiver);
    },
  }
);

export const File: typeof ModernFileSystem.File = new Proxy(
  FallbackFile as unknown as typeof ModernFileSystem.File,
  {
    construct(_target, args) {
      const native = getNativeFs();
      if (native) {
        return Reflect.construct(native.File, args);
      }
      return new FallbackFile(...(args as Array<string | { uri?: string }>));
    },
    get(target, prop, receiver) {
      const native = getNativeFs();
      if (native) {
        return Reflect.get(native.File, prop, native.File);
      }
      return Reflect.get(target, prop, receiver);
    },
  }
);

export const Paths: typeof ModernFileSystem.Paths = new Proxy(
  {} as typeof ModernFileSystem.Paths,
  {
    get(_target, prop) {
      const native = getNativeFs();
      if (native) {
        return Reflect.get(native.Paths, prop, native.Paths);
      }
      if (prop === "document" || prop === "cache" || prop === "bundle") {
        return new FallbackDirectory(`file:///${String(prop)}`);
      }
      return undefined;
    },
  }
);
