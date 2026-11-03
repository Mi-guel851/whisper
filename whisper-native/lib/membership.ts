import { useCallback, useEffect, useState } from "react";
import { AppState } from "react-native";
import { supabase } from "@/lib/supabase";
import { useSession } from "@/lib/session";
import { friendlyMembershipError, newRequestKey, type MembershipState, type PurchaseResult } from "../../shared/membership";
import type { BadgeType, MembershipTier } from "../../shared/membership";
import { friendlyVerificationError, type MemberVerificationState } from "../../shared/member-verification";

/** Native uses the same server-authoritative RPC contract as web. */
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
  let channel = supabase.channel(`membership-native-${userId}-${newRequestKey()}`);
  for (const table of ["membership_accounts", "membership_subscriptions", "membership_usage"]) {
    channel = channel.on("postgres_changes", { event: "*", schema: "public", table, filter: `user_id=eq.${userId}` }, refresh);
  }
  channel.subscribe();
  return () => { void supabase.removeChannel(channel); };
}
export function useMembership() {
  const { userId } = useSession();
  const [state, setState] = useState<MembershipState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    const next = await fetchMembership();
    setState(next);
    setError(next ? null : "We couldn’t load your membership. Please try again.");
    setLoading(false);
    return next;
  }, []);
  useEffect(() => {
    if (!userId) { setState(null); setLoading(false); return; }
    setLoading(true);
    void refresh();
    const unwatch = watchMembership(userId, () => void refresh());
    const subscription = AppState.addEventListener("change", status => { if (status === "active") void refresh(); });
    return () => { unwatch(); subscription.remove(); };
  }, [userId, refresh]);
  return { state, loading, error, refresh };
}
