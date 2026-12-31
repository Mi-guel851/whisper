"use client";

import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Bell, BellOff } from "lucide-react";

import { supabase } from "@/lib/supabase/client";
import { getCachedSession } from "@/lib/supabase/session";
import { peekSetting, writeSetting } from "@/lib/settingCache";
import { useToast } from "@/components/ToastProvider";
import useSafeReducedMotion from "@/lib/useSafeReducedMotion";
import { spring } from "@/lib/motion";
import {
  DEFAULT_NOTIFICATION_PREFS,
  NOTIFICATION_MASTER_COPY,
  NOTIFICATION_PREF_TIERS,
  notificationMasterOn,
  notificationMasterPatch,
  writeNotificationMaster,
  type NotificationMasterPrefs,
} from "@/shared/notificationMaster";

/**
 * The one notification switch (shared/notificationMaster.ts holds the
 * contract): "Push notifications" on writes every underlying preference
 * on, off writes every one off — friend posts, replies, likes, reposts,
 * quotes, mentions, messages, whispers, verification, friend requests,
 * coins and voice calls. No category list, no footnote: the single line
 * under the label carries the one semantic that is not obvious (feed
 * Activity entries stop being recorded; chats/whispers still land).
 *
 * A mixed legacy account displays ON (any preference on) and its first
 * tap turns everything off; loading writes nothing. Reads stay tiered by
 * migration so a pre-migration database still loads the older prefs, and
 * NULL means on. Writes are optimistic with exact rollback — a switch
 * that lies about the saved state is worse than one that takes a beat.
 */
export default function NotificationSettingsCard() {
  const reduced = useSafeReducedMotion();
  const { showToast } = useToast();
  const [seed] = useState(() => peekSetting<NotificationMasterPrefs>("notification-master"));
  const [prefs, setPrefs] = useState<NotificationMasterPrefs>(seed?.value ?? DEFAULT_NOTIFICATION_PREFS);
  const [loaded, setLoaded] = useState(Boolean(seed));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const session = await getCachedSession();
      const userId = session?.user.id;
      if (!userId || cancelled) return;
      if (seed?.fresh && seed.uid === userId) return;
      /* One query per migration tier: a pre-migration database returns an
         error (and no row) for the tier it lacks, and that tier simply
         reads as its default — on — instead of sinking the older prefs.
         Read-only: a mixed legacy mix is displayed, never normalised. */
      const tiers = await Promise.all(
        NOTIFICATION_PREF_TIERS.map((keys) =>
          supabase.from("profiles").select(keys.join(",")).eq("id", userId).maybeSingle()
        )
      );
      if (cancelled) return;
      const next = { ...DEFAULT_NOTIFICATION_PREFS };
      tiers.forEach(({ data }, tier) => {
        if (!data) return;
        for (const key of NOTIFICATION_PREF_TIERS[tier]) {
          /* Null means on. */
          next[key] = (data as unknown as Record<string, boolean | null>)[key] !== false;
        }
      });
      setPrefs(next);
      writeSetting(userId, "notification-master", next);
      setLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [seed]);

  async function toggleMaster() {
    if (!loaded || saving) return;
    const session = await getCachedSession();
    const userId = session?.user.id;
    if (!userId) return;

    const previous = prefs;
    const next = !notificationMasterOn(previous);
    setPrefs(notificationMasterPatch(next));
    setSaving(true);
    try {
      await writeNotificationMaster(
        (patch) => supabase.from("profiles").update(patch).eq("id", userId),
        next,
        previous
      );
    } catch {
      setPrefs(previous);
      showToast("Couldn't save that setting. Please try again.");
      return;
    } finally {
      setSaving(false);
    }
    writeSetting(userId, "notification-master", notificationMasterPatch(next));
    /* Turning notifications on must actually re-register this device —
       otherwise the profile flags say yes while no token ever reaches the
       push senders, which is how "enabled but silent" gets filed as a bug. */
    if (next && navigator.onLine) {
      try {
        const { PushNotifications } = await import("@capacitor/push-notifications");
        const { Capacitor } = await import("@capacitor/core");
        if (Capacitor.isNativePlatform()) await PushNotifications.register();
      } catch {
        /* Web or plugin absent: web push registration runs on its own hook. */
      }
    }
  }

  const on = loaded && notificationMasterOn(prefs);

  return (
    <div className="py-2">
      <div className="flex items-center justify-between gap-3 py-1.5 px-1">
        <span className="flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/5 text-purple-300">
            {on ? <Bell size={17} /> : <BellOff size={17} />}
          </span>
          <span className="min-w-0">
            <span className="block text-sm font-medium text-white">
              {NOTIFICATION_MASTER_COPY.label}
            </span>
            <span className="block text-[11px] theme-text-subtle">
              {NOTIFICATION_MASTER_COPY.detail}
            </span>
          </span>
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label={NOTIFICATION_MASTER_COPY.label}
          onClick={() => void toggleMaster()}
          disabled={!loaded || saving}
          className={`no-press relative box-border h-6 w-11 shrink-0 rounded-full border-0 p-0 transition-colors disabled:opacity-50 ${
            on ? "bg-purple-500" : "bg-white/15"
          }`}
        >
          <motion.span
            className="absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow"
            animate={{ x: on ? 20 : 0 }}
            transition={reduced ? { duration: 0 } : spring.snappy}
          />
        </button>
      </div>
      {saving && <p className="px-1 pb-1 text-[11px] theme-text-subtle">Saving…</p>}
    </div>
  );
}
