"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { UserRound } from "lucide-react";
import { motion } from "framer-motion";
import { supabase } from "@/lib/supabase/client";
import { setGlobalNameReveal } from "@/lib/chatNames";
import { useToast } from "@/components/ToastProvider";

type Status = { owner: string; value: boolean };

/** Normal-chat consent, never anonymous-whisper identity. A preference read
 * failing or a session switch disables the control rather than showing an old
 * account's ON state as if it belonged to the new account. */
export default function NameRevealSettingRow() {
  const { showToast } = useToast();
  const [status, setStatus] = useState<Status | null>(null);
  const [saving, setSaving] = useState(false);
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++generation.current;
    setStatus(null);
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user || request !== generation.current) return;
    const { data, error } = await supabase.rpc("my_global_name_reveal");
    if (!error && request === generation.current) setStatus({ owner: user.id, value: data === true });
  }, []);

  useEffect(() => {
    let active = true;
    // Queued initial fetch avoids a synchronous effect-state update. The
    // control already renders disabled until the owner-only RPC succeeds.
    queueMicrotask(() => { if (active) void refresh(); });
    const channel = supabase.channel(`name-setting-web-${Date.now()}-${Math.random()}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "chat_name_versions" },
        () => { void refresh(); })
      .subscribe((state) => { if (state === "SUBSCRIBED") void refresh(); });
    const onFocus = () => { void refresh(); };
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onFocus);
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
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onFocus);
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
      await setGlobalNameReveal(!before.value);
      await refresh(); // authoritative after cross-device updates
    } catch {
      showToast("Couldn't save your name preference. Please try again.");
      await refresh();
    } finally { setSaving(false); }
  };

  return (
    <div className="flex items-center justify-between gap-3 py-3.5 px-1">
      <span className="flex min-w-0 items-center gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/5 text-purple-300"><UserRound size={17} /></span>
        <span className="min-w-0">
          <span className="block text-sm font-medium text-white">Reveal My Name in chats</span>
          <span className="block text-[11px] theme-text-subtle">
            {status ? "Off by default. A chat-specific Hide always wins. Anonymous Whispers never identify you."
              : "Name preference unavailable until connected. Anonymous Whispers never identify you."}
          </span>
        </span>
      </span>
      <button type="button" role="switch" aria-label="Reveal My Name in chats"
        aria-checked={status?.value === true} onClick={() => void toggle()} disabled={!status || saving}
        className={`no-press relative box-border h-6 w-11 shrink-0 rounded-full p-0 transition-colors disabled:opacity-50 ${status?.value ? "bg-purple-500" : "bg-white/15"}`}>
        <motion.span className="absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow"
          animate={{ x: status?.value ? 20 : 0 }} transition={{ duration: 0.18 }} />
      </button>
    </div>
  );
}
