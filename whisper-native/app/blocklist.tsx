import { FlashList } from "@shopify/flash-list";
import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useFocusEffect } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import Animated, { FadeInDown } from "react-native-reanimated";

import { scheduleIdleTask } from "@/lib/idleTask";
import { safeErrorMessage } from "@/lib/errors";
import { Avatar } from "@/components/Avatar";
import { GlassCard } from "@/components/GlassCard";
import { GradientButton } from "@/components/GradientButton";
import { EmptyState, Screen } from "@/components/Screen";
import { ConfirmSheet } from "@/components/Sheet";
import { Shimmer } from "@/components/ui/Shimmer";
import { fetchBlockedIds, unblockUser } from "@/lib/blocks";
import { cacheKey, peekCacheSync, useCacheHydrate, writeCache } from "@/lib/offlineCache";
import { isOnline, subscribeNetwork } from "@/lib/net";
import { NetworkChip } from "@/components/NetworkChip";
import { useAnonName } from "@/lib/identity";
import { useSession } from "@/lib/session";
import { supabase } from "@/lib/supabase";
import { COLORS, GLASS, RADIUS, useStyles } from "@/lib/theme";
import { useToast } from "@/lib/toast";

/**
 * Blocked accounts — the native twin of the web app's `/blocklist`.
 *
 * A block is a PAUSE, not an ending (202609190003): the friendship rows stay
 * where they are, messages and calls stop in both directions while it stands,
 * and an unblock hands the friendship straight back. That is why this screen is
 * a shelf and not a graveyard — and why the "Friendship paused" chip matters.
 * It names what the Unblock button is about to restore, before the reader taps.
 *
 * Reads only the rows this user placed (`fetchBlockedIds` re-asserts
 * `user_id` even though RLS also guards the table) and lifts blocks through the
 * `unblock_user` RPC, which derives the owner from `auth.uid()`. There is no
 * client DELETE here or anywhere else.
 */

const NO_FRIENDS = ["00000000-0000-0000-0000-000000000000"];
type BlockedCache = { ids: string[]; friendIds: string[] };

export default function Blocklist() {
  const styles = useStyles(makeStyles);
  const { userId } = useSession();
  const { showToast } = useToast();

  const blocklistKey = userId ? cacheKey("blocklist:v1", userId) : null;
  const seeded = blocklistKey ? peekCacheSync<BlockedCache>(blocklistKey)?.data ?? null : null;
  const [ids, setIds] = useState<string[]>(seeded?.ids ?? []);
  /* Mirrors `ids` for the unblock rollback: the snapshot has to be taken before
     the optimistic removal, and a state read inside the same callback would be
     the pre-render value. */
  const idsRef = useRef<string[]>(seeded?.ids ?? []);
  idsRef.current = ids;
  /** Which blocked accounts are still friends underneath the pause. */
  const [friendIds, setFriendIds] = useState<Set<string>>(() => new Set(seeded?.friendIds ?? []));
  const [loading, setLoading] = useState(!seeded?.ids?.length);
  const [online, setOnline] = useState(isOnline());
  const loadedRef = useRef(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [pendingUnblock, setPendingUnblock] = useState<string | null>(null);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);

  useEffect(() => subscribeNetwork(() => setOnline(isOnline())), []);

  useCacheHydrate<BlockedCache>(blocklistKey, (saved) => {
    if (loadedRef.current) return;
    const cachedIds = saved?.ids ?? [];
    const cachedFriends = saved?.friendIds ?? [];
    idsRef.current = cachedIds;
    setIds(cachedIds);
    setFriendIds(new Set(cachedFriends));
    setLoading(false);
  });

  const load = useCallback(async () => {
    if (!userId) return;
    if (!aliveRef.current) return;
    if (!isOnline()) {
      setLoading(false);
      setError("");
      return;
    }
    setLoading(true);
    if (!aliveRef.current) return;
    setError("");
    loadedRef.current = true;
    try {
      const blocked = await fetchBlockedIds(userId);
      if (!aliveRef.current) return;
      setIds([...blocked]);

      /* One filtered read of my own friendship rows — RLS shows me only the
         pairs I am a party to — intersected with the blocklist client-side.
         `.in([])` is a syntax error, hence the sentinel id. */
      const { data } = await supabase
        .from("friends")
        .select("friend_id")
        .eq("user_id", userId)
        .in("friend_id", blocked.size ? [...blocked] : NO_FRIENDS);

      if (!aliveRef.current) return;
      const friendSet = new Set((data ?? []).map((row) => (row as { friend_id: string }).friend_id));
      setFriendIds(friendSet);
      if (blocklistKey) void writeCache(blocklistKey, { ids: [...blocked], friendIds: [...friendSet] });
    } catch {
      /* Never surface SQL/RLS/framework text on a privacy screen, and never
         replace cached rows with an error card. */
      if (!aliveRef.current) return;
      if (idsRef.current.length === 0) setError("Could not load blocked accounts. Check your connection and try again.");
    } finally {
      if (!aliveRef.current) return;
      setLoading(false);
    }
  }, [blocklistKey, userId]);

  /* Reloaded on focus: unblocking from a profile or the chat's block strip
     changes this list underneath us. */
  useFocusEffect(
    useCallback(() => {
      const task = scheduleIdleTask(() => {
        void load();
      });
      return () => task.cancel();
    }, [load])
  );

  const confirmUnblock = useCallback(async () => {
    if (!pendingUnblock || busy) return;
    const id = pendingUnblock;
    setBusy(id);

    /* OPTIMISTIC: the row leaves the list on the confirm tap, not on the round
       trip — the sheet the user just accepted is the gate, so this is an
       authorized action by the time we get here. The snapshot is what lets a
       refusal put the row back exactly where it was, position included. */
    const snapshot = idsRef.current;
    setIds((current) => current.filter((value) => value !== id));
    const optimisticIds = snapshot.filter((value) => value !== id);
    idsRef.current = optimisticIds;
    if (blocklistKey) void writeCache(blocklistKey, { ids: optimisticIds, friendIds: [...friendIds] });
    setPendingUnblock(null);

    const result = await unblockUser(id);

    if (result.ok) {
      showToast(
        result.friendshipRestored
          ? "Unblocked. Your friendship is live again — they're back in your Friends list."
          : result.pendingRequest
            ? "Unblocked. Their friend request is waiting for you again."
            : "Account unblocked.",
        { variant: "success" }
      );
    } else {
      idsRef.current = snapshot;
      setIds(snapshot);
      if (blocklistKey) void writeCache(blocklistKey, { ids: snapshot, friendIds: [...friendIds] });
      showToast(safeErrorMessage(result.error), { variant: "error" });
    }

    setBusy(null);
  }, [blocklistKey, busy, friendIds, idsRef, pendingUnblock, showToast]);

  const header = (
    <View style={styles.intro}>
      <LinearGradient
        colors={["rgba(239,68,68,0.16)", "rgba(236,72,153,0.12)"]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.medallion}
      >
        <Ionicons name="shield-outline" size={20} color={COLORS.danger} />
      </LinearGradient>
      <View style={styles.introText}>
        <Text style={styles.title}>Blocked accounts</Text>
        <Text style={styles.subtitle}>
          A block pauses messages and calls. Unblocking picks up where it left off.
        </Text>
      </View>
    </View>
  );

  return (
    <Screen padded={false} edges={["top", "left", "right"]}>
      <View style={styles.topBar}>
        <Pressable
          onPress={() => router.back()}
          style={styles.back}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="Go back"
        >
          <Ionicons name="chevron-back" size={24} color={COLORS.text} />
        </Pressable>
        <Text style={styles.topTitle} numberOfLines={1}>
          Privacy
        </Text>
        <NetworkChip />
        <View style={styles.back} />
      </View>

      {loading ? (
        <View
          style={styles.list}
          accessibilityRole="progressbar"
          accessibilityLabel="Loading blocked accounts"
        >
          {[0, 1, 2].map((row) => (
            <GlassCard key={row} level="medium" radius={RADIUS.xl} padded={false} noShadow>
              <View style={styles.rowInner}>
                <Shimmer width={46} height={46} borderRadius={23} />
                <View style={styles.rowText}>
                  <Shimmer width="64%" height={13} borderRadius={6} />
                  <Shimmer width="40%" height={10} borderRadius={5} />
                </View>
                <Shimmer width={96} height={38} borderRadius={RADIUS.md} />
              </View>
            </GlassCard>
          ))}
        </View>
      ) : error ? (
        <View style={styles.list}>
          <GlassCard level="medium" radius={RADIUS.xxl}>
            <Text style={styles.errorText} accessibilityRole="alert">
              {error}
            </Text>
            <GradientButton
              label="Try again"
              icon="refresh"
              variant="glass"
              size="sm"
              fullWidth
              onPress={() => void load()}
              style={styles.errorCta}
            />
          </GlassCard>
        </View>
      ) : (
        <FlashList

          drawDistance={600}
          data={ids}
          keyExtractor={(id) => id}
          contentContainerStyle={styles.list}
          ListHeaderComponent={header}
          ListEmptyComponent={
            !online && ids.length === 0 ? (
              <EmptyState
                icon="cloud-offline-outline"
                title="You're offline"
                body="Connect to the internet to load this content."
              />
            ) : (
              <EmptyState
                icon="shield-checkmark-outline"
                title="No blocked accounts"
                body="Accounts you block will appear here, with the pause they are holding."
              />
            )
          }
          renderItem={({ item, index }) => (
            <BlockedRow
              id={item}
              index={index}
              paused={friendIds.has(item)}
              busy={busy === item}
              disabled={busy !== null}
              onUnblock={() => setPendingUnblock(item)}
            />
          )}
        />
      )}

      <ConfirmSheet
        visible={pendingUnblock !== null}
        title="Unblock this account?"
        message="Messages and calls between you open again, and a paused friendship comes straight back."
        confirmLabel="Unblock"
        busy={busy !== null}
        onConfirm={() => void confirmUnblock()}
        onCancel={() => setPendingUnblock(null)}
      />
    </Screen>
  );
}

/**
 * One blocked account. The name resolves to the same anonymous handle the
 * Friends hub shows — blocking must never reveal a personal profile.
 */
function BlockedRow({
  id,
  index,
  paused,
  busy,
  disabled,
  onUnblock,
}: {
  id: string;
  index: number;
  paused: boolean;
  busy: boolean;
  disabled: boolean;
  onUnblock: () => void;
}) {
  const styles = useStyles(makeStyles);
  const name = useAnonName(id);

  return (
    <Animated.View entering={FadeInDown.delay(index * 50).springify()}>
      <GlassCard level="medium" radius={RADIUS.xl} padded={false}>
        <View style={styles.rowInner}>
          <Avatar authorId={id} size={46} />

          <View style={styles.rowText}>
            <Text style={styles.rowName} numberOfLines={1}>
              {name}
            </Text>
            {paused ? (
              <View style={styles.pausedChip}>
                <Ionicons name="pause" size={10} color={COLORS.purple} />
                <Text style={styles.pausedChipText} numberOfLines={1}>
                  Friendship paused
                </Text>
              </View>
            ) : (
              <Text style={styles.rowMeta} numberOfLines={1}>
                Blocked — not reachable
              </Text>
            )}
          </View>

          <Pressable
            onPress={onUnblock}
            disabled={disabled}
            style={[styles.unblock, disabled && styles.unblockDisabled]}
            accessibilityRole="button"
            accessibilityLabel={`Unblock ${name}`}
            android_ripple={{ color: GLASS.buttonSecondary.border }}
          >
            {busy ? (
              <Shimmer width={15} height={15} borderRadius={8} />
            ) : (
              <Ionicons name="person-add-outline" size={15} color={COLORS.text} />
            )}
            <Text style={styles.unblockText}>{busy ? "Working…" : "Unblock"}</Text>
          </Pressable>
        </View>
      </GlassCard>
    </Animated.View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    topBar: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
      paddingHorizontal: 16,
      paddingTop: 6,
      paddingBottom: 4,
    },
    back: { width: 40, height: 40, alignItems: "center", justifyContent: "center", borderRadius: 20 },
    topTitle: { color: COLORS.text, fontSize: 15, fontWeight: "800", flex: 1, textAlign: "center" },

    list: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 40, gap: 12 },

    intro: { flexDirection: "row", gap: 12, alignItems: "flex-start", paddingBottom: 6 },
    medallion: {
      width: 44,
      height: 44,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: COLORS.danger,
    },
    introText: { flex: 1, gap: 3 },
    title: { color: COLORS.text, fontSize: 26, fontWeight: "900", letterSpacing: -0.6 },
    subtitle: { color: COLORS.muted, fontSize: 13, lineHeight: 19 },

    rowInner: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      padding: 14,
      minHeight: 74,
    },
    rowText: { flex: 1, gap: 5, minWidth: 0 },
    rowName: { color: COLORS.text, fontSize: 15, fontWeight: "800" },
    rowMeta: { color: COLORS.subtle, fontSize: 11.5, fontWeight: "600" },
    pausedChip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      alignSelf: "flex-start",
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: RADIUS.pill,
      backgroundColor: COLORS.cyanSoft,
      borderWidth: 1,
      borderColor: GLASS.borderStrong,
    },
    pausedChipText: { color: COLORS.purple, fontSize: 10.5, fontWeight: "800" },

    unblock: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      minHeight: 44,
      paddingHorizontal: 14,
      borderRadius: RADIUS.md,
      backgroundColor: GLASS.buttonSecondary.bg,
      borderWidth: 1,
      borderColor: GLASS.buttonSecondary.border,
    },
    unblockDisabled: { opacity: 0.5 },
    unblockText: { color: COLORS.text, fontSize: 13.5, fontWeight: "800" },

    errorText: { color: COLORS.text, fontSize: 14, lineHeight: 20 },
    errorCta: { marginTop: 14 },
  });

