"use client";

import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Timer } from "lucide-react";

import { supabase } from "@/lib/supabase/client";
import { getCachedSession } from "@/lib/supabase/session";
import { peekSetting, writeSetting } from "@/lib/settingCache";
import { useToast } from "@/components/ToastProvider";
import useSafeReducedMotion from "@/lib/useSafeReducedMotion";
import { spring } from "@/lib/motion";
import { CHAT_AUTO_DELETE_24H_COLUMN, CHAT_EXPIRY_COPY } from "@/shared/chatExpiry";

/**
 * "Delete chats after 24 hours" — ON by default on every account.
 *
 * The switch controls `profiles.chat_auto_delete_24h` (default true in
 * `202612240001_dm_24h_expiry.sql`). When both participants leave it on, their
 * messages are physically deleted after 24 hours along with photos, voice notes,
 * reactions and pins; turning it off keeps the conversation. The row starts in
 * the ON state so the default is visible immediately, then syncs with the saved
 * profile value; a failed write rolls the knob back.
 */
export default function ChatAutoDeleteSettingRow() {
  const reduced = useSafeReducedMotion();
  const { showToast } = useToast();
  const [seed] = useState(() => peekSetting<boolean>("chat-auto-delete"));
  const [enabled, setEnabled] = useState(seed?.value ?? true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const session = await getCachedSession();
      const userId = session?.user?.id;
      if (!userId || cancelled) return;
      if (seed?.fresh && seed.uid === userId) return;
      const { data: profile } = await supabase
        .from("profiles")
        .select(CHAT_AUTO_DELETE_24H_COLUMN)
        .eq("id", userId)
        .maybeSingle();
      if (cancelled || !profile) return;
      // Only the explicit opt-out (false) differs from the database default.
      setEnabled(profile[CHAT_AUTO_DELETE_24H_COLUMN] !== false);
      writeSetting(userId, "chat-auto-delete", profile[CHAT_AUTO_DELETE_24H_COLUMN] !== false);
    })();
    return () => {
      cancelled = true;
    };
  }, [seed]);

  async function toggle() {
    if (saving) return;
    const session = await getCachedSession();
    const userId = session?.user?.id;
    if (!userId) return;

    const next = !enabled;
    setEnabled(next);
    setSaving(true);
    const { error } = await supabase
      .from("profiles")
      .update({ [CHAT_AUTO_DELETE_24H_COLUMN]: next })
      .eq("id", userId);
    setSaving(false);

    if (!error) writeSetting(userId, "chat-auto-delete", next);
    if (error) {
      setEnabled(!next);
      showToast("Couldn't save that setting. Please try again.");
      return;
    }
    showToast(next ? CHAT_EXPIRY_COPY.onToast : CHAT_EXPIRY_COPY.offToast);
  }

  return (
    <div className="py-3.5 px-1">
      <div className="flex items-start justify-between gap-3">
        <span className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/5 text-[#FFD700]">
            <Timer size={17} />
          </span>
          <span className="min-w-0">
            <span className="block text-sm font-medium text-white">
              {CHAT_EXPIRY_COPY.label}
            </span>
            <span className="block text-[11px] theme-text-subtle">
              {CHAT_EXPIRY_COPY.detail}
            </span>
            <span className="block text-[11px] theme-text-subtle">
              {CHAT_EXPIRY_COPY.optOutDetail}
            </span>
          </span>
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label={CHAT_EXPIRY_COPY.label}
          onClick={() => void toggle()}
          disabled={saving}
          className={`no-press relative mt-1 box-border h-6 w-11 shrink-0 rounded-full border-0 p-0 transition-colors disabled:opacity-50 ${
            enabled ? "bg-[#FFD700]" : "bg-white/15"
          }`}
        >
          <motion.span
            className="absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-black shadow"
            animate={{ x: enabled ? 20 : 0 }}
            transition={reduced ? { duration: 0 } : spring.snappy}
          />
        </button>
      </div>
    </div>
  );
}
