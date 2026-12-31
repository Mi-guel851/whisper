"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { Bell } from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { useNotifications } from "./NotificationProvider";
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
 * The bell's notification settings: ONE switch.
 *
 * It used to be a switchboard — master plus twelve category toggles.
 * Settings now shows a single "Push notifications" toggle everywhere
 * (shared/notificationMaster.ts): on writes every underlying preference
 * on, off writes every one off. A mixed legacy account displays on (any
 * preference on) and its first tap turns everything off; loading writes
 * nothing. Same optimistic-with-exact-rollback writes as
 * NotificationSettingsCard — two windows onto the same profile row.
 *
 * PRESENTATION
 *
 * Desktop: a dropdown anchored under the bell. Mobile: the same panel
 * becomes a bottom sheet (see `.notif-bell-panel` in globals.css),
 * portalled to document.body so no ancestor's backdrop-filter can clip
 * it. Escape and outside-tap close it; "View all notifications" at the
 * foot keeps the Activity history one tap away.
 */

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
  const [prefs, setPrefs] = useState<NotificationMasterPrefs>(DEFAULT_NOTIFICATION_PREFS);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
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
        NOTIFICATION_PREF_TIERS.map((keys) =>
          supabase.from("profiles").select(keys.join(",")).eq("id", userId).maybeSingle()
        )
      );
      if (cancelled) return;
      const next = { ...DEFAULT_NOTIFICATION_PREFS };
      tiers.forEach(({ data }, tier) => {
        if (!data) return;
        for (const key of NOTIFICATION_PREF_TIERS[tier]) {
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

  async function toggleMaster() {
    if (!loaded || saving) return;
    const {
      data: { session },
    } = await supabase.auth.getSession();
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
      /* Exact rollback: a mixed legacy mix comes back as it was. */
      setPrefs(previous);
      return;
    } finally {
      setSaving(false);
    }
    /* Turning notifications on must re-register this device, or the flags
       say yes while no token ever reaches the push senders. */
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

  const busy = !loaded || saving;
  const on = loaded && notificationMasterOn(prefs);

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
                <strong>{NOTIFICATION_MASTER_COPY.label}</strong>
                <small>{NOTIFICATION_MASTER_COPY.detail}</small>
              </span>
              <Switch
                checked={on}
                disabled={busy}
                label={NOTIFICATION_MASTER_COPY.label}
                onToggle={() => void toggleMaster()}
              />
            </div>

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
