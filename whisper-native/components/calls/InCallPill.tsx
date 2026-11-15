import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect, useState } from "react";
import { AppState, Pressable, StyleSheet, Text, View } from "react-native";
import { LoadingImage } from "@/components/LoadingImage";
import Animated, { Easing, useReducedMotion, withTiming } from "react-native-reanimated";

import { CALL_COLORS } from "@/lib/calls/callColors";
import { callStatusCopy } from "@/lib/calls/callStatusCopy";
import type { CallStatus } from "@/lib/calls/callSession";
import { vibrate } from "@/lib/haptics";
import { useStyles } from "@/lib/theme";

/**
 * The minimized call: a pill parked at the top of the screen — the native
 * port of the web app's `components/calls/InCallPill.tsx`.
 *
 * Answering stays in the full call shell until the user chooses to minimize.
 * Once minimized, this keeps the three things a live call needs on screen —
 * who, how long, and the two controls you reach for — while handing the rest
 * of the viewport back. Tapping the pill expands to the full in-call sheet.
 *
 * MOUNTED BY THE PROVIDER, NOT THE CHAT SCREEN — that is the whole reason the
 * call engine is a singleton: the pill survives navigating anywhere, still
 * counting, still on.
 */

type InCallPillProps = {
  name: string;
  avatarUrl: string | null;
  status: Exclude<CallStatus, "idle" | "incoming">;
  startedAt: number | null;
  remoteRinging: boolean;
  muted: boolean;
  onExpand: () => void;
  onToggleMute: () => void;
  onHangUp: () => void;
};

export default function InCallPill({
  name,
  avatarUrl,
  status,
  startedAt,
  remoteRinging,
  muted,
  onExpand,
  onToggleMute,
  onHangUp,
}: InCallPillProps) {
  const styles = useStyles(makeStyles);
  const reduced = useReducedMotion();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (startedAt === null) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const update = () => {
      if (timer) clearInterval(timer);
      timer = undefined;
      if (AppState.currentState === "active") {
        setNow(Date.now());
        timer = setInterval(() => setNow(Date.now()), 1_000);
      }
    };
    update();
    const subscription = AppState.addEventListener("change", update);
    return () => { if (timer) clearInterval(timer); subscription.remove(); };
  }, [startedAt]);

  const label = callStatusCopy(status, startedAt, now, remoteRinging);

  return (
    <Animated.View entering={reduced ? undefined : enterCallPill} exiting={reduced ? undefined : exitCallPill} style={styles.layer}>
      <View style={styles.pill}>
        <Pressable
          accessibilityLabel={`Voice call with ${name}`}
          accessibilityRole="button"
          onPress={() => {
            vibrate("tap");
            onExpand();
          }}
          style={styles.pillMain}
        >
          <View style={[styles.avatarWrap, avatarUrl ? null : styles.avatarFallback]}>
            {avatarUrl ? <LoadingImage uri={avatarUrl} style={styles.avatar} contentFit="cover" /> : <Ionicons name="person" size={20} color="rgba(255,255,255,0.8)" />}
          </View>
          <View style={styles.text}>
            <Text style={styles.name} numberOfLines={1}>
              {name}
            </Text>
            <Text style={styles.status}>{label}</Text>
          </View>
          <Ionicons name="chevron-up" size={16} color="rgba(255,255,255,0.76)" />
        </Pressable>

        <View style={styles.divider} />

        <Pressable
          accessibilityLabel={muted ? "Unmute" : "Mute"}
          accessibilityRole="button"
          onPress={() => {
            vibrate("tap");
            onToggleMute();
          }}
          style={({ pressed }) => [styles.pillAction, muted && styles.pillActionOn, pressed && { transform: [{ scale: 0.9 }] }]}
        >
          <Ionicons name={muted ? "mic-off" : "mic"} size={16} color={muted ? CALL_COLORS.onAccept : "#FFFFFF"} />
        </Pressable>

        <Pressable
          accessibilityLabel="End call"
          accessibilityRole="button"
          onPress={() => {
            vibrate("tap");
            onHangUp();
          }}
          style={({ pressed }) => [styles.pillAction, styles.pillActionEnd, pressed && { transform: [{ scale: 0.9 }] }]}
        >
          <Ionicons name="call" size={16} color="#FFFFFF" style={{ transform: [{ rotate: "135deg" }] }} />
        </Pressable>
      </View>
    </Animated.View>
  );
}

// Short travel and a gently decelerating curve; no screen-height roll or overshoot.
const enterCallPill = () => {
  "worklet";
  const config = { duration: 440, easing: Easing.bezier(.22, .61, .36, 1) };
  return { initialValues: { opacity: 0, transform: [{ translateY: -12 }, { scale: .97 }] },
    animations: { opacity: withTiming(1, config), transform: [{ translateY: withTiming(0, config) }, { scale: withTiming(1, config) }] } };
};
const exitCallPill = () => {
  "worklet";
  const config = { duration: 240, easing: Easing.inOut(Easing.cubic) };
  return { initialValues: { opacity: 1, transform: [{ translateY: 0 }, { scale: 1 }] },
    animations: { opacity: withTiming(0, config), transform: [{ translateY: withTiming(-8, config) }, { scale: withTiming(.985, config) }] } };
};

const makeStyles = () => StyleSheet.create({
  layer: {
    position: "absolute",
    top: 54,
    left: 14,
    right: 14,
    zIndex: 60,
  },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    padding: 6,
    borderRadius: 999,
    backgroundColor: CALL_COLORS.islandRaised,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
  },
  pillMain: { flex: 1, flexDirection: "row", alignItems: "center", gap: 9, paddingHorizontal: 4 },
  avatarWrap: {
    width: 34,
    height: 34,
    borderRadius: 17,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.08)",
  },
  avatarFallback: {},
  avatar: { width: "100%", height: "100%" },
  text: { flex: 1, gap: 1 },
  name: { color: "#FFFFFF", fontSize: 13, fontWeight: "800" },
  status: { color: "rgba(255,255,255,0.78)", fontSize: 11.5, fontWeight: "700" },
  divider: { width: StyleSheet.hairlineWidth, height: 22, backgroundColor: "rgba(255,255,255,0.16)" },
  pillAction: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.12)",
  },
  pillActionOn: { backgroundColor: CALL_COLORS.accept },
  pillActionEnd: { backgroundColor: CALL_COLORS.decline },
});

