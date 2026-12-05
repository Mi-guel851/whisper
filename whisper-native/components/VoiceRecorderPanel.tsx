import { cancelAnimation } from "react-native-reanimated";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { BlurView } from "@/lib/safeBlur";
import { BLUR_METHOD } from "@/lib/blur";
import { LinearGradient } from "expo-linear-gradient";
import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";

import { VoiceNotePlayer } from "./VoiceNotePlayer";
import { ViewOnceMark } from "@/components/ViewOnceMark";
import { LiveWaveform } from "./LiveWaveform";
import { Waveform } from "./Waveform";
import { formatElapsed } from "@/lib/format";
import { vibrate } from "@/lib/haptics";
import { COLORS, GLASS, GRADIENT_COLORS, RADIUS, useStyles } from "@/lib/theme";
import type { VoiceRecording } from "@/lib/types";
import type { Recorder } from "@/lib/useVoiceRecorder";

/**
 * The recording panel.
 *
 * One component, three states — recording, reviewing, and idle — because the
 * web app's composer does exactly that and because a voice note is a sequence
 * of decisions the user makes in one place: record it, listen to it, send it or
 * throw it away.
 *
 * The live waveform is drawn from the recorder's own metering, so what the user
 * sees while speaking is the shape that will be stored with the message.
 */
export function VoiceRecorderPanel({
  recorder,
  pending,
  onSend,
  onDiscard,
  sending = false,
  normalEnabled = false,
  onModeChange,
}: {
  recorder: Recorder;
  /** A finished recording awaiting a decision. */
  pending: VoiceRecording | null;
  onSend: () => void;
  onDiscard: () => void;
  sending?: boolean;
  normalEnabled?: boolean;
  onModeChange?: (viewOnce: boolean) => void;
}) {
  const styles = useStyles(makeStyles);
  if (pending) {
    return (
      <BlurView intensity={GLASS.blurIntensity} tint={GLASS.tint} blurMethod={BLUR_METHOD} style={styles.panel}>
        <View style={styles.reviewRow}>
          <VoiceNotePlayer
            uri={pending.uri}
            durationMs={pending.durationMs}
            peaks={pending.waveform}
            tone="incoming"
          />

          <View style={styles.reviewActions}>
            <Pressable
              onPress={() => {
                vibrate("warning");
                onDiscard();
              }}
              style={[styles.circle, styles.discard]}
              accessibilityLabel="Discard voice note"
            >
              <Ionicons name="trash-outline" size={18} color={COLORS.danger} />
            </Pressable>

            <Pressable
              onPress={() => {
                vibrate("success");
                onSend();
              }}
              disabled={sending}
              accessibilityLabel="Send voice note"
            >
              <LinearGradient
                colors={GRADIENT_COLORS}
                start={{ x: 0, y: 0.5 }}
                end={{ x: 1, y: 0.5 }}
                style={styles.circle}
              >
                {sending ? (
                  <Ionicons name="hourglass-outline" size={18} color={COLORS.contrast} />
                ) : (
                  <Ionicons name="arrow-up" size={20} color={COLORS.contrast} />
                )}
              </LinearGradient>
            </Pressable>
          </View>
        </View>

        {normalEnabled ? <View style={styles.hintRow}>
          {[true, false].map((once) => <Pressable key={String(once)} disabled={sending} accessibilityRole="radio" accessibilityState={{ checked: (pending.viewOnce !== false) === once }} onPress={() => onModeChange?.(once)} style={{ padding: 8, borderRadius: 12, backgroundColor: (pending.viewOnce !== false) === once ? COLORS.border : COLORS.card }}>
            <Text style={{ color: COLORS.text, fontWeight: "600", fontSize: 12 }}>{once ? "View once" : "Normal · replayable"}</Text>
          </Pressable>)}
        </View> : null}
        <View style={styles.hintRow}>
          <ViewOnceMark size={13} color={COLORS.muted} />
          <Text style={styles.hint}>{pending.viewOnce !== false ? "View once — playable a single time by the recipient." : "Normal voice note — both of you can play it again."}</Text>
        </View>
      </BlurView>
    );
  }

  return (
    <BlurView intensity={GLASS.blurIntensity} tint={GLASS.tint} blurMethod={BLUR_METHOD} style={styles.panel}>
      <View style={styles.liveRow}>
        <RecordingPulse active={recorder.status === "recording"} />

        <View style={styles.liveBody}>
          <Text style={styles.timer}>{recorder.status === "starting" ? "Starting microphone…" : formatElapsed(recorder.elapsedMs)}</Text>
          <LiveWaveform metering={recorder.metering} active={recorder.status === "recording"} bars={26} height={22} />
        </View>

        <View style={styles.liveActions}>
          <Pressable
            onPress={() => void recorder.cancel()}
            style={[styles.circle, styles.discard]}
            accessibilityLabel="Cancel recording"
          >
            <Ionicons name="close" size={18} color={COLORS.danger} />
          </Pressable>

          {recorder.status === "paused" ? (
            <Pressable
              onPress={() => void recorder.resume()}
              style={[styles.circle, styles.secondary]}
              accessibilityLabel="Resume recording"
            >
              <Ionicons name="play" size={17} color={COLORS.text} />
            </Pressable>
          ) : (
            <Pressable
              onPress={() => void recorder.pause()}
              disabled={recorder.status === "starting" || recorder.status === "finishing"}
              style={[styles.circle, styles.secondary]}
              accessibilityLabel="Pause recording"
            >
              <Ionicons name="pause" size={17} color={COLORS.text} />
            </Pressable>
          )}

          <Pressable
            onPress={() => {
              vibrate("success");
              void recorder.stop();
            }}
            disabled={recorder.status === "starting" || recorder.status === "finishing"}
            accessibilityLabel="Stop recording"
          >
            <LinearGradient
              colors={GRADIENT_COLORS}
              start={{ x: 0, y: 0.5 }}
              end={{ x: 1, y: 0.5 }}
              style={styles.circle}
            >
              <Ionicons name="checkmark" size={20} color={COLORS.contrast} />
            </LinearGradient>
          </Pressable>
        </View>
      </View>

      <Text style={styles.hint}>
        {recorder.status === "starting" ? "Allow microphone access if prompted." : recorder.status === "paused" ? "Paused — tap play to keep recording." : "Recording your voice note…"}
      </Text>
    </BlurView>
  );
}

/** The blinking red dot, so the panel is unambiguous about being live. */
function RecordingPulse({ active }: { active: boolean }) {
  const styles = useStyles(makeStyles);
  const opacity = useSharedValue(1);

  React.useEffect(() => {
    opacity.value = active
      ? withRepeat(withTiming(0.25, { duration: 700, easing: Easing.inOut(Easing.ease) }), -1, true)
      : withTiming(1, { duration: 150 });
  
return () => { cancelAnimation(opacity); };
}, [active, opacity]);

  const style = useAnimatedStyle(() => ({ opacity: opacity.value }));

  return (
    <Animated.View style={[styles.pulse, { backgroundColor: active ? COLORS.danger : COLORS.subtle }, style]} />
  );
}

const makeStyles = () => StyleSheet.create({
  panel: {
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: GLASS.border,
    backgroundColor: GLASS.card.bg,
    padding: 12,
    gap: 8,
    overflow: "hidden",
  },
  liveRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  liveBody: { flex: 1, gap: 6 },
  liveActions: { flexDirection: "row", alignItems: "center", gap: 8 },
  reviewRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  reviewActions: { flexDirection: "row", alignItems: "center", gap: 8 },
  circle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  discard: { backgroundColor: "rgba(239,68,68,0.14)" },
  secondary: { backgroundColor: GLASS.buttonSecondary.bg },
  pulse: { width: 10, height: 10, borderRadius: 5 },
  timer: { color: COLORS.text, fontSize: 14, fontWeight: "800", fontVariant: ["tabular-nums"] },
  hintRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  hint: { color: COLORS.subtle, fontSize: 11.5 },
});
