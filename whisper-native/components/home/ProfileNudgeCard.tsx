import { useCallback, useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { useRouter } from "expo-router";

import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { FrostPanel } from "@/components/glass/FrostPanel";
import { cachedProfileComplete, isProfileComplete } from "@/lib/profile";
import { kvGet, kvSet } from "@/lib/storage";
import { COLORS, useStyles } from "@/lib/theme";
import { vibrate } from "@/lib/haptics";

/**
 * THE PROFILE NUDGE — Home's quiet ask, instead of an eject.
 *
 * Home always launches (owner decision 2026-10-24): an unfinished profile no
 * longer redirects the start of the app to /complete-profile, because that
 * eject fired on races — a slow or failed server answer at launch read as
 * "unknown"/"false" and bounced good accounts off their own home. The ask
 * lives here instead: one slim frosted card above the hero, shown only while
 * the best available answer says the profile is unfinished, dismissible, and
 * gone for good the moment completion writes its local "true".
 *
 * Evidence order, deliberately cheap first: the device-local answer (written
 * by the completion paths, so it exists offline), then the server only when
 * the device has no answer. A dismissed nudge stays dismissed per account via
 * a hot-storage flag; completion clears the condition itself.
 */

export function ProfileNudgeCard({ userId }: { userId: string | null }) {
  const styles = useStyles(makeStyles);
  const router = useRouter();
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (!userId) {
      setShow(false);
      return;
    }
    let alive = true;
    const dismissed = () => kvGet(dismissKey(userId)) === "1";
    void (async () => {
      const local = await cachedProfileComplete(userId);
      if (!alive) return;
      if (local === true) {
        setShow(false);
        return;
      }
      if (local === false) {
        setShow(!dismissed());
        return;
      }
      const fresh = await isProfileComplete(userId);
      if (!alive) return;
      setShow(fresh === false && !dismissed());
    })();
    return () => {
      alive = false;
    };
  }, [userId]);

  const dismiss = useCallback(() => {
    vibrate("tap");
    if (userId) kvSet(dismissKey(userId), "1");
    setShow(false);
  }, [userId]);

  if (!show) return null;

  return (
    <FrostPanel variant="subtle" style={[styles.card, { borderColor: COLORS.border }]}>
      <View style={styles.row}>
        <Ionicons name="person-circle-outline" size={20} color={COLORS.violet} />
        <View style={styles.copy}>
          <Text style={styles.title}>Finish setting up your profile</Text>
          <Text style={styles.sub}>It takes a minute — then your link works everywhere.</Text>
        </View>
        <Pressable
          onPress={() => {
            vibrate("tap");
            router.push("/complete-profile");
          }}
          accessibilityRole="button"
          accessibilityLabel="Complete your profile"
          style={({ pressed }) => [styles.action, pressed && styles.pressed]}
        >
          <Text style={styles.actionText}>Complete profile</Text>
        </Pressable>
        <Pressable
          onPress={dismiss}
          accessibilityRole="button"
          accessibilityLabel="Dismiss this reminder"
          style={({ pressed }) => [styles.close, pressed && styles.pressed]}
        >
          <Ionicons name="close" size={15} color={COLORS.textSoft} />
        </Pressable>
      </View>
    </FrostPanel>
  );
}

function dismissKey(userId: string) {
  return `profile-nudge-dismissed:${userId}`;
}

const makeStyles = () =>
  StyleSheet.create({
    card: { borderRadius: 16, borderWidth: 1, marginTop: 12 },
    row: { flexDirection: "row", alignItems: "center", gap: 10, padding: 12 },
    copy: { flex: 1, minWidth: 0 },
    title: { color: COLORS.text, fontSize: 12.5, fontWeight: "800" },
    sub: { marginTop: 2, color: COLORS.muted, fontSize: 11, lineHeight: 15 },
    action: {
      minHeight: 36,
      paddingHorizontal: 12,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: COLORS.violet,
    },
    actionText: { color: COLORS.contrast, fontSize: 11.5, fontWeight: "800" },
    close: { minHeight: 30, minWidth: 30, alignItems: "center", justifyContent: "center" },
    pressed: { opacity: 0.85 },
  });
