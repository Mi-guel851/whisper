import { LinearGradient } from "expo-linear-gradient";
import * as Updates from "expo-updates";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import {
  COLORS,
  GLASS,
  GRADIENT_COLORS,
  GRADIENT_END,
  GRADIENT_START,
  RADIUS,
  TAB_BAR_SPACE,
  popupShadow,
  useStyles,
} from "@/lib/theme";
import { vibrate } from "@/lib/haptics";
import { UPDATE_PROMPT_DELAY_MS, UPDATE_RECHECK_MS } from "@/lib/updateInfo";

/**
 * "UPDATE READY — RESTART."
 *
 * THE BUG THIS FIXES (2026-11-18, field report): a fix was merged and published
 * over the air, and the phone kept showing the old screen. Nothing was broken.
 * `app.json` asks for a *non-blocking* update (`fallbackToCacheTimeout: 0`,
 * `checkAutomatically: "NEVER"` — this component owns the check once the first
 * screen has painted, so startup never competes with a CDN round trip), which
 * means the new bundle downloads during one launch and is applied at the
 * **next cold start** — behaviour `BUILD-ANDROID.md` documents as
 * "Two launches". But the app never said so: a person publishes, reopens,
 * sees the previous screen, and reasonably concludes the change never shipped.
 *
 * So the download still never blocks the splash. What is new is that it
 * *announces itself*: three and a half seconds after the app settles, if a
 * bundle arrived and is waiting, one compact card says so and offers Restart.
 * Restart is `Updates.reloadAsync()` — the same application the next cold start
 * would do, done now because the person asked for it.
 *
 * Design language is the web's, not a local invention: the same glass card,
 * accent rail, icon disc, one sentence of body copy, a gradient primary and a
 * quiet secondary that the toaster and the announcement prompt already use. It
 * is anchored above the dock, never full width, and it never blocks a tap —
 * the wrapper is `box-none`, so the app stays usable underneath until the
 * person decides.
 */

const MAX_WIDTH = 416;

type CheckOutcome = "idle" | "checking" | "ready" | "reloading";

export default function UpdateReadyPrompt() {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const [state, setState] = useState<CheckOutcome>("idle");
  const [dismissed, setDismissed] = useState(false);
  const lastCheck = useRef(0);
  /* Mirror of `state`/`dismissed` for the async check: the AppState listener
     holds one `check` identity, so it must read the CURRENT outcome, not the
     one captured when the effect ran. */
  const outcome = useRef<{ state: CheckOutcome; dismissed: boolean }>({ state: "idle", dismissed: false });
  outcome.current = { state, dismissed };
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const check = useCallback(async () => {
    if (!Updates.isEnabled) return;
    /* A downloaded bundle stays downloaded. Re-checking from "ready" used to
       erase the card: the second fetch reports `isNew: false` (the bytes are
       already on disk), which read as "nothing to restart into" and dropped
       back to idle — so foregrounding the app 10+ minutes after the card
       appeared silently withdrew the restart offer. "Later" likewise ends
       checking for the session instead of re-asking the CDN. */
    if (outcome.current.state === "ready" || outcome.current.state === "reloading") return;
    if (outcome.current.dismissed) return;
    if (Date.now() - lastCheck.current < UPDATE_RECHECK_MS) return;
    lastCheck.current = Date.now();
    if (mounted.current) setState("checking");
    try {
      const checkResult = await Updates.checkForUpdateAsync();
      if (!checkResult.isAvailable) {
        if (mounted.current) setState("idle");
        return;
      }
      const fetched = await Updates.fetchUpdateAsync();
      if (!mounted.current) return;
      /* `isNew` false means the bytes on disk were already this bundle — there
         is nothing to restart into, and saying otherwise would be a lie about
         the one button on the card. */
      setState(fetched.isNew ? "ready" : "idle");
    } catch {
      /* Offline, a rate-limited CDN, a dev client — none of these are the
         person's problem, and none of them deserve a card. But a failed
         check must not consume the whole recheck window: an offline launch
         followed by a foreground a minute later (connection back) should
         retry then, not ten minutes later. */
      lastCheck.current = Date.now() - UPDATE_RECHECK_MS + 60_000;
      if (mounted.current) setState("idle");
    }
  }, []);

  useEffect(() => {
    if (!Updates.isEnabled) return;
    /* Not on the first frame: a card over a half-built screen reads as an
       error. `UPDATE_PROMPT_DELAY_MS` lets the session resolve and the first
       screen paint. */
    const timer = setTimeout(() => void check(), UPDATE_PROMPT_DELAY_MS);
    const sub = AppState.addEventListener("change", (next) => {
      if (next === "active") void check();
    });
    return () => {
      clearTimeout(timer);
      sub.remove();
    };
  }, [check]);

  const restart = useCallback(() => {
    setState("reloading");
    vibrate("tap");
    void Updates.reloadAsync();
  }, []);

  const later = useCallback(() => {
    vibrate("tap");
    setDismissed(true);
  }, []);

  if (state !== "ready" || dismissed) return null;

  return (
    <View
      pointerEvents="box-none"
      style={[styles.layer, { paddingBottom: insets.bottom + TAB_BAR_SPACE - 24 }]}
    >
      <View style={[styles.card, popupShadow()]} accessibilityRole="alert">
        <LinearGradient
          colors={GRADIENT_COLORS}
          start={GRADIENT_START}
          end={GRADIENT_END}
          style={styles.rail}
        />

        <LinearGradient
          colors={GRADIENT_COLORS}
          start={GRADIENT_START}
          end={GRADIENT_END}
          style={styles.iconDisc}
        >
          <Ionicons name="cloud-download" size={17} color={COLORS.contrast} />
        </LinearGradient>

        <View style={styles.copy}>
          <Text style={styles.title}>Update ready</Text>
          <Text style={styles.body} numberOfLines={2}>
            Restart Whisper to apply the latest fixes.
          </Text>
          <View style={styles.actions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Restart Whisper to apply the update"
              onPress={restart}
              style={({ pressed }) => [styles.primaryHit, pressed && styles.pressed]}
            >
              <LinearGradient
                colors={GRADIENT_COLORS}
                start={GRADIENT_START}
                end={GRADIENT_END}
                style={styles.primary}
              >
                <Ionicons name="refresh" size={14} color={COLORS.contrast} />
                <Text style={styles.primaryText}>Restart</Text>
              </LinearGradient>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Keep using this version for now"
              onPress={later}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}
            >
              <Text style={styles.secondaryText}>Later</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    /* `box-none` on both layers: the card takes its own taps and everything
       around it belongs to the app underneath. */
    layer: {
      ...StyleSheet.absoluteFill,
      justifyContent: "flex-end",
      alignItems: "center",
      paddingHorizontal: 16,
      /* `zIndex` only: it is mounted last in the root layout, so render order
         already puts it on top, and `elevation` is banned on anything that is
         not a popup shell (`FLAT_CONTROL`, tests/native-flat-controls). */
      zIndex: 1500,
    },
    card: {
      width: "100%",
      maxWidth: MAX_WIDTH,
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 12,
      paddingVertical: 14,
      paddingLeft: 18,
      paddingRight: 14,
      borderRadius: RADIUS.xl,
      borderWidth: 1,
      borderColor: GLASS.border,
      /* Opaque in both themes. `GLASS.background` is a film, and on a photo
         that film is a window — the restart card has to cover what is behind it. */
      backgroundColor: COLORS.surfaceSolid,
      overflow: "hidden",
    },
    /* The 3px accent rail the web toast card uses to say "this is Whisper
       talking" without a second border. */
    rail: { position: "absolute", left: 0, top: 0, bottom: 0, width: 3 },
    iconDisc: {
      width: 34,
      height: 34,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      marginTop: 1,
    },
    copy: { flex: 1, minWidth: 0, gap: 2 },
    title: { color: COLORS.text, fontSize: 14.5, fontWeight: "800", letterSpacing: -0.1 },
    body: { color: COLORS.muted, fontSize: 12.5, lineHeight: 17 },
    actions: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 10 },
    primaryHit: { borderRadius: RADIUS.pill, overflow: "hidden" },
    primary: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 14,
      minHeight: 34,
      borderRadius: RADIUS.pill,
    },
    primaryText: { color: COLORS.contrast, fontSize: 12.5, fontWeight: "900" },
    secondary: { minHeight: 34, paddingHorizontal: 12, alignItems: "center", justifyContent: "center" },
    secondaryText: { color: COLORS.textSoft, fontSize: 12.5, fontWeight: "700" },
    pressed: { opacity: 0.82 },
  });
