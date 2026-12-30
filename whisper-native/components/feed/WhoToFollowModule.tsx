import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { router, usePathname } from "expo-router";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";

import { Avatar } from "@/components/Avatar";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { useVerifiedSet } from "@/lib/verified";
import { FrostPanel } from "@/components/glass/FrostPanel";
import { findMatchCandidates, fetchRelatedUserIds, sendFriendRequest } from "@/lib/friends";
import { safeErrorMessage } from "@/lib/errors";
import { vibrate } from "@/lib/haptics";
import { useAnonNames } from "@/lib/identity";
import { useUserId } from "@/lib/session";
import { openTab } from "@/lib/navigationActions";
import { supabase } from "@/lib/supabase";
import { useToast } from "@/lib/toast";
import { COLORS, RADIUS, useStyles } from "@/lib/theme";
import {
  filterFollowSuggestions,
  parseDismissed,
  serializeDismissed,
  suggestionReason,
  whoToFollowDismissKey,
  type DismissedState,
  type SuggestionCandidate,
} from "@/lib/whoToFollowCore";

/**
 * WHO TO FOLLOW, INSIDE THE TIMELINE.
 *
 * The module X runs a few posts down the home feed: a handful of people worth
 * following, each one button, and a way to hide it. Here "follow" is Whisper's
 * friendship, so the button sends the friend request the rest of the app
 * already sends, and the list is filtered twice:
 *
 *   1. By the server's `find_match_candidates`, which excludes friends, blocks
 *      and pending requests (202609090003/5).
 *   2. By `filterFollowSuggestions` on the client, from the ids this app already
 *      fetches — because the client is the one that knows who the viewer has
 *      just asked, and because an older backend can answer that RPC without
 *      every exclusion.
 *
 * The module renders NOTHING when there is nobody to suggest (everyone known,
 * signed out, dismissed, or a failed read). An empty box with a heading is worse
 * than no box.
 *
 * Dismissal persists per viewer, because hiding something and having it come
 * back on the next launch is how a person learns that "hide" in an app is
 * decoration.
 */

type Person = SuggestionCandidate & { rank: number };

export function WhoToFollowModule({ onShowMore }: { onShowMore?: () => void }) {
  const pathname = usePathname();
  const userId = useUserId();
  const { showToast } = useToast();

  const [people, setPeople] = useState<Person[]>([]);
  const [requested, setRequested] = useState<Set<string>>(() => new Set());
  const [dismissed, setDismissed] = useState<DismissedState>({ ids: [], hidden: false });
  const [ready, setReady] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  /* Read inside the loader without the loader depending on itself. */
  const requestedRef = useRef<Set<string>>(new Set());
  requestedRef.current = requested;
  /* Single-flight per person, in a ref: `busyId` state alone cannot stop a
     double-tap that lands before the re-render disables the button, and its
     global check also blocked asking a second person while the first request
     was in flight. Same guard discover/friends already use. */
  const followWrites = useRef<Set<string>>(new Set());

  /** The ids the filter needs, read once per viewer. */
  const relatedRef = useRef<{ friendIds: Set<string>; pendingIds: Set<string>; blockedIds: Set<string> }>({
    friendIds: new Set(),
    pendingIds: new Set(),
    blockedIds: new Set(),
  });

  /* The dismissal list comes off disk before anything is shown, so a dismissed
     module does not flash in and then vanish on every launch. */
  useEffect(() => {
    if (!userId) return;
    let alive = true;
    AsyncStorage.getItem(whoToFollowDismissKey(userId))
      .then((raw) => {
        if (!alive) return;
        setDismissed(parseDismissed(raw));
      })
      .catch(() => {
        /* A storage failure is not a reason to hide the module. */
      });
    return () => {
      alive = false;
    };
  }, [userId]);

  useEffect(() => {
    if (!userId) {
      setReady(true);
      setPeople([]);
      return;
    }

    let alive = true;
    (async () => {
      try {
        /* The relationship ids first: they are cheap, cached, and they are what
           makes the suggestion list honest. */
        const related = await fetchRelatedUserIds(userId);
        if (!alive) return;
        relatedRef.current = {
          friendIds: related.friendIds,
          pendingIds: related.pendingIds,
          blockedIds: related.blockedUserIds,
        };

        const { candidates } = await findMatchCandidates(0);
        if (!alive) return;

        const chosen = filterFollowSuggestions({
          candidates,
          viewerId: userId,
          friendIds: related.friendIds,
          pendingIds: related.pendingIds,
          blockedIds: related.blockedUserIds,
          requestedIds: requestedRef.current,
          dismissedIds: dismissed.ids,
        });

        setPeople(chosen.map((candidate, index) => ({ ...candidate, rank: index })));
      } catch {
        /* Nobody to suggest is not an error state on a feed. */
        setPeople([]);
      } finally {
        if (alive) setReady(true);
      }
    })();

    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dismissed, userId]);

  const names = useAnonNames(people.map((person) => person.profile_id));

  /* The same store every other surface uses: cached, batched with the ids the
     screen already needs, and never guessed. A missing tick costs nothing. */
  const verified = useVerifiedSet(useMemo(() => people.map((person) => person.profile_id), [people]));

  const follow = useCallback(
    /* `index` rather than the id: `useAnonNames` answers positionally, and that
       is the only name a person may see for an anonymous account. */
    async (person: Person, index: number) => {
      if (!userId || followWrites.current.has(person.profile_id)) return;
      followWrites.current.add(person.profile_id);
      const name = names[index] ?? "them";
      vibrate("tap");
      setBusyId(person.profile_id);
      /* Optimistic: the button says Requested on the tap, and goes back if the
         server refuses. A request is not a friendship — nothing here claims one
         was accepted. */
      setRequested((current) => new Set(current).add(person.profile_id));
      try {
        const result = await sendFriendRequest(userId, person.profile_id);
        if (!result.ok) {
          setRequested((current) => {
            const next = new Set(current);
            next.delete(person.profile_id);
            return next;
          });
          /* Three real refusals, three sentences. The rate limiter is the one
             worth naming: `sendFriendRequest` carries the server's own
             `retry_after_seconds`, and "try again in 2 min" is something a
             person can act on where "couldn't send" is not. */
          if (result.rateLimited) {
            const seconds = result.retryAfterSeconds;
            const wait = seconds >= 60 ? `${Math.ceil(seconds / 60)} min` : `${seconds}s`;
            showToast(`Friend requests are on a short cooldown. Try again in ${wait}.`, { variant: "warning" });
          } else if (result.duplicate) {
            showToast(`${name} already has your request.`, { variant: "subtle" });
          } else {
            showToast(safeErrorMessage(result.error, `Couldn't send a request to ${name}.`), { variant: "error" });
          }
          return;
        }
        showToast(`Request sent to ${name}.`, { variant: "success" });
      } catch (cause) {
        setRequested((current) => {
          const next = new Set(current);
          next.delete(person.profile_id);
          return next;
        });
        showToast(safeErrorMessage(cause, `Couldn't send a request to ${name}.`), { variant: "error" });
      } finally {
        followWrites.current.delete(person.profile_id);
        setBusyId((current) => (current === person.profile_id ? null : current));
      }
    },
    [names, showToast, userId]
  );

  const hide = useCallback(() => {
    vibrate("tap");
    /* "Not the module" is its own wish: it keeps the people it was showing out
       of the way too, so a later launch cannot reintroduce exactly the list the
       person just closed. */
    const next: DismissedState = {
      ids: [...new Set([...dismissed.ids, ...people.map((person) => person.profile_id)])],
      hidden: true,
    };
    setDismissed(next);
    if (!userId) return;
    /* Persist after the UI has reacted, and never block on it. */
    void AsyncStorage.setItem(whoToFollowDismissKey(userId), serializeDismissed(next)).catch(() => {});
  }, [dismissed.ids, people, userId]);

  const styles = useStyles(makeStyles);

  if (dismissed.hidden) return null;
  if (!ready || people.length === 0) return null;

  return (
    <FrostPanel variant="subtle" style={styles.card}>
      <View style={styles.head}>
        <Text style={styles.title}>People you may know</Text>
        <Pressable
          onPress={hide}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="Hide suggestions"
        >
          <Ionicons name="close" size={16} color={COLORS.muted} />
        </Pressable>
      </View>

      {people.map((person, index) => {
        const name = names[index] ?? "";
        const reason = suggestionReason(person);
        const asked = requested.has(person.profile_id);
        const busy = busyId === person.profile_id;
        return (
          <View key={person.profile_id} style={styles.row}>
            <Pressable
              onPress={() => router.push({ pathname: "/u", params: { userId: person.profile_id } })}
              accessibilityRole="button"
              accessibilityLabel={`Open ${name || "this"} profile`}
              style={styles.person}
            >
              <Avatar authorId={person.profile_id} size={38} />
              <View style={styles.text}>
                <View style={styles.nameRow}>
                  <Text style={styles.name} numberOfLines={1}>
                    {name}
                  </Text>
                  {verified.has(person.profile_id) ? <VerifiedBadge size={14} userId={person.profile_id} /> : null}
                </View>
                {reason ? <Text style={styles.reason}>{reason}</Text> : null}
              </View>
            </Pressable>
            <Pressable
              hitSlop={{ top: 8, bottom: 8 }}
              onPress={() => void follow(person, index)}
              disabled={asked || busy}
              accessibilityRole="button"
              accessibilityLabel={asked ? `Request sent to ${name}` : `Send ${name} a friend request`}
              style={({ pressed }) => [styles.cta, asked && styles.ctaAsked, pressed && styles.ctaPressed]}
            >
              <Text style={[styles.ctaText, asked && styles.ctaTextAsked]}>
                {asked ? "Requested" : busy ? "…" : "Add friend"}
              </Text>
            </Pressable>
          </View>
        );
      })}

      <Pressable
        hitSlop={{ top: 12, bottom: 12 }}
        onPress={() => {
          vibrate("tap");
          if (onShowMore) onShowMore();
          else openTab("discover", { pathname });
        }}
        accessibilityRole="link"
        accessibilityLabel="See more friend suggestions"
        style={({ pressed }) => [styles.more, pressed && styles.morePressed]}
      >
        <Text style={styles.moreText}>Show more</Text>
        <Ionicons name="arrow-forward" size={14} color={COLORS.purple} />
      </Pressable>
    </FrostPanel>
  );
}

const makeStyles = () => StyleSheet.create({
  /* Opaque paper, not a frost film. A static sheet froze dark-theme white ink
     onto this card, so in light mode the names and title disappeared. */
  card: {
    marginHorizontal: 16,
    marginTop: 8,
    marginBottom: 4,
    padding: 14,
    borderRadius: RADIUS.xl,
    gap: 12,
    backgroundColor: COLORS.surfaceSolid,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
  },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { color: COLORS.text, fontSize: 15, fontWeight: "700" },
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  person: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 10 },
  text: { flex: 1, minWidth: 0 },
  nameRow: { flexDirection: "row", alignItems: "center", gap: 5 },
  name: { color: COLORS.text, fontSize: 14, fontWeight: "700", flexShrink: 1 },
  reason: { color: COLORS.muted, fontSize: 12, marginTop: 1 },
  cta: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: COLORS.violet,
    borderWidth: 0,
  },
  ctaPressed: { opacity: 0.75 },
  ctaAsked: { backgroundColor: COLORS.border },
  /* On COLORS.violet, which is near-white in mono: ink must be contrast. */
  ctaText: { color: COLORS.contrast, fontSize: 13, fontWeight: "700" },
  ctaTextAsked: { color: COLORS.text },
  more: { flexDirection: "row", alignItems: "center", gap: 6 },
  morePressed: { opacity: 0.7 },
  moreText: { color: COLORS.violet, fontSize: 13, fontWeight: "700" },
});
