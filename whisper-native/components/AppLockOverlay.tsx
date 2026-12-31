import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Image, Platform, StyleSheet, Text, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { usePathname } from "expo-router";
/* Lazy guarded require: a static import of a native module absent from an
   older binary throws during evaluation and kills launch. */
const ScreenCapture: typeof import("expo-screen-capture") | null = (() => {
  try { return require("expo-screen-capture"); } catch { return null; }
})();

import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import {
  biometricLabel,
  type BiometricCapability,
} from "@/lib/appLockCore";
import {
  readBiometricCapability,
  requestAppLockUnlock,
  useAppLock,
} from "@/lib/appLock";
import { vibrate } from "@/lib/haptics";
import { useReducedMotion } from "@/lib/reducedMotion";
import { COLORS, GRADIENT_COLORS, useStyles } from "@/lib/theme";
import { useTheme } from "@/lib/ThemeProvider";

const GHOST_LOGO = require("../assets/brand-mark.png");
const CAPTURE_KEY = "whisper-app-lock";

/**
 * APP LOCK OVERLAY — lock screen + privacy shield, mounted once at the root
 * above the navigator (and above the drawer), below nothing that carries
 * content. Incoming-call UI is a native surface / its own provider and is
 * not gated by this overlay: a ring still rings while locked, and answering
 * it does not unlock the app.
 *
 * ZERO COST WHEN OFF: the snapshot says `applies: false`, this renders null,
 * no prompt machinery, no capture guard, no delay on the instant-open path.
 *
 * PRIVACY SHIELD: while the lock is armed for the signed-in account, an
 * opaque branded cover replaces the content the moment the app leaves the
 * foreground, so the recent-apps snapshot never carries chat content —
 * even inside the "after 15 minutes" window where returning does not yet
 * require a prompt. `expo-screen-capture` (already in the binary for
 * view-once media) adds the OS-level guard on top: FLAG_SECURE on Android,
 * secure-view blanking on iOS. Honest limit: the cover is a JS view, so a
 * snapshot taken in the same frame as a hard kill can still race it; the
 * OS guard is the backstop, and both need a device pass to confirm.
 */
export function AppLockOverlay() {
  const styles = useStyles(makeStyles);
  const { resolvedTheme } = useTheme();
  const mono = resolvedTheme === "mono";
  const reducedMotion = useReducedMotion();
  const { applies, locked, prompting, shieldVisible } = useAppLock();
  const pathname = usePathname();
  const [message, setMessage] = useState<string | null>(null);
  const [capability, setCapability] = useState<BiometricCapability | null>(null);
  const autoPromptedFor = useRef(0);
  const lockEpisode = useRef(0);

  /* OS capture guard while armed. Keyed, so view-once media protection
     (its own keys) is never released by this overlay unmounting. */
  useEffect(() => {
    if (!applies) return;
    let disposed = false;
    void (async () => {
      try {
        if (await ScreenCapture?.isAvailableAsync()) {
          await ScreenCapture?.preventScreenCaptureAsync(CAPTURE_KEY);
          if (disposed) await ScreenCapture?.allowScreenCaptureAsync(CAPTURE_KEY);
        }
      } catch {
        /* The JS cover below still shields the snapshot; never crash for this. */
      }
    })();
    return () => {
      disposed = true;
      void ScreenCapture?.allowScreenCaptureAsync(CAPTURE_KEY).catch(() => {});
    };
  }, [applies]);

  /* Label the button for the device ("Unlock with Face ID") once known. */
  useEffect(() => {
    if (!locked) return;
    let alive = true;
    void readBiometricCapability().then((cap) => {
      if (alive) setCapability(cap);
    });
    return () => {
      alive = false;
    };
  }, [locked]);

  const unlock = useCallback(async () => {
    const result = await requestAppLockUnlock();
    if (result.unlocked) {
      vibrate("success");
      setMessage(null);
    } else if (result.message) {
      vibrate("warning");
      setMessage(result.message);
    }
  }, []);

  /* Auto-prompt: once when a lock episode begins in the foreground (cold
     start, timeout return), and again on each foreground return while
     still locked (the user cancelled, left, and came back). A cancel in
     place does not re-prompt — the Unlock button is the retry. */
  useEffect(() => {
    if (!locked) {
      lockEpisode.current += 1;
      setMessage(null);
      return;
    }
    if (
      AppState.currentState === "active" &&
      pathname !== "/call" &&
      !pathname.startsWith("/call/") &&
      autoPromptedFor.current !== lockEpisode.current
    ) {
      autoPromptedFor.current = lockEpisode.current;
      void unlock();
    }
  }, [locked, unlock, pathname]);

  useEffect(() => {
    if (!locked) return;
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active" && pathname !== "/call" && !pathname.startsWith("/call/")) {
        void unlock();
      }
    });
    return () => sub.remove();
  }, [locked, unlock, pathname]);

  /* A live call surface is never covered: the ring/answer UI must work
     while locked (it shows no chat content), and covering an answered
     call would strand the user without controls. Leaving the call route
     re-covers instantly — the lock state itself never changed. */
  if (pathname === "/call" || pathname.startsWith("/call/")) return null;
  if (!shieldVisible) return null;

  const label = capability ? biometricLabel(capability, Platform.OS) : "Biometric unlock";

  return (
    <View
      style={[styles.cover, reducedMotion ? null : styles.coverAnimated]}
      accessibilityViewIsModal={locked}
      importantForAccessibility={locked ? "yes" : "no-hide-descendants"}
    >
      <View style={styles.centre}>
        <View style={styles.ghostTile}>
          <Image
            source={GHOST_LOGO}
            style={styles.ghost}
            resizeMode="contain"
            tintColor={mono ? "#ffffff" : undefined}
            accessibilityIgnoresInvertColors
          />
        </View>
        <Text style={styles.wordmark}>Whisper</Text>
        {locked ? (
          <>
            <Text style={styles.lockedLine} accessibilityRole="text">
              Whisper is locked
            </Text>
            {message ? (
              <Text style={styles.message} accessibilityLiveRegion="polite">
                {message}
              </Text>
            ) : null}
            <Pressable
              onPress={() => void unlock()}
              disabled={prompting}
              accessibilityRole="button"
              accessibilityLabel={`Unlock with ${label}`}
              accessibilityHint="Uses biometrics, or your device PIN, pattern or password"
              accessibilityState={{ disabled: prompting, busy: prompting }}
              style={styles.unlockButton}
            >
              <LinearGradient
                colors={GRADIENT_COLORS}
                start={{ x: 0, y: 0.5 }}
                end={{ x: 1, y: 0.5 }}
                style={StyleSheet.absoluteFill}
              />
              <Ionicons
                name={label === "Face ID" || label === "Face unlock" ? "scan-outline" : "finger-print-outline"}
                size={20}
                color={COLORS.contrast}
              />
              <Text style={styles.unlockText}>{prompting ? "Unlocking…" : `Unlock with ${label}`}</Text>
            </Pressable>
            <Text style={styles.fallbackLine}>
              Or use your device PIN, pattern or password — you can never be locked out.
            </Text>
          </>
        ) : null}
      </View>
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    cover: {
      ...StyleSheet.absoluteFill,
      backgroundColor: "#050508",
      zIndex: 900,
      elevation: 900,
    },
    coverAnimated: {},
    centre: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 32,
      gap: 14,
    },
    ghostTile: {
      width: 96,
      height: 96,
      borderRadius: 28,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(255,255,255,0.04)",
      borderWidth: 1,
      borderColor: "rgba(255,255,255,0.14)",
    },
    ghost: { width: 62, height: 62 },
    wordmark: {
      color: COLORS.text,
      fontSize: 28,
      fontWeight: "800",
      letterSpacing: -0.5,
    },
    lockedLine: { color: COLORS.textSoft, fontSize: 16, fontWeight: "600" },
    message: {
      color: COLORS.muted,
      fontSize: 13.5,
      lineHeight: 19,
      textAlign: "center",
    },
    unlockButton: {
      marginTop: 10,
      minHeight: 56,
      minWidth: 240,
      borderRadius: 999,
      overflow: "hidden",
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingHorizontal: 24,
    },
    unlockText: { color: COLORS.contrast, fontSize: 16, fontWeight: "800" },
    fallbackLine: {
      color: COLORS.subtle,
      fontSize: 12.5,
      lineHeight: 17,
      textAlign: "center",
    },
  });
