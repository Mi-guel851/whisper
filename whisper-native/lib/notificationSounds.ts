/**
 * Notification sounds — state, persistence, server sync, preview and import.
 *
 * Pure rules (channel ids, validation, fallback) live in `notificationSoundsCore`.
 * This module is the side-effect layer: AsyncStorage, the owner-checked RPCs,
 * expo-audio previews, the document picker and the app-private sound store.
 *
 * Every write here is applied locally first (so the screen responds at once),
 * persisted, and then synced to the server in the background. The server copy
 * is what the sender reads when the app is closed, so a failed sync is reported
 * as "not yet on this device's server record" and is retried on the next launch.
 *
 * THE IMPORTED FILE AS A REAL NOTIFICATION SOUND (202610180004, 20-coin unlock)
 *
 * Importing stays free and local — hear it before you buy anything. MAKING it
 * the notification sound is the purchase: `purchaseCustomSoundUnlock` (once,
 * 20 coins), then the file is uploaded to the account's private
 * `custom-sounds` bucket and registered (`register_custom_notification_sound`
 * verifies the object really exists and is really within the size limit), then
 * this device's channels are re-created at the NEXT version
 * (`<stem>_custom_v<N>` — a channel's sound is fixed at creation, so every
 * import takes a fresh version), and the version is written to this device's
 * token row so the server routes `custom` choices to that channel. A device
 * that never imports keeps version 0 and hears the category default — never a
 * channel that would ring silent.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Directory, File, Paths } from "expo-file-system";
import * as DocumentPicker from "expo-document-picker";
import { createAudioPlayer, type AudioPlayer } from "expo-audio";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";

import { releaseAudioPlayer, waitForAudioPlayerLoad } from "./audioPlayer";
import { withAuthTimeout } from "./authTimeout";
import { readStoredPushToken } from "./pushToken";
import { supabase } from "./supabase";
import { CUSTOM_SOUND_UNLOCK_COST } from "./coins";
import {
  BUILT_IN_SOUNDS,
  CUSTOM_SOUND_MAX_VERSION,
  IMPORT_MIME_TYPES,
  SOUND_CATEGORIES,
  channelIdFor,
  customChannelIdFor,
  extensionOf,
  isCustomSoundKey,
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
  /** The `custom_notification_sounds` row id, once the file was uploaded and
   * registered. Null while the sound is local-only (imported, not unlocked). */
  serverId?: string | null;
};

export type NotificationSoundState = {
  prefs: SoundPrefs;
  custom: CustomSound[];
  /**
   * This device's imported-file channel version: bumped once per registration,
   * 0 when no file has ever been registered here. The server keeps a copy on
   * the device's token row (`set_device_custom_sound_version`) so a `custom`
   * choice routes to `<stem>_custom_v<N>` for exactly the file this device
   * holds. Per DEVICE on purpose: the file lives here, not in the account.
   */
  customVersion: number;
  /** Highest allocated channel version, including failed/abandoned attempts. */
  customVersionCounter?: number;
  /** Active registered file; absent in older state means the last registered file. */
  activeCustomId?: string | null;
};

const EMPTY_STATE: NotificationSoundState = { prefs: {}, custom: [], customVersion: 0 };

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
let storedStateReadable = true;
let loadInFlight: Promise<NotificationSoundState> | null = null;
let stateUpdates: Promise<void> = Promise.resolve();
let soundSyncs: Promise<void> = Promise.resolve();

/** Serialize local read-modify-write operations, including fast consecutive taps. */
function updateSoundState<T>(operation: () => Promise<T>): Promise<T> {
  const next = stateUpdates.then(operation, operation);
  stateUpdates = next.then(() => undefined, () => undefined);
  return next;
}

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
        serverId: typeof c.serverId === "string" ? c.serverId : null,
      });
    }
  }
  const customVersion = Math.min(
    CUSTOM_SOUND_MAX_VERSION,
    Math.max(0, Math.floor(Number(source.customVersion) || 0))
  );
  const customVersionCounter = Math.max(customVersion, Math.min(
    CUSTOM_SOUND_MAX_VERSION, Math.max(0, Math.floor(Number(source.customVersionCounter) || 0))
  ));
  const activeCustomId = source.activeCustomId === null || typeof source.activeCustomId === "string"
    ? source.activeCustomId
    : undefined;
  return { prefs, custom, customVersion, customVersionCounter, activeCustomId };
}

/** Loads the stored state. A corrupt value resolves to the defaults, never throws. */
export async function loadNotificationSounds(): Promise<NotificationSoundState> {
  if (cached) return cached;
  if (!loadInFlight) {
    loadInFlight = (async () => {
      try {
        const raw = await AsyncStorage.getItem(STATE_KEY);
        cached = raw ? sanitizeState(JSON.parse(raw)) : EMPTY_STATE;
        storedStateReadable = true;
        mirrorNativeSoundPrefs(cached);
      } catch {
        cached = EMPTY_STATE;
        storedStateReadable = false;
      }
      return cached;
    })();
  }
  try {
    return await loadInFlight;
  } finally {
    loadInFlight = null;
  }
}

/** The Android receiver can route to the local choice before JS/server sync. */
function mirrorNativeSoundPrefs(state: NotificationSoundState) {
  if (Platform.OS !== "android") return;
  try {
    const file = new File(Paths.document, "whisper-notification-sounds.json");
    file.write(JSON.stringify({ prefs: prefsForServer(state.prefs), customVersion: state.customVersion }));
  } catch { /* Server preferences remain available if local storage is unavailable. */ }
}

async function persist(next: NotificationSoundState): Promise<void> {
  try {
    await AsyncStorage.setItem(STATE_KEY, JSON.stringify(next));
    cached = next;
    storedStateReadable = true;
    mirrorNativeSoundPrefs(next);
  } catch {
    // Do not tell the user the choice was saved, or replace a readable cache
    // with a value that will disappear on restart.
    console.warn("[sounds] preferences could not be saved on this device");
    throw new Error("sound-storage-unavailable");
  }
}

async function readableSoundState(): Promise<NotificationSoundState> {
  const state = await loadNotificationSounds();
  if (!storedStateReadable) {
    cached = null; // a later attempt may recover without overwriting old choices
    throw new Error("sound-storage-unavailable");
  }
  return state;
}

/** Returns the stored choice for a category, or the default. */
export function soundFor(state: NotificationSoundState, category: SoundCategory): NotificationSoundKey {
  return resolvedSound(state.prefs, category);
}

/* ---------------------------------------------------------------------------
 * Server sync (owner-checked RPC, allowlisted sound keys only)
 * ------------------------------------------------------------------------- */

export type SoundSyncResult = "synced" | "not-registered" | "failed";

/**
 * Sends this device's allowlisted sound keys to the server, never a file or
 * a file name. The RPC returns false when this token is not
 * registered to the signed-in account, which is reported, not treated as success.
 */
export function syncNotificationSoundsToServer(): Promise<SoundSyncResult> {
  // Both RPCs share a queue and read the latest persisted state at execution
  // time; callers cannot enqueue an obsolete full-state snapshot.
  const next = soundSyncs.then(() => performSoundSync(), () => performSoundSync());
  soundSyncs = next.then(() => undefined, () => undefined);
  return next;
}

async function performSoundSync(): Promise<SoundSyncResult> {
  try {
    const token = await readStoredPushToken();
    if (!token) return "not-registered";
    const current = await loadNotificationSounds();
    if (!storedStateReadable) {
      // A transient read failure is not a request to erase server preferences.
      // Retry the local read on the next foreground/reconnect event.
      cached = null;
      console.warn("[sounds] saved preferences unavailable; sync deferred");
      return "failed";
    }
    /* Publish a usable custom version before its choice. Otherwise a push
       between the two RPCs could be routed to a stale or missing channel. */
    const active = current.customVersion > 0 ? activeCustomSound(current) : null;
    const customVersion = active && await ensureCustomSoundChannels(current, active)
      ? current.customVersion
      : 0;
    const customRequested = Object.values(current.prefs).some(isCustomSoundKey);
    const customUnavailable = customRequested && customVersion === 0;
    const custom = await supabase.rpc("set_device_custom_sound_version", {
      p_fcm_token: token,
      p_version: customVersion,
    });
    if (custom.error) {
      // Old deployments without this RPC can still accept built-in choices.
      if (!(customVersion === 0 && (custom.error.code === "PGRST202" || custom.error.code === "42883"))) {
        console.warn("[sounds] custom sound version not synced");
        return "failed";
      }
    } else if (custom.data !== true) {
      return "not-registered";
    }
    const { data, error } = await supabase.rpc("set_device_notification_sounds", {
      p_fcm_token: token,
      p_sounds: prefsForServer(current.prefs),
    });
    if (error) {
      // The RPC includes a device token; never print an error that may echo it.
      console.warn("[sounds] server sound preferences not synced");
      return "failed";
    }
    if (data !== true) return "not-registered";
    return customUnavailable ? "failed" : "synced";
  } catch {
    console.warn("[sounds] server sound preferences not synced");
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
export function setCategorySound(category: SoundCategory, sound: NotificationSoundKey): Promise<NotificationSoundState> {
  return updateSoundState(async () => {
    const current = await readableSoundState();
    if (isCustomSoundKey(sound)) {
      const active = activeCustomSound(current);
      if (!active) throw new Error("no-registered-custom-sound");
      if (!(await ensureCustomSoundChannels(current, active))) throw new Error("custom-channel-unavailable");
    }
    const next: NotificationSoundState = {
      ...current,
      prefs: { ...current.prefs, [category]: sound },
    };
    await persist(next);
    // Read the latest state when this queued sync actually starts.
    void syncNotificationSoundsToServer();
    return next;
  });
}

/** The currently registered sound whose file is still present on this device. */
export function activeCustomSound(state: NotificationSoundState): CustomSound | null {
  if (state.customVersion < 1 || state.activeCustomId === null) return null;
  try {
    const registered = state.custom.filter((s) => s.serverId && storedFile(s).exists);
    if (state.activeCustomId !== undefined) return registered.find((s) => s.id === state.activeCustomId) ?? null;
    // State from before activeCustomId existed used the last registered file.
    return registered[registered.length - 1] ?? null;
  } catch {
    return null;
  }
}

/** Clears every choice back to the built-in default and syncs the reset. */
export function restoreDefaultSounds(): Promise<NotificationSoundState> {
  return updateSoundState(async () => {
    const current = await readableSoundState();
    const next: NotificationSoundState = { ...current, prefs: {} };
    await persist(next);
    void syncNotificationSoundsToServer();
    return next;
  });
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
  try {
    await updateSoundState(async () => {
      const current = await readableSoundState();
      await persist({ ...current, custom: [...current.custom, sound] });
    });
  } catch {
    // Do not leave an untracked private file if the index could not be saved.
    try { const copy = storedFile(sound); if (copy.exists) copy.delete(); } catch { /* best effort */ }
    return { status: "rejected", reason: "copy-failed" };
  }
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

export function renameImportedSound(id: string, name: string): Promise<NotificationSoundState> {
  return updateSoundState(async () => {
    const current = await readableSoundState();
    const next = {
      ...current,
      custom: current.custom.map((s) => (s.id === id ? { ...s, name: sanitizeSoundName(name) } : s)),
    };
    await persist(next);
    return next;
  });
}

/** Removing the active file clears custom choices; keep the version counter so
 * a later import never reuses an immutable channel that pointed to this file. */
export function removeImportedSound(id: string): Promise<NotificationSoundState> {
  return updateSoundState(async () => {
    const current = await readableSoundState();
    const target = current.custom.find((s) => s.id === id);
    const activeId = current.activeCustomId === undefined
      ? activeCustomSound(current)?.id ?? current.custom.filter((s) => s.serverId).at(-1)?.id ?? null
      : current.activeCustomId;
    const removingActive = activeId === id;
    const prefs = { ...current.prefs };
    if (removingActive || !current.custom.some((s) => s.id !== id && s.serverId && storedFile(s).exists)) {
      for (const category of SOUND_CATEGORIES) {
        if (isCustomSoundKey(prefs[category.key])) delete prefs[category.key];
      }
    }
    const next: NotificationSoundState = {
      ...current,
      prefs,
      activeCustomId: removingActive ? null : current.activeCustomId,
      custom: current.custom.filter((s) => s.id !== id),
    };
    // Save the new routing first; a storage failure leaves the old file intact.
    await persist(next);
    if (target) {
      try { const file = storedFile(target); if (file.exists) file.delete(); }
      catch { console.warn("[sounds] imported file could not be deleted"); }
      if (target.serverId) {
        void Promise.resolve(supabase.rpc("delete_custom_notification_sound", { p_sound_id: target.serverId }))
          .then(({ error }) => { if (error) console.warn("[sounds] registered sound not removed from the account"); })
          .catch(() => console.warn("[sounds] registered sound not removed from the account"));
      }
    }
    void syncNotificationSoundsToServer();
    return next;
  });
}

/* ---------------------------------------------------------------------------
 * THE 20-COIN UNLOCK: purchase, upload, register, versioned channels
 * ------------------------------------------------------------------------- */

export type UnlockPurchaseResult =
  | { status: "unlocked"; alreadyOwned: boolean; charged: number }
  | { status: "insufficient"; message: string }
  | { status: "price-mismatch"; message: string }
  | { status: "error"; message: string };

/**
 * Buys the right to use imported sounds as notification sounds — once, 20
 * coins, on the account (not the device). The price this app displayed is sent
 * along so the server can refuse if its own price changed since the screen was
 * rendered. `already_owned` charges nothing on a second device.
 */
export async function purchaseCustomSoundUnlock(): Promise<UnlockPurchaseResult> {
  try {
    const { data, error } = await supabase.rpc("purchase_custom_sound_unlock", {
      p_expected_price: CUSTOM_SOUND_UNLOCK_COST,
    });
    if (error) {
      const message = error.message ?? "Could not complete the purchase.";
      if (/WH201|price has changed/i.test(message)) return { status: "price-mismatch", message };
      if (/WH202|need 20 coins/i.test(message)) return { status: "insufficient", message };
      return { status: "error", message };
    }
    const receipt = (data ?? {}) as { already_owned?: boolean; charged?: number };
    return {
      status: "unlocked",
      alreadyOwned: Boolean(receipt.already_owned),
      charged: Number(receipt.charged ?? 0),
    };
  } catch (error) {
    return { status: "error", message: "Could not complete the purchase." };
  }
}

/** Whether this account has already bought the imported-sound unlock. */
export async function customSoundUnlockOwned(): Promise<boolean> {
  try {
    const { data } = await supabase
      .from("user_entitlements")
      .select("entitlement")
      .eq("entitlement", "custom_notification_sound")
      .limit(1);
    return (data ?? []).length > 0;
  } catch {
    return false;
  }
}

export type RegisterSoundResult =
  | { status: "registered"; sound: CustomSound; version: number }
  | { status: "not-unlocked"; message: string }
  | { status: "missing-file" }
  | { status: "upload-failed"; message: string }
  | { status: "rejected"; message: string }
  | { status: "error"; message: string };

/**
 * Makes an imported file THE notification sound:
 *
 *   1. purchase the unlock (no-op, already-owned, on a second device);
 *   2. upload the file to the account's private `custom-sounds` bucket;
 *   3. register it — the server verifies the object exists and its real size;
 *   4. bump this device's channel version, create `<stem>_custom_v<N>`
 *      channels naming the local file, and record the version on the token row.
 *
 * Only after all four is the `custom` choice offered to categories. Any failure
 * leaves the previous state working: the old channels stay, the choice is
 * unchanged, and nothing was charged except a successful unlock purchase
 * (which is permanent and never re-charged).
 */
export async function registerImportedSound(sound: CustomSound): Promise<RegisterSoundResult> {
  if (Platform.OS !== "android" || Number(Platform.Version) < 26) {
    return { status: "error", message: "Imported notification sounds require Android 8 or later." };
  }
  const file = storedFile(sound);
  if (!file.exists) return { status: "missing-file" };
  try {
    const current = await readableSoundState();
    if (Math.max(current.customVersion, current.customVersionCounter ?? 0) >= CUSTOM_SOUND_MAX_VERSION) {
      return { status: "error", message: "This phone has reached the imported-sound channel limit." };
    }
  } catch {
    return { status: "error", message: "Sound preferences could not be read on this phone." };
  }

  const unlock = await purchaseCustomSoundUnlock();
  if (unlock.status !== "unlocked") {
    if (unlock.status === "insufficient") return { status: "not-unlocked", message: unlock.message };
    if (unlock.status === "price-mismatch") return { status: "rejected", message: unlock.message };
    return { status: "error", message: unlock.message };
  }

  let serverId = sound.serverId ?? null;
  if (serverId) {
    // Reusing a previously registered file must not create another account row
    // or charge another unlock. The owner-checked RPC verifies ownership.
    const selected = await supabase.rpc("set_custom_notification_sound", { p_sound_id: serverId });
    if (selected.error || selected.data !== true) {
      return { status: "error", message: "The saved sound could not be selected for this account." };
    }
  } else {
    const { data: session } = await withAuthTimeout("getSession for sound upload", () =>
      supabase.auth.getSession()
    );
    const uid = session.session?.user?.id;
    if (!uid) return { status: "error", message: "Sign in first." };
    const ext = extensionOf(sound.fileName);
    const mime = IMPORT_MIME_TYPES[ext];
    const storagePath = `${uid}/${sound.id}.${ext}`;
    if (!mime) return { status: "rejected", message: "Supported formats: MP3, M4A, WAV, OGG." };

    let bytes: Uint8Array;
    try { bytes = await file.bytes(); } catch { return { status: "missing-file" }; }
    const { error: uploadError } = await supabase.storage
      .from("custom-sounds")
      .upload(storagePath, bytes, { contentType: mime, upsert: true });
    if (uploadError) return { status: "upload-failed", message: uploadError.message };

    const { data: registered, error: registerError } = await supabase.rpc(
      "register_custom_notification_sound",
      {
        p_name: sound.name,
        p_size_bytes: sound.sizeBytes,
        p_duration_ms: sound.durationMs,
        p_mime_type: mime,
        p_storage_path: storagePath,
      }
    );
    if (registerError) return { status: "rejected", message: registerError.message };
    const row = (registered ?? {}) as { id?: string };
    if (!row.id) return { status: "error", message: "The server did not confirm the sound." };
    serverId = row.id;
  }

  try {
    return await updateSoundState(async (): Promise<RegisterSoundResult> => {
      const current = await readableSoundState();
      if (!current.custom.some((s) => s.id === sound.id) || !storedFile(sound).exists) {
        return { status: "missing-file" };
      }
      const counter = Math.max(current.customVersion, current.customVersionCounter ?? 0);
      if (counter >= CUSTOM_SOUND_MAX_VERSION) {
        return { status: "error", message: "This phone has reached the imported-sound channel limit." };
      }
      const version = counter + 1;
      const updated: CustomSound = { ...sound, serverId };
      const savedSounds = current.custom.map((s) => (s.id === sound.id ? updated : s));
      const oldActiveId = current.activeCustomId === undefined
        ? activeCustomSound(current)?.id ?? null
        : current.activeCustomId;
      // Reserve the immutable ID *before* creation. A failure or app crash can
      // leave channels behind; retrying must never reuse those potentially bad IDs.
      const reserved: NotificationSoundState = {
        ...current, custom: savedSounds, customVersionCounter: version, activeCustomId: oldActiveId,
      };
      await persist(reserved);
      const next: NotificationSoundState = {
        ...reserved,
        customVersion: version,
        activeCustomId: sound.id,
      };
      if (!(await ensureCustomSoundChannels(next, updated))) {
        return { status: "error", message: "The sound was saved to your account, but this phone could not set up its notification channels. Try again." };
      }
      await persist(next);
      void syncNotificationSoundsToServer();
      return { status: "registered", sound: updated, version };
    });
  } catch {
    return { status: "error", message: "Sound preferences could not be saved on this phone." };
  }
}

/**
 * Creates this device's versioned custom channels. A FileProvider content URI
 * gives the Android ringtone player a grantable read-only handle; the file
 * itself stays private. Android fixes the sound at channel creation.
 */
export async function ensureCustomSoundChannels(
  state: NotificationSoundState,
  sound: CustomSound
): Promise<boolean> {
  if (Platform.OS !== "android" || Number(Platform.Version) < 26 || state.customVersion < 1) return false;
  try {
    const file = storedFile(sound);
    if (!file.exists) return false;
    const contentUri = file.contentUri;
    if (!contentUri.startsWith("content://")) return false;
    await Promise.all(
      SOUND_CATEGORIES.map(async (category) => {
        const id = customChannelIdFor(category.key, state.customVersion);
        if (!id) throw new Error("invalid custom channel");
        const existing = await Notifications.getNotificationChannelAsync(id);
        const created = await Notifications.setNotificationChannelAsync(id, {
          name: `${category.label} · ${sound.name}`,
          description: `Imported notification sound "${sound.name}".`,
          importance: importanceForCategory(category.key),
          sound: contentUri,
          vibrationPattern: [0, 250, 250, 250],
          lightColor: "#22d3ee",
          enableLights: true,
          enableVibrate: true,
          showBadge: true,
          lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
          audioAttributes: {
            usage: Notifications.AndroidAudioUsage.NOTIFICATION,
            contentType: Notifications.AndroidAudioContentType.SONIFICATION,
          },
          bypassDnd: category.key === "call",
        });
        // On an old binary without the content-URI patch, a new channel falls
        // back to "default". Existing user-changed sounds are left untouched.
        if (!created || (!existing && created.sound !== "custom")) throw new Error("custom channel unavailable");
      })
    );
    return true;
  } catch {
    console.warn("[sounds] custom channels could not be created");
    return false;
  }
}

/**
 * The importance each category's custom channel must match its built-in twin
 * (`importanceForSoundCategory` in lib/push.ts): a sound choice must never
 * change how loud a push is, only how it rings.
 */
function importanceForCategory(category: SoundCategory): Notifications.AndroidImportance {
  if (category === "call") return Notifications.AndroidImportance.MAX;
  if (category === "message") return Notifications.AndroidImportance.HIGH;
  return Notifications.AndroidImportance.DEFAULT;
}

/**
 * Re-creates this device's custom channels on launch (channels survive
 * restarts; this closes the gap when registration could not create them).
 * Safe to call anywhere, any time.
 */
export async function restoreCustomChannelsOnLaunch(): Promise<void> {
  try {
    const state = await loadNotificationSounds();
    const active = activeCustomSound(state);
    if (!active || state.customVersion < 1) return;
    await ensureCustomSoundChannels(state, active);
  } catch {
    /* Channels are re-asserted on every launch; a failed one is retried then. */
  }
}

/* ---------------------------------------------------------------------------
 * Test notification
 * ------------------------------------------------------------------------- */

export type TestNotificationOutcome =
  | { status: "scheduled"; channelId: string; sound: NotificationSoundKey }
  | { status: "permission-denied" }
  | { status: "channel-unavailable" }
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
    if (!storedStateReadable) return { status: "failed" };
    const sound = soundFor(state, "message");
    const active = isCustomSoundKey(sound) ? activeCustomSound(state) : null;
    // A missing imported file advertises version 0 to the server. Do not
    // claim that a test of a stale, unusable custom channel tested the choice.
    if (isCustomSoundKey(sound) && (!active || Platform.OS !== "android" || Number(Platform.Version) < 26)) {
      return { status: "channel-unavailable" };
    }
    const channelId = isCustomSoundKey(sound)
      ? customChannelIdFor("message", state.customVersion) ?? channelIdFor("message", "whisper_chime")
      : channelIdFor("message", sound);
    const soundLabel = isCustomSoundKey(sound) ? active!.name : BUILT_IN_SOUNDS[sound].label;
    if (Platform.OS === "android" && Number(Platform.Version) >= 26 &&
        !(await Notifications.getNotificationChannelAsync(channelId))) {
      return { status: "channel-unavailable" };
    }
    // Before Android 8 there are no channels: a local notification needs its
    // own sound instead. The native remote builder applies the same mapping.
    const legacySound = Platform.OS === "android" && Number(Platform.Version) < 26 && !isCustomSoundKey(sound)
      ? (sound === "silent" ? false : BUILT_IN_SOUNDS[sound].resource ?? "default")
      : undefined;
    await Notifications.scheduleNotificationAsync({
      content: {
        title: "Whisper test",
        body: `Sound: ${soundLabel}. This tests the phone's message sound, not server delivery.`,
        ...(legacySound !== undefined ? { sound: legacySound } : {}),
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

