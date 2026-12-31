"use client";

import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { AtSign, BadgeCheck, Bell, BellOff, Coins, Ghost, Heart, Mail, MessageCircle, Phone, Quote, Repeat2, Sparkles, Users } from "lucide-react";

import { supabase } from "@/lib/supabase/client";
import { useToast } from "@/components/ToastProvider";
import useSafeReducedMotion from "@/lib/useSafeReducedMotion";
import { spring } from "@/lib/motion";

/**
 * The notification switches.
 *
 * WHY THE CATEGORIES EXIST (server: profiles columns + 202609100004,
 * 202612310007, 202612310008)
 *
 * Every exclusion rule the notification writers apply needs a control, or it
 * is a promise with no off-ramp. The global switch is the existing
 * `push_notifications` column every push path honours.
 *
 * TWO KINDS OF CATEGORY, AND THE COPY SAYS WHICH IS WHICH (202612310008):
 *   - Feed activity (friends' posts, replies, likes, reposts, quotes,
 *     mentions): the switch gates the notification ROW. Off means no
 *     Activity entry, no badge and no device alert — and it stays live
 *     while the master push switch is off, because the row is recorded
 *     either way.
 *   - Core channels (messages, whispers, verification): the row is always
 *     written — it is the inbox/Activity record — so the switch gates the
 *     DEVICE ALERT only. Turning it off never hides the message, whisper
 *     or verification outcome itself.
 * Friend requests, coin transfers and calls keep their long-standing
 * behaviour and are dimmed with the master switch.
 *
 * Defaults read as ON because NULL means on (`is distinct from false` in
 * SQL, `!== false` here) — profiles predating a migration keep receiving
 * what they always did instead of being silently muted by a missing column.
 *
 * Reads are tiered by migration (`notify_likes` from 202612310007, the
 * 202612310008 set after it): each tier is its own query, so a database
 * that has not applied a migration yet still loads every older preference
 * instead of failing the whole select, and the missing tier reads as on.
 *
 * Writes are optimistic with rollback: a switch that lies about the saved
 * state is worse than a switch that takes a beat.
 */

type PrefKey =
  | "push_notifications"
  | "notify_feed_posts"
  | "notify_replies"
  | "notify_friend_requests"
  | "notify_coin_transfers"
  | "notify_calls"
  | "notify_likes"
  | "notify_reposts"
  | "notify_quotes"
  | "notify_mentions"
  | "notify_messages"
  | "notify_whispers"
  | "notify_verification";

type Prefs = Record<PrefKey, boolean>;

const DEFAULTS: Prefs = {
  push_notifications: true,
  notify_feed_posts: true,
  notify_replies: true,
  notify_friend_requests: true,
  notify_coin_transfers: true,
  notify_calls: true,
  notify_likes: true,
  notify_reposts: true,
  notify_quotes: true,
  notify_mentions: true,
  notify_messages: true,
  notify_whispers: true,
  notify_verification: true,
};

/**
 * `gates: "row"` — the switch decides whether the alert is recorded at all
 * (feed activity), so it stays live with push off. `gates: "push"` — the
 * record always lands and the switch only silences the device alert.
 * Friend requests / coins / calls predate that split; they are marked
 * "push" here only in the sense that they dim with the master switch, as
 * they always have.
 */
const CATEGORIES: { key: PrefKey; label: string; hint: string; icon: typeof Coins; gates: "row" | "push" }[] = [
  { key: "notify_feed_posts", label: "Friends' public posts", hint: "When an accepted friend publishes to the feed", icon: Sparkles, gates: "row" },
  { key: "notify_replies", label: "Replies", hint: "When someone answers your post or one of your replies", icon: MessageCircle, gates: "row" },
  { key: "notify_likes", label: "Likes", hint: "When someone likes your whisper", icon: Heart, gates: "row" },
  { key: "notify_reposts", label: "Reposts", hint: "When someone reposts your whisper", icon: Repeat2, gates: "row" },
  { key: "notify_quotes", label: "Quotes", hint: "When someone quotes your whisper", icon: Quote, gates: "row" },
  { key: "notify_mentions", label: "Mentions", hint: "When someone @mentions you in a post", icon: AtSign, gates: "row" },
  { key: "notify_messages", label: "Messages", hint: "Device alerts only — chats still land in your inbox", icon: Mail, gates: "push" },
  { key: "notify_whispers", label: "Whispers", hint: "Device alerts only — whispers still land in your inbox", icon: Ghost, gates: "push" },
  { key: "notify_verification", label: "Verification", hint: "Device alerts only — outcomes still appear in Activity", icon: BadgeCheck, gates: "push" },
  { key: "notify_friend_requests", label: "Friend requests", hint: "New requests and acceptances", icon: Users, gates: "push" },
  { key: "notify_coin_transfers", label: "Coin transfers", hint: "When a transfer lands in your wallet", icon: Coins, gates: "push" },
  { key: "notify_calls", label: "Voice calls", hint: "Incoming rings and missed-call alerts", icon: Phone, gates: "push" },
];

/** Preference columns grouped by the migration that added them. */
const PREF_TIERS: PrefKey[][] = [
  ["push_notifications", "notify_feed_posts", "notify_replies", "notify_friend_requests", "notify_coin_transfers", "notify_calls"],
  ["notify_likes"],
  ["notify_reposts", "notify_quotes", "notify_mentions", "notify_messages", "notify_whispers", "notify_verification"],
];

export default function NotificationSettingsCard() {
  const reduced = useSafeReducedMotion();
  const { showToast } = useToast();
  const [prefs, setPrefs] = useState<Prefs>(DEFAULTS);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState<PrefKey | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const userId = session?.user.id;
      if (!userId || cancelled) return;
      /* One query per migration tier: a pre-migration database returns an
         error (and no row) for the tier it lacks, and that tier simply
         reads as its default — on — instead of sinking the older prefs. */
      const tiers = await Promise.all(
        PREF_TIERS.map((keys) =>
          supabase.from("profiles").select(keys.join(",")).eq("id", userId).maybeSingle()
        )
      );
      if (cancelled) return;
      const next = { ...DEFAULTS };
      tiers.forEach(({ data }, tier) => {
        if (!data) return;
        for (const key of PREF_TIERS[tier]) {
          /* Null means on. */
          next[key] = (data as unknown as Record<string, boolean | null>)[key] !== false;
        }
      });
      setPrefs(next);
      setLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function toggle(key: PrefKey) {
    if (!loaded || saving) return;
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const userId = session?.user.id;
    if (!userId) return;

    const next = !prefs[key];
    setPrefs((prev) => ({ ...prev, [key]: next }));
    setSaving(key);
    const { error } = await supabase.from("profiles").update({ [key]: next }).eq("id", userId);
    setSaving(null);
    if (error) {
      setPrefs((prev) => ({ ...prev, [key]: !next }));
      showToast("Couldn't save that setting. Please try again.");
      return;
    }
    /* Turning the global switch on must actually re-register this device —
       otherwise the profile flag says yes while no token ever reaches the
       push senders, which is how "enabled but silent" gets filed as a bug. */
    if (key === "push_notifications" && next && navigator.onLine) {
      try {
        const { PushNotifications } = await import("@capacitor/push-notifications");
        const { Capacitor } = await import("@capacitor/core");
        if (Capacitor.isNativePlatform()) await PushNotifications.register();
      } catch {
        /* Web or plugin absent: web push registration runs on its own hook. */
      }
    }
  }

  return (
    <div className="py-2">
      <div className="flex items-center justify-between gap-3 py-1.5 px-1">
        <span className="flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/5 text-purple-300">
            {prefs.push_notifications ? <Bell size={17} /> : <BellOff size={17} />}
          </span>
          <span className="min-w-0">
            <span className="block text-sm font-medium text-white">Push notifications</span>
            <span className="block text-[11px] theme-text-subtle">
              Device alerts for everything below. Lock-screen previews never include message contents you&apos;ve marked private.
            </span>
          </span>
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={prefs.push_notifications && loaded}
          aria-label="Push notifications"
          onClick={() => void toggle("push_notifications")}
          disabled={!loaded || saving !== null}
          className={`no-press relative box-border h-6 w-11 shrink-0 rounded-full border-0 p-0 transition-colors disabled:opacity-50 ${
            prefs.push_notifications && loaded ? "bg-purple-500" : "bg-white/15"
          }`}
        >
          <motion.span
            className="absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow"
            animate={{ x: prefs.push_notifications && loaded ? 20 : 0 }}
            transition={reduced ? { duration: 0 } : spring.snappy}
          />
        </button>
      </div>

      <div className="mt-1 space-y-0.5 border-l border-white/10 pl-3">
          {CATEGORIES.map((category) => (
            <div
              key={category.key}
              className={`flex items-center justify-between gap-3 py-2 px-1${
                !prefs.push_notifications && category.gates !== "row" ? " opacity-50" : ""
              }`}
            >
              <span className="flex min-w-0 items-center gap-3">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/5 theme-text-subtle">
                  <category.icon size={15} />
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-[13px] font-medium text-white">{category.label}</span>
                  {/* No truncate: the core-channel hints carry the honest
                      "device alerts only" scope and must not clip away. */}
                  <span className="block text-[11px] leading-snug theme-text-subtle">{category.hint}</span>
                </span>
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={prefs[category.key] && loaded}
                aria-label={category.label}
                onClick={() => void toggle(category.key)}
                disabled={
                  !loaded || saving !== null ||
                  (!prefs.push_notifications && category.gates !== "row")
                }
                className={`no-press relative box-border h-6 w-11 shrink-0 rounded-full border-0 p-0 transition-colors disabled:opacity-50 ${
                  prefs[category.key] && loaded ? "bg-purple-500" : "bg-white/15"
                }`}
              >
                <motion.span
                  className="absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow"
                  animate={{ x: prefs[category.key] && loaded ? 20 : 0 }}
                  transition={reduced ? { duration: 0 } : spring.snappy}
                />
              </button>
            </div>
          ))}
        {saving && <p className="px-1 pb-1 text-[11px] theme-text-subtle">Saving…</p>}
      </div>
      <p className="px-1 pb-1 text-[11px] theme-text-subtle">
        Feed switches (posts, replies, likes, reposts, quotes, mentions) control the Activity
        entry itself — off means it is never recorded. Message, whisper and verification
        switches only silence device alerts; those still collect in your inbox and Activity.
        {!prefs.push_notifications &&
          " With push off, device alerts are muted but feed activity still collects above."}
      </p>
    </div>
  );
}
