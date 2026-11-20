import { supabase } from "@/lib/supabase";

/** True only when the profile row itself says the temporary password is still live. A failed read is "not flagged" — the same failure mode the web login uses. */
export async function mustChangePassword(userId: string): Promise<boolean> {
  if (!userId) return false;
  try {
    const { data, error } = await supabase
      .from("profiles")
      .select("must_change_password")
      .eq("id", userId)
      .maybeSingle();
    if (error) return false;
    return data?.must_change_password === true;
  } catch {
    return false;
  }
}
