import { useLocalSearchParams } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { useEffect, useState } from "react";
import { Linking, Text, View } from "react-native";
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withSequence, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { publicProfileUrl, publicUrl } from "@/lib/publicUrls";
import { useReducedMotion } from "@/lib/reducedMotion";
import { useTheme } from "@/lib/ThemeProvider";

/**
 * Shared links compose exclusively on the website, never inside a native
 * profile. This landing is the premium face of that bounce: themed in both
 * dark palettes (coloured + mono B&W via the palette tokens), generic
 * avatar-less identity, and the same get-your-own door as the web page.
 * It auto-opens the browser as before; the landing is what remains if the
 * open fails or the person comes back.
 */
export default function SharedWhisperLinkRoute() {
  const { username } = useLocalSearchParams<{ username?: string }>();
  const { palette } = useTheme();
  const colors = palette.colors;
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const [failed, setFailed] = useState(false);
  const clean = typeof username === "string" ? username.trim().replace(/^@/, "").toLowerCase() : "";
  const valid = /^[a-z0-9_.]{3,24}$/.test(clean);
  const url = valid ? publicProfileUrl(clean) : null;
  const signupUrl = publicUrl(valid ? `/signup?next=${encodeURIComponent(`/u/${clean}`)}` : "/signup");

  useEffect(() => { if (url) void Linking.openURL(url).catch(() => setFailed(true)); }, [url]);

  // Periodic NGL-style shake on the conversion CTA; still under reduced motion.
  const shake = useSharedValue(0);
  useEffect(() => {
    if (reduced) { shake.value = 0; return; }
    const wiggle = (toValue: number) =>
      withTiming(toValue, { duration: 70, easing: Easing.inOut(Easing.ease) });
    shake.value = withRepeat(
      withSequence(withDelay(2600, wiggle(-1.6)), wiggle(1.6), wiggle(-1.1), wiggle(1.1), wiggle(0)),
      -1,
    );
    return () => cancelAnimation(shake);
  }, [reduced, shake]);
  const shakeStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${shake.value}deg` }],
  }));

  const open = (target: string | null) => {
    if (!target) return;
    setFailed(false);
    void Linking.openURL(target).catch(() => setFailed(true));
  };

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: "#050508",
        paddingTop: insets.top + 24,
        paddingBottom: insets.bottom + 24,
        paddingHorizontal: 20,
        justifyContent: "center",
      }}
    >
      <View
        style={{
          borderRadius: 28,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.card,
          padding: 24,
        }}
      >
        <Text
          style={{ color: colors.muted, fontSize: 12, fontWeight: "800", letterSpacing: 3, textAlign: "center" }}
          accessibilityRole="header"
        >
          WHISPER
        </Text>

        <LinearGradient
          colors={palette.gradientPrimary}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={{
            alignSelf: "center",
            width: 72,
            height: 72,
            borderRadius: 36,
            marginTop: 22,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Text style={{ color: colors.contrast, fontSize: 30, fontWeight: "800" }} aria-hidden>
            {(clean[0] || "W").toUpperCase()}
          </Text>
        </LinearGradient>

        <Text style={{ color: colors.text, fontSize: 24, fontWeight: "800", textAlign: "center", marginTop: 16 }}>
          {valid ? `@${clean}` : "Anonymous messages"}
        </Text>
        <Text style={{ color: colors.muted, fontSize: 15, textAlign: "center", marginTop: 4 }}>
          send me anonymous messages!
        </Text>

        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, marginTop: 16 }}>
          <Ionicons name="lock-closed-outline" size={14} color={colors.muted} />
          <Text style={{ color: colors.muted, fontSize: 12.5, textAlign: "center" }}>
            Anonymous — your name and account aren’t shared with the recipient.
          </Text>
        </View>

        {url ? (
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={`Open the anonymous message link for @${clean} in your browser`}
            onPress={() => open(url)}
            style={{ marginTop: 24, borderRadius: 999, overflow: "hidden" }}
          >
            <LinearGradient
              colors={palette.gradientPrimary}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={{ paddingVertical: 16, alignItems: "center" }}
            >
              <Text style={{ color: colors.contrast, fontSize: 16, fontWeight: "800" }}>Open link</Text>
            </LinearGradient>
          </Pressable>
        ) : (
          <Text style={{ color: colors.muted, fontSize: 14, textAlign: "center", marginTop: 24 }}>
            This link is unavailable.
          </Text>
        )}

        <Text style={{ color: colors.muted, fontSize: 13, textAlign: "center", marginTop: 22 }}>
          People are sending anonymous messages on Whisper
        </Text>
        <Animated.View style={shakeStyle}>
          <Pressable
            accessibilityRole="link"
            accessibilityLabel="Get your own anonymous messages"
            onPress={() => open(signupUrl)}
            style={{
              marginTop: 10,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: colors.borderStrong,
              backgroundColor: colors.elevated,
              paddingVertical: 15,
              alignItems: "center",
            }}
          >
            <Text style={{ color: colors.text, fontSize: 15.5, fontWeight: "700" }}>
              Get your own anonymous messages
            </Text>
          </Pressable>
        </Animated.View>

        {failed ? (
          <Text accessibilityRole="alert" style={{ color: colors.text, fontSize: 13.5, textAlign: "center", marginTop: 16 }}>
            Couldn’t open your browser. Try again using the button above.
          </Text>
        ) : null}

        <View style={{ flexDirection: "row", justifyContent: "center", gap: 18, marginTop: 20 }}>
          <Pressable accessibilityRole="link" accessibilityLabel="Terms" onPress={() => open(publicUrl("/terms"))}>
            <Text style={{ color: colors.muted, fontSize: 12.5, paddingVertical: 6 }}>Terms</Text>
          </Pressable>
          <Pressable accessibilityRole="link" accessibilityLabel="Privacy" onPress={() => open(publicUrl("/privacy"))}>
            <Text style={{ color: colors.muted, fontSize: 12.5, paddingVertical: 6 }}>Privacy</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}
