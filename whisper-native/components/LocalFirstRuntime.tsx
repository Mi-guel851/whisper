import { dataPreferences } from "@/lib/localFirst/media";
import { useEffect, useRef, useState } from "react";
import { AppState, Text, View, StyleSheet } from "react-native";
import { router, usePathname } from "expo-router";
import { useSession } from "@/lib/session";
import {
  startPrivateSync,
  startRestoration,
  getRestoreState,
  deferRestoration,
  EMPTY_RESTORE,
  type RestoreState,
} from "@/lib/localFirst/sync";
import { prewarmLocalDatabase, subscribeLocal, warmSearchIndex } from "@/lib/localFirst/database";
import { scheduleIdleTask } from "@/lib/idleTask";
import { registerBackgroundSync } from "@/lib/backgroundSync";
import { Sheet } from "./Sheet";
import { GradientButton } from "./GradientButton";
import { COLORS, useStyles } from "@/lib/theme";
import { useCallPriority } from "@/lib/useCallPriority";
import { trimImageMemory } from "@/lib/imageMemory";
import { subscribeInboxLive } from "@/lib/inboxLive";
import { queueDelivered } from "@/lib/messageReceipts";
/** One root-owned sync lifecycle; prompts never interrupt a conversation/call. */
export function LocalFirstRuntime() {
  const { userId } = useSession(),
    path = usePathname(),
    call = useCallPriority(),
    styles = useStyles(makeStyles);
  const [restore, setRestore] = useState<RestoreState>(EMPTY_RESTORE);
  const trimTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (trimTimer.current) { clearTimeout(trimTimer.current); trimTimer.current = null; }
      /* A quick app switch should keep its images. A long background stay is
         the safe moment to give the decoded bitmaps back. */
      if (state === "background") trimTimer.current = setTimeout(trimImageMemory, 15_000);
    });
    return () => {
      sub.remove();
      if (trimTimer.current) clearTimeout(trimTimer.current);
    };
  }, []);
  useEffect(() => {
    if (!userId) {
      setRestore(EMPTY_RESTORE);
      return;
    }
    let alive = true;
    let idle: ReturnType<typeof scheduleIdleTask> | null = null;
    /* Only the restore record can change what this component renders, and it
       lives under the kv key "restore". The listener used to be unfiltered:
       every sync write (each inbox delta, media row, kv stamp) queued a
       getRestoreState read behind the serial DB queue and re-rendered the
       root with a fresh-but-equal object. Filter to the one key (an unscoped
       legacy notify still refreshes — unknown scope means assume the worst),
       coalesce bursts into one trailing read, and bail on an unchanged
       phase so an equal answer never re-renders. */
    let reading = false;
    let queued = false;
    const refresh = () => {
      if (reading) { queued = true; return; }
      reading = true;
      void getRestoreState(userId)
        .then((value) => {
          if (alive) setRestore((previous) =>
            previous.phase === value.phase && previous.category === value.category &&
            previous.messages === value.messages && previous.conversations === value.conversations &&
            previous.error === value.error && previous.wifiOnly === value.wifiOnly && previous.media === value.media
              ? previous
              : value
          );
        })
        .catch(() => {})
        .finally(() => {
          reading = false;
          if (queued && alive) { queued = false; refresh(); }
        });
    };
    refresh();
    const unsubscribe = subscribeLocal(userId, (change) => {
      if (!change || (change.kind === "kv" && change.key === "restore")) refresh();
    });
    /* INSTANT OPEN: private sync (three realtime channels + full reconcile),
       the encrypted-DB prewarm and background-sync registration are not
       first-frame work. They start at the first idle slot (bounded at 1s),
       after the destination has painted; the inbox/chat read their local
       snapshots meanwhile and reconcile when sync lands, exactly as they do
       on a slow network. The restore prompt above stays immediate. */
    let stop: (() => void) | null = null;
    let stopDelivered: (() => void) | null = null;
    const startIdle = scheduleIdleTask(() => {
      if (!alive) return;
      /* The inbox and the first chat opened after launch share this one
         encrypted database. Opening it here moves the SQLCipher/migration
         cost off the first chat tap without putting it in front of the
         first frame. */
      void prewarmLocalDatabase(userId).then(() => {
        /* The offline message index is only needed when someone types in the
           inbox, so it is built after the launch interaction has settled —
           never in front of the first paint, and never on the first
           keystroke. */
        if (alive) idle = scheduleIdleTask(() => void warmSearchIndex(userId));
      });
      /* Opportunistic OS-background reconciliation on top of the foreground
         sync below; silently unavailable in older binaries. */
      void registerBackgroundSync().catch(() => {});
      stop = startPrivateSync(userId);
      /* Delivered acks belong to the root sync, not to whichever screen
         happens to be mounted: a message arriving while the user sits on
         the feed used to stay single-tick until they opened the inbox or
         the chat, because only those screens queued the ack. This shares
         the one inboxLive scope (no extra channel), and queueDelivered
         coalesces with any screen-level ack for the same id.
         Already-delivered/read rows are skipped. */
      stopDelivered = subscribeInboxLive(userId, (event) => {
        if (event.eventType !== "INSERT") return;
        const message = event.new;
        if (message.id && message.sender_id && message.sender_id !== userId &&
          !message.delivered_at && !message.read_at) queueDelivered([message.id]);
      });
    });
    return () => {
      alive = false;
      startIdle.cancel();
      idle?.cancel();
      unsubscribe();
      stopDelivered?.();
      stop?.();
    };
  }, [userId]);
  const offer =
    !!userId &&
    restore.phase === "offered" &&
    !call &&
    !/conversation|chat|create|auth|login|complete-profile/.test(path);
  return (
    <Sheet
      visible={offer}
      onClose={() => {
        if (userId) void deferRestoration(userId);
      }}
      title="Restore your Whispers"
      variant="center"
    >
      <View style={styles.body}>
        <Text style={styles.copy}>
          Your conversations and memories are waiting for you. Restore your data
          securely and continue where you left off.
        </Text>
        <Text style={styles.note}>
          Only history still available to your account can be restored. Unsent
          messages from another installation cannot be recovered.
        </Text>
        <GradientButton
          label="Restore my data"
          onPress={() => {
            if (userId) {
              void dataPreferences(userId)
                .then((p) =>
                  startRestoration(userId, {
                    wifiOnly: p.wifiOnly,
                    media: p.restoreMedia,
                  })
                )
                .catch(() => {});
              router.push("/storage-data");
            }
          }}
        />
        <GradientButton
          label="Restore later"
          variant="ghost"
          onPress={() => {
            if (userId) void deferRestoration(userId);
          }}
        />
      </View>
    </Sheet>
  );
}
const makeStyles = () =>
  StyleSheet.create({
    body: { gap: 16 },
    copy: { color: COLORS.text, fontSize: 16, lineHeight: 24 },
    note: { color: COLORS.muted, fontSize: 13, lineHeight: 20 },
  });
