import { forgetAnonName } from "./identity";
import { getMyDisplayName, setMyDisplayName } from "./chatNames";
import { cached, peekCacheSync, readCache, writeCache } from "./offlineCache";
import { localAccount } from "./localFirst/account";
import {
  localAccountPrefs,
  localProfile,
  saveLocalAccountPrefs,
  saveProfileLocal,
  type AccountPrefValues,
} from "./localFirst/repository";
import { isOnline, isTransportError } from "./net";
import { authRequest, supabase } from "./supabase";
import { CHAT_AUTO_DELETE_24H_COLUMN } from "../../shared/chatExpiry";
import {
  NOTIFICATION_PREF_KEYS,
  notificationMasterPatch,
  writeNotificationMaster,
  writeNotificationPrefTiers,
  type NotificationMasterPrefs,
  type NotificationPrefKey,
} from "../../shared/notificationMaster";
import { publicProfileLabel, publicProfileUrl, siteUrl } from "./publicUrls";
import { mustChangePassword } from "./passwordFlag";
import type { Profile } from "./types";

/**
 * The profile row and the wallet.
 *
 * `profiles` is the one table the client writes freely (that is how the web
 * app's profile page saves a bio and `NotificationSettingsCard` flips switches)
 * — but two of its columns are guarded by a database trigger: `is_admin` and
 * `anon_name` cannot be set from a client, so this file never tries. Attempting
 * either would be rejected, and worse, would look like a feature.
 */

export const BIO_LIMIT = 140;
export const USERNAME_MIN = 3;
/** The web form's cap. Kept identical so a handle chosen on either client is
    always valid on the other. */
export const USERNAME_MAX = 24;

/**
 * The profile row, cache-first.
 *
 * Every screen that shows a face, a handle or a bio calls this — the profile
 * tab, `/u`, the friends list, the drawer, the chat header. Offline it now
 * answers from the last row the server sent instead of returning `null`, which
 * is the difference between a profile that is readable on a plane and one that
 * reads as "this account does not exist".
 *
 * A failed refresh NEVER clears the cached row: `cached()` only writes on a
 * successful load.
 */
export async function fetchProfile(userId: string): Promise<Profile | null> {
  /* The session is asked for in PARALLEL with the cache read, never before
     it. The old order awaited `getSession()` first, so a cold start whose
     token refresh was slow (or a dead radio) delayed even the cached row
     behind a network budget — the profile equivalent of the chat-open bug.
     The cache key is chosen from the local account, which session restore
     sets synchronously from device storage; the loader re-checks the real
     session before deciding which columns a guest may select. */
  const owner = localAccount();
  const sessionPromise = authRequest("profile owner session", () => supabase.auth.getSession())
    .then((result) => result.data.session).catch(() => null);
  // Guests do not have SELECT on profile_completed. Keep guest and signed-in
  // snapshots separate so a guest cache entry cannot replace the owner's
  // onboarding state after sign-in. Neither snapshot contains a real name.
  const guest = !owner;
  const result = await cached<Profile | null>({
    deduplicate: true,
    key: guest ? `profile:public:v2:${userId}` : `profile:safe:v2:${userId}`,
    onCache: (value) => {
      /* Every cache paint also lands in the account's encrypted database,
         merged with whatever fragment (e.g. anon_name) is already there. */
      if (value && owner) void saveProfileLocal(owner, value).catch(() => {});
    },
    loader: async () => {
      const session = await sessionPromise;
      const isGuest = !session;
      const { data, error } = await supabase
        .from("profiles")
        .select(isGuest
          ? "id,username,bio,avatar_url,anon_name,created_at"
          : "id,username,bio,avatar_url,anon_name,profile_completed,created_at")
        .eq("id", userId)
        .maybeSingle();

      if (error && error.code !== "PGRST116") {
        console.warn("[profile] fetch failed:", error.message);
        throw error;
      }
      const row = data as Partial<Profile> | null;
      const profile = row ? ({ ...row, display_name: null } as Profile) : null;
      if (profile && owner) await saveProfileLocal(owner, profile).catch(() => {});
      return profile;
    },
  });
  const session = await sessionPromise;

  // This cache is shared between accounts on one device. Own real names are
  // never persisted under a profile-id lookup that another session might read.
  if (!result.data) return null;
  if (session?.user.id !== userId) return { ...result.data, display_name: null };
  const displayName = await getMyDisplayName().catch(() => null);
  return { ...result.data, display_name: displayName };
}

const PROFILE_CACHE_KEYS = (userId: string) => [
  `profile:safe:v2:${userId}`,
  `profile:public:v2:${userId}`,
];

/**
 * The last profile row already in this process — no disk, no network.
 *
 * A profile opened from the inbox, a post or a chat header should paint its
 * name, face and bio on the first frame. `fetchProfile` is cache-first but
 * still awaits the network before it resolves; this synchronous read is what
 * lets the screen seed `useState` while that refresh is in flight.
 */
export function peekProfileCache(userId: string): Profile | null {
  for (const key of PROFILE_CACHE_KEYS(userId)) {
    const row = peekCacheSync<Profile | null>(key)?.data;
    if (row) return row;
  }
  return null;
}

/** Disk-backed cache read for a cold process, before the network answers. */
export async function readCachedProfile(userId: string): Promise<Profile | null> {
  /* The encrypted per-account database is the durable source; the KV cache
     below it is only a mirror for synchronous peeks. A fragment row that
     only carries an anon_name (identity.ts) is not a full profile, so it
     never shadows a complete cached row. */
  const owner = localAccount();
  if (owner) {
    const stored = await localProfile(owner, userId).catch(() => null);
    if (stored && (stored.username || stored.created_at || stored.avatar_url || stored.bio)) {
      return { ...stored, display_name: stored.id === owner ? stored.display_name ?? null : null };
    }
  }
  for (const key of PROFILE_CACHE_KEYS(userId)) {
    const row = (await readCache<Profile | null>(key))?.data;
    if (row) return row;
  }
  return null;
}

/** Writes a profile row straight into the cache — optimistic edit support. */
export async function primeProfileCache(userId: string, profile: Profile): Promise<void> {
  const clean = { ...profile, display_name: null };
  await writeCache(`profile:safe:v2:${userId}`, clean);
  const owner = localAccount();
  if (owner) await saveProfileLocal(owner, clean).catch(() => {});
}

/** Live public verification state for shared /u and anonymous-send surfaces. */
export async function fetchProfileVerified(username: string): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc("profile_is_verified_by_username", {
      uname: username,
    });
    return !error && data === true;
  } catch {
    return false;
  }
}

/**
 * The gated public-link identity.
 *
 * `public_link_identity_for` is the only route by which a real display name
 * reaches a public link, and the DATABASE decides whether the gate opens:
 *
 *   - a signed-in visitor (inside the native app) is always answered with
 *     the ANONYMOUS handle, so clicking a link can never trace an anonymous
 *     name back to a username; and
 *   - an outside guest is answered with the real name and photo ONLY if the
 *     owner explicitly opted in.
 *
 * The answer is per-visit and is never written to the offline cache.
 */
export type PublicLinkIdentity = {
  profile_id: string;
  username: string;
  anon_name: string | null;
  display_name: string | null;
  avatar_url: string | null;
  bio: string | null;
  public_identity_revealed: boolean;
};

export async function fetchPublicLinkIdentity(username: string): Promise<PublicLinkIdentity | null> {
  try {
    const { data, error } = await supabase.rpc("public_link_identity_for", {
      p_username: username,
    });
    if (error || !data) return null;
    const row = (Array.isArray(data) ? data[0] : data) as PublicLinkIdentity | null;
    return row ?? null;
  } catch {
    /* A failed gate read must read as "no identity", never as a fallback to
       a name fetched by some other route. */
    return null;
  }
}

/** The subset the settings screen toggles. */
export type NotificationPrefs = {
  push_notifications: boolean;
  notify_feed_posts: boolean;
  notify_replies: boolean;
  notify_likes: boolean;
  notify_friend_requests: boolean;
  notify_coin_transfers: boolean;
  notify_calls: boolean;
  /* 202612310008: feed activity (reposts/quotes/mentions) gates the
     notification row; core channels (messages/whispers/verification)
     gate the device alert only — the record always lands. */
  notify_reposts: boolean;
  notify_quotes: boolean;
  notify_mentions: boolean;
  notify_messages: boolean;
  notify_whispers: boolean;
  notify_verification: boolean;
  find_a_match_enabled: boolean;
};

/** Defaults read as ON: NULL means on, matching `is distinct from false` in SQL. */
export const DEFAULT_PREFS: NotificationPrefs = {
  push_notifications: true,
  notify_feed_posts: true,
  notify_replies: true,
  notify_likes: true,
  notify_friend_requests: true,
  notify_coin_transfers: true,
  notify_calls: true,
  notify_reposts: true,
  notify_quotes: true,
  notify_mentions: true,
  notify_messages: true,
  notify_whispers: true,
  notify_verification: true,
  find_a_match_enabled: true,
};

async function fetchNotificationPrefsNetwork(userId: string): Promise<NotificationPrefs> {
  /* Tiered by migration, newest first: the full set, then without the
     202612310008 ringing columns, then without notify_likes
     (202612310007). A project missing a tier errors on that select and
     the next tier answers instead, so one unapplied migration never
     drops every category to its default; the missing columns read as
     their default — on (null = on). */
  const ringing = "notify_reposts,notify_quotes,notify_mentions,notify_messages,notify_whispers,notify_verification,";
  const columns =
    "push_notifications,notify_feed_posts,notify_replies,notify_likes,notify_friend_requests,notify_coin_transfers,notify_calls," +
    ringing +
    "find_a_match_enabled";
  const tiers = [
    columns,
    columns.replace(ringing, ""),
    columns.replace(ringing, "").replace("notify_likes,", ""),
  ];
  let data: Record<string, boolean | null> | null = null;
  for (const tier of tiers) {
    const result = await supabase.from("profiles").select(tier).eq("id", userId).maybeSingle();
    if (!result.error && result.data) {
      data = result.data as unknown as Record<string, boolean | null>;
      break;
    }
    if (!result.error) break; // No profile row yet: defaults below.
  }

  if (!data) {
    /* A project without 202609100004 has none of the category columns; the
       global switch still exists from 202608190003, so ask for it alone. */
    const fallback = await supabase
      .from("profiles")
      .select("push_notifications")
      .eq("id", userId)
      .maybeSingle();

    const globalValue = (fallback.data as { push_notifications?: boolean | null } | null)?.push_notifications;
    return { ...DEFAULT_PREFS, push_notifications: globalValue !== false };
  }

  const next = { ...DEFAULT_PREFS };
  for (const key of Object.keys(DEFAULT_PREFS) as (keyof NotificationPrefs)[]) {
    next[key] = (data as Record<string, boolean | null>)[key] !== false;
  }
  return next;
}

/**
 * Local-first read. The encrypted database value is what the switches show —
 * including a value the server has not confirmed yet — and the network
 * reconciles in the background without overwriting pending keys. Only an
 * account with no local value waits for the server, and a failed network
 * read then falls back to the documented defaults instead of inventing a
 * saved state.
 */
export async function fetchNotificationPrefs(userId: string): Promise<NotificationPrefs> {
  const owner = localAccount() === userId ? userId : null;
  const local = owner ? await localAccountPrefs(owner).catch(() => null) : null;
  const localValues = local?.values.notification_prefs;
  if (localValues && Object.keys(localValues).length) {
    const pendingKeys = new Set(Object.keys(local?.pending.notification_prefs ?? {}));
    void fetchNotificationPrefsNetwork(userId)
      .then(async (fresh) => {
        if (!owner) return;
        const confirmed = Object.fromEntries(
          Object.entries(fresh).filter(([key]) => !pendingKeys.has(key))
        ) as Record<string, boolean>;
        if (Object.keys(confirmed).length)
          await saveLocalAccountPrefs(owner, { notification_prefs: confirmed }).catch(() => {});
      })
      .catch(() => {});
    return { ...DEFAULT_PREFS, ...localValues } as NotificationPrefs;
  }
  const fresh = await fetchNotificationPrefsNetwork(userId);
  if (owner) await saveLocalAccountPrefs(owner, { notification_prefs: fresh }).catch(() => {});
  return fresh;
}

/**
 * Saves one preference locally first, then on the server.
 *
 * Returns `"saved"` only when the server confirmed the write. A transport
 * failure (offline, dead radio, timeout) keeps the local value and queues
 * the change for the next sync — the caller must say "saved on this device"
 * rather than claiming a server save that never happened. A definitive
 * server refusal still throws so the caller can roll its optimistic switch
 * back — a toggle that lies about the saved state is worse than one that
 * takes a beat.
 */
export async function saveNotificationPref(
  userId: string,
  key: keyof NotificationPrefs,
  value: boolean
): Promise<"saved" | "queued"> {
  const owner = localAccount() === userId ? userId : null;
  const before = owner ? await localAccountPrefs(owner).catch(() => null) : null;
  const previousValue = before?.values.notification_prefs?.[key];
  if (owner)
    await saveLocalAccountPrefs(owner, { notification_prefs: { [key]: value } }, { pending: true }).catch(() => {});
  if (!isOnline()) return "queued";
  const { error } = await supabase
    .from("profiles")
    .update({ [key]: value })
    .eq("id", userId);

  if (error) {
    if (isTransportError(error)) return "queued";
    /* Definitive refusal: restore the previous local value and drop the
       pending key, so the database never keeps a value the server refused. */
    if (owner && previousValue !== undefined)
      await saveLocalAccountPrefs(owner, { notification_prefs: { [key]: previousValue } }).catch(() => {});
    throw error;
  }
  if (owner)
    await saveLocalAccountPrefs(owner, { notification_prefs: { [key]: value } }).catch(() => {});
  return "saved";
}

/**
 * The ONE notification switch (shared/notificationMaster.ts): writes every
 * notification preference column to `value` — and nothing else, so
 * `find_a_match_enabled`, which shares this local bucket, is untouched.
 * Same contract as `saveNotificationPref`: local value first, `"saved"`
 * only on server confirmation, `"queued"` when offline/transport keeps
 * the pending patch for `flushPendingAccountPrefs`, and a throw on a
 * definitive refusal after restoring the exact previous mix locally
 * (the tier writer restores it on the server). A pre-migration tier is
 * skipped, not failed: its columns and writers do not exist yet, and
 * once they land the master honestly reads mixed/on until the next tap.
 */
export async function saveAllNotificationPrefs(
  userId: string,
  value: boolean,
  previous: NotificationMasterPrefs
): Promise<"saved" | "queued"> {
  const owner = localAccount() === userId ? userId : null;
  const patch = notificationMasterPatch(value);
  if (owner)
    await saveLocalAccountPrefs(owner, { notification_prefs: patch }, { pending: true }).catch(() => {});
  if (!isOnline()) return "queued";
  try {
    await writeNotificationMaster(
      (tierPatch) => supabase.from("profiles").update(tierPatch).eq("id", userId),
      value,
      previous
    );
  } catch (error) {
    if (isTransportError(error)) return "queued";
    if (owner)
      await saveLocalAccountPrefs(owner, { notification_prefs: { ...previous } }).catch(() => {});
    throw error;
  }
  if (owner)
    await saveLocalAccountPrefs(owner, { notification_prefs: patch }).catch(() => {});
  return "saved";
}

/** The two message-gate switches Settings owns, with their server defaults. */
export type AccountMessagePrefs = {
  verified_only_dms: boolean;
  chat_auto_delete_24h: boolean;
};

async function fetchAccountMessagePrefsNetwork(userId: string): Promise<AccountMessagePrefs> {
  const { data, error } = await supabase
    .from("profiles")
    .select(`verified_only_dms, ${CHAT_AUTO_DELETE_24H_COLUMN}`)
    .eq("id", userId)
    .maybeSingle();
  if (error || !data) return { verified_only_dms: false, chat_auto_delete_24h: true };
  const row = data as Record<string, boolean | null>;
  return {
    verified_only_dms: row.verified_only_dms === true,
    chat_auto_delete_24h: row[CHAT_AUTO_DELETE_24H_COLUMN] !== false,
  };
}

/**
 * Local-first read of the message-gate switches: the database value paints
 * Settings offline (the old read showed invented defaults the moment the
 * radio died), the server reconciles behind it, and pending keys are never
 * overwritten by a stale server answer.
 */
export async function fetchAccountMessagePrefs(userId: string): Promise<AccountMessagePrefs> {
  const owner = localAccount() === userId ? userId : null;
  const local = owner ? await localAccountPrefs(owner).catch(() => null) : null;
  const values = local?.values;
  if (owner && values && (values.verified_only_dms !== undefined || values.chat_auto_delete_24h !== undefined)) {
    const pending = local?.pending ?? {};
    void fetchAccountMessagePrefsNetwork(userId)
      .then(async (fresh) => {
        const confirmed: AccountPrefValues = {};
        if (pending.verified_only_dms === undefined) confirmed.verified_only_dms = fresh.verified_only_dms;
        if (pending.chat_auto_delete_24h === undefined) confirmed.chat_auto_delete_24h = fresh.chat_auto_delete_24h;
        if (Object.keys(confirmed).length) await saveLocalAccountPrefs(owner, confirmed).catch(() => {});
      })
      .catch(() => {});
    return {
      verified_only_dms: values.verified_only_dms ?? false,
      chat_auto_delete_24h: values.chat_auto_delete_24h ?? true,
    };
  }
  const fresh = await fetchAccountMessagePrefsNetwork(userId);
  if (owner) await saveLocalAccountPrefs(owner, fresh).catch(() => {});
  return fresh;
}

/**
 * Same contract as `saveNotificationPref`: `"saved"` only on a server
 * confirmation, `"queued"` for a transport failure with the local value
 * kept, and a throw only for a definitive server refusal.
 */
export async function saveAccountMessagePref(
  userId: string,
  key: "verified_only_dms" | "chat_auto_delete_24h",
  value: boolean
): Promise<"saved" | "queued"> {
  const owner = localAccount() === userId ? userId : null;
  const before = owner ? await localAccountPrefs(owner).catch(() => null) : null;
  const previousValue = before?.values[key];
  if (owner) await saveLocalAccountPrefs(owner, { [key]: value }, { pending: true }).catch(() => {});
  if (!isOnline()) return "queued";
  const { error } = await supabase
    .from("profiles")
    .update({ [key]: value })
    .eq("id", userId);
  if (error) {
    if (isTransportError(error)) return "queued";
    if (owner && previousValue !== undefined)
      await saveLocalAccountPrefs(owner, { [key]: previousValue }).catch(() => {});
    throw error;
  }
  if (owner) await saveLocalAccountPrefs(owner, { [key]: value }).catch(() => {});
  return "saved";
}

/**
 * Uploads preference changes queued while offline. Called by the sync
 * service on foreground, reconnect and realtime wake-ups. Returns false
 * when there is nothing (more) to send; throws on a definitive refusal so
 * the remaining pending values stay queued for the next attempt instead of
 * being silently dropped.
 */
export async function flushPendingAccountPrefs(userId: string): Promise<boolean> {
  if (localAccount() !== userId || !isOnline()) return false;
  const local = await localAccountPrefs(userId).catch(() => null);
  if (!local) return false;
  const pending = local.pending;
  const hasMessagePrefs = pending.verified_only_dms !== undefined || pending.chat_auto_delete_24h !== undefined;
  const hasNotificationPrefs =
    pending.notification_prefs !== undefined && Object.keys(pending.notification_prefs).length > 0;
  if (!hasMessagePrefs && !hasNotificationPrefs) return false;

  const confirmed: AccountPrefValues = {};
  if (hasMessagePrefs) {
    const payload: Record<string, boolean> = {};
    if (pending.verified_only_dms !== undefined) payload.verified_only_dms = pending.verified_only_dms === true;
    if (pending.chat_auto_delete_24h !== undefined)
      payload[CHAT_AUTO_DELETE_24H_COLUMN] = pending.chat_auto_delete_24h === true;
    const { error } = await supabase.from("profiles").update(payload).eq("id", userId);
    if (error) throw error;
    if (payload.verified_only_dms !== undefined) confirmed.verified_only_dms = payload.verified_only_dms;
    if (payload[CHAT_AUTO_DELETE_24H_COLUMN] !== undefined)
      confirmed.chat_auto_delete_24h = payload[CHAT_AUTO_DELETE_24H_COLUMN];
  }
  if (hasNotificationPrefs) {
    /* Tiered like every other notification write: a queued master tap
       must not wedge sync forever on a pre-migration database (the
       missing tier is skipped; its writers do not exist yet). Keys
       outside the master set — `find_a_match_enabled` shares this
       bucket — keep their plain single update. A failure throws with
       the pending patch intact for an idempotent retry. */
    const pendingPrefs = pending.notification_prefs as Record<string, boolean>;
    const masterPatch: Partial<NotificationMasterPrefs> = {};
    const rest: Record<string, boolean> = {};
    for (const [key, value] of Object.entries(pendingPrefs)) {
      if ((NOTIFICATION_PREF_KEYS as readonly string[]).includes(key))
        masterPatch[key as NotificationPrefKey] = value;
      else rest[key] = value;
    }
    if (Object.keys(rest).length) {
      const { error } = await supabase.from("profiles").update(rest).eq("id", userId);
      if (error) throw error;
    }
    await writeNotificationPrefTiers(
      (tierPatch) => supabase.from("profiles").update(tierPatch).eq("id", userId),
      masterPatch
    );
    confirmed.notification_prefs = { ...pendingPrefs };
  }
  await saveLocalAccountPrefs(userId, confirmed);
  return true;
}

export type ProfileEdit = {
  displayName?: string;
  username?: string;
  bio?: string;
  avatarUrl?: string | null;
};

export async function saveProfile(userId: string, edit: ProfileEdit): Promise<void> {
  const payload: Record<string, string | null> = {};

  if (edit.username !== undefined) payload.username = edit.username.trim().toLowerCase() || null;
  if (edit.bio !== undefined) payload.bio = edit.bio.trim().slice(0, BIO_LIMIT) || null;
  if (edit.avatarUrl !== undefined) payload.avatar_url = edit.avatarUrl;

  if (Object.keys(payload).length === 0 && edit.displayName === undefined) return;

  if (Object.keys(payload).length) {
    const { error } = await supabase.from("profiles").update(payload).eq("id", userId);
    if (error) throw error;
  }
  if (edit.displayName !== undefined) await setMyDisplayName(edit.displayName);

  /* Profile edits must survive a restart, and on this device the merged row is
     now the newest truth we hold — so the cache is updated rather than
     invalidated. Invalidating would mean the next offline launch shows the
     pre-edit name, which is the "my changes did not stick" report. */
  const previous = (await readCache<Profile | null>(`profile:safe:v2:${userId}`))?.data ?? null;
  const merged: Profile = {
    ...(previous ?? ({} as Profile)),
    ...(payload as Partial<Profile>),
    id: userId,
  } as Profile;
  await writeCache(`profile:safe:v2:${userId}`, { ...merged, display_name: null });
  const owner = localAccount();
  if (owner === userId) await saveProfileLocal(owner, { ...merged, display_name: null }).catch(() => {});
}

/** Marks the onboarding profile complete, as the web `/complete-profile` does. */
export async function completeProfile(userId: string, username: string, displayName: string): Promise<void> {
  const { error } = await supabase
    .from("profiles")
    .update({
      username: username.trim().toLowerCase(),
      profile_completed: true,
    })
    .eq("id", userId);

  if (error) throw error;
  await setMyDisplayName(displayName.trim() || username.trim());

  /* Onboarding just finished: record it locally, so the next cold launch — and
     every offline launch after it — knows this account is complete without
     asking the server. Without this the /index fork has no local answer and has
     to wait for a round trip it may never get. */
  await rememberProfileComplete(userId, true);
}

/**
 * Records the onboarding answer locally.
 *
 * Two writers need this and they used to disagree: `completeProfile` above
 * cached `true`, while `app/complete-profile.tsx` — the screen a *native*
 * Google or email signup actually finishes on — wrote the database flag and no
 * cache at all. The result was an account that was genuinely finished but had
 * no local evidence of it, so the next cold launch depended entirely on one
 * round trip inside a launch timer. That is the glitch this fixes: the cache is
 * written by both paths now, and `false` is written too, which is what stops a
 * half-finished signup from being routed home on the next launch.
 *
 * Deliberately does not throw: this is a local convenience, and a device with
 * no storage still has the network answer.
 */
export async function rememberProfileComplete(userId: string, complete: boolean): Promise<void> {
  try {
    await writeCache(`profile-complete:${userId}`, complete);
  } catch {
    /* Storage denied or full — the server answer remains authoritative. */
  }
}

/**
 * The sign-in-time check the web app uses to choose the app home vs
 * /complete-profile.
 *
 * THIS IS THE SINGLE MOST DANGEROUS CALL IN THE APP, and it used to be wrong.
 *
 * It destructured only `data` and answered `Boolean(data?.profile_completed)`.
 * A failed query returns `{ data: null }`, so the answer was `false` — "this
 * account has not finished onboarding" — for a reason that had nothing to do
 * with the account. On a dropped connection that sent a fully onboarded,
 * signed-in user to /complete-profile, the exact defect in §10/§35: a request
 * that failed being read as a proof about the profile.
 *
 * The three answers are now genuinely three:
 *
 *   true      — the row says profile_completed, or the last known row did and
 *               the network is unreachable right now.
 *   false     — the server answered and the row says the profile is incomplete.
 *   `null`    — we could not find out (no cached row, no server). Callers route
 *               optimistically to the app home and re-check when the network
 *               returns; they must never route to onboarding on a `null`.
 *
 * The answer is cached per user so the offline case has something to answer
 * with, and so a cold launch paints the right home without waiting on a round
 * trip.
 */
export async function isProfileComplete(userId: string): Promise<boolean | null> {
  const key = `profile-complete:${userId}`;

  const result = await cached<boolean>({
    key,
    /* Only a "yes" is ever persisted: readers of this key act on it offline
       (the home nudge, the deep-link containment), so a cached "false" from
       one bad round-trip must not be able to pose as their local answer. */
    shouldWrite: (value) => value === true,
    loader: async () => {
      const { data, error } = await supabase
        .from("profiles")
        .select("profile_completed")
        .eq("id", userId)
        .maybeSingle();

      if (error) throw error;
      return Boolean((data as { profile_completed?: boolean } | null)?.profile_completed);
    },
  });

  if (result.data !== null) return result.data;
  return null;
}

/**
 * The synchronous answer for routing decisions that cannot wait a frame.
 *
 * `undefined` means "no opinion" — the caller should not gate on it. Used by
 * the `/index` fork to avoid flashing Complete Profile on a cold offline
 * launch.
 */
export async function cachedProfileComplete(userId: string): Promise<boolean | undefined> {
  const entry = await readCache<boolean>(`profile-complete:${userId}`);
  return entry?.data;
}

/**
 * The same routing decision, but it cannot cost a round-trip.
 *
 * WHY THIS EXISTS
 *
 * `isProfileComplete` is a server read. Calling it as the *last* thing before
 * `router.replace` means the tap that finishes sign-in, the tap that puts a
 * temporary password behind you, and the tap that saves the setup form all sit
 * on a network round-trip before anything moves on screen. That is the wait
 * the report describes: the button is released, the spinner stops, and then
 * nothing happens for a second.
 *
 * This answers first and asks second. A cached "yes" is a fact about the
 * account that no server round-trip is going to retract, so it routes
 * immediately; only an account we have never seen waits, and then the answer is
 * the same one `isProfileComplete` would have given. A read that fails still
 * routes into the app rather than to onboarding, which is the recoverable
 * direction the rest of this module already guarantees.
 */
export async function fastDestinationAfterAuth(
  userId: string
): Promise<"/change-password" | "/complete-profile" | "/(tabs)/feed"> {
  /* A temporary password outranks every other destination, and it is a single
     small column. It is awaited because routing past it would show the feed to
     an account that is not allowed to see it yet. */
  if (await mustChangePassword(userId, { force: true })) return "/change-password";

  const known = await cachedProfileComplete(userId);
  if (known === true) return "/(tabs)/feed";

  const complete = await isProfileComplete(userId);
  return complete === false ? "/complete-profile" : "/(tabs)/feed";
}

/**
 * The web form's own keystroke filter: letters, numbers, underscores and dots,
 * lowercased.
 *
 * Used as the user types rather than as a rule they are punished for breaking —
 * a character that cannot be in a username never reaches the input, so the
 * link preview under the field is always the link they will actually get.
 */
export function sanitizeUsername(value: string): string {
  return value.replace(/[^a-zA-Z0-9_.]/g, "").toLowerCase();
}

/** Validates a username the way the web form does, before it ever hits the API. */
export function validateUsername(value: string): string | null {
  const username = value.trim().toLowerCase();
  if (!username) return "Pick a username for your Whisper link.";
  if (username.length < USERNAME_MIN) return `Usernames are at least ${USERNAME_MIN} characters.`;
  if (username.length > USERNAME_MAX) return `Keep usernames under ${USERNAME_MAX} characters.`;
  if (!/^[a-z0-9_.]+$/.test(username)) return "Letters, numbers, underscores and dots only.";
  return null;
}

/**
 * Is this handle already someone else's?
 *
 * A pre-flight check, not the authority: `profiles.username` carries the unique
 * constraint and the database is what actually refuses a duplicate, so `saveProfile`
 * still maps a 23505 back to "that username is taken". This exists so the field
 * can say so BEFORE the Save button is pressed — and so the user is never told
 * "saved" about a write the server rejected.
 */
export async function isUsernameTaken(value: string, exceptUserId: string): Promise<boolean> {
  const clean = value.trim().toLowerCase();
  if (!clean) return false;
  const { data } = await supabase
    .from("profiles")
    .select("id")
    .eq("username", clean)
    .maybeSingle();
  if (!data) return false;
  return (data as { id: string }).id !== exceptUserId;
}

/**
 * The user's public Whisper link — where anonymous messages are sent to them.
 *
 * `whi-sper.me/u/<username>` in the product's own copy (the landing page, the
 * link card, the AI assistant's answer), and the URL the deployment actually
 * serves. Built from `lib/publicUrls.ts` (canonical https://whi-sper.me,
 * EXPO_PUBLIC_SITE_URL override) so a self-hosted install produces its own link
 * rather than a Whisper one, and so no screen can mint a link on the retired
 * Vercel host.
 */
export function whisperLink(username: string | null | undefined): string {
  return publicProfileUrl(username) ?? `${siteUrl()}/setup`;
}

/** The display form used in the UI: `whi-sper.me/u/name`. */
export function whisperLinkLabel(username: string | null | undefined): string {
  return publicProfileLabel(username);
}

/** Clears the cached anonymous name after an edit, so the next render re-reads. */
export function invalidateIdentity(userId: string) {
  forgetAnonName(userId);
}
