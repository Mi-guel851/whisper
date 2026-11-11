import { getSupabaseAdmin } from "@/lib/supabase/admin";

/** Server-only lookup. Never serialize this row into a public client component. */
export async function publicWhisperRecipient(username: string) {
  const clean = username.trim().replace(/^@/, "").toLowerCase();
  if (!/^[a-z0-9_.]{3,24}$/.test(clean)) return null;
  const { data, error } = await getSupabaseAdmin().from("profiles")
    .select("id, username, avatar_url").eq("username", clean).maybeSingle();
  if (error) throw new Error("Public link unavailable");
  return data as { id: string; username: string; avatar_url: string | null } | null;
}
