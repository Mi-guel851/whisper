"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Globe } from "lucide-react";
import { motion } from "framer-motion";
import { supabase } from "@/lib/supabase/client";
import { getPublicLinkIdentityReveal, setPublicLinkIdentityReveal } from "@/lib/chatNames";
import { useToast } from "@/components/ToastProvider";

type Status = { owner: string; value: boolean };

/**
 * Public-link identity.
 *
 * This is the ONLY place a user's real name can surface outside a feed post
 * they published un-anonymously. It governs the owner's own "send me an
 * anonymous message" link (/u/<username>) and applies to OUTSIDE visitors
 * only: a guest with no signed-in session. Anyone signed in who opens the
 * same link — inside the web app or the native app — keeps seeing the
 * anonymous handle, so an anonymous name can never be traced back to a
 * username by clicking the link.
 *
 * The preference is enforced server-side (public_link_identity_visibility),
 * not just hidden in the UI. Turning this off stops a real name being
 * returned to an outside visitor immediately, on every device.
 */
export default function PublicLinkIdentitySettingRow() {
  const { showToast } = useToast();
  const [status, setStatus] = useState<Status | null>(null);
  const [saving, setSaving] = useState(false);
  const generation = useRef(0);

  const refresh = useCallback(async () => {
    const request = ++generation.current;
    setStatus(null);
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user || request !== generation.current) return;
    try {
      const value = await getPublicLinkIdentityReveal();
      if (request === generation.current) setStatus({ owner: user.id, value });
    } catch {
      /* Offline or a denied read: the control stays disabled and reads as
         "unavailable", never as a stale ON state from another account. */
    }
  }, []);

  useEffect(() => {
    let active = true;
    // Queued initial fetch avoids a synchronous effect-state update.
    queueMicrotask(() => { if (active) void refresh(); });
    // The owner sees the switch update when it is flipped on another device.
    // The published row carries only the owner id and a boolean.
    const channel = supabase.channel(`public-link-identity-${Date.now()}-${Math.random()}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "public_link_identity_visibility" },
        () => { void refresh(); })
      .subscribe((status) => { if (status === "SUBSCRIBED") void refresh(); });
    const { data: { subscription } } = supabase.auth.onAuthStateChange(() => {
      // Do not call Supabase APIs inside the auth callback's lock.
      generation.current += 1;
      setStatus(null);
      setTimeout(() => { if (active) void refresh(); }, 0);
    });
    return () => {
      active = false;
      generation.current += 1;
      subscription.unsubscribe();
      void supabase.removeChannel(channel);
    };
  }, [refresh]);

  const toggle = async () => {
    if (!status || saving) return;
    const before = status;
    setSaving(true);
    setStatus(null);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user || user.id !== before.owner) return;
      await setPublicLinkIdentityReveal(!before.value);
      await refresh(); // authoritative after cross-device updates
    } catch {
      showToast("Couldn't save your public link setting. Please try again.");
      await refresh();
    } finally { setSaving(false); }
  };

  return (
    <div className="flex items-center justify-between gap-3 py-3.5 px-1">
      <span className="flex min-w-0 items-center gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/5 text-purple-300"><Globe size={17} /></span>
        <span className="min-w-0">
          <span className="block text-sm font-medium text-white">Show my name on my public link</span>
          <span className="block text-[11px] theme-text-subtle">
            {status
              ? status.value
                ? "Off-site visitors to your link see your name and photo. People signed in to the app still see your anonymous name."
                : "Off. Visitors to your link see only your anonymous name and photo."
              : "Setting unavailable until connected. Chats are always anonymous."}
          </span>
        </span>
      </span>
      <button type="button" role="switch" aria-label="Show my name on my public link"
        aria-checked={status?.value === true} onClick={() => void toggle()} disabled={!status || saving}
        className={`no-press relative box-border h-6 w-11 shrink-0 rounded-full p-0 transition-colors disabled:opacity-50 ${status?.value ? "bg-purple-500" : "bg-white/15"}`}>
        <motion.span className="absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow"
          animate={{ x: status?.value ? 20 : 0 }} transition={{ duration: 0.18 }} />
      </button>
    </div>
  );
}
