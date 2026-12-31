import { useLocalSearchParams } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { useEffect, useState } from "react";
import { Linking, Text, View } from "react-native";
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withSequence, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { publicProfileUrl, publicUrl } from "@/lib/publicUrls";
import { useReducedMotion } from "@/lib/reducedMotion";
import { useTheme } from "@/lib/ThemeProvider";

/**
 * Shared-link landing matching the web /u page geometry (NGL hierarchy,
 * Whisper brand): full-bleed plain brand gradient, NO outer container —
 * white-header profile card with tinted message area and real 🎲, lock row,
 * black pill, large empty gradient, bottom-pinned conversion block with a
 * strong shake. Compose happens on the website; this auto-opens the browser
 * and remains if the open fails or the person comes back.
 */
export default function SharedWhisperLinkRoute() {
  const { username } = useLocalSearchParams<{ username?: string }>();
  const { palette } = useTheme();
  const mono = palette.id === "mono";
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const [failed, setFailed] = useState(false);
  const clean = typeof username === "string" ? username.trim().replace(/^@/, "").toLowerCase() : "";
  const valid = /^[a-z0-9_.]{3,24}$/.test(clean);
  const url = valid ? publicProfileUrl(clean) : null;
  const signupUrl = publicUrl(valid ? `/signup?next=${encodeURIComponent(`/u/${clean}`)}` : "/signup");

  useEffect(() => { if (url) void Linking.openURL(url).catch(() => setFailed(true)); }, [url]);

  // Strong periodic shake on the conversion CTA; still under reduced motion.
  const shake = useSharedValue(0);
  useEffect(() => {
    if (reduced) { shake.value = 0; return; }
    const wiggle = (toValue: number) =>
      withTiming(toValue, { duration: 80, easing: Easing.inOut(Easing.ease) });
    shake.value = withRepeat(
      withSequence(
        withDelay(1300, wiggle(-3.2)), wiggle(3.2), wiggle(-2.6), wiggle(2.6),
        wiggle(-1.8), wiggle(1.8), wiggle(0),
      ),
      -1,
    );
    return () => cancelAnimation(shake);
  }, [reduced, shake]);
  const shakeStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${shake.value}deg` }, { translateX: shake.value * 2.2 }],
  }));

  const open = (target: string | null) => {
    if (!target) return;
    setFailed(false);
    void Linking.openURL(target).catch(() => setFailed(true));
  };

  const pill = mono ? "#ffffff" : "#000000";
  const pillInk = mono ? "#000000" : "#ffffff";
  const tintInk = mono ? "#ffffff" : "#141414";
  const tintMuted = mono ? "rgba(255,255,255,.65)" : "rgba(20,20,20,.55)";

  return (
    <LinearGradient
      colors={mono ? ["#4b4b4b", "#262626", "#0a0a0a"] : ["#0e7490", "#2563eb", "#7c3aed", "#9333ea"]}
      locations={mono ? [0, 0.45, 1] : [0, 0.42, 0.78, 1]}
      start={{ x: 0, y: 0 }}
      end={{ x: 0.7, y: 1 }}
      style={{ flex: 1 }}
    >
      <View
        style={{
          flex: 1,
          width: "86%",
          maxWidth: 560,
          alignSelf: "center",
          paddingTop: insets.top + 110,
          paddingBottom: insets.bottom + 20,
        }}
      >
        {/* Profile card: white header strip + tinted message area, one card. */}
        <View style={{ borderRadius: 28, overflow: "hidden", shadowColor: "#000", shadowOpacity: 0.28, shadowRadius: 24, shadowOffset: { width: 0, height: 14 } }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: "#ffffff", paddingVertical: 14, paddingHorizontal: 18 }}>
            <LinearGradient
              colors={palette.gradientPrimary}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={{ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" }}
            >
              <Text style={{ color: palette.colors.contrast, fontSize: 17, fontWeight: "800" }} aria-hidden>
                {(clean[0] || "W").toUpperCase()}
              </Text>
            </LinearGradient>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={{ color: "#111111", fontSize: 15, fontWeight: "800" }}>
                {valid ? `@${clean}` : "Whisper"}
              </Text>
              <Text style={{ color: "#111111", fontSize: 14, fontWeight: "700" }}>
                send me anonymous messages!
              </Text>
            </View>
          </View>
          <View style={{ backgroundColor: mono ? "rgba(255,255,255,.22)" : "rgba(255,255,255,.42)", minHeight: 168, padding: 20 }}>
            <Text style={{ color: tintMuted, fontSize: 16 }}>
              {valid ? "Be honest… what do you really think of me?" : "This link is unavailable."}
            </Text>
            <View
              style={{
                position: "absolute", right: 14, bottom: 12, width: 40, height: 40,
                borderRadius: 20, backgroundColor: "rgba(255,255,255,.35)",
                alignItems: "center", justifyContent: "center",
              }}
              aria-hidden
            >
              <Text style={{ fontSize: 21 }}>🎲</Text>
            </View>
          </View>
        </View>

        <Text
          style={{ color: "#ffffff", fontSize: 13, fontWeight: "600", textAlign: "center", marginTop: 12 }}
          accessibilityLabel="Anonymous — your name and account aren’t shared with the recipient."
        >
          🔒 anonymous q&amp;a
        </Text>

        {url ? (
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={`Open the anonymous message link for @${clean} in your browser`}
            onPress={() => open(url)}
            style={{
              marginTop: 14, minHeight: 56, borderRadius: 999, backgroundColor: pill,
              alignItems: "center", justifyContent: "center",
              shadowColor: "#000", shadowOpacity: 0.3, shadowRadius: 16, shadowOffset: { width: 0, height: 8 },
            }}
          >
            <Text style={{ color: pillInk, fontSize: 16, fontWeight: "800" }}>Send!</Text>
          </Pressable>
        ) : null}

        {failed ? (
          <Text accessibilityRole="alert" style={{ color: "#ffffff", fontSize: 13.5, textAlign: "center", marginTop: 14 }}>
            Couldn’t open your browser. Try again using the button above.
          </Text>
        ) : null}

        {/* Bottom-pinned conversion block after large empty gradient. */}
        <View style={{ marginTop: "auto", paddingTop: 48 }}>
          <Text style={{ color: "#ffffff", fontSize: 14, fontWeight: "700", textAlign: "center", marginBottom: 12 }}>
            👇 People are sending anonymous messages on Whisper 👇
          </Text>
          <Animated.View style={shakeStyle}>
            <Pressable
              accessibilityRole="link"
              accessibilityLabel="Get your own anonymous messages"
              onPress={() => open(signupUrl)}
              style={{
                minHeight: 56, borderRadius: 999, backgroundColor: pill,
                alignItems: "center", justifyContent: "center",
                shadowColor: "#000", shadowOpacity: 0.3, shadowRadius: 16, shadowOffset: { width: 0, height: 8 },
              }}
            >
              <Text style={{ color: pillInk, fontSize: 16, fontWeight: "800" }}>
                Get your own messages!
              </Text>
            </Pressable>
          </Animated.View>
          <View style={{ flexDirection: "row", justifyContent: "center", gap: 18, marginTop: 12 }}>
            <Pressable accessibilityRole="link" accessibilityLabel="Terms" onPress={() => open(publicUrl("/terms"))}>
              <Text style={{ color: "rgba(255,255,255,.85)", fontSize: 12, paddingVertical: 4 }}>Terms</Text>
            </Pressable>
            <Pressable accessibilityRole="link" accessibilityLabel="Privacy" onPress={() => open(publicUrl("/privacy"))}>
              <Text style={{ color: "rgba(255,255,255,.85)", fontSize: 12, paddingVertical: 4 }}>Privacy</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </LinearGradient>
  );
}
