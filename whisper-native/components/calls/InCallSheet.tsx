import Ionicons from "@expo/vector-icons/Ionicons";
import { LinearGradient } from "expo-linear-gradient";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Image, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, {
  Easing,
  FadeIn,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { CALL_COLORS } from "@/lib/calls/callColors";
import { formatCallDuration } from "@/lib/calls/callFormat";
import type { CallStatus } from "@/lib/calls/callSession";
import { vibrate } from "@/lib/haptics";
import { useStyles } from "@/lib/theme";

/**
 * The single native call surface.
 *
 * This intentionally mirrors the web app's `components/calls/InCallSheet.tsx`
 * for every non-idle state — incoming, outgoing, connecting and connected.
 * Incoming and outgoing no longer take different visual paths: the shell,
 * avatar, status copy, waveform slot and bottom controls stay in the same
 * positions; only the action band changes from Decline/Accept to the in-call
 * controls. That is what makes answering feel like a state transition rather
 * than a route change.
 */

type LiveCallStatus = Exclude<CallStatus, "idle">;

type InCallSheetProps = {
  name: string;
  avatarUrl: string | null;
  status: LiveCallStatus;
  startedAt: number | null;
  muted: boolean;
  speakerSupported: boolean;
  speakerOn: boolean;
  onToggleMute: () => void;
  onToggleSpeaker: () => void;
  onSendMessage: () => void;
  onHangUp: () => void;
  onAccept?: () => void;
  onDecline?: () => void;
  onMinimize?: () => void;
  isLoading?: boolean;
};

const STATUS_LABEL: Record<LiveCallStatus, string> = {
  incoming: "Incoming call",
  outgoing: "Ringing…",
  connecting: "Connecting…",
  reconnecting: "Reconnecting…",
  in_call: "Connected",
};

const SUB_LABEL: Record<LiveCallStatus, string> = {
  incoming: "An anonymous friend is calling…",
  outgoing: "Calling an anonymous friend…",
  connecting: "Establishing secure connection…",
  reconnecting: "Connection lost — retrying…",
  in_call: "You're connected • Stay anonymous",
};

const WAVE_LEVELS = [
  0.25, 0.34, 0.46, 0.30, 0.58, 0.42, 0.72, 0.38, 0.62, 0.82, 0.48, 0.7, 0.9, 0.52,
  0.74, 0.44, 0.86, 0.58, 0.7, 0.35, 0.62, 0.46, 0.76, 0.32, 0.52, 0.38, 0.28, 0.22,
];

function PulseRing({ delay }: { delay: number }) {
  const styles = useStyles(makeStyles);
  const progress = useSharedValue(0);

  useEffect(() => {
    progress.value = withDelay(
      delay,
      withRepeat(
        withSequence(
          withTiming(1, { duration: 2_000, easing: Easing.out(Easing.quad) }),
          withTiming(0, { duration: 0 })
        ),
        -1,
        false
      )
    );
  }, [progress]);

  const style = useAnimatedStyle(() => ({
    opacity: 0.72 * (1 - progress.value),
    transform: [{ scale: 0.9 + progress.value * 0.9 }],
  }));

  return <Animated.View pointerEvents="none" style={[styles.pulseRing, { borderColor: CALL_COLORS.ring }, style]} />;
}

function CallWaveform({ active }: { active: boolean }) {
  const styles = useStyles(makeStyles);
  const phase = useSharedValue(0);

  useEffect(() => {
    phase.value = active
      ? withRepeat(
          withSequence(
            withTiming(1, { duration: 900, easing: Easing.inOut(Easing.sin) }),
            withTiming(0, { duration: 900, easing: Easing.inOut(Easing.sin) })
          ),
          -1,
          false
        )
      : withTiming(0, { duration: 180 });
  }, [active, phase]);

  return (
    <View style={styles.waveform} accessibilityElementsHidden>
      {WAVE_LEVELS.map((level, index) => (
        <CallWaveBar key={index} level={level} index={index} phase={phase} active={active} />
      ))}
    </View>
  );
}

function CallWaveBar({
  level,
  index,
  phase,
  active,
}: {
  level: number;
  index: number;
  phase: SharedValue<number>;
  active: boolean;
}) {
  const styles = useStyles(makeStyles);
  const style = useAnimatedStyle(() => ({
    opacity: active ? 0.52 + phase.value * 0.42 : 0.32,
    transform: [{ scaleY: active ? 0.72 + phase.value * (0.22 + (index % 3) * 0.08) : 0.72 }],
  }));

  return <Animated.View style={[styles.waveBar, { height: 7 + level * 42 }, style]} />;
}

function RoundControl({
  label,
  active = false,
  disabled = false,
  onPress,
  children,
}: {
  label: string;
  active?: boolean;
  disabled?: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.roundControlWrap}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled, selected: active }}
        disabled={disabled}
        onPress={() => {
          vibrate("tap");
          onPress();
        }}
        style={({ pressed }) => [
          styles.roundControl,
          active && styles.roundControlActive,
          disabled && styles.roundControlDisabled,
          pressed && !disabled && { transform: [{ scale: 0.9 }] },
        ]}
      >
        {children}
      </Pressable>
      <Text style={styles.roundControlLabel}>{label}</Text>
    </View>
  );
}

export default function InCallSheet({
  name,
  avatarUrl,
  status,
  startedAt,
  muted,
  speakerSupported,
  speakerOn,
  onToggleMute,
  onToggleSpeaker,
  onSendMessage,
  onHangUp,
  onAccept,
  onDecline,
  onMinimize,
  isLoading = false,
}: InCallSheetProps) {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const [now, setNow] = useState(() => Date.now());
  const incoming = status === "incoming";

  useEffect(() => {
    if (startedAt === null) return;
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [startedAt]);

  const label = useMemo(() => {
    if (status === "in_call" && startedAt !== null) return formatCallDuration(now - startedAt);
    return STATUS_LABEL[status];
  }, [now, startedAt, status]);

  return (
    <Animated.View
      entering={FadeIn.duration(220)}
      style={[
        styles.root,
        {
          paddingTop: Math.max(insets.top, 16),
          paddingBottom: Math.max(insets.bottom, 32),
          paddingLeft: Math.max(insets.left, 24),
          paddingRight: Math.max(insets.right, 24),
        },
      ]}
      accessibilityViewIsModal={incoming}
    >
      <LinearGradient
        pointerEvents="none"
        colors={["#05110C", "#030807", "#000000"]}
        locations={[0, 0.55, 1]}
        style={StyleSheet.absoluteFill}
      />
      <LinearGradient
        pointerEvents="none"
        colors={["rgba(37,211,102,0.22)", "rgba(37,211,102,0)"]}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
        style={styles.greenGlow}
      />
      <LinearGradient
        pointerEvents="none"
        colors={["rgba(34,211,238,0)", "rgba(34,211,238,0.08)"]}
        start={{ x: 0.1, y: 0 }}
        end={{ x: 0.9, y: 1 }}
        style={styles.cyanGlow}
      />

      <View style={styles.headerRow}>
        {!incoming && onMinimize ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Minimize call"
            onPress={() => {
              vibrate("tap");
              onMinimize();
            }}
            style={({ pressed }) => [styles.headerButton, pressed && { transform: [{ scale: 0.94 }] }]}
          >
            <Ionicons name="chevron-down" size={22} color="rgba(255,255,255,0.82)" />
          </Pressable>
        ) : (
          <View style={styles.headerButtonPlaceholder} />
        )}

        <View style={styles.headerCopy}>
          <View style={styles.voiceLabel}>
            <Ionicons name="call" size={11} color="#86EFAC" />
            <Text style={styles.voiceLabelText}>Voice Call</Text>
          </View>
          <View style={styles.anonymousLabel}>
            <Ionicons name="lock-closed" size={9} color="#34D399" />
            <Text style={styles.anonymousLabelText}>Anonymous</Text>
          </View>
        </View>

        <View style={styles.headerButtonPlaceholder} />
      </View>

      <View style={styles.center}>
        <View style={styles.avatarArea}>
          {status !== "in_call" ? (
            <>
              <PulseRing delay={0} />
              <PulseRing delay={1_000} />
            </>
          ) : null}
          <View style={styles.avatarGlow}>
            {isLoading ? (
              <View style={[styles.avatar, styles.avatarSkeleton]} />
            ) : (
              <View style={styles.avatar}>
                {avatarUrl ? (
                  <Image source={{ uri: avatarUrl }} style={styles.avatarImage} />
                ) : (
                  <Ionicons name="person" size={68} color="rgba(255,255,255,0.72)" />
                )}
              </View>
            )}
          </View>
        </View>

        {isLoading ? (
          <>
            <View style={styles.skeletonName} />
            <View style={styles.skeletonMeta} />
          </>
        ) : (
          <>
            <Text style={styles.name} numberOfLines={1}>{name}</Text>
            <Text style={styles.callerLabel}>Anonymous Caller</Text>
            <Text style={[styles.status, status === "in_call" && styles.statusConnected]} accessibilityLiveRegion="polite">
              {label}
            </Text>
            <Text style={styles.subLabel}>{SUB_LABEL[status]}</Text>
          </>
        )}

        <View style={styles.waveformSlot}>
          <CallWaveform active={status === "in_call" && !muted} />
        </View>
      </View>

      <View style={styles.actions}>
        {incoming ? (
          <View style={styles.incomingActions}>
            <View style={styles.actionColumn}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Decline call"
                disabled={!onDecline}
                onPress={() => {
                  vibrate("tap");
                  onDecline?.();
                }}
                style={({ pressed }) => [styles.declineButton, pressed && { transform: [{ scale: 0.92 }] }]}
              >
                <Ionicons name="call" size={28} color="#FFFFFF" style={styles.hangupIcon} />
              </Pressable>
              <Text style={styles.actionLabel}>Decline</Text>
            </View>

            <View style={styles.actionColumn}>
              <AcceptButton onAccept={onAccept} />
              <Text style={styles.actionLabel}>Accept</Text>
            </View>
          </View>
        ) : (
          <>
            <View style={styles.controlGrid}>
              <RoundControl
                label={speakerOn ? "Speaker on" : "Speaker"}
                active={speakerOn}
                disabled={!speakerSupported}
                onPress={onToggleSpeaker}
              >
                <Ionicons name={speakerOn ? "volume-high" : "volume-mute"} size={22} color={speakerOn ? CALL_COLORS.onAccept : "#FFFFFF"} />
              </RoundControl>
              <RoundControl label={muted ? "Unmute" : "Mute"} active={muted} onPress={onToggleMute}>
                <Ionicons name={muted ? "mic-off" : "mic"} size={22} color={muted ? CALL_COLORS.onAccept : "#FFFFFF"} />
              </RoundControl>
              <RoundControl label="Add to call" disabled onPress={() => {}}>
                <Ionicons name="person-add-outline" size={22} color="#FFFFFF" />
              </RoundControl>
              <RoundControl label="Message" onPress={onSendMessage}>
                <Ionicons name="chatbubble-ellipses-outline" size={22} color="#FFFFFF" />
              </RoundControl>
            </View>

            <View style={styles.endWrap}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="End call"
                onPress={() => {
                  vibrate("tap");
                  onHangUp();
                }}
                style={({ pressed }) => [styles.endButton, pressed && { transform: [{ scale: 0.92 }] }]}
              >
                <Ionicons name="call" size={28} color="#FFFFFF" style={styles.hangupIcon} />
              </Pressable>
            </View>
          </>
        )}

        <View style={styles.encryptionNote}>
          <Ionicons name="lock-closed" size={11} color="#34D399" />
          <Text style={styles.encryptionText}>This call is end-to-end encrypted • No one can listen in</Text>
        </View>
      </View>
    </Animated.View>
  );
}

function AcceptButton({ onAccept }: { onAccept?: () => void }) {
  const styles = useStyles(makeStyles);
  const breath = useSharedValue(1);
  const tilt = useSharedValue(0);

  useEffect(() => {
    breath.value = withRepeat(
      withSequence(
        withTiming(1.06, { duration: 700, easing: Easing.inOut(Easing.sin) }),
        withTiming(1, { duration: 700, easing: Easing.inOut(Easing.sin) })
      ),
      -1,
      false
    );
    tilt.value = withRepeat(
      withSequence(
        withTiming(-14, { duration: 350, easing: Easing.inOut(Easing.sin) }),
        withTiming(14, { duration: 700, easing: Easing.inOut(Easing.sin) }),
        withTiming(0, { duration: 350, easing: Easing.inOut(Easing.sin) })
      ),
      -1,
      false
    );
  }, [breath, tilt]);

  const breathStyle = useAnimatedStyle(() => ({ transform: [{ scale: breath.value }] }));
  const tiltStyle = useAnimatedStyle(() => ({ transform: [{ rotate: `${tilt.value}deg` }] }));

  return (
    <Animated.View style={breathStyle}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Accept call"
        disabled={!onAccept}
        onPress={() => {
          vibrate("tap");
          onAccept?.();
        }}
        style={({ pressed }) => [styles.acceptButton, pressed && { transform: [{ scale: 0.92 }] }]}
      >
        <Animated.View style={tiltStyle}>
          <Ionicons name="call" size={28} color="#FFFFFF" />
        </Animated.View>
      </Pressable>
    </Animated.View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    root: {
      ...StyleSheet.absoluteFillObject,
      zIndex: 200,
      backgroundColor: CALL_COLORS.island,
      overflow: "hidden",
    },
    greenGlow: {
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
      height: "62%",
    },
    cyanGlow: {
      position: "absolute",
      bottom: 0,
      left: 0,
      right: 0,
      height: "48%",
    },
    headerRow: {
      width: "100%",
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    headerButton: {
      width: 44,
      height: 44,
      borderRadius: 22,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(255,255,255,0.08)",
    },
    headerButtonPlaceholder: { width: 44, height: 44 },
    headerCopy: { alignItems: "center", gap: 3 },
    voiceLabel: { flexDirection: "row", alignItems: "center", gap: 5 },
    voiceLabelText: { color: "rgba(167,243,208,0.9)", fontSize: 10, fontWeight: "800", letterSpacing: 2.8, textTransform: "uppercase" },
    anonymousLabel: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, backgroundColor: "rgba(255,255,255,0.05)" },
    anonymousLabelText: { color: "rgba(255,255,255,0.6)", fontSize: 10, fontWeight: "700", letterSpacing: 2.2, textTransform: "uppercase" },
    center: { flex: 1, width: "100%", alignItems: "center", justifyContent: "center" },
    avatarArea: { width: 230, height: 230, alignItems: "center", justifyContent: "center" },
    pulseRing: { position: "absolute", width: 230, height: 230, borderRadius: 115, borderWidth: 2 },
    avatarGlow: { padding: 6, borderRadius: 88, backgroundColor: "rgba(37,211,102,0.18)" },
    avatar: { width: 160, height: 160, borderRadius: 80, overflow: "hidden", alignItems: "center", justifyContent: "center", borderWidth: 3, borderColor: CALL_COLORS.avatarRing, backgroundColor: "#0A1A14" },
    avatarSkeleton: { borderColor: CALL_COLORS.avatarRingFaint, backgroundColor: "rgba(255,255,255,0.1)" },
    avatarImage: { width: "100%", height: "100%" },
    name: { marginTop: 28, maxWidth: 320, color: "#FFFFFF", fontSize: 30, fontWeight: "900", letterSpacing: -0.4 },
    callerLabel: { marginTop: 5, color: "rgba(255,255,255,0.6)", fontSize: 11, fontWeight: "800", letterSpacing: 2.4, textTransform: "uppercase" },
    status: { marginTop: 16, color: "rgba(255,255,255,0.86)", fontSize: 18, fontWeight: "800", fontVariant: ["tabular-nums"] },
    statusConnected: { color: "#86EFAC" },
    subLabel: { marginTop: 4, color: "rgba(255,255,255,0.6)", fontSize: 12, fontWeight: "600" },
    waveformSlot: { width: "100%", maxWidth: 360, height: 56, marginTop: 26, alignItems: "center", justifyContent: "center" },
    waveform: { height: 56, width: "100%", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 3 },
    waveBar: { width: 3, minHeight: 3, borderRadius: 3, backgroundColor: CALL_COLORS.accept },
    skeletonName: { width: 192, height: 32, borderRadius: 16, marginTop: 28, backgroundColor: "rgba(255,255,255,0.1)" },
    skeletonMeta: { width: 140, height: 16, borderRadius: 8, marginTop: 12, backgroundColor: "rgba(255,255,255,0.08)" },
    actions: { width: "100%", alignItems: "center" },
    incomingActions: { width: "100%", maxWidth: 320, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 10, paddingTop: 32 },
    actionColumn: { alignItems: "center", gap: 8 },
    declineButton: { width: 64, height: 64, borderRadius: 32, alignItems: "center", justifyContent: "center", backgroundColor: CALL_COLORS.decline, shadowColor: "#450A0A", shadowOpacity: 0.55, shadowRadius: 16, shadowOffset: { width: 0, height: 8 }, elevation: 8 },
    acceptButton: { width: 64, height: 64, borderRadius: 32, alignItems: "center", justifyContent: "center", backgroundColor: CALL_COLORS.accept, shadowColor: "#052E16", shadowOpacity: 0.55, shadowRadius: 16, shadowOffset: { width: 0, height: 8 }, elevation: 8 },
    actionLabel: { color: "rgba(255,255,255,0.8)", fontSize: 11, fontWeight: "800" },
    controlGrid: { width: "100%", maxWidth: 360, flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", gap: 10 },
    roundControlWrap: { alignItems: "center", gap: 6, flex: 1 },
    roundControl: { width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.08)", borderWidth: 1, borderColor: "rgba(255,255,255,0.1)" },
    roundControlActive: { backgroundColor: "rgba(37,211,102,0.95)", borderColor: "rgba(255,255,255,0.18)" },
    roundControlDisabled: { opacity: 0.4 },
    roundControlLabel: { color: "rgba(255,255,255,0.65)", fontSize: 10, fontWeight: "800", textAlign: "center" },
    endWrap: { marginTop: 28, alignItems: "center" },
    endButton: { width: 64, height: 64, borderRadius: 32, alignItems: "center", justifyContent: "center", backgroundColor: CALL_COLORS.decline, shadowColor: "#450A0A", shadowOpacity: 0.55, shadowRadius: 16, shadowOffset: { width: 0, height: 8 }, elevation: 8 },
    hangupIcon: { transform: [{ rotate: "135deg" }] },
    encryptionNote: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, marginTop: 16, paddingHorizontal: 8 },
    encryptionText: { color: "rgba(255,255,255,0.6)", fontSize: 11, fontWeight: "600", textAlign: "center" },
  });
