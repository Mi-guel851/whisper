"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, ShieldOff, UserCheck } from "lucide-react";
import BackButton from "@/components/BackButton";
import BottomNavigation from "@/components/BottomNavigation";
import ConfirmDialog from "@/components/ConfirmDialog";
import { supabase } from "@/lib/supabase/client";
import { fetchBlockedIds, unblockUser } from "@/lib/blocks";
import { useAnonNames } from "@/lib/anonNames";
import { generatedAvatarUrl } from "@/lib/generatedAvatar";
import { useToast } from "@/components/ToastProvider";

/**
 * Real persisted friend/account blocklist.
 *
 * Reads only rows the signed-in user placed (fetchBlockedIds re-asserts
 * user_id = auth user even though RLS also protects the table). Unblock is the
 * self-only `unblock_user` RPC: the browser supplies the target but the server
 * derives the owner from auth.uid(), preserving ownership checks and avoiding
 * a direct client DELETE. See supabase/migrations/202609120002_inbox_blocking.sql.
 */
export default function BlocklistPage() {
  const [ids, setIds] = useState<string[]>([]);
  /* Which of the blocked accounts are still friends with me, underneath the
     pause. A block no longer deletes friendship rows (202609190003), so this
     list is not a graveyard — it is a shelf of paused friendships, and the
     chip is what tells the reader that before they ever tap Unblock. */
  const [friendIds, setFriendIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [pendingUnblock, setPendingUnblock] = useState<string | null>(null);
  const stableIds = useMemo(() => ids, [ids]);
  const nameOf = useAnonNames(stableIds);
  const { showToast } = useToast();

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        setError("Sign in to view your blocked accounts.");
        return;
      }
      const blocked = await fetchBlockedIds(user.id);
      setIds([...blocked]);

      /* One filtered read of my own friendship rows — RLS shows me only the
         pairs I am a party to — intersected with the blocklist client-side. */
      const { data } = await supabase
        .from("friends")
        .select("friend_id")
        .eq("user_id", user.id)
        .in("friend_id", blocked.size ? [...blocked] : ["00000000-0000-0000-0000-000000000000"]);
      setFriendIds(new Set((data ?? []).map((row) => (row as { friend_id: string }).friend_id)));
    } catch {
      /* Never expose SQL/RLS/framework text in a user-facing privacy screen. */
      setError("Could not load blocked accounts. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    /* Defer the request kickoff out of the effect's synchronous phase. The
       state writes happen in the external request's continuation, not while
       React is committing the effect. */
    queueMicrotask(() => void load());
  }, [load]);

  async function confirmUnblock() {
    if (!pendingUnblock || busy) return;
    const id = pendingUnblock;
    setBusy(id);
    const result = await unblockUser(id);

    if (result.ok) {
      /* Update only after the authorized RPC succeeds: no optimistic row that
         disappears and snaps back if RLS/network rejects the mutation. */
      setIds((current) => current.filter((value) => value !== id));
      setPendingUnblock(null);
      /* The server answers whether a friendship came back with the unblock.
         With the pause semantics it does, immediately — which is the whole
         point of /blocklist being a shelf and not a graveyard. */
      showToast(
        result.friendshipRestored
          ? "Unblocked. Your friendship is live again — they're back in your Friends list."
          : result.pendingRequest
            ? "Unblocked. Their friend request is waiting for you again."
            : "Account unblocked.",
        { variant: "success" }
      );
    } else {
      showToast(result.error, { variant: "error" });
    }
    setBusy(null);
  }

  return (
    <main className="min-h-dvh px-5 py-8 pb-28" style={{ color: "var(--theme-text)" }}>
      <div className="mx-auto w-full max-w-4xl">
        <BackButton label="Privacy" />
        <div className="mb-7 mt-4 flex items-center gap-3">
          <span
            className="grid h-11 w-11 flex-none place-items-center rounded-2xl"
            style={{
              background: "color-mix(in srgb, var(--theme-error) 11%, transparent)",
              border: "1px solid color-mix(in srgb, var(--theme-error) 22%, transparent)",
              color: "var(--theme-error)",
            }}
            aria-hidden
          >
            <ShieldOff size={20} />
          </span>
          <div>
            <h1 className="text-3xl font-bold tracking-tight">Blocked accounts</h1>
            <p className="mt-1 text-sm" style={{ color: "var(--theme-text-muted)" }}>
              You control who can reach you. A block pauses messages and calls — it doesn’t
              erase the friendship. Unblock whenever you’re ready and it picks up where it left
              off.
            </p>
          </div>
        </div>

        {loading ? (
          <div aria-label="Loading blocked accounts" role="status" className="space-y-3">
            {[0, 1, 2].map((n) => (
              <div key={n} className="skeleton h-20 rounded-2xl" />
            ))}
          </div>
        ) : error ? (
          <div role="alert" className="premium-card rounded-3xl p-6">
            <p>{error}</p>
            <button
              className="glass-button mt-4 rounded-xl px-4 py-2 text-sm font-semibold"
              style={{ color: "var(--theme-accent-purple)" }}
              onClick={() => void load()}
            >
              Try again
            </button>
          </div>
        ) : ids.length === 0 ? (
          <div className="premium-card rounded-3xl p-12 text-center">
            <span className="empty-medallion mx-auto mb-4" aria-hidden>
              <ShieldOff size={28} />
            </span>
            <h2 className="text-lg font-bold">No blocked accounts</h2>
            <p className="mt-2" style={{ color: "var(--theme-text-muted)" }}>
              Accounts you block will appear here.
            </p>
          </div>
        ) : (
          <ul className="grid gap-3 md:grid-cols-2">
            {ids.map((id) => (
              <li key={id} className="premium-card flex items-center gap-4 rounded-2xl p-4">
                {/* Anonymous identities match the Friends hub; blocking must not
                    reveal personal profiles. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={generatedAvatarUrl(id)}
                  alt=""
                  className="h-12 w-12 rounded-full object-cover"
                  style={{ border: "2px solid var(--theme-card)" }}
                />
                <span className="min-w-0 flex-1 truncate font-semibold">{nameOf(id)}</span>
                {friendIds.has(id) && (
                  /* The pause, named. Without this chip the row reads as a
                     stranger; with it, the Unblock button's promise — "your
                     friendship is live again" — is something the reader can
                     see is true before they tap. */
                  <span
                    className="flex-none rounded-full px-2.5 py-1 text-[11px] font-semibold"
                    style={{
                      background: "color-mix(in srgb, var(--theme-accent-purple) 12%, transparent)",
                      border:
                        "1px solid color-mix(in srgb, var(--theme-accent-purple) 30%, transparent)",
                      color: "var(--theme-accent-purple)",
                    }}
                  >
                    Friendship paused
                  </span>
                )}
                <button
                  disabled={busy !== null}
                  onClick={() => setPendingUnblock(id)}
                  className="glass-button flex min-h-10 items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold disabled:opacity-50"
                  style={{ color: "var(--theme-text)" }}
                >
                  {busy === id ? (
                    <Loader2 size={15} className="animate-spin" aria-hidden />
                  ) : (
                    <UserCheck size={15} aria-hidden />
                  )}
                  Unblock
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {pendingUnblock && (
        <ConfirmDialog
          title={`Unblock ${nameOf(pendingUnblock)}?`}
          description={
            friendIds.has(pendingUnblock)
              ? "They'll be able to message and call you again, and your friendship is live again the moment you unblock — no new request needed."
              : "They will be able to message you and send a new friend request."
          }
          confirmLabel="Unblock"
          onConfirm={() => void confirmUnblock()}
          onCancel={() => setPendingUnblock(null)}
          loading={busy === pendingUnblock}
        />
      )}

      <BottomNavigation />
    </main>
  );
}
