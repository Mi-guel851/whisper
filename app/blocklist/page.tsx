"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ShieldOff, Loader2 } from "lucide-react";
import BackButton from "@/components/BackButton";
import BottomNavigation from "@/components/BottomNavigation";
import { supabase } from "@/lib/supabase/client";
import { unblockUser } from "@/lib/blocks";
import { useAnonNames } from "@/lib/anonNames";
import { generatedAvatarUrl } from "@/lib/generatedAvatar";
import { useToast } from "@/components/ToastProvider";

export default function BlocklistPage() {
  const [ids, setIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const stableIds = useMemo(() => ids, [ids]);
  const nameOf = useAnonNames(stableIds);
  const { showToast } = useToast();
  const load = useCallback(async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      setError("");
      if (!user) throw new Error("Sign in to view your blocked accounts.");
      const { data, error } = await supabase.from("blocked_users").select("blocked_user_id").eq("user_id", user.id);
      if (error) throw error;
      setIds((data ?? []).map(row => row.blocked_user_id));
    } catch (err) { setError(err instanceof Error ? err.message : "Could not load blocked accounts."); }
    finally { setLoading(false); }
  }, []);
  // This effect loads external account data; state updates occur after the request.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(); }, [load]);
  async function unblock(id: string) {
    setBusy(id);
    const result = await unblockUser(id);
    if (result.ok) { setIds(current => current.filter(value => value !== id)); showToast("Account unblocked. Friendship is not automatically restored."); }
    else showToast(result.error, { variant: "error" });
    setBusy(null);
  }
  return <main className="min-h-dvh px-5 py-8 pb-28" style={{ color: "var(--theme-text)" }}>
    <div className="mx-auto max-w-4xl">
      <BackButton label="Privacy" />
      <h1 className="text-3xl font-bold tracking-tight">Blocked accounts</h1>
      <p className="mt-2 mb-7 theme-text-muted">You control who can reach you. Unblock an account whenever you’re ready.</p>
      {loading ? <div aria-label="Loading blocked accounts" className="space-y-3">{[0,1,2].map(n => <div key={n} className="skeleton h-20 rounded-2xl" />)}</div> : error ? <div role="alert" className="premium-card p-6"><p>{error}</p><button className="mt-4 theme-accent-text" onClick={() => void load()}>Try again</button></div> : ids.length === 0 ? <div className="premium-card p-12 text-center"><ShieldOff className="mx-auto mb-4" size={30} /><h2 className="text-lg font-bold">No blocked accounts</h2><p className="mt-2 theme-text-muted">Accounts you block will appear here.</p></div> : <ul className="space-y-3">{ids.map(id => <li key={id} className="premium-card flex items-center gap-4 p-4">
        {/* Anonymous identities match the Friends hub; blocking must not reveal personal profiles. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={generatedAvatarUrl(id)} alt="" className="h-12 w-12 rounded-full" />
        <span className="min-w-0 flex-1 truncate font-semibold">{nameOf(id)}</span>
        <button disabled={busy !== null} onClick={() => void unblock(id)} className="flex items-center gap-2 rounded-xl border px-4 py-2 text-sm font-semibold disabled:opacity-50" style={{ borderColor: "var(--hairline)" }}>{busy === id && <Loader2 size={15} className="animate-spin" />}Unblock</button>
      </li>)}</ul>}
    </div><BottomNavigation />
  </main>;
}
