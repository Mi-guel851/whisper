"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { friendlyMembershipError, newRequestKey, type MembershipState, type PurchaseResult } from "@/shared/membership";
import type { BadgeType, MembershipTier } from "@/shared/membership";
import { friendlyVerificationError, type MemberVerificationState } from "@/shared/member-verification";

/** Both platforms call these same definer RPCs. No local tier, price or usage
 * calculation is ever used to authorize a feature. */
export async function fetchMembership(): Promise<MembershipState | null> {
  const { data, error } = await supabase.rpc("my_membership");
  if (error || !data || !(data as MembershipState).success) return null;
  return data as MembershipState;
}
export async function purchaseMembership(tier: Exclude<MembershipTier, "free">, requestKey: string): Promise<PurchaseResult> {
  const { data, error } = await supabase.rpc("purchase_membership", { p_tier: tier, p_request_key: requestKey });
  if (error) return { success: false, error: error.message };
  const result = data as PurchaseResult;
  return result.success ? result : { ...result, error: friendlyMembershipError(result.error ?? "") };
}
export async function unlockPrivateChat(conversationId: string) {
  const { data, error } = await supabase.rpc("unlock_private_chat", { p_conversation_id: conversationId });
  if (error) return { success: false, error: error.message };
  const result = data as { success: boolean; error?: string; balance?: number };
  return result.success ? result : { ...result, error: friendlyMembershipError(result.error ?? "") };
}
export async function fetchMemberVerification(): Promise<MemberVerificationState | null> {
  const { data, error } = await supabase.rpc("my_member_verification");
  return error || !data || !(data as MemberVerificationState).success ? null : data as MemberVerificationState;
}
export async function applyMemberVerification(badge: BadgeType, requestKey = newRequestKey()) {
  const { data, error } = await supabase.rpc("apply_member_verification", { p_badge: badge, p_request_key: requestKey });
  if (error) return { success: false, error: error.message };
  const result = data as { success: boolean; error?: string; application_id?: string };
  return result.success ? result : { ...result, error: friendlyVerificationError(result.error) };
}
export function watchMembership(userId: string, refresh: () => void): () => void {
  let channel = supabase.channel(`membership-${userId}-${newRequestKey()}`);
  for (const table of ["membership_accounts", "membership_subscriptions", "membership_usage"]) {
    channel = channel.on("postgres_changes", { event: "*", schema: "public", table, filter: `user_id=eq.${userId}` }, refresh);
  }
  channel.subscribe();
  return () => { void supabase.removeChannel(channel); };
}
export function useMembership() {
  const [state, setState] = useState<MembershipState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    const next = await fetchMembership();
    setState(next);
    setError(next ? null : "We couldn’t load your membership. Sign in and try again.");
    setLoading(false);
    return next;
  }, []);
  useEffect(() => {
    let active = true;
    let unwatch: (() => void) | undefined;
    const receive = (next: MembershipState | null) => {
      if (!active) return;
      setState(next);
      setError(next ? null : "We couldn’t load your membership. Sign in and try again.");
      setLoading(false);
    };
    const reload = () => { void fetchMembership().then(receive, () => receive(null)); };
    reload();
    void supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      if (data.session?.user.id) unwatch = watchMembership(data.session.user.id, reload);
    }, () => { /* The initial RPC already exposes an unavailable membership. */ });
    window.addEventListener("focus", reload);
    return () => { active = false; unwatch?.(); window.removeEventListener("focus", reload); };
  }, []);
  return { state, loading, error, refresh };
}
