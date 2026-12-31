"use client";

import "./notifications.css";

import { useCallback, useEffect, useRef, useState } from "react";
import { HintUnlockCeremony } from "@/components/hint/HintUnlockCeremony";
import { supabase } from "@/lib/supabase/client";
import { safeErrorMessage } from "@/lib/safeErrorMessage";
import BottomNavigation from "@/components/BottomNavigation";
import BackButton from "@/components/BackButton";
import { refreshUnreadWhispers } from "@/lib/nav/navBadges";
import { peekSession, getCachedSession } from "@/lib/supabase/session";
import { peekSwr, writeSwr, swrFresh, swrKey } from "@/lib/swrCache";
import ShareMessageCard from "@/components/ShareMessageCard";
import NotificationActivityList from "@/components/NotificationActivityList";
import ConfirmDialog from "@/components/ConfirmDialog";
import GlassPanel from "@/components/GlassPanel";

import { useToast } from "@/components/ToastProvider";
import { HAPTIC, vibrate } from "@/lib/haptics";
import { Heart, Download, Trash2, Lightbulb, LockKeyhole, Loader2, ChevronDown, Check, X, Ghost, Bell, Image as ImageIcon } from "lucide-react";
import SegmentedTabs from "@/components/SegmentedTabs";
import {
  WHISPERS_SEGMENT_STORAGE_KEY,
  parseWhispersSegment,
  smartDefaultSegment,
  type WhispersSegment,
} from "@/shared/whispersSegments";

/* ── Whispers | Alerts ───────────────────────────────────────────────────
   The same two segments, keys and order as native
   (whisper-native app/(tabs)/notifications.tsx). DMs live on /inbox,
   opened instantly from the header chat icon.
   Policy: shared/whispersSegments.ts. */
type ActivityTab = WhispersSegment;

/** Remembered per device, not per account: the last half you wanted is the half
 *  you want next, whoever you are signed in as. */
const ACTIVITY_TAB_KEY = WHISPERS_SEGMENT_STORAGE_KEY;

function readStoredActivityTab(): ActivityTab | null {
  try {
    const value = window.localStorage.getItem(ACTIVITY_TAB_KEY);
    return parseWhispersSegment(value);
  } catch {
    /* Private mode, a full quota, a blocked storage API — none of them are a
       reason to show the wrong list, so the default stands. */
    return null;
  }
}

type Notification = {
  id: string;
  message: string;
  image_url: string | null;
  created_at: string;
  is_read: boolean;
};

/**
 * The paid Hint, fetched only for messages this user has actually unlocked.
 *
 * The first fetch no longer selects the sender_* columns at all: the hint used
 * to be paid only at render time — every row's location/device shipped to the
 * browser up front and the unlock flag merely decided whether to draw it, so a
 * devtools peek (or a direct PostgREST call) got it for free. It is now read
 * through `whisper_hints_for`, a definer RPC that refuses any message without a
 * matching row in `anonymous_sender_reveals`.
 */
type WhisperHint = {
  message_id: string;
  sender_country: string | null;
  sender_state: string | null;
  sender_city: string | null;
  sender_device: string | null;
  sent_at: string | null;
  location_source?: "vercel-edge" | "unavailable";
  device_source?: "request-user-agent" | "client-reported" | "unavailable";
};

type HintUnlock = { message_id: string };

/**
 * How long a press has to stay down before it becomes a selection, matching
 * the chat list's row menu (components/inbox/ChatRow.tsx) — one press-and-hold
 * vocabulary for the whole app, not a different number per screen.
 */
const LONG_PRESS_MS = 420;

type WhispersSnapshot = {
  notifications: Notification[];
  hintUnlocks: HintUnlock[];
  hints: WhisperHint[];
  hintAvailability: Record<string, boolean>;
};
function seedWhispers(): { uid: string; entry: { value: WhispersSnapshot; at: number } } | null {
  const uid = peekSession()?.user?.id;
  if (!uid) return null;
  const entry = peekSwr<WhispersSnapshot>(swrKey(uid, "whispers-list"));
  return entry ? { uid, entry } : null;
}

export default function NotificationsPage() {
  /* SWR seed: revisit paints whispers instantly; fresh (<20s) skips the
     messages + hint-availability + unlocks + hints queries entirely. */
  const [seed] = useState(seedWhispers);
  const uidRef = useRef<string | null>(seed?.uid ?? null);
  const { showToast } = useToast();
  const [notifications, setNotifications] = useState<Notification[]>(seed?.entry.value.notifications ?? []);
  /* Initialized to the whisper half on purpose and corrected in the effect
     below: reading storage during the first render would disagree with the
     server HTML and Next would log a hydration mismatch to "fix" a preference
     nobody can see for one frame. */
  const [tab, setTab] = useState<ActivityTab>("whispers");
  const [alertsUnread, setAlertsUnread] = useState(0);

  /* Corrected after the first paint, not during it: see the note on `tab`. A
     `?tab=` on the URL wins over storage, so a shared or reopened link lands where
     the person left it. */
  useEffect(() => {
    /* Legacy ?tab=inbox links land on the DM page itself. */
    if (new URLSearchParams(window.location.search).get("tab") === "inbox") {
      window.location.replace("/inbox");
      return;
    }
    const fromUrl = parseWhispersSegment(new URLSearchParams(window.location.search).get("tab"));
    if (fromUrl) {
      setTab(fromUrl);
      return;
    }
    /* Smart default once whispers load: newest unread segment wins, else
       last-used. Decided in the effect below when data first lands. */
    const stored = readStoredActivityTab();
    if (stored) setTab(stored);
  }, []);
  const [loading, setLoading] = useState(!seed);
  const smartDefaultDone = useRef(false);
  useEffect(() => {
    if (smartDefaultDone.current || loading) return;
    smartDefaultDone.current = true;
    const fromUrl = parseWhispersSegment(new URLSearchParams(window.location.search).get("tab"));
    if (fromUrl || readStoredActivityTab()) return;
    const unreadWhispers = notifications.filter((item) => !item.is_read);
    const newest = unreadWhispers.length
      ? Math.max(...unreadWhispers.map((item) => Date.parse(item.created_at)).filter(Number.isFinite))
      : null;
    setTab(smartDefaultSegment({
      unread: { whispers: unreadWhispers.length, alerts: alertsUnread },
      newestUnreadAt: { whispers: newest },
      lastUsed: null,
    }));
  }, [loading, notifications, alertsUnread]);
  /* A failed fetch must never read as "no whispers": the empty state is only
     true when the query succeeds and returns zero rows. */
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [viewing, setViewing] = useState<{ message: string; imageUrl: string | null } | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  /* Delete is one flow for one row and for twenty: the pending list is what the
     confirmation is about, so a long-press selection and the row's own bin
     button land on the same dialog and the same request. */
  const [pendingDelete, setPendingDelete] = useState<Notification[] | null>(null);
  /* Multi-select. A press-and-hold is the way in (and the only way in: an
     inbox where a plain tap can start selecting is an inbox where a tap meant
     to open a whisper instead starts deleting things). */
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressed = useRef(false);
  const [hintUnlocks, setHintUnlocks] = useState<HintUnlock[]>(seed?.entry.value.hintUnlocks ?? []);
  const [hints, setHints] = useState<WhisperHint[]>(seed?.entry.value.hints ?? []);
  const [hintAvailability, setHintAvailability] = useState<Record<string, boolean>>(seed?.entry.value.hintAvailability ?? {});
  const [expandedHintId, setExpandedHintId] = useState<string | null>(null);
  const [unlockingHintId, setUnlockingHintId] = useState<string | null>(null);
  /* THE CEREMONY: a ~15s choreographed reveal wrapped around the REAL unlock
     transaction. `backend` is the server's word; the overlay never reveals a
     hint before it says success. `runId` remounts the show on retry so a
     restarted clock can never overlap the previous one. */
  const [ceremony, setCeremony] = useState<{
    runId: number;
    messageId: string;
    backend: "preparing" | "pending" | "success" | "error";
    presented?: boolean;
    error?: string;
  } | null>(null);
  const ceremonyRef = useRef(ceremony); ceremonyRef.current = ceremony;
  const unlockGuard = useRef(false);

  useEffect(() => {
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let active = true;
    // The send route inserts the message with the caller's RLS role, then
    // attaches private metadata with the service role. Realtime INSERT can
    // arrive before that second write; retry ONLY new messages, never sell an
    // unavailable hint or repeatedly poll the entire historical inbox.
    async function checkNewHint(id: string) {
      for (const delay of [0, 300, 1200, 3500]) {
        if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
        if (!active) return;
        const { data, error } = await supabase.rpc("whisper_hint_availability", { p_message_ids: [id] });
        if (!active || error) return;
        if (data?.[0]?.can_unlock) {
          setHintAvailability((prev) => ({ ...prev, [id]: true }));
          return;
        }
      }
      if (active) setHintAvailability((prev) => ({ ...prev, [id]: false }));
    }

    async function init() {
      const session = await getCachedSession();

      if (!active) return;
      if (!session) {
        setLoading(false);
        return;
      }
      uidRef.current = session.user.id;
      const cached = peekSwr<WhispersSnapshot>(swrKey(session.user.id, "whispers-list"));
      if (cached && reloadToken === 0) {
        setNotifications(cached.value.notifications);
        setHintUnlocks(cached.value.hintUnlocks);
        setHints(cached.value.hints);
        setHintAvailability(cached.value.hintAvailability);
        setLoading(false);
        if (swrFresh(cached, "list")) { subscribe(session.user.id); return; }
        /* stale: fall through, revalidate silently under painted rows */
      }

      const { data, error } = await supabase
        .from("messages")
        .select("id,message,image_url,created_at,is_read")
        .eq("recipient_id", session.user.id)
        .order("created_at", { ascending: false });

      if (!active) return;
      if (error) {
        console.error("Fetch error:", error);
        if (!cached) setLoadError(safeErrorMessage(error, "Couldn't load your whispers."));
      } else {
        setLoadError(null);
        setNotifications(data || []);
        const ids = (data || []).map((row) => row.id);
        const statuses: Record<string, boolean> = {};
        for (let i = 0; i < ids.length; i += 200) {
          const { data: statusRows, error: statusError } = await supabase.rpc("whisper_hint_availability", {
            p_message_ids: ids.slice(i, i + 200),
          });
          if (statusError) break;
          for (const row of (statusRows ?? []) as { message_id: string; can_unlock: boolean }[]) {
            statuses[row.message_id] = row.can_unlock;
          }
        }
        if (active) setHintAvailability(statuses);
      }

      const { data: unlocks } = await supabase
        .from("anonymous_sender_reveals")
        .select("message_id")
        .eq("user_id", session.user.id);
      setHintUnlocks(unlocks || []);

      /* The hints for messages already paid for, fetched lazily by id: the
         columns are unreadable from the browser now (202609070001 revokes them
         on `messages`), and this RPC answers only rows with an unlock receipt. */
      const unlockedIds = (unlocks || []).map((u) => u.message_id);
      if (unlockedIds.length > 0) {
        const { data: hintRows } = await supabase.rpc("whisper_hints_for", {
          p_message_ids: unlockedIds,
        });
        setHints(
          (hintRows as WhisperHint[] | null) || []
        );
      }

      setLoading(false);
      subscribe(session.user.id);
    }

    function subscribe(uid: string) {
      channel = supabase
        .channel(`notifications-${uid}-${Date.now()}`)
        .on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "messages",
            filter: `recipient_id=eq.${uid}`,
          },
          (payload) => {
            const incoming = payload.new as Notification;
            void checkNewHint(incoming.id);
            setNotifications((prev) =>
              prev.some((n) => n.id === incoming.id) ? prev : [incoming, ...prev]
            );
          }
        )
        .subscribe();
    }

    init();

    return () => {
      active = false;
      if (channel) void supabase.removeChannel(channel);
    };
    /* `reloadToken` is the retry button's handle: bumping it re-runs the whole
       load (session, query, unlocks, realtime) from a clean slate. */
  }, [reloadToken]);

  /* Write-through: realtime inserts, reads, deletes and unlocks keep the
     cached snapshot current, so the next visit seeds the truth. */
  useEffect(() => {
    if (!uidRef.current || loading) return;
    writeSwr(swrKey(uidRef.current, "whispers-list"), {
      notifications, hintUnlocks, hints, hintAvailability,
    } satisfies WhispersSnapshot);
  }, [notifications, hintUnlocks, hints, hintAvailability, loading]);

  /* ------------------------------------------------------------------ */
  /* Selection                                                            */
  /* ------------------------------------------------------------------ */

  const cancelPress = useCallback(() => {
    if (pressTimer.current) {
      clearTimeout(pressTimer.current);
      pressTimer.current = null;
    }
  }, []);

  /** A held press on a whisper enters selection mode with that row ticked. */
  function startPress(id: string, event: React.PointerEvent<HTMLDivElement>) {
    if (selectionMode) return;
    /* The card's own controls (bin, hint, save image) keep their own press
       meanings — holding the bin must not start selecting the row it deletes. */
    if ((event.target as HTMLElement).closest("[data-no-longpress]")) return;
    longPressed.current = false;
    cancelPress();
    pressTimer.current = setTimeout(() => {
      longPressed.current = true;
      vibrate(HAPTIC.select);
      setSelectionMode(true);
      setSelectedIds(new Set([id]));
    }, LONG_PRESS_MS);
  }

  function handleRowTap(item: Notification) {
    /* The pointerup that ended a successful hold also fires a click; without
       this the row would be selected and immediately opened. */
    if (longPressed.current) {
      longPressed.current = false;
      return;
    }
    if (selectionMode) {
      toggleSelected(item.id);
      return;
    }
    void openNotification(item);
  }

  function toggleSelected(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    vibrate(HAPTIC.tap);
  }

  function selectAll() {
    setSelectedIds(new Set(notifications.map((item) => item.id)));
    vibrate(HAPTIC.select);
  }

  /** Drop every tick but stay in selection mode — "Clear all" is not "leave". */
  function clearSelected() {
    setSelectedIds(new Set());
    vibrate(HAPTIC.tap);
  }

  function exitSelection() {
    setSelectionMode(false);
    setSelectedIds(new Set());
  }

  const allSelected = notifications.length > 0 && selectedIds.size === notifications.length;

  /* Escape is the universal "back out of this mode" key, and the selection bar
     is a mode. Only bound while it is on, so the key keeps its other meanings
     on this page the rest of the time. */
  useEffect(() => {
    if (!selectionMode) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setSelectionMode(false);
        setSelectedIds(new Set());
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectionMode]);

  function hintUnlocked(messageId: string) {
    return hintUnlocks.some((unlock) => unlock.message_id === messageId);
  }

  /**
   * The reveal is shown only when the (paid) hint data is actually in hand.
   *
   * An unlock flag without a matching hint row means the data was revoked at
   * the column layer but not fetched through the new RPC — a mid-deploy or a
   * legacy row — and re-reading it is free (no second charge), so the unlock
   * path above repopulates it. If it is still missing we fall through to the
   * unlock button, which short-circuits on `hintUnlocked` and just re-reads.
   */
  function hintFor(messageId: string): WhisperHint | undefined {
    if (ceremony?.messageId === messageId && !ceremony.presented) return undefined;
    return hints.find((hint) => hint.message_id === messageId);
  }

  async function unlockHint(messageId: string) {
    if (!hintUnlocked(messageId) && hintAvailability[messageId] !== true) {
      showToast("No reliable sender hint is available for this whisper.");
      return;
    }
    if (hintUnlocked(messageId)) {
      /* Already paid but the data is not in hand (page loaded before the hint
         fetch, or a legacy unlock). Re-read is free — no second charge — so
         fetch and render instead of silently doing nothing. */
      const { data: retryRows } = await supabase.rpc("whisper_hints_for", {
        p_message_ids: [messageId],
      });
      const rows = (retryRows as WhisperHint[] | null) || [];
      if (rows.length > 0) {
        setHints((prev) => [...prev.filter((h) => h.message_id !== messageId), ...rows]);
      }
      return;
    }

    if (unlockGuard.current) return; // rapid taps: one transaction, one show
    unlockGuard.current = true;
    setCeremony({ runId: Date.now(), messageId, backend: "preparing" });
  }

  async function runUnlockRpc(messageId: string) {
    const run = ceremonyRef.current;
    if (!run || run.messageId !== messageId) return;
    const current = () => ceremonyRef.current?.runId === run.runId;
    setUnlockingHintId(messageId);
    try {
      const purchase = await supabase.rpc("unlock_hint_with_coins", { target_message_id: messageId });
      if (!current()) return;
      if (purchase.error) throw purchase.error;
      const { data, error } = await supabase.rpc("whisper_hints_for", { p_message_ids: [messageId] });
      if (!current()) return;
      if (error) throw error;
      const rows = (data as WhisperHint[] | null) ?? [];
      if (!rows.length) throw new Error("Your unlock is saved. Retry to load the hint without another charge.");
      setHintUnlocks(previous => previous.some(unlock => unlock.message_id === messageId) ? previous : [...previous, { message_id: messageId }]);
      setHints(previous => [...previous.filter(hint => hint.message_id !== messageId), ...rows]);
      setCeremony(previous => previous?.runId === run.runId ? { ...previous, backend: "success" } : previous);
    } catch (error) {
      if (current()) setCeremony(previous => previous?.runId === run.runId ? { ...previous, backend: "error", error: safeErrorMessage(error, "Couldn't load the hint. Retry is safe and won't charge twice.") } : previous);
    } finally { if (current()) setUnlockingHintId(null); }
  }

  function closeCeremony() {
    ceremonyRef.current = null;
    setCeremony(null);
    unlockGuard.current = false;
  }

  function retryCeremony() {
    const messageId = ceremony?.messageId;
    if (!messageId) return;
    setCeremony({ runId: Date.now(), messageId, backend: "preparing" });
  }

  function hintContent(item: Notification, hint: WhisperHint) {
    /* Prefer the message's own timestamp (always present, matches the row the
       reader is looking at); sent_at is a cross-check the RPC also carries. */
    const timeStr = new Date(hint.sent_at || item.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const location = [hint.sender_state, hint.sender_country].filter(Boolean).join(", ");
    const senderParts = (hint.sender_device || "")
      .split("•")
      .map((part) => part.trim())
      .filter(Boolean);
    const deviceType = senderParts[0] || "Unavailable";
    const browserName = senderParts[1] || "Unavailable";
    const source = hint.device_source === "client-reported" ? "send client reported (unverified)" : hint.device_source === "request-user-agent" ? "browser reported" : "unavailable";

    /* Token-driven success panel: the old emerald-50-on-emerald-400/10 pair
       was near-white text on a pale wash in the light theme. */
    return (
      <div
        className="grid gap-2 rounded-2xl p-3 text-sm"
        style={{
          background: "color-mix(in srgb, var(--theme-success) 10%, transparent)",
          border: "1px solid color-mix(in srgb, var(--theme-success) 26%, transparent)",
          color: "var(--theme-text)",
        }}
      >
        <div className="flex justify-between pb-1" style={{ borderBottom: "1px solid color-mix(in srgb, var(--theme-success) 16%, transparent)" }}>
          <span style={{ color: "var(--theme-text-secondary)" }}>IP region estimate:</span>
          <span className="font-bold">{hint.location_source === "vercel-edge" && location ? location : "Unavailable"}</span>
        </div>
        <div className="flex justify-between pb-1" style={{ borderBottom: "1px solid color-mix(in srgb, var(--theme-success) 16%, transparent)" }}>
          <span style={{ color: "var(--theme-text-secondary)" }}>Time sent:</span>
          <span className="font-bold">{timeStr}</span>
        </div>
        <div className="flex justify-between pb-1" style={{ borderBottom: "1px solid color-mix(in srgb, var(--theme-success) 16%, transparent)" }}>
          <span style={{ color: "var(--theme-text-secondary)" }}>Device ({source}):</span>
          <span className="font-bold">{deviceType}</span>
        </div>
        <div className="flex justify-between">
          <span style={{ color: "var(--theme-text-secondary)" }}>Browser / app:</span>
          <span className="font-bold">{browserName}</span>
        </div>
        <p className="text-xs opacity-75">May reflect a VPN or proxy.</p>
      </div>
    );
  }

  async function openNotification(item: Notification) {
    setViewing({ message: item.message || "", imageUrl: item.image_url });

    if (item.is_read) return;

    setNotifications((prev) =>
      prev.map((n) => (n.id === item.id ? { ...n, is_read: true } : n))
    );

    const session = await getCachedSession();

    if (!session) {
      setNotifications((prev) =>
        prev.map((n) => (n.id === item.id ? { ...n, is_read: false } : n))
      );
      return;
    }

    const { error } = await supabase
      .from("messages")
      .update({ is_read: true })
      .eq("id", item.id)
      .eq("recipient_id", session.user.id);

    if (error) {
      console.error("Failed to mark notification as read:", error.message);
      
      setNotifications((prev) =>
        prev.map((n) => (n.id === item.id ? { ...n, is_read: false } : n))
      );
      return;
    }

    /* Keep the bottom-nav unread dot in step with what the user has actually
       seen: the dot is a count of unread rows, and this page just read one. */
    void refreshUnreadWhispers();
  }

  async function downloadImage(url: string, id: string) {
    setDownloading(id);
    try {
      const response = await fetch(url);
      const blob = await response.blob();
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = blobUrl;
      link.download = `whisper-image-${id}.jpg`;
      link.click();
      URL.revokeObjectURL(blobUrl);
    } catch (err) {
      console.error("Download failed", err);
    } finally {
      setDownloading(null);
    }
  }

  async function confirmDelete() {
    if (!pendingDelete || pendingDelete.length === 0) return;
    const items = pendingDelete;

    setDeleting(true);

    /* Complete delete on the server: the route destroys the Cloudinary images
       (or the legacy bucket objects) AND removes the database rows in one
       authorized call, so a failure in one half can't leave an orphaned asset
       or a row pointing at nothing. One request for the whole selection — a
       "select all" on a phone is dozens of rows, and dozens of authenticated
       round trips is how a bulk delete turns into a spinner that half-fails. */
    const session = await getCachedSession();

    let failed = false;
    if (session) {
      try {
        const res = await fetch("/api/messages/delete", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify(
            items.length === 1 ? { messageId: items[0].id } : { messageIds: items.map((item) => item.id) }
          ),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          console.error("Couldn't delete messages:", data.error);
          failed = true;
        }
      } catch (err) {
        console.error("Couldn't delete messages:", err);
        failed = true;
      }
    } else {
      failed = true;
    }

    setDeleting(false);

    if (failed) {
      showToast("Couldn't delete those whispers. Check your connection and try again.");
      return;
    }

    const removed = new Set(items.map((item) => item.id));
    setPendingDelete(null);
    setNotifications((prev) => prev.filter((item) => !removed.has(item.id)));
    /* The selection was chosen from rows that no longer exist. */
    exitSelection();
    /* A deleted unread whisper is no longer something to be read. */
    void refreshUnreadWhispers();
    vibrate(HAPTIC.warning);
    showToast(items.length > 1 ? `${items.length} whispers deleted.` : "Whisper deleted.", { variant: "subtle" });
  }

  /* Switching halves is a preference, not a route: `history.replaceState`
     rather than the Next router, so no Suspense boundary is needed for a search
     param and no re-render of the tree behind a tab tap. Both lists stay MOUNTED
     (each half is `hidden`, not unmounted) — their realtime subscriptions and the
     badge counts depend on it, and remounting on every switch is how a tab becomes
     the laggy one. */
  function selectTab(next: ActivityTab) {
    if (next === tab) return;
    vibrate(HAPTIC.tap);
    setTab(next);
    /* Selection belongs to the whisper list; carrying it across the switch would
       leave a delete toolbar on screen for rows the person cannot see. */
    if (next !== "whispers" && selectionMode) exitSelection();
    try {
      window.localStorage.setItem(ACTIVITY_TAB_KEY, next);
    } catch {
      /* A device that will not store the preference still switches. */
    }
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", next);
      window.history.replaceState(window.history.state, "", url);
    } catch {
      /* No history access is not a reason to refuse a tab switch. */
    }
  }

  return (
    <main className="notifications-page min-h-screen theme-bg-gradient pb-28" style={{ color: "var(--theme-text)" }}>
      {/* A readable centred column instead of rows stretched wall-to-wall:
          an activity list at monitor width is a scanning problem, not a
          space-filling one. The shell still spans the viewport (background,
          ambient, dock); the content takes the width it can be read at. */}
      <div className="notifications-shell mx-auto w-full max-w-3xl">
        <BackButton />

        {selectionMode ? (
          /* The selection bar takes the heading's place: what the screen is
             about right now is the selection, and the count is the one fact
             that matters. Select all / Clear sits next to the count because
             that is the gesture's second half ("a select all feature then
             delete"), and the bin is disabled at zero so it can never be
             pressed into a no-op dialog. */
          <div className="mt-4 flex items-center gap-2" role="toolbar" aria-label="Whisper selection">
            <button
              type="button"
              onClick={exitSelection}
              className="glass-button grid h-10 w-10 shrink-0 place-items-center rounded-full"
              style={{ color: "var(--theme-text-secondary)" }}
              aria-label="Cancel selection"
            >
              <X size={18} />
            </button>
            <p className="min-w-0 flex-1 truncate text-lg font-black" aria-live="polite">
              {selectedIds.size} selected
            </p>
            <button
              type="button"
              onClick={allSelected ? clearSelected : selectAll}
              className="glass-button shrink-0 rounded-full px-3.5 py-2 text-xs font-black"
              style={{ color: "var(--theme-accent-purple)" }}
            >
              {allSelected ? "Clear all" : "Select all"}
            </button>
            <button
              type="button"
              onClick={() => setPendingDelete(notifications.filter((item) => selectedIds.has(item.id)))}
              disabled={selectedIds.size === 0 || deleting}
              className="grid h-10 w-10 shrink-0 place-items-center rounded-full transition active:scale-95 disabled:opacity-40"
              style={{
                background: "color-mix(in srgb, var(--theme-error) 16%, transparent)",
                color: "var(--theme-error)",
              }}
              aria-label={`Delete ${selectedIds.size} selected whisper${selectedIds.size === 1 ? "" : "s"}`}
            >
              <Trash2 size={18} />
            </button>
          </div>
        ) : (
          <>
            {/* Heading: a real SVG mark in an accent well, matching the inbox
                header — the satellite emoji this replaced was decoration
                pretending to be an icon. */}
            <div className="mt-4 flex items-center gap-3">
              <span
                className="grid h-11 w-11 flex-none place-items-center rounded-2xl"
                style={{
                  background: "color-mix(in srgb, var(--theme-accent-pink) 13%, transparent)",
                  border: "1px solid color-mix(in srgb, var(--theme-accent-pink) 24%, transparent)",
                  color: "var(--theme-accent-pink)",
                  boxShadow: "inset 0 1px 0 color-mix(in srgb, var(--theme-glass-sheen) 50%, transparent)",
                }}
                aria-hidden
              >
                <Ghost size={20} strokeWidth={2.1} />
              </span>
              <div className="min-w-0">
                <h1 className="text-xl font-bold mb-0.5">Activity</h1>
                {notifications.length > 0 && tab === "whispers" ? (
                  <p className="text-xs" style={{ color: "var(--theme-text-muted)" }}>
                    Press and hold a whisper to select several, then delete them together.
                  </p>
                ) : null}
              </div>
            </div>
          </>
        )}

        {/* The switch itself, under the heading and outside both lists: the
            unread counts are its labels, so it has to stay visible while either
            half scrolls. Same two keys and the same order as the native app. */}
        {!selectionMode ? (
          <div className="mt-5">
            <SegmentedTabs
              label="Activity sections"
              value={tab}
              onChange={(next) => selectTab(next as ActivityTab)}
              tabs={[
                {
                  value: "whispers",
                  label: "Whispers",
                  icon: <Ghost size={14} aria-hidden />,
                  badge: notifications.filter((item) => !item.is_read).length,
                },
                {
                  value: "alerts",
                  label: "Alerts",
                  icon: <Bell size={14} aria-hidden />,
                  badge: alertsUnread,
                },
              ]}
            />
          </div>
        ) : null}

        {/* Everything the server told you — replies, transfers, calls, friend
            events — persistent and deep-linked. The whispers below are the
            anonymous inbox; this is the rest of the story. Hidden rather than
            unmounted, so its realtime channel and its unread count survive a
            trip to the other half. */}
        <div hidden={tab !== "alerts"} aria-hidden={tab !== "alerts"}>
          <NotificationActivityList embedded onUnreadChange={setAlertsUnread} />
        </div>

        <div hidden={tab !== "whispers"} aria-hidden={tab !== "whispers"}>

        {loading ? (
          /* Skeleton rows in the shape of the real list — a bare "Loading..."
             line made every arrival re-read the page twice. */
          <div className="mt-8 space-y-3" aria-label="Loading whispers" role="status">
            {[0, 1, 2].map((n) => (
              <div key={n} className="skeleton h-[84px] rounded-2xl" />
            ))}
          </div>
        ) : loadError && notifications.length === 0 ? (
          <GlassPanel className="mt-8 rounded-3xl p-8 text-center">
            <h2 className="text-xl font-bold">Couldn&apos;t load your whispers</h2>
            <p className="mt-2 text-sm" style={{ color: "var(--theme-text-secondary)" }}>
              {loadError} Check your connection and try again — your messages are safe.
            </p>
            <button
              type="button"
              onClick={() => {
                setLoadError(null);
                setLoading(true);
                setReloadToken((token) => token + 1);
              }}
              className="mt-5 w-full rounded-2xl py-3.5 font-bold transition active:scale-[0.98] hover:opacity-95"
              style={{
                background: "linear-gradient(135deg, var(--theme-accent-from), var(--theme-accent-purple))",
                color: "var(--profile-brand-ink)",
                boxShadow: "var(--elev-1)",
              }}
            >
              Try again
            </button>
          </GlassPanel>
        ) : notifications.length === 0 ? (
          <GlassPanel className="mt-8 rounded-3xl p-8 text-center">
            <span className="empty-medallion mx-auto mb-4" aria-hidden>
              <Ghost size={26} />
            </span>
            <h2 className="text-xl font-bold">No notifications yet</h2>
            <p className="mt-2" style={{ color: "var(--theme-text-secondary)" }}>
              You&apos;ll see new anonymous messages here.
            </p>
          </GlassPanel>
        ) : (
          <div className="mt-8 space-y-3">
            {notifications.map((item) => {
              const unread = !item.is_read;

              const selected = selectedIds.has(item.id);

              return (
                <GlassPanel
                  key={item.id}
                  onPointerDown={(event) => startPress(item.id, event)}
                  onPointerUp={cancelPress}
                  onPointerLeave={cancelPress}
                  onPointerCancel={cancelPress}
                  onContextMenu={(event) => {
                    /* Desktop: right-click selects, matching the row menu in
                       the chat list. The native menu is always suppressed —
                       on Android a long press without this summons the text
                       selection handles on top of the selection UI. */
                    event.preventDefault();
                    if (selectionMode || (event.target as HTMLElement).closest("[data-no-longpress]")) return;
                    vibrate(HAPTIC.select);
                    setSelectionMode(true);
                    setSelectedIds(new Set([item.id]));
                  }}
                  /* Row states are token classes now (`.whisper-row-*` in
                     globals.css): the literal white/black utilities they
                     replace only ever resolved on the dark canvas. */
                  className={`whisper-row premium-card-list-item select-none rounded-2xl p-3 ${
                    selected
                      ? "whisper-row-selected"
                      : unread
                        ? "whisper-row-unread"
                        : "whisper-row-read"
                  }`}
                >
                  <div className="notification-whisper-main">
                    {selectionMode && (
                      <span
                        aria-hidden
                        className={`grid h-6 w-6 shrink-0 place-items-center rounded-full border transition ${
                          selected
                            ? "border-transparent bg-emerald-500 text-white"
                            : "text-transparent"
                        }`}
                        style={selected ? undefined : { borderColor: "var(--theme-border-strong)" }}
                      >
                        <Check size={14} strokeWidth={3.5} />
                      </span>
                    )}
                    <button
                      onClick={() => handleRowTap(item)}
                      aria-pressed={selectionMode ? selected : undefined}
                      aria-label={selectionMode ? `Select whisper from ${new Date(item.created_at).toLocaleDateString()}` : undefined}
                      className="notification-row-main min-w-0 flex-1 text-left"
                    >
                      {/* `on-dark` keeps the medallion an always-dark island:
                          the white heart sits on a saturated pink-red gradient
                          in both themes, and without the island the bridge
                          would flip the heart to dark ink in light mode. */}
                      <div className={`notification-row-icon on-dark relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${unread ? "bg-gradient-to-br from-pink-500 to-red-500" : "bg-gradient-to-br from-pink-500/45 to-red-500/45"}`}>
                        <Heart size={20} className={`fill-white text-white ${unread ? "" : "opacity-60"}`} />
                        {unread && (
                          <span
                            className="notification-unread-dot"
                            style={{ borderColor: "var(--theme-card)" }}
                          />
                        )}
                      </div>
                      <div className="notification-row-copy">
                        <p className={`notification-row-title ${unread ? "text-white" : "text-gray-300"}`}>
                          New Message!
                        </p>
                        {item.message && (
                          <p className={`notification-row-body ${unread ? "text-gray-100" : "text-gray-500"}`}>{item.message}</p>
                        )}
                        {!item.message && item.image_url && (
                          <p className={`notification-row-body flex items-center gap-2 ${unread ? "text-gray-100" : "text-gray-500"}`}>
                            <span className="notification-small-icon"><ImageIcon size={13} aria-hidden /></span> Photo
                          </p>
                        )}
                        <span className="notification-row-date">{new Date(item.created_at).toLocaleDateString()}</span>
                      </div>
                    </button>

                    {!selectionMode && (
                      <button
                        data-no-longpress
                        onClick={() => setPendingDelete([item])}
                        disabled={deleting}
                        className="notification-row-dismiss whisper-row-delete disabled:opacity-50"
                        aria-label="Delete message"
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>

                  {item.image_url && (
                    <div className="relative mt-3">
                      {/* Remote message media can be Cloudinary or a legacy
                          signed bucket URL, so it cannot rely on one fixed
                          Next Image host allowlist. */}
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={item.image_url}
                        alt="Anonymous attachment"
                        className="w-full max-h-72 rounded-2xl object-cover"
                      />
                      <button
                        data-no-longpress
                        onClick={() => downloadImage(item.image_url!, item.id)}
                        disabled={downloading === item.id}
                        /* `on-dark`: the chip sits on a photograph, so it stays
                           a dark scrim with white text in both themes — the
                           bridge would otherwise flip the label to ink. */
                        className="on-dark mt-2 flex items-center gap-2 rounded-full bg-black/70 backdrop-blur-md px-3 py-2 text-xs font-semibold text-white hover:bg-black/90 transition disabled:opacity-60"
                      >
                        <span className="notification-small-icon"><Download size={14} /></span>
                        {downloading === item.id ? "Saving..." : "Save"}
                      </button>
                    </div>
                  )}

                  <div className={`mt-3 ${selectionMode ? "pointer-events-none opacity-40" : ""}`}>
                    <button
                      data-no-longpress
                      onClick={() => setExpandedHintId((current) => (current === item.id ? null : item.id))}
                      className="glass-button inline-flex items-center gap-2 rounded-full px-3 py-2 text-xs font-black"
                      style={{ color: "var(--theme-accent-purple)" }}
                      aria-expanded={expandedHintId === item.id}
                    >
                      <span className="notification-small-icon"><Lightbulb size={14} style={{ color: "var(--theme-warning)" }} aria-hidden /></span>
                      Hint
                      <span className="notification-small-icon"><ChevronDown
                        size={14}
                        className={`transition-transform duration-300 ${expandedHintId === item.id ? "rotate-180" : ""}`}
                        aria-hidden
                      /></span>
                    </button>

                    <div
                      className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out ${
                        expandedHintId === item.id ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
                      }`}
                    >
                      <div className="overflow-hidden">
                        <div
                          className="mt-3 rounded-2xl p-4"
                          style={{ background: "var(--fill-1)", border: "1px solid var(--hairline)" }}
                        >
                          {hintFor(item.id) ? (
                            hintContent(item, hintFor(item.id)!)
                          ) : (
                            <button
                              onClick={() => unlockHint(item.id)}
                              disabled={unlockingHintId === item.id || (!hintUnlocked(item.id) && hintAvailability[item.id] !== true)}
                              className="inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-black transition active:scale-95 disabled:opacity-60"
                              style={{
                                background: "linear-gradient(135deg, var(--theme-accent-from), var(--theme-accent-purple))",
                                color: "var(--profile-brand-ink)",
                                boxShadow: "var(--elev-1)",
                              }}
                            >
                              <span className="notification-small-icon">{unlockingHintId === item.id ? <Loader2 size={16} className="animate-spin" /> : <LockKeyhole size={16} />}</span>
                              {unlockingHintId === item.id
                                ? "Loading..."
                                : hintUnlocked(item.id)
                                  ? "Load hint"
                                  : hintAvailability[item.id] === true ? "Unlock hint" : "Hint unavailable"}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </GlassPanel>
              );
            })}
          </div>
        )}
        </div>
      </div>

      {viewing && (
        <ShareMessageCard
          message={viewing.message}
          imageUrl={viewing.imageUrl}
          onClose={() => setViewing(null)}
        />
      )}

      {pendingDelete && pendingDelete.length > 0 && (
        <ConfirmDialog
          title={pendingDelete.length > 1 ? `Delete ${pendingDelete.length} whispers?` : "Delete this whisper?"}
          description={
            pendingDelete.length > 1
              ? "This can't be undone. Every selected whisper and its attached image will be permanently removed."
              : "This can't be undone. The whisper and any attached image will be permanently removed."
          }
          onConfirm={confirmDelete}
          onCancel={() => setPendingDelete(null)}
          loading={deleting}
        />
      )}

      <BottomNavigation />
      {ceremony ? (
        <HintUnlockCeremony
          key={ceremony.runId}
          backend={ceremony.backend}
          error={ceremony.error}
          reveal={
            (() => {
              if (!ceremony) return null;
              const item = notifications.find((entry) => entry.id === ceremony.messageId);
              const hint = hints.find((row) => row.message_id === ceremony.messageId);
              /* Concealed until both the clock and the backend allow it - and
                 never rendered from a missing row. */
              return item && hint ? hintContent(item, hint) : null;
            })()
          }
          onPrepared={() => {
            const id = ceremony.messageId;
            setCeremony(current => current?.messageId === id ? { ...current, backend: "pending" } : current);
            void runUnlockRpc(id);
          }}
          onReveal={() => setCeremony(current => current ? { ...current, presented: true } : current)}
          onDone={closeCeremony}
          onRetry={retryCeremony}
          onClose={closeCeremony}
        />
      ) : null}
    </main>
  );
}