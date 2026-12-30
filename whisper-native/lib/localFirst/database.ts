import type { SQLiteDatabase } from "expo-sqlite";
import { MIGRATIONS, LOCAL_SCHEMA_VERSION } from "./schema";
import { ensureSearchIndex, forgetSearchIndex, resetSearchIndexCache } from "./searchIndex";
import {
  accountGeneration,
  assertLocalAccount,
  validOwner,
  localAccount,
  onLocalAccountChange,
} from "./account";

type Scope = { db: Promise<SQLiteDatabase>; tail: Promise<unknown> };
const scopes = new Map<string, Scope>();
/**
 * A scoped local-change notice. `conversationIds` names exactly which
 * conversations a write touched, so the inbox can re-read and repaint only
 * those rows instead of the whole window. `kind` separates inbox writes
 * from key/value and other stores the inbox does not render. An absent
 * change (legacy unscoped notify) means "unknown scope": listeners that
 * care must fall back to a full refresh. Every listener is still called —
 * filtering is the listener's choice, never the bus's.
 */
export type LocalChange = {
  kind?: "inbox" | "kv" | "other";
  conversationIds?: readonly string[];
  key?: string;
};
const changes = new Map<string, Set<(change?: LocalChange) => void>>();
export function subscribeLocal(owner: string, listener: (change?: LocalChange) => void) {
  const set = changes.get(owner) ?? new Set();
  changes.set(owner, set);
  set.add(listener);
  return () => {
    set.delete(listener);
  };
}
/**
 * Notifications are coalesced per owner within the current microtask turn
 * (phase 4): a sync pass that saves many conversations used to wake every
 * subscriber once per save, and each wake-up re-read/reconciled. Notices
 * merge by kind (conversation ids union; an unscoped notice absorbs the
 * rest, since it already means "unknown scope — refresh fully"), then
 * deliver once. Every consumer already treats the notice as async work
 * (delta timers, refreshes), so the microtask hop changes no contract.
 */
const pendingNotices = new Map<string, LocalChange[]>();
export function notifyLocal(owner: string, change?: LocalChange) {
  const queue = pendingNotices.get(owner);
  if (queue) {
    queue.push(change ?? {});
    return;
  }
  pendingNotices.set(owner, [change ?? {}]);
  queueMicrotask(() => {
    const notices = pendingNotices.get(owner) ?? [];
    pendingNotices.delete(owner);
    const listeners = changes.get(owner);
    if (!listeners?.size) return;
    const deliver = (notice?: LocalChange) => {
      for (const callback of [...listeners]) {
        try {
          callback(notice);
        } catch {
          console.warn("[local] change listener failed");
        }
      }
    };
    if (notices.some((notice) => !notice.kind)) {
      deliver(undefined);
      return;
    }
    const byKind = new Map<string, LocalChange>();
    for (const notice of notices) {
      const groupKey = notice.kind === "kv" ? `kv:${notice.key ?? ""}` : notice.kind!;
      const existing = byKind.get(groupKey);
      if (!existing) {
        byKind.set(groupKey, { ...notice, conversationIds: notice.conversationIds ? [...notice.conversationIds] : undefined });
      } else if (notice.conversationIds?.length) {
        const merged = new Set([...(existing.conversationIds ?? []), ...notice.conversationIds]);
        existing.conversationIds = [...merged];
      }
    }
    for (const notice of byKind.values()) deliver(notice);
  });
}

async function open(owner: string): Promise<SQLiteDatabase> {
  const SQLite = require("expo-sqlite") as typeof import("expo-sqlite");
  const SecureStore =
    require("expo-secure-store") as typeof import("expo-secure-store");
  const Crypto = require("expo-crypto") as typeof import("expo-crypto");
  const options = {
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  };
  const keyName = `whisper.local.db.${owner}`;
  let key = await SecureStore.getItemAsync(keyName, options);
  if (!key) {
    const bytes = await Crypto.getRandomBytesAsync(32);
    key = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    await SecureStore.setItemAsync(keyName, key, options);
  }
  if (!/^[a-f0-9]{64}$/.test(key))
    throw new Error("Local encryption key is unavailable.");
  const db = await SQLite.openDatabaseAsync(`whisper-local-v1-${owner}.db`);
  try {
    const cipher = await db.getFirstAsync<{ cipher_version?: string }>(
      "PRAGMA cipher_version"
    );
    if (!cipher?.cipher_version)
      throw new Error(
        "Encrypted offline storage requires the new Whisper APK."
      );
    await db.execAsync(
      `PRAGMA key = "x'${key}'"; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON; PRAGMA busy_timeout = 5000;`
    );
    const row = await db.getFirstAsync<{ user_version: number }>(
      "PRAGMA user_version"
    );
    const version = row?.user_version ?? 0;
    if (version > LOCAL_SCHEMA_VERSION)
      throw new Error("Local storage requires a newer app version.");
    for (let i = version; i < LOCAL_SCHEMA_VERSION; i++)
      await db.withTransactionAsync(async () => {
        await db.execAsync(MIGRATIONS[i]);
        await db.execAsync(`PRAGMA user_version = ${i + 1}`);
      });
    // Copy legacy row stores in bounded keyset pages. Source files are retained;
    // a checkpoint is written only after the whole import succeeds.
    const migrated = await db.getFirstAsync(
      "SELECT value FROM sync_state WHERE key = ?",
      ["legacy-import-v1"]
    );
    if (!migrated) {
      for (const name of [`whisper-private-${owner}.db`]) {
        const old = await SQLite.openDatabaseAsync(name);
        try {
          const tables = await old.getAllAsync<{ name: string }>(
            "SELECT name FROM sqlite_master WHERE type='table'"
          );
          for (const table of ["snapshots", "whispers"]) {
            if (!tables.some((t) => t.name === table)) continue;
            let after = 0;
            for (;;) {
              const rows = await old.getAllAsync<Record<string, any>>(
                `SELECT rowid AS legacy_id,* FROM ${table} WHERE rowid > ? ORDER BY rowid LIMIT 100`,
                [after]
              );
              if (!rows.length) break;
              await db.withTransactionAsync(async () => {
                for (const r of rows) {
                  if (table === "snapshots")
                    await db.runAsync(
                      "INSERT OR IGNORE INTO snapshots(cache_key,body) VALUES(?,?)",
                      [r.cache_key, r.body]
                    );
                  else
                    await db.runAsync(
                      "INSERT OR IGNORE INTO whispers(id,stamp,body) VALUES(?,?,?)",
                      [r.id, r.stamp, r.body]
                    );
                }
              });
              after = rows.at(-1)!.legacy_id;
            }
          }
        } finally {
          await old.closeAsync();
        }
      }
      await db.runAsync(
        "INSERT OR REPLACE INTO sync_state(key,value) VALUES(?,?)",
        ["legacy-import-v1", "complete"]
      );
    }
    return db;
  } catch (error) {
    await db.closeAsync();
    throw error;
  }
}
/** One queue for reads, migrations and writes. No transaction can interleave. */
export function withAccountDb<T>(
  owner: string,
  task: (db: SQLiteDatabase) => Promise<T>
): Promise<T> {
  if (!validOwner(owner))
    return Promise.reject(new Error("Invalid local account."));
  owner = owner.toLowerCase();
  const version = accountGeneration();
  try {
    assertLocalAccount(owner, version);
  } catch (error) {
    return Promise.reject(error);
  }
  let state = scopes.get(owner);
  if (!state) {
    const db = open(owner);
    state = { db, tail: Promise.resolve() };
    scopes.set(owner, state);
    const created = state;
    void db.catch(() => {
      if (scopes.get(owner) === created) scopes.delete(owner);
    });
  }
  const work = state.tail.then(async () => {
    assertLocalAccount(owner, version);
    const db = await state!.db;
    assertLocalAccount(owner, version);
    const value = await task(db);
    assertLocalAccount(owner, version);
    return value;
  });
  state.tail = work.catch(() => {});
  return work;
}
/**
 * Opens the encrypted database before a screen asks for it.
 *
 * The first `withAccountDb` call pays for SecureStore key lookup, SQLCipher
 * open and migrations. That cost used to land on the inbox or the first chat a
 * person opened after launch, which is exactly the "my chat is still loading"
 * moment. Warming it at the root moves the work into the launch window.
 */
export async function prewarmLocalDatabase(owner: string): Promise<void> {
  await withAccountDb(owner, async () => undefined).catch(() => {});
}

/**
 * Builds the offline message index off the critical path.
 *
 * Kept separate from `prewarmLocalDatabase`: opening SQLCipher is what the
 * inbox needs before its first paint, whereas the search index is only needed
 * when someone types in the inbox. Running it here still puts it on the same
 * serialized connection (so it can never interleave a transaction with a
 * message save), and callers pace it from an idle slot.
 *
 * A search issued before the warm-up finishes awaits the same memoised task —
 * it is never a correctness dependency, only a latency one.
 */
export async function warmSearchIndex(owner: string): Promise<void> {
  await withAccountDb(owner, (db) => ensureSearchIndex(owner, db)).catch(() => {});
}

export async function getLocalValue<T>(
  owner: string,
  key: string,
  fallback: T
): Promise<T> {
  return withAccountDb(owner, async (db) => {
    const row = await db.getFirstAsync<{ value: string }>(
      "SELECT value FROM sync_state WHERE key=?",
      [key]
    );
    try {
      return row ? (JSON.parse(row.value) as T) : fallback;
    } catch {
      return fallback;
    }
  });
}
export async function setLocalValue(
  owner: string,
  key: string,
  value: unknown
) {
  await withAccountDb(owner, async (db) => {
    await db.runAsync(
      "INSERT OR REPLACE INTO sync_state(key,value) VALUES(?,?)",
      [key, JSON.stringify(value)]
    );
  });
  notifyLocal(owner, { kind: "kv", key });
}

export async function closeLocalDatabases() {
  const current = [...scopes];
  scopes.clear();
  resetSearchIndexCache();
  for (const [, scope] of current) {
    await scope.tail.catch(() => {});
    const db = await scope.db.catch(() => null);
    await db?.closeAsync();
  }
}
onLocalAccountChange(() => {
  for (const [owner, scope] of scopes) {
    if (owner === localAccount()) continue;
    scopes.delete(owner);
    forgetSearchIndex(owner);
    void scope.tail
      .catch(() => {})
      .then(async () => {
        const db = await scope.db.catch(() => null);
        await db?.closeAsync();
      })
      .catch(() => {});
  }
});
