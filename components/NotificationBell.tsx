"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { AtSign, BadgeCheck, Bell, Coins, Ghost, Heart, Mail, MessageCircle, Phone, Quote, Repeat2, Sparkles, Users } from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { useNotifications } from "./NotificationProvider";

/**
 * The bell, grown into its own control surface.
 *
 * It used to be a plain link to /notifications. It is now a switchboard: the
 * master "App Notifications" toggle plus the category toggles the
 * notification triggers actually honour (the `notify_*` columns on
 * `profiles`, through 202612310008). Feed-activity toggles (posts,
 * replies, likes, reposts, quotes, mentions) gate the Activity row
 * itself, so they stay toggleable while the master switch is off; core
 * toggles (messages, whispers, verification) gate the device alert only
 * and dim with it — the record always lands. Every toggle saves
 * immediately — the Supabase client update is a PATCH against the profile row.
 *
 * Same keys, same NULL-means-on semantics, same optimistic-with-rollback
 * writes as NotificationSettingsCard (the settings-screen version): the two
 * are different windows onto the same row, and a toggle flipped here reflects
 * there on next visit because both read the database, not each other.
 *
 * PRESENTATION
 *
 * Desktop: a dropdown anchored under the bell. Mobile: the same panel becomes
 * a bottom sheet (see `.notif-bell-panel` in globals.css), because a 320px
 * dropdown hanging off a top-right icon is a gesture trap on a phone. Both are
 * portalled to document.body: the dashboard topbar's backdrop-filter makes it
 * a containing block for fixed descendants, which used to clip the sheet to
 * the bar and leave it cut off at the top of the screen. Escape and outside-tap
 * both close it; "View all notifications" at the foot keeps the old destination
 * one tap away.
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
 * `gates: "row"` — feed activity: the switch decides whether the alert is
 * recorded at all, so it stays live with push off. `gates: "push"` — the
 * record always lands (messages, whispers, verification) and the switch
 * only silences the device alert; friend requests / coins / calls dim
 * with the master switch as they always have. Same split, same copy as
 * NotificationSettingsCard.
 */
const CATEGORIES: {
  key: Exclude<PrefKey, "push_notifications">;
  label: string;
  hint?: string;
  icon: typeof Coins;
  gates: "row" | "push";
}[] = [
  { key: "notify_feed_posts", label: "Feed posts", icon: Sparkles, gates: "row" },
  { key: "notify_replies", label: "Replies", icon: MessageCircle, gates: "row" },
  { key: "notify_likes", label: "Likes", icon: Heart, gates: "row" },
  { key: "notify_reposts", label: "Reposts", icon: Repeat2, gates: "row" },
  { key: "notify_quotes", label: "Quotes", icon: Quote, gates: "row" },
  { key: "notify_mentions", label: "Mentions", icon: AtSign, gates: "row" },
  { key: "notify_messages", label: "Messages", hint: "Device alerts only", icon: Mail, gates: "push" },
  { key: "notify_whispers", label: "Whispers", hint: "Device alerts only", icon: Ghost, gates: "push" },
  { key: "notify_verification", label: "Verification", hint: "Device alerts only", icon: BadgeCheck, gates: "push" },
  { key: "notify_friend_requests", label: "Friend requests", icon: Users, gates: "push" },
  { key: "notify_coin_transfers", label: "Coin transfers", icon: Coins, gates: "push" },
  { key: "notify_calls", label: "Calls", icon: Phone, gates: "push" },
];

/** Preference columns grouped by the migration that added them. */
const PREF_TIERS: PrefKey[][] = [
  ["push_notifications", "notify_feed_posts", "notify_replies", "notify_friend_requests", "notify_coin_transfers", "notify_calls"],
  ["notify_likes"],
  ["notify_reposts", "notify_quotes", "notify_mentions", "notify_messages", "notify_whispers", "notify_verification"],
];

function Switch({
  checked,
  disabled,
  label,
  onToggle,
}: {
  checked: boolean;
  disabled: boolean;
  label: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onToggle}
      disabled={disabled}
      className={`notif-switch ${checked ? "is-on" : ""}`}
    >
      <span className="notif-switch-knob" />
    </button>
  );
}

export default function NotificationBell() {
  const { unreadCount } = useNotifications();
  const [open, setOpen] = useState(false);
  const [prefs, setPrefs] = useState<Prefs>(DEFAULTS);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState<PrefKey | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  /* Measured from the bell button so the desktop dropdown can be portalled to
     document.body without losing its anchor to the icon. */
  const [anchor, setAnchor] = useState({ top: 0, right: 0 });

  const measureAnchor = useCallback(() => {
    const button = buttonRef.current;
    if (!button) return;
    const rect = button.getBoundingClientRect();
    setAnchor({
      top: Math.round(rect.bottom + 10),
      right: Math.max(8, Math.round(window.innerWidth - rect.right)),
    });
  }, []);

  /* Prefs load once, on mount — not on open — so the panel never flashes
     default-ON switches for a user who muted everything. */
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const userId = session?.user.id;
      if (!userId || cancelled) return;
      /* One query per migration tier (`notify_likes` 202612310007, the
         ringing set 202612310008): a pre-migration database errors on the
         tier it lacks and that tier reads as on, without sinking the
         older preferences. Null/absent means on. */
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

  /* The panel lives in a portal, so "outside" means outside both the bell
     wrapper and the panel itself. Escape closes it from anywhere. */
  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node;
      if (wrapRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  /* Keep the desktop dropdown aligned with the bell while the page scrolls or
     resizes. On mobile the panel is a viewport-anchored bottom sheet and
     ignores these custom properties. */
  useEffect(() => {
    if (!open) return;
    window.addEventListener("scroll", measureAnchor, { passive: true });
    window.addEventListener("resize", measureAnchor);
    return () => {
      window.removeEventListener("scroll", measureAnchor);
      window.removeEventListener("resize", measureAnchor);
    };
  }, [open, measureAnchor]);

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
      return;
    }
    /* Turning the master switch on must re-register this device, or the flag
       says yes while no token ever reaches the push senders. */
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

  const busy = !loaded || saving !== null;

  function handleBellClick() {
    if (!open) measureAnchor();
    setOpen((value) => !value);
  }

  /* Rendered into document.body so no ancestor's backdrop-filter, transform,
     isolation or overflow can clip or re-anchor the fixed sheet/dropdown. */
  const popup =
    open && typeof document !== "undefined" ? (
      createPortal(
        <>
          {/* Mobile only (display:none on desktop): catches outside taps so
              they close the sheet instead of activating the page beneath it. */}
          <div className="notif-bell-scrim" aria-hidden="true" onClick={() => setOpen(false)} />
          <div
            ref={panelRef}
            className="notif-bell-panel"
            role="dialog"
            aria-label="Notification settings"
            style={
              {
                "--notif-bell-top": `${anchor.top}px`,
                "--notif-bell-right": `${anchor.right}px`,
              } as React.CSSProperties
            }
          >
            <p className="notif-bell-title">Notifications</p>

            <div className="notif-bell-row notif-bell-master">
              <span className="notif-bell-label">
                <strong>App Notifications</strong>
                <small>Master switch for device alerts</small>
              </span>
              <Switch
                checked={prefs.push_notifications && loaded}
                disabled={busy}
                label="App Notifications"
                onToggle={() => void toggle("push_notifications")}
              />
            </div>

            <div className="notif-bell-categories">
              {CATEGORIES.map((category) => (
                <div
                  key={category.key}
                  className="notif-bell-row"
                  style={
                    !prefs.push_notifications && category.gates !== "row"
                      ? { opacity: 0.55 }
                      : undefined
                  }
                >
                  <span className="notif-bell-label">
                    <category.icon size={15} aria-hidden />
                    <span>
                      <strong>{category.label}</strong>
                      {category.hint ? <small>{category.hint}</small> : null}
                    </span>
                  </span>
                  <Switch
                    checked={prefs[category.key] && loaded}
                    disabled={busy || (!prefs.push_notifications && category.gates !== "row")}
                    label={category.label}
                    onToggle={() => void toggle(category.key)}
                  />
                </div>
              ))}
            </div>

            <p className="notif-bell-note">
              Feed switches control the Activity entry itself. Message, whisper and
              verification switches only silence device alerts — those still collect
              in your inbox and Activity.
            </p>

            <Link
              href="/notifications"
              onClick={() => setOpen(false)}
              className="notif-bell-all"
            >
              View all notifications
            </Link>
          </div>
        </>,
        document.body
      )
    ) : null;

  return (
    <div ref={wrapRef} className="notif-bell-wrap">
      <button
        ref={buttonRef}
        type="button"
        onClick={handleBellClick}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={open ? "Close notification settings" : "Open notification settings"}
        className="dashboard-top-action notif-bell-btn"
      >
        <Bell size={18} />
        {unreadCount > 0 && (
          <span className="notification-count">{unreadCount > 9 ? "9+" : unreadCount}</span>
        )}
      </button>

      {popup}
    </div>
  );
}
