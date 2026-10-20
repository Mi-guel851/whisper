import { apiBase } from "./feed";
import { authRequest, supabase } from "./supabase";
import type { FeedPost } from "./types";

/**
 * Official posts — the native port of the web app's `lib/creator.ts` plus the
 * publish call from `app/creator/page.tsx`.
 *
 * The role is not a client claim: `author_role = 'whisper_creator'` is written
 * by the database only, and the publish route re-verifies the session's
 * account with `is_whisper_creator()` server-side before it stores anything.
 * The client's only job is to *show* the right identity and give the creator a
 * way to publish — an impostor who edits this file changes nothing.
 */

/**
 * One copy of the role rules lives in `lib/feed.ts` (the readers' module);
 * these re-exports keep the creator surface importing from here, the way the
 * web app's `lib/creator.ts` is the single import site.
 */
export { isCreatorPost, OFFICIAL_IDENTITY } from "./feed";

/** Value for every official Whisper post. Written by the database only. */
export const CREATOR_ROLE = "whisper_creator" as const;

/** Value for every ordinary whisper. Also the column default. */
export const USER_ROLE = "user" as const;

export type AuthorRole = typeof CREATOR_ROLE | typeof USER_ROLE;

export type CreatorAccess =
  | { state: "checking" }
  | { state: "no" }
  | { state: "yes"; userId: string }
  | { state: "unavailable" };

/**
 * Whether the signed-in account may publish official posts — the web app's
 * `useCreatorAccess`, resolved from the `is_whisper_creator` RPC. `false`
 * because the RPC is missing (an older database) is "unavailable", not "no":
 * the screen should say so rather than accuse the user.
 */
export async function checkCreatorAccess(): Promise<CreatorAccess> {
  try {
    const {
      data: { session },
    } = await authRequest("getSession", () => supabase.auth.getSession());
    if (!session) return { state: "no" };

    const { data, error } = await supabase.rpc("is_whisper_creator");
    if (error) {
      console.warn("[creator] is_whisper_creator unavailable:", error.message);
      return { state: "unavailable" };
    }
    return data === true ? { state: "yes", userId: session.user.id } : { state: "no" };
  } catch (error) {
    console.warn("[creator] access check failed:", error);
    return { state: "unavailable" };
  }
}


/**
 * The drawer's badge asks this on every open. `is_whisper_creator` cannot
 * change while the session lives, so one answer per session is enough: the
 * result is cached by user id and revalidated on a long interval. Failures are
 * NOT cached — "unavailable" must be retried, or a flaky radio would hide a
 * real creator's console for the rest of the session.
 */
let creatorCache: { userId: string; value: boolean; at: number } | null = null;
let creatorInFlight: Promise<CreatorAccess> | null = null;

export async function checkCreatorAccessCached(
  userId: string,
  options: { maxAgeMs?: number; force?: boolean } = {}
): Promise<CreatorAccess> {
  const maxAgeMs = options.maxAgeMs ?? 10 * 60_000;
  if (
    !options.force &&
    creatorCache &&
    creatorCache.userId === userId &&
    Date.now() - creatorCache.at < maxAgeMs
  ) {
    return creatorCache.value ? { state: "yes", userId } : { state: "no" };
  }
  if (creatorInFlight) return creatorInFlight;
  creatorInFlight = checkCreatorAccess()
    .then((access) => {
      if (access.state === "yes" || access.state === "no") {
        creatorCache = { userId, value: access.state === "yes", at: Date.now() };
      }
      return access;
    })
    .finally(() => {
      creatorInFlight = null;
    });
  return creatorInFlight;
}

/** Sign-out/account switch: the next user must not inherit this badge. */
export function resetCreatorCache(): void {
  creatorCache = null;
}

/**
 * Publish an official post — the same call the web's creator dashboard makes
 * (`POST /api/creator/post` with the session's bearer token). Only the content
 * goes over the wire: there is no role, flag or identity field to send — the
 * server derives all of that from the session.
 */
export async function publishOfficialPost(input: {
  message: string;
  /** The Cloudinary public id of an uploaded photo (`public_id` from the
     upload response) — the route verifies it exists before storing it. */
  imagePath?: string | null;
  imagePreview?: string | null;
}): Promise<FeedPost> {
  const {
    data: { session },
  } = await authRequest("getSession", () => supabase.auth.getSession());
  if (!session) throw new Error("Sign in to publish.");

  const res = await fetch(`${apiBase()}/api/creator/post`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${session.access_token}`,
    },
    body: JSON.stringify({
      message: input.message,
      imagePath: input.imagePath ?? null,
      imagePreview: input.imagePreview ?? null,
    }),
  });

  const json = (await res.json().catch(() => ({}))) as { error?: string; post?: FeedPost };
  if (!res.ok || !json.post) {
    throw new Error(json.error || "Couldn't publish that.");
  }
  return json.post;
}
