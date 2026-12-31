import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { publicBadge } from "@/shared/member-verification";
import type { PublicBadgeType } from "@/shared/membership";

/** Server-only lookup. Never serialize this row into a public client component. */
export async function publicWhisperRecipient(username: string) {
  const clean = username.trim().replace(/^@/, "").toLowerCase();
  if (!/^[a-z0-9_.]{3,24}$/.test(clean)) return null;
  const { data, error } = await getSupabaseAdmin().from("profiles")
    .select("id, username, avatar_url").eq("username", clean).maybeSingle();
  if (error) throw new Error("Public link unavailable");
  return data as { id: string; username: string; avatar_url: string | null } | null;
}

/** The public seal color for a shared link. Null when they are not verified.
 *  Never returns a profile id. A lookup failure hides the seal rather than
 *  taking the link down. */
export async function publicWhisperBadge(username: string): Promise<PublicBadgeType | null> {
  const clean = username.trim().replace(/^@/, "").toLowerCase();
  if (!/^[a-z0-9_.]{3,24}$/.test(clean)) return null;
  const { data, error } = await getSupabaseAdmin().rpc("profile_badge_by_username", { uname: clean });
  if (error) return null;
  return publicBadge(data as PublicBadgeType | "legacy_blue" | null);
}
