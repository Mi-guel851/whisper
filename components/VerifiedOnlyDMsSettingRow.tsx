"use client";

import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import Link from "next/link";
import { ArrowRight, ShieldCheck } from "lucide-react";

import { supabase } from "@/lib/supabase/client";
import { getCachedSession } from "@/lib/supabase/session";
import { peekSetting, writeSetting } from "@/lib/settingCache";
import { useToast } from "@/components/ToastProvider";
import useSafeReducedMotion from "@/lib/useSafeReducedMotion";
import { spring } from "@/lib/motion";
import { VERIFIED_ONLY_DMS_COPY, canEnableVerifiedOnlyDms } from "@/shared/verifiedDms";

/**
 * "Only verified accounts can message me".
 *
 * A badge privilege, not a link row: the switch renders only while the signed-in
 * account is genuinely verified (the live badge, not a cached boolean), because
 * a gate an unverified account could set would refuse messages for a reason it
 * could not honestly state. The server enforces the same rule — migration
 * `202611180003_verified_only_dms.sql` refuses an unverified sender in a chat
 * and in the whisper inbox, and ignores the flag entirely when the owner's badge
 * has lapsed.
 *
 * Values follow FindAMatchSettingRow: start disabled until the row is read, flip
 * optimistically, and roll the knob back if the write fails. A switch that
 * claims a state the server does not hold is the exact bug this app keeps
 * fixing.
 */
export default function VerifiedOnlyDMsSettingRow() {
  const reduced = useSafeReducedMotion();
  const { showToast } = useToast();

  const [seed] = useState(() => peekSetting<{ verified: boolean; enabled: boolean }>("verified-only-dms"));
  const [verified, setVerified] = useState(seed?.value.verified ?? false);
  const [enabled, setEnabled] = useState(seed?.value.enabled ?? false);
  const [loaded, setLoaded] = useState(Boolean(seed));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const session = await getCachedSession();
      const userId = session?.user?.id;
      if (!userId || cancelled) return;
      if (seed?.fresh && seed.uid === userId) return;

      const [{ data: profile }, { data: liveVerified }] = await Promise.all([
        supabase.from("profiles").select("verified_only_dms").eq("id", userId).maybeSingle(),
        supabase.rpc("user_is_verified", { target: userId }),
      ]);
      if (cancelled) return;
      setVerified(liveVerified === true);
      setEnabled(Boolean(profile?.verified_only_dms));
      writeSetting(userId, "verified-only-dms", { verified: liveVerified === true, enabled: Boolean(profile?.verified_only_dms) });
      setLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [seed]);

  async function toggle() {
    if (!loaded || saving || !canEnableVerifiedOnlyDms(verified)) return;
    const session = await getCachedSession();
    const userId = session?.user?.id;
    if (!userId) return;

    const next = !enabled;
    setEnabled(next);
    setSaving(true);
    const { error } = await supabase
      .from("profiles")
      .update({ verified_only_dms: next })
      .eq("id", userId);
    setSaving(false);

    if (!error) writeSetting(userId, "verified-only-dms", { verified, enabled: next });
    if (error) {
      setEnabled(!next);
      showToast("Couldn't save that setting. Please try again.");
      return;
    }
    showToast(
      next ? "Only verified accounts can message you now." : "Anyone can message you again."
    );
  }

  /* Hidden only until the badge answer lands. Once it lands the row is shown
     either way: as a switch for a verified account, and as a door for everyone
     else. Hiding it for unverified accounts is what made the setting
     unfindable — a person who had read about it could not confirm it existed,
     let alone what unlocked it (report, 2026-11-18). The privilege is
     unchanged: the switch still needs a live badge, and the database refuses
     the column for an account without one. */
  if (!loaded) return null;

  const locked = !canEnableVerifiedOnlyDms(verified);

  return (
    <div className="py-3.5 px-1">
      <div className="flex items-start justify-between gap-3">
        <span className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/5 text-purple-300">
            <ShieldCheck size={17} />
          </span>
          <span className="min-w-0">
            <span className="block text-sm font-medium text-white">
              {VERIFIED_ONLY_DMS_COPY.label}
            </span>
            <span className="block text-[11px] theme-text-subtle">
              {locked ? VERIFIED_ONLY_DMS_COPY.lockedDetail : VERIFIED_ONLY_DMS_COPY.detail}
            </span>
          </span>
        </span>

        {locked ? (
          <Link
            href="/verification"
            aria-label={`${VERIFIED_ONLY_DMS_COPY.verifyCta} to turn on "${VERIFIED_ONLY_DMS_COPY.label}"`}
            className="no-press mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-[11px] font-bold text-purple-200 transition-opacity hover:opacity-80"
            style={{
              background: "color-mix(in srgb, var(--theme-accent-purple) 16%, transparent)",
              border: "1px solid color-mix(in srgb, var(--theme-accent-purple) 30%, transparent)",
            }}
          >
            {VERIFIED_ONLY_DMS_COPY.verifyCta}
            <ArrowRight size={12} strokeWidth={2.6} aria-hidden />
          </Link>
        ) : (
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label={VERIFIED_ONLY_DMS_COPY.label}
            onClick={() => void toggle()}
            disabled={saving}
            className={`no-press relative mt-1 box-border h-6 w-11 shrink-0 rounded-full border-0 p-0 transition-colors disabled:opacity-50 ${
              enabled ? "bg-purple-500" : "bg-white/15"
            }`}
          >
            <motion.span
              className="absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow"
              animate={{ x: enabled ? 20 : 0 }}
              transition={reduced ? { duration: 0 } : spring.snappy}
            />
          </button>
        )}
      </div>
    </div>
  );
}
