import { createPermissionHook, PermissionStatus } from "expo";
import { requireOptionalNativeModule, type EventSubscription } from "expo-modules-core";
import { Platform } from "react-native";

import type * as MediaLibraryApi from "../node_modules/expo-media-library/build/index";

/**
 * Safe `expo-media-library` boundary for Expo Go previews and native builds.
 *
 * WHY THIS SHIM EXISTS
 *
 * `expo-media-library@57`'s root entry (`build/index.js`) eagerly evaluates
 * `requireNativeModule('ExpoMediaLibraryNext')` at module import time
 * (`class Asset extends ExpoMediaLibraryNext.Asset`). In Expo Go on Android,
 * `ExpoMediaLibraryNext` is not registered (Expo Go only ships the classic
 * `ExpoMediaLibrary` module due to Play Store media permission restrictions),
 * so static `import { Asset, requestPermissionsAsync } from "expo-media-library"`
 * threw `Error: Cannot find native module 'ExpoMediaLibraryNext'` during route
 * module evaluation.
 *
 * THREE-TIER RESOLUTION
 *
 *  1. Native build where `ExpoMediaLibraryNext` is linked: delegates directly
 *     to `expo-media-library@57` (`Asset.create`, `requestPermissionsAsync`,
 *     etc.) with zero behaviour change.
 *  2. Expo Go where `ExpoMediaLibraryNext` is absent and `ExpoMediaLibrary` is
 *     present: bridges `requestPermissionsAsync`, `getPermissionsAsync`, and
 *     `Asset.create` onto `ExpoMediaLibrary` so saving share cards and photos
 *     still works inside Expo Go.
 *  3. Environments with neither native module (web / headless tests): never
 *     throws at import time and raises a clear, user-facing message on save.
 */

export {
  AssetField,
  MediaSubtype,
  MediaType,
  PermissionStatus,
} from "../node_modules/expo-media-library/build/MediaLibraryNext.types";

export type * from "../node_modules/expo-media-library/build/index";

type LegacyMediaLibraryModule = {
  requestPermissionsAsync?: (
    writeOnly?: boolean,
    granularPermissions?: MediaLibraryApi.GranularPermission[]
  ) => Promise<MediaLibraryApi.PermissionResponse>;
  getPermissionsAsync?: (
    writeOnly?: boolean,
    granularPermissions?: MediaLibraryApi.GranularPermission[]
  ) => Promise<MediaLibraryApi.PermissionResponse>;
  createAssetAsync?: (localUri: string, albumId?: string) => Promise<unknown>;
  saveToLibraryAsync?: (localUri: string) => Promise<void>;
  addListener?: (eventName: string, listener: (event: unknown) => void) => EventSubscription;
  removeAllListeners?: (eventName: string) => void;
  CHANGE_LISTENER_NAME?: string;
};

const NO_PERMISSION: MediaLibraryApi.PermissionResponse = {
  status: PermissionStatus.UNDETERMINED,
  canAskAgain: false,
  granted: false,
  expires: "never",
};

const SAVE_UNAVAILABLE_MESSAGE =
  "Saving directly to Photos requires a development build. Use Share instead to save or send this image.";

let cachedNextModule: typeof MediaLibraryApi | null | undefined;

function getNextMediaLibrary(): typeof MediaLibraryApi | null {
  if (cachedNextModule !== undefined) return cachedNextModule;
  try {
    if (!requireOptionalNativeModule("ExpoMediaLibraryNext")) {
      cachedNextModule = null;
      return null;
    }
    cachedNextModule = require("../node_modules/expo-media-library/build/index") as typeof MediaLibraryApi;
  } catch {
    cachedNextModule = null;
  }
  return cachedNextModule;
}

function getLegacyMediaLibrary(): LegacyMediaLibraryModule | null {
  try {
    return (requireOptionalNativeModule("ExpoMediaLibrary") as LegacyMediaLibraryModule | null) ?? null;
  } catch {
    return null;
  }
}

export async function requestPermissionsAsync(
  writeOnly = false,
  granularPermissions?: MediaLibraryApi.GranularPermission[]
): Promise<MediaLibraryApi.PermissionResponse> {
  const next = getNextMediaLibrary();
  if (next) {
    return await next.requestPermissionsAsync(writeOnly, granularPermissions);
  }

  const legacy = getLegacyMediaLibrary();
  if (legacy?.requestPermissionsAsync) {
    if (Platform.OS === "android") {
      return await legacy.requestPermissionsAsync(writeOnly, granularPermissions);
    }
    return await legacy.requestPermissionsAsync(writeOnly);
  }

  return NO_PERMISSION;
}

export async function getPermissionsAsync(
  writeOnly = false,
  granularPermissions?: MediaLibraryApi.GranularPermission[]
): Promise<MediaLibraryApi.PermissionResponse> {
  const next = getNextMediaLibrary();
  if (next) {
    return await next.getPermissionsAsync(writeOnly, granularPermissions);
  }

  const legacy = getLegacyMediaLibrary();
  if (legacy?.getPermissionsAsync) {
    if (Platform.OS === "android") {
      return await legacy.getPermissionsAsync(writeOnly, granularPermissions);
    }
    return await legacy.getPermissionsAsync(writeOnly);
  }

  return NO_PERMISSION;
}

export const usePermissions = createPermissionHook({
  getMethod: (options?: {
    writeOnly?: boolean;
    granularPermissions?: MediaLibraryApi.GranularPermission[];
  }) => getPermissionsAsync(options?.writeOnly, options?.granularPermissions),
  requestMethod: (options?: {
    writeOnly?: boolean;
    granularPermissions?: MediaLibraryApi.GranularPermission[];
  }) => requestPermissionsAsync(options?.writeOnly, options?.granularPermissions),
});

export class Asset {
  id: string;

  constructor(id: string) {
    this.id = id;
  }

  static async create(
    filePath: string,
    album?: MediaLibraryApi.Album
  ): Promise<MediaLibraryApi.Asset> {
    const next = getNextMediaLibrary();
    if (next) {
      return await next.Asset.create(filePath, album);
    }

    const legacy = getLegacyMediaLibrary();
    if (legacy?.createAssetAsync) {
      const albumId = album && typeof album.id === "string" ? album.id : undefined;
      const created = await legacy.createAssetAsync(filePath, albumId);
      const entry = Array.isArray(created) ? created[0] : created;
      const id =
        entry && typeof entry === "object" && "id" in entry && typeof (entry as { id?: unknown }).id === "string"
          ? (entry as { id: string }).id
          : filePath;
      return new Asset(id) as unknown as MediaLibraryApi.Asset;
    }

    if (legacy?.saveToLibraryAsync) {
      await legacy.saveToLibraryAsync(filePath);
      return new Asset(filePath) as unknown as MediaLibraryApi.Asset;
    }

    throw new Error(SAVE_UNAVAILABLE_MESSAGE);
  }

  static async delete(assets: MediaLibraryApi.Asset[]): Promise<void> {
    const next = getNextMediaLibrary();
    if (next) {
      await next.Asset.delete(assets);
      return;
    }
    throw new Error(SAVE_UNAVAILABLE_MESSAGE);
  }
}

export class Album {
  id: string;

  constructor(id: string) {
    this.id = id;
  }

  static async get(title: string): Promise<MediaLibraryApi.Album | null> {
    const next = getNextMediaLibrary();
    if (next) return await next.Album.get(title);
    return null;
  }
}

export class Query {}

export async function presentPermissionsPicker(
  mediaTypes?: MediaLibraryApi.MediaTypeFilter[]
): Promise<void> {
  const next = getNextMediaLibrary();
  if (next) await next.presentPermissionsPicker(mediaTypes);
}

export function addListener(
  listener: (event: MediaLibraryApi.MediaLibraryAssetsChangeEvent) => void
): EventSubscription {
  const next = getNextMediaLibrary();
  if (next) return next.addListener(listener);
  return { remove: () => {} };
}

export function removeAllListeners(): void {
  const next = getNextMediaLibrary();
  if (next) next.removeAllListeners();
}
