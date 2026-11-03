import React from "react";
import { router } from "expo-router";
import { Sheet } from "@/components/Sheet";
import { VerificationCenter } from "@/components/membership/VerificationCenter";
import { fetchMyVerificationStatus, type VerificationStatus } from "@/lib/verification";
import { setAccountVerification } from "@/lib/account";
import { authRequest, supabase } from "@/lib/supabase";
import type { BadgeType } from "../../../shared/membership";

/** Keeps the profile's existing sheet entry point, with the new free,
 * membership-backed review flow. No purchase or automatic badge grant. */
export function VerificationSheet({ visible, onClose, onStatusChange, onOpenMembership }: {
  visible: boolean;
  onClose: () => void;
  onStatusChange?: (status: VerificationStatus | null) => void;
  onOpenMembership?: (badge?: BadgeType) => void;
}) {
  const close = () => {
    onClose();
    void (async () => {
      try {
        const [fresh, { data: { session } }] = await Promise.all([
          fetchMyVerificationStatus(),
          authRequest("getSession/verification", () => supabase.auth.getSession()),
        ]);
        const userId = session?.user?.id;
        if (fresh && userId) setAccountVerification(userId, fresh.verified);
        onStatusChange?.(fresh);
      } catch {
        // Closing is never blocked by a background refresh. Keep the last
        // confirmed badge rather than publishing an uncertain false result.
      }
    })();
  };
  return <Sheet visible={visible} onClose={close} variant="page" title="Your verification journey" subtitle="Genuine connection. Separate human approval." scroll maxHeightRatio={0.92}>
    {visible && <VerificationCenter onMembershipNeeded={(badge) => { close(); if (onOpenMembership) onOpenMembership(badge); else router.push("/coins"); }} />}
  </Sheet>;
}
