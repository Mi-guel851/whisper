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
 * Shared-link landing matching the web /u page (NGL geometry, Whisper
 * dark-auth branding): all-dark #050508 ground with faint cyan/purple
 * corner glows, NO outer container — dark-header profile card with
 * translucent tinted message area and real 🎲, lock row, auth-gradient
 * Send pill, large empty dark space, bottom-pinned white conversion pill
 * with a strong shake. Mono is pure black/white/grey. Compose happens on
 * the website; this auto-opens the browser and remains if the open fails
 * or the person comes back.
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

  const pill = "#ffffff";
  const pillInk = "#050508";
  const tintMuted = mono ? "rgba(255,255,255,.68)" : "rgba(232,232,240,.68)";

  return (
    <View style={{ flex: 1, backgroundColor: "#050508" }}>
      {/* Dark-auth corner glows: cyan top-left, purple bottom-right. */}
      <LinearGradient
        colors={mono
          ? ["rgba(255,255,255,.14)", "rgba(255,255,255,0)", "rgba(255,255,255,.09)"]
          : ["rgba(14,116,144,.34)", "rgba(14,116,144,0)", "rgba(126,34,206,.30)"]}
        locations={[0, 0.55, 1]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
        pointerEvents="none"
      />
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
        {/* Profile card: dark header strip + tinted message area, one card. */}
        <View style={{ borderRadius: 24, overflow: "hidden", borderWidth: 1, borderColor: "rgba(255,255,255,.14)", shadowColor: "#000", shadowOpacity: 0.55, shadowRadius: 22, shadowOffset: { width: 0, height: 14 } }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: mono ? "#101010" : "#101016", paddingVertical: 13, paddingHorizontal: 15 }}>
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
              <Text numberOfLines={1} style={{ color: "#ffffff", fontSize: 15, fontWeight: "800" }}>
                {valid ? `@${clean}` : "Whisper"}
              </Text>
              <Text style={{ color: mono ? "#c9c9c9" : "#c9c9d4", fontSize: 14, fontWeight: "700" }}>
                send me anonymous messages!
              </Text>
            </View>
          </View>
          <LinearGradient
            colors={mono ? ["rgba(255,255,255,.10)", "rgba(255,255,255,.16)"] : ["rgba(6,182,212,.20)", "rgba(139,92,246,.24)"]}
            start={{ x: 0, y: 0 }}
            end={{ x: 0.7, y: 1 }}
            style={{ minHeight: 168, padding: 20 }}
          >
            <Text style={{ color: tintMuted, fontSize: 16 }}>
              {valid ? "Be honest… what do you really think of me?" : "This link is unavailable."}
            </Text>
            <View
              style={{
                position: "absolute", right: 14, bottom: 12, width: 40, height: 40,
                borderRadius: 20, backgroundColor: "rgba(255,255,255,.16)",
                alignItems: "center", justifyContent: "center",
              }}
              aria-hidden
            >
              <Text style={{ fontSize: 21 }}>🎲</Text>
            </View>
          </LinearGradient>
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
              marginTop: 14, borderRadius: 999, overflow: "hidden",
              shadowColor: "#000", shadowOpacity: 0.45, shadowRadius: 16, shadowOffset: { width: 0, height: 8 },
            }}
          >
            <LinearGradient
              colors={mono ? ["#ffffff", "#a3a3a3"] : ["#06b6d4", "#8b5cf6"]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={{ minHeight: 56, alignItems: "center", justifyContent: "center" }}
            >
              <Text style={{ color: "#05050a", fontSize: 16, fontWeight: "800" }}>Send!</Text>
            </LinearGradient>
          </Pressable>
        ) : null}

        {failed ? (
          <Text accessibilityRole="alert" style={{ color: "#ffffff", fontSize: 13.5, textAlign: "center", marginTop: 14 }}>
            Couldn’t open your browser. Try again using the button above.
          </Text>
        ) : null}

        {/* Bottom-pinned conversion block after large empty dark space. */}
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
              <Text style={{ color: mono ? "#a3a3a3" : "#9a9aa8", fontSize: 12, paddingVertical: 4 }}>Terms</Text>
            </Pressable>
            <Pressable accessibilityRole="link" accessibilityLabel="Privacy" onPress={() => open(publicUrl("/privacy"))}>
              <Text style={{ color: mono ? "#a3a3a3" : "#9a9aa8", fontSize: 12, paddingVertical: 4 }}>Privacy</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </View>
  );
}
