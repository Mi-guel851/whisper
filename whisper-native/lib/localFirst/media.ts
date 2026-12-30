import * as FS from "expo-file-system/legacy";
import {
  accountGeneration,
  assertLocalAccount,
  localAccount,
  onLocalAccountChange,
} from "./account";
import {
  withAccountDb,
  getLocalValue,
  setLocalValue,
  notifyLocal,
} from "./database";
import { isOnline } from "../net";
export type MediaKind =
  | "voice"
  | "image"
  | "avatar"
  | "attachment"
  | "sticker"
  | "staging";
export type MediaRecord = {
  id: string;
  conversation_id: string | null;
  message_id: string | null;
  kind: MediaKind;
  uri: string;
  bytes: number;
  digest: string;
  duration_ms: number | null;
  protected: number;
  last_used_at: number;
  source: string | null;
};
export type DataPreferences = {
  limitMB: number;
  wifiOnly: boolean;
  autoWifi: boolean;
  autoMobile: boolean;
  restoreMedia: boolean;
  automaticRestore: boolean;
  /**
   * Keep profile pictures on the device on any connection.
   *
   * Avatars are a different size class from chat media: a generated face is a
   * few kilobytes and a profile picture is a thumbnail, while "auto-download on
   * mobile data" exists to protect a metered plan from photos and video. Tying
   * the two together had a visible cost — on mobile data no face was ever
   * written to disk, so an inbox that had just been read online reopened as a
   * column of grey placeholders. This stays on by default, is small enough to
   * fit inside the same storage limit, and can still be turned off.
   */
  cacheAvatars: boolean;
};
export const DEFAULT_DATA_PREFERENCES: DataPreferences = {
  limitMB: 512,
  wifiOnly: true,
  autoWifi: true,
  autoMobile: false,
  restoreMedia: false,
  automaticRestore: true,
  cacheAvatars: true,
};
export const dataPreferences = (owner: string) =>
  getLocalValue(owner, "data-preferences", DEFAULT_DATA_PREFERENCES);
export async function saveDataPreferences(
  owner: string,
  patch: Partial<DataPreferences>
) {
  await withAccountDb(owner, async (db) => {
    const row = await db.getFirstAsync<{ value: string }>(
      "SELECT value FROM sync_state WHERE key=?",
      ["data-preferences"]
    );
    let old = DEFAULT_DATA_PREFERENCES;
    try {
      if (row) old = { ...old, ...JSON.parse(row.value) };
    } catch {}
    const next = { ...old, ...patch };
    next.limitMB = Math.min(4096, Math.max(128, next.limitMB));
    await db.runAsync(
      "INSERT OR REPLACE INTO sync_state(key,value) VALUES(?,?)",
      ["data-preferences", JSON.stringify(next)]
    );
  });
  notifyLocal(owner, { kind: "other" });
}

const jobs = new Map<string, Promise<string>>();
const cancels = new Map<string, () => void>();
const wifiJobs = new Set<string>();
let running = 0;
const waiting: Array<() => void> = [];
async function slot() {
  if (running >= 2) await new Promise<void>((resolve) => waiting.push(resolve));
  running++;
  return () => {
    running--;
    waiting.shift()?.();
  };
}
export const privateDirectory = (owner: string) =>
  `${FS.documentDirectory}whisper-private/${owner}/`;
async function mediaPath(
  owner: string,
  id: string,
  extension = "bin",
  staging = false
) {
  assertLocalAccount(owner);
  if (!FS.documentDirectory) throw new Error("Private storage is unavailable.");
  const Crypto = require("expo-crypto") as typeof import("expo-crypto");
  const hash = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    id
  );
  const directory = `${privateDirectory(owner)}${
    staging ? "outgoing" : "media"
  }/`;
  await FS.makeDirectoryAsync(directory, { intermediates: true });
  return `${directory}${hash}.${
    extension.replace(/[^a-z0-9]/gi, "").slice(0, 8) || "bin"
  }`;
}
async function metadata(uri: string) {
  const info = await FS.getInfoAsync(uri, { md5: true });
  if (!info.exists || info.isDirectory || !info.size || !info.md5)
    throw new Error("This media file is missing or incomplete.");
  return { bytes: info.size, digest: info.md5 };
}
/** Integrity is a local checksum for corruption detection, not sender authentication. */
export async function localMedia(
  owner: string,
  id: string
): Promise<string | null> {
  assertLocalAccount(owner);
  const row = await withAccountDb(owner, (db) =>
    db.getFirstAsync<MediaRecord>("SELECT * FROM media WHERE id=?", [id])
  );
  if (!row || !row.uri.startsWith(privateDirectory(owner))) return null;
  if (row.message_id) {
    const exists = await withAccountDb(owner, (db) =>
      db.getFirstAsync(
        row.conversation_id
          ? "SELECT id FROM messages WHERE id=?"
          : "SELECT id FROM whispers WHERE id=?",
        [row.message_id!]
      )
    );
    if (!exists) return null;
  }
  if (row.conversation_id) {
    const allowed = await withAccountDb(owner, (db) =>
      db.getFirstAsync(
        "SELECT id FROM conversations WHERE id=? AND revoked=0",
        [row.conversation_id!]
      )
    );
    if (!allowed) return null;
  }
  try {
    const info = await metadata(row.uri);
    assertLocalAccount(owner);
    if (info.bytes !== row.bytes || info.digest !== row.digest)
      throw new Error("Corrupt media");
    await withAccountDb(owner, (db) =>
      db.runAsync("UPDATE media SET last_used_at=? WHERE id=?", [
        Date.now(),
        id,
      ])
    );
    return row.uri;
  } catch {
    await withAccountDb(owner, (db) =>
      db.runAsync("DELETE FROM media WHERE id=?", [id])
    );
    return null;
  }
}
async function space(owner: string, bytes: number, reusable = true) {
  const free = await FS.getFreeDiskStorageAsync();
  if (free < bytes + 20 * 1024 * 1024)
    throw new Error(
      "Your phone is low on storage. Free some space and try again."
    );
  if (!reusable) return;
  const prefs = await dataPreferences(owner);
  if (bytes > prefs.limitMB * 1024 * 1024)
    throw new Error("This file exceeds your download storage limit.");
  const stats = await withAccountDb(owner, async (db) => ({
    downloaded:
      (
        await db.getFirstAsync<{ bytes: number }>(
          "SELECT coalesce(sum(bytes),0) AS bytes FROM media WHERE protected=0"
        )
      )?.bytes ?? 0,
  }));
  if (stats.downloaded + bytes > prefs.limitMB * 1024 * 1024)
    await evictMedia(
      owner,
      stats.downloaded + bytes - prefs.limitMB * 1024 * 1024
    );
}
export async function retainMedia(input: {
  owner: string;
  id: string;
  uri: string;
  kind: MediaKind;
  conversationId?: string;
  messageId?: string;
  durationMs?: number;
  protected?: boolean;
  viewOnce?: boolean;
  extension?: string;
}): Promise<string> {
  if (input.viewOnce && input.kind !== "staging")
    throw new Error("View-once content cannot be cached.");
  assertLocalAccount(input.owner);
  if (
    input.uri.startsWith(`${FS.documentDirectory}whisper-private/`) &&
    !input.uri.startsWith(privateDirectory(input.owner))
  )
    throw new Error("This media belongs to another account.");
  const existing = await localMedia(input.owner, input.id);
  if (existing) return existing;
  const version = accountGeneration(),
    info = await metadata(input.uri);
  await space(input.owner, info.bytes, input.kind !== "staging");
  const baseDestination = await mediaPath(
      input.owner,
      input.id,
      input.extension,
      input.kind === "staging"
    ),
    destination = baseDestination.replace(
      /\.([a-z0-9]+)$/i,
      `.${info.digest}.$1`
    ),
    part = `${destination}.part`;
  try {
    await FS.copyAsync({ from: input.uri, to: part });
    const complete = await metadata(part);
    if (complete.bytes !== info.bytes || complete.digest !== info.digest)
      throw new Error("Media copy was interrupted.");
    assertLocalAccount(input.owner, version);
    const old = await FS.getInfoAsync(destination, { md5: true });
    if (
      old.exists &&
      !old.isDirectory &&
      old.size === complete.bytes &&
      old.md5 === complete.digest
    )
      await FS.deleteAsync(part, { idempotent: true });
    else {
      if (old.exists) await FS.deleteAsync(destination, { idempotent: true });
      await FS.moveAsync({ from: part, to: destination });
    }
    await withAccountDb(input.owner, async (db) => {
      await db.withTransactionAsync(async () => {
        await db.runAsync(
          "INSERT OR REPLACE INTO media(id,conversation_id,message_id,kind,uri,bytes,digest,duration_ms,protected,last_used_at,source) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
          [
            input.id,
            input.conversationId ?? null,
            input.messageId ?? null,
            input.kind,
            destination,
            complete.bytes,
            complete.digest,
            input.durationMs ?? null,
            input.protected ? 1 : 0,
            Date.now(),
            null,
          ]
        );
        if (input.messageId)
          await db.runAsync(
            "INSERT OR IGNORE INTO media_refs(media_id,message_id) VALUES(?,?)",
            [input.id, input.messageId]
          );
      });
    });
    notifyLocal(input.owner, { kind: "other" });
    return destination;
  } finally {
    await FS.deleteAsync(part, { idempotent: true }).catch(() => {});
  }
}
export async function resolveMedia(input: {
  owner: string;
  id: string;
  kind: Exclude<MediaKind, "staging">;
  source: (signal?: AbortSignal) => Promise<string>;
  wifiOnly?: boolean;
  conversationId?: string;
  messageId?: string;
  durationMs?: number;
  viewOnce?: boolean;
  extension?: string;
  signal?: AbortSignal;
}): Promise<string> {
  if (input.viewOnce)
    throw new Error("View-once content cannot enter the reusable cache.");
  const local = await localMedia(input.owner, input.id);
  if (local) return local;
  if (!isOnline())
    throw new Error("Not downloaded yet. Download this media when connected.");
  const key = `${input.owner}:${input.id}`;
  const active = jobs.get(key);
  if (active) return active;
  const task = (async () => {
    const release = await slot(),
      version = accountGeneration();
    let temporary: string | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;
    const controller = new AbortController();
    let cancelDownload: (() => void) | undefined;
    const cancel = () => {
      cancelled = true;
      controller.abort();
      cancelDownload?.();
    };
    cancels.set(key, cancel);
    if (input.wifiOnly) wifiJobs.add(key);
    input.signal?.addEventListener("abort", cancel, { once: true });
    try {
      assertLocalAccount(input.owner, version);
      if (input.signal?.aborted) throw new Error("Download cancelled.");
      if (input.wifiOnly) {
        const network = await import("expo-network");
        if ((await network.getNetworkStateAsync()).type !== "WIFI")
          throw new Error("Waiting for Wi-Fi.");
      }
      await withAccountDb(input.owner, (db) =>
        db.runAsync(
          "INSERT OR REPLACE INTO downloads(id,state,received,total,updated_at,error) VALUES(?,?,?,?,?,NULL)",
          [input.id, "downloading", 0, 0, Date.now()]
        )
      );
      const source = await input.source(controller.signal);
      if (cancelled) throw new Error("Download cancelled.");
      let uri = source;
      if (/^https:\/\//.test(source)) {
        temporary = `${await mediaPath(
          input.owner,
          input.id,
          "download"
        )}.part`;
        const download = FS.createDownloadResumable(
          source,
          temporary,
          {},
          (progress) => {
            if (cancelled) return;
            const now = Date.now();
            if (now - lastProgress < 500) return;
            lastProgress = now;
            void withAccountDb(input.owner, (db) =>
              db.runAsync(
                "UPDATE downloads SET received=?,total=?,updated_at=? WHERE id=?",
                [
                  progress.totalBytesWritten,
                  progress.totalBytesExpectedToWrite,
                  now,
                  input.id,
                ]
              )
            ).catch(() => {});
          }
        );
        let lastProgress = 0;
        cancelDownload = () => {
          void download.cancelAsync().catch(() => {});
        };
        timer = setTimeout(cancel, 30_000);
        const result = await download.downloadAsync();
        if (!result || result.status < 200 || result.status >= 300)
          throw new Error(
            `Media download failed (${result?.status ?? "interrupted"}).`
          );
        uri = result.uri;
      }
      if (cancelled) throw new Error("Download timed out or was cancelled.");
      assertLocalAccount(input.owner, version);
      const result = await retainMedia({ ...input, uri });
      await withAccountDb(input.owner, (db) =>
        db.runAsync("UPDATE downloads SET state=?,updated_at=? WHERE id=?", [
          "complete",
          Date.now(),
          input.id,
        ])
      );
      return result;
    } catch (error) {
      await withAccountDb(input.owner, (db) =>
        db.runAsync(
          "UPDATE downloads SET state=?,error=?,updated_at=? WHERE id=?",
          [
            "failed",
            "Download interrupted. Tap to retry.",
            Date.now(),
            input.id,
          ]
        )
      ).catch(() => {});
      throw error;
    } finally {
      if (timer) clearTimeout(timer);
      input.signal?.removeEventListener("abort", cancel);
      cancels.delete(key);
      wifiJobs.delete(key);
      if (temporary)
        await FS.deleteAsync(temporary, { idempotent: true }).catch(() => {});
      release();
    }
  })();
  jobs.set(key, task);
  void task
    .finally(() => {
      if (jobs.get(key) === task) jobs.delete(key);
    })
    .catch(() => {});
  return task;
}
export function cancelMediaDownloads() {
  for (const cancel of cancels.values()) cancel();
}
onLocalAccountChange(cancelMediaDownloads);
export async function forgetMedia(owner: string, id: string) {
  const row = await withAccountDb(owner, (db) =>
    db.getFirstAsync<MediaRecord>(
      "SELECT * FROM media WHERE id=? AND protected=0",
      [id]
    )
  );
  if (!row || !row.uri.startsWith(privateDirectory(owner))) return;
  assertLocalAccount(owner);
  await FS.deleteAsync(row.uri, { idempotent: true });
  await withAccountDb(owner, async (db) => {
    await db.runAsync("DELETE FROM media WHERE id=? AND protected=0", [id]);
    await db.runAsync("DELETE FROM media_refs WHERE media_id=?", [id]);
  });
  notifyLocal(owner, { kind: "other" });
}
/** Delete cached media files attached to messages that have left the database
 *  (used by the 24-hour chat expiry cache purge). Only files inside this
 *  account's private directory are removed; protected media is left alone. */
export async function forgetMediaForMessages(
  owner: string,
  messageIds: string[]
) {
  if (!messageIds.length) return;
  /* Chunked at 400 placeholders: an expiry purge can hand over thousands of
     ids, and SQLite caps bound variables per statement. */
  const chunks: string[][] = [];
  for (let i = 0; i < messageIds.length; i += 400)
    chunks.push(messageIds.slice(i, i + 400));
  const rows = await withAccountDb(owner, async (db) => {
    const found: MediaRecord[] = [];
    for (const chunk of chunks)
      found.push(
        ...(await db.getAllAsync<MediaRecord>(
          `SELECT * FROM media WHERE message_id IN (${chunk.map(() => "?").join(",")})`,
          chunk
        ))
      );
    return found;
  });
  const prefix = privateDirectory(owner);
  for (const row of rows) {
    if (row.uri.startsWith(prefix)) {
      try {
        await FS.deleteAsync(row.uri, { idempotent: true });
      } catch { /* File already gone; still drop its DB row below. */ }
    }
  }
  await withAccountDb(owner, async (db) => {
    for (const chunk of chunks) {
      const placeholders = chunk.map(() => "?").join(",");
      await db.runAsync(
        `DELETE FROM media_refs WHERE message_id IN (${placeholders})`,
        chunk
      );
      await db.runAsync(
        `DELETE FROM media WHERE message_id IN (${placeholders})`,
        chunk
      );
    }
  });
}

export async function releaseStaging(
  owner: string,
  id: string,
  keepAs?: {
    id: string;
    messageId: string;
    conversationId: string;
    kind: MediaKind;
  }
) {
  const row = await withAccountDb(owner, (db) =>
    db.getFirstAsync<MediaRecord>("SELECT * FROM media WHERE id=?", [id])
  );
  if (!row) return;
  if (keepAs)
    await retainMedia({
      owner,
      id: keepAs.id,
      uri: row.uri,
      kind: keepAs.kind,
      messageId: keepAs.messageId,
      conversationId: keepAs.conversationId,
      durationMs: row.duration_ms ?? undefined,
      extension: "m4a",
    });
  await withAccountDb(owner, (db) =>
    db.runAsync("UPDATE media SET protected=0 WHERE id=?", [id])
  );
  await forgetMedia(owner, id);
}
export async function evictMedia(
  owner: string,
  bytes = Number.MAX_SAFE_INTEGER
) {
  const rows = await withAccountDb(owner, (db) =>
    db.getAllAsync<MediaRecord>(
      "SELECT * FROM media WHERE protected=0 AND kind<>'staging' ORDER BY last_used_at ASC"
    )
  );
  let removed = 0;
  for (const row of rows) {
    if (removed >= bytes) break;
    await forgetMedia(owner, row.id);
    removed += row.bytes;
  }
  return removed;
}
export async function storageUsage(owner: string) {
  const rows = await withAccountDb(owner, (db) =>
    db.getAllAsync<MediaRecord>("SELECT * FROM media")
  );
  const usage = {
    total: 0,
    downloaded: 0,
    voice: 0,
    images: 0,
    attachments: 0,
    pending: 0,
    database: 0,
    conversations: {} as Record<string, number>,
  };
  for (const row of rows) {
    const info = await FS.getInfoAsync(row.uri);
    if (!info.exists || info.isDirectory) continue;
    const bytes = info.size ?? 0;
    usage.total += bytes;
    if (row.protected) usage.pending += bytes;
    else usage.downloaded += bytes;
    if (row.kind === "voice") usage.voice += bytes;
    else if (row.kind === "image" || row.kind === "avatar")
      usage.images += bytes;
    else usage.attachments += bytes;
    if (row.conversation_id)
      usage.conversations[row.conversation_id] =
        (usage.conversations[row.conversation_id] ?? 0) + bytes;
  }
  const pages = await withAccountDb(owner, async (db) => ({
    count: await db.getFirstAsync<{ page_count: number }>("PRAGMA page_count"),
    size: await db.getFirstAsync<{ page_size: number }>("PRAGMA page_size"),
  }));
  usage.database =
    (pages.count?.page_count ?? 0) * (pages.size?.page_size ?? 0);
  const path = await withAccountDb(owner, async (db) => db.databasePath);
  let measured = 0;
  for (const suffix of ["", "-wal", "-shm"]) {
    const info = await FS.getInfoAsync(
      `${path.startsWith("file:") ? path : "file://" + path}${suffix}`
    );
    if (info.exists && !info.isDirectory) measured += info.size ?? 0;
  }
  const prefix = path.slice(0, path.lastIndexOf("/") + 1);
  for (const name of [
    `whisper-chat-${owner}.db`,
    `whisper-private-${owner}.db`,
  ])
    for (const suffix of ["", "-wal", "-shm"]) {
      const uri = `${prefix}${name}${suffix}`;
      const info = await FS.getInfoAsync(
        uri.startsWith("file:") ? uri : "file://" + uri
      );
      if (info.exists && !info.isDirectory) measured += info.size ?? 0;
    }
  if (measured) usage.database = measured;
  usage.total += usage.database;
  return usage;
}
/** Remove only abandoned partial downloads; completed/protected files survive. */
export async function cleanMediaPartials(owner: string) {
  const dir = `${privateDirectory(owner)}media/`;
  const info = await FS.getInfoAsync(dir);
  if (!info.exists) return;
  const referenced = new Set(
    (
      await withAccountDb(owner, (db) =>
        db.getAllAsync<{ uri: string }>("SELECT uri FROM media")
      )
    ).map((row) => row.uri)
  );
  for (const name of await FS.readDirectoryAsync(dir)) {
    const uri = dir + name;
    if (referenced.has(uri)) continue;
    const file = await FS.getInfoAsync(uri);
    if (
      file.exists &&
      !file.isDirectory &&
      Number.isFinite(file.modificationTime) &&
      Date.now() - file.modificationTime * 1000 > 24 * 60 * 60 * 1000
    )
      await FS.deleteAsync(uri, { idempotent: true });
  }
}

export const currentMediaOwner = localAccount;

export async function autoDownloadAllowed(owner: string) {
  const prefs = await dataPreferences(owner);
  try {
    const Network = require("expo-network") as typeof import("expo-network");
    const network = await Network.getNetworkStateAsync();
    if (network.isConnected === false || network.isInternetReachable === false)
      return false;
    return network.type === Network.NetworkStateType.WIFI
      ? prefs.autoWifi
      : prefs.autoMobile;
  } catch {
    return false;
  }
}

/**
 * Whether an avatar may be written to persistent storage right now.
 *
 * Connectivity is the only transport gate: an avatar is cached whenever there
 * is a connection to fetch it on, independent of the Wi-Fi/mobile policy that
 * governs photos, video and voice notes — those are megabytes each, an avatar
 * is kilobytes. The person's `cacheAvatars` switch is still the final word, so
 * "do not keep profile pictures" remains one tap away.
 */
export async function avatarCacheAllowed(owner: string) {
  const prefs = await dataPreferences(owner);
  if (prefs.cacheAvatars === false) return false;
  try {
    const Network = require("expo-network") as typeof import("expo-network");
    const network = await Network.getNetworkStateAsync();
    return network.isConnected !== false && network.isInternetReachable !== false;
  } catch {
    return false;
  }
}

export function cancelWifiDownloads() {
  for (const key of wifiJobs) cancels.get(key)?.();
}
