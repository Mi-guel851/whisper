/**
 * Notification sounds — state, persistence, server sync, preview and import.
 *
 * Pure rules (channel ids, validation, fallback) live in `notificationSoundsCore`.
 * This module is the side-effect layer: AsyncStorage, the owner-checked RPC,
 * expo-audio previews, the document picker and the app-private sound store.
 *
 * Every write here is applied locally first (so the screen responds at once),
 * persisted, and then synced to the server in the background. The server copy
 * is what the sender reads when the app is closed, so a failed sync is reported
 * as "not yet on this device's server record" and is retried on the next launch.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Directory, File, Paths } from "expo-file-system";
import * as DocumentPicker from "expo-document-picker";
import { createAudioPlayer, type AudioPlayer } from "expo-audio";
import * as Notifications from "expo-notifications";

import { releaseAudioPlayer, waitForAudioPlayerLoad } from "./audioPlayer";
import { readStoredPushToken } from "./push";
import { supabase } from "./supabase";
import {
  BUILT_IN_SOUNDS,
  SOUND_CATEGORIES,
  channelIdFor,
  extensionOf,
  isNotificationSoundKey,
  prefsForServer,
  resolvedSound,
  sanitizeSoundName,
  validateImportCandidate,
  type ImportRejection,
  type NotificationSoundKey,
  type SoundCategory,
  type SoundPrefs,
} from "./notificationSoundsCore";

const STATE_KEY = "whisper:notification-sounds:v1";

export type CustomSound = {
  id: string;
  name: string;
  /** App-private file name inside the sound store directory. */
  fileName: string;
  sizeBytes: number;
  durationMs: number;
  importedAt: number;
};

export type NotificationSoundState = {
  prefs: SoundPrefs;
  custom: CustomSound[];
};

const EMPTY_STATE: NotificationSoundState = { prefs: {}, custom: [] };

/* Bundled assets. `require` must be static so Metro can resolve each file. */
const BUILT_IN_ASSETS: Partial<Record<NotificationSoundKey, number>> = {
  whisper_chime: require("../assets/sounds/whisper_chime.wav"),
  ring_burst: require("../assets/sounds/ring_burst.wav"),
  send_snap: require("../assets/sounds/send_snap.wav"),
};

/* ---------------------------------------------------------------------------
 * Persistence
 * ------------------------------------------------------------------------- */

let cached: NotificationSoundState | null = null;

function sanitizeState(raw: unknown): NotificationSoundState {
  if (!raw || typeof raw !== "object") return EMPTY_STATE;
  const source = raw as Record<string, unknown>;
  const prefs: SoundPrefs = {};
  if (source.prefs && typeof source.prefs === "object") {
    for (const category of SOUND_CATEGORIES) {
      const value = (source.prefs as Record<string, unknown>)[category.key];
      if (isNotificationSoundKey(value)) prefs[category.key] = value;
    }
  }
  const custom: CustomSound[] = [];
  if (Array.isArray(source.custom)) {
    for (const entry of source.custom) {
      if (!entry || typeof entry !== "object") continue;
      const c = entry as Record<string, unknown>;
      if (typeof c.id !== "string" || typeof c.fileName !== "string" || typeof c.name !== "string") continue;
      custom.push({
        id: c.id,
        name: sanitizeSoundName(c.name),
        fileName: c.fileName,
        sizeBytes: Number(c.sizeBytes) || 0,
        durationMs: Number(c.durationMs) || 0,
        importedAt: Number(c.importedAt) || 0,
      });
    }
  }
  return { prefs, custom };
}

/** Loads the stored state. A corrupt value resolves to the defaults, never throws. */
export async function loadNotificationSounds(): Promise<NotificationSoundState> {
  if (cached) return cached;
  try {
    const raw = await AsyncStorage.getItem(STATE_KEY);
    cached = raw ? sanitizeState(JSON.parse(raw)) : EMPTY_STATE;
  } catch {
    cached = EMPTY_STATE;
  }
  return cached;
}

async function persist(next: NotificationSoundState): Promise<void> {
  cached = next;
  try {
    await AsyncStorage.setItem(STATE_KEY, JSON.stringify(next));
  } catch (error) {
    console.warn("[sounds] preferences could not be saved on this device.", error);
  }
}

/** Returns the stored choice for a category, or the default. */
export function soundFor(state: NotificationSoundState, category: SoundCategory): NotificationSoundKey {
  return resolvedSound(state.prefs, category);
}

/* ---------------------------------------------------------------------------
 * Server sync (owner-checked RPC, built-in keys only)
 * ------------------------------------------------------------------------- */

export type SoundSyncResult = "synced" | "not-registered" | "failed";

/**
 * Sends this device's sound choices to the server. Only built-in keys are sent,
 * never a file or a file name. The RPC returns false when this token is not
 * registered to the signed-in account, which is reported, not treated as success.
 */
export async function syncNotificationSoundsToServer(state?: NotificationSoundState): Promise<SoundSyncResult> {
  try {
    const token = await readStoredPushToken();
    if (!token) return "not-registered";
    const current = state ?? (await loadNotificationSounds());
    const { data, error } = await supabase.rpc("set_device_notification_sounds", {
      p_fcm_token: token,
      p_sounds: prefsForServer(current.prefs),
    });
    if (error) {
      console.warn("[sounds] server sound preferences not synced:", error.message);
      return "failed";
    }
    return data === true ? "synced" : "not-registered";
  } catch (error) {
    console.warn("[sounds] server sound preferences not synced:", error);
    return "failed";
  }
}

/* ---------------------------------------------------------------------------
 * Changing a choice
 * ------------------------------------------------------------------------- */

/**
 * Applies a category's sound immediately, persists it and syncs in the
 * background. The returned promise resolves to the new state so the caller can
 * update the UI without waiting for the network.
 */
export async function setCategorySound(category: SoundCategory, sound: NotificationSoundKey): Promise<NotificationSoundState> {
  const current = await loadNotificationSounds();
  const next: NotificationSoundState = {
    ...current,
    prefs: { ...current.prefs, [category]: sound },
  };
  await persist(next);
  void syncNotificationSoundsToServer(next);
  return next;
}

/** Clears every choice back to the built-in default and syncs the reset. */
export async function restoreDefaultSounds(): Promise<NotificationSoundState> {
  const current = await loadNotificationSounds();
  const next: NotificationSoundState = { ...current, prefs: {} };
  await persist(next);
  void syncNotificationSoundsToServer(next);
  return next;
}

/* ---------------------------------------------------------------------------
 * Preview
 * ------------------------------------------------------------------------- */

let activePreview: AudioPlayer | null = null;

function stopPreview(): void {
  const player = activePreview;
  activePreview = null;
  releaseAudioPlayer(player);
}

/**
 * Plays a built-in sound once, at a volume the user can lower in the picker.
 * Silent has nothing to play. The volume is capped at the level the rest of the
 * app uses for its own tones, so a preview is never louder than a notification.
 */
export async function previewBuiltInSound(sound: NotificationSoundKey, volume = 0.65): Promise<boolean> {
  stopPreview();
  const asset = BUILT_IN_ASSETS[sound];
  if (asset === undefined) return false;
  const player = createAudioPlayer(asset, { updateInterval: 100 });
  player.volume = Math.max(0, Math.min(0.65, volume));
  activePreview = player;
  try {
    await waitForAudioPlayerLoad(player);
    player.play();
    return true;
  } catch {
    stopPreview();
    return false;
  }
}

/** Plays an imported sound. A missing file reports false so the UI can say so. */
export async function previewImportedSound(sound: CustomSound, volume = 0.65): Promise<boolean> {
  stopPreview();
  const file = storedFile(sound);
  if (!file.exists) return false;
  const player = createAudioPlayer({ uri: file.uri }, { updateInterval: 100 });
  player.volume = Math.max(0, Math.min(0.65, volume));
  activePreview = player;
  try {
    await waitForAudioPlayerLoad(player);
    player.play();
    return true;
  } catch {
    stopPreview();
    return false;
  }
}

export function stopSoundPreview(): void {
  stopPreview();
}

/* ---------------------------------------------------------------------------
 * Imported sounds — app-private storage, no upload, no broad permission
 * ------------------------------------------------------------------------- */

function storeDirectory(): Directory {
  return new Directory(Paths.document, "notification-sounds");
}

function storedFile(sound: CustomSound): File {
  return new File(storeDirectory(), sound.fileName);
}

export type ImportOutcome =
  | { status: "imported"; sound: CustomSound }
  | { status: "cancelled" }
  | { status: "rejected"; reason: ImportRejection | "copy-failed" };

/**
 * Lets the user pick an audio file with the system picker (SAF — no broad
 * storage permission), validates it, and copies it into app-private storage.
 * The picker URI is only read here; the stored copy is what survives restarts.
 */
export async function importCustomSound(): Promise<ImportOutcome> {
  let picked;
  try {
    picked = await DocumentPicker.getDocumentAsync({
      type: ["audio/*"],
      copyToCacheDirectory: true,
      multiple: false,
    });
  } catch {
    return { status: "rejected", reason: "unreadable" };
  }
  if (picked.canceled || !picked.assets?.[0]) return { status: "cancelled" };

  const asset = picked.assets[0];
  const ext = extensionOf(asset.name ?? "");
  const durationMs = await probeDurationMs(asset.uri);
  /* A file whose length cannot be decoded will not play later either, so it is
     refused now rather than saved and failing silently at delivery time. */
  if (durationMs === null) return { status: "rejected", reason: "unreadable" };
  const check = validateImportCandidate({
    name: asset.name ?? "",
    sizeBytes: typeof asset.size === "number" ? asset.size : null,
    durationMs,
  });
  if (!check.ok) return { status: "rejected", reason: check.reason };

  const id = `snd_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const fileName = `${id}.${ext}`;
  try {
    const dir = storeDirectory();
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    new File(asset.uri).copy(new File(dir, fileName));
  } catch (error) {
    console.warn("[sounds] imported file could not be copied.", error);
    return { status: "rejected", reason: "copy-failed" };
  }

  const sound: CustomSound = {
    id,
    name: sanitizeSoundName(asset.name ?? "Imported sound"),
    fileName,
    sizeBytes: asset.size ?? 0,
    durationMs: durationMs ?? 0,
    importedAt: Date.now(),
  };
  const current = await loadNotificationSounds();
  await persist({ ...current, custom: [...current.custom, sound] });
  return { status: "imported", sound };
}

/** Decodes just enough to read the length. Null when the file cannot be opened. */
async function probeDurationMs(uri: string): Promise<number | null> {
  const player = createAudioPlayer({ uri }, { updateInterval: 1000 });
  try {
    await waitForAudioPlayerLoad(player, 8_000);
    const seconds = Number(player.duration);
    return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : null;
  } catch {
    return null;
  } finally {
    releaseAudioPlayer(player);
  }
}

export async function renameImportedSound(id: string, name: string): Promise<NotificationSoundState> {
  const current = await loadNotificationSounds();
  const next = {
    ...current,
    custom: current.custom.map((s) => (s.id === id ? { ...s, name: sanitizeSoundName(name) } : s)),
  };
  await persist(next);
  return next;
}

/**
 * Deletes an imported sound's file and record. Imported sounds are never stored
 * in the category preferences, so removing one cannot leave a category pointing
 * at a missing file. A missing file is not an error; the record is still removed.
 */
export async function removeImportedSound(id: string): Promise<NotificationSoundState> {
  const current = await loadNotificationSounds();
  const target = current.custom.find((s) => s.id === id);
  if (target) {
    try {
      const file = storedFile(target);
      if (file.exists) file.delete();
    } catch (error) {
      console.warn("[sounds] imported file could not be deleted.", error);
    }
  }
  const next = { ...current, custom: current.custom.filter((s) => s.id !== id) };
  await persist(next);
  return next;
}

/* ---------------------------------------------------------------------------
 * Test notification
 * ------------------------------------------------------------------------- */

export type TestNotificationOutcome =
  | { status: "scheduled"; channelId: string; sound: NotificationSoundKey }
  | { status: "permission-denied" }
  | { status: "failed" };

/**
 * Schedules a notification for 2 seconds later on the channel the server would
 * use for a direct message with the current choice. Android decides the actual
 * sound, volume, vibration and Do Not Disturb behaviour; this only exercises the
 * same channel the real push uses.
 */
export async function scheduleTestNotification(): Promise<TestNotificationOutcome> {
  try {
    const permission = await Notifications.getPermissionsAsync();
    if (permission.status !== "granted") return { status: "permission-denied" };

    const state = await loadNotificationSounds();
    const sound = soundFor(state, "message");
    const channelId = channelIdFor("message", sound);
    await Notifications.scheduleNotificationAsync({
      content: {
        title: "Whisper test",
        body: `Sound: ${BUILT_IN_SOUNDS[sound].label}. This is how a new message will sound.`,
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
        seconds: 2,
        channelId,
      },
    });
    return { status: "scheduled", channelId, sound };
  } catch (error) {
    console.warn("[sounds] test notification could not be scheduled.", error);
    return { status: "failed" };
  }
}
