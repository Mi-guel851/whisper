import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Platform, StyleSheet, View, findNodeHandle } from "react-native";
import Animated, { cancelAnimation, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useReducedMotion } from "@/components/ui/useReducedMotion";
import { BlurView } from "@/lib/safeBlur";
import { NativeBlurView } from "@/components/native/NativeBlurView";
import type { BlurTargetRef } from "@/lib/blurTargetContext";
import { hasPopupBackdrop, subscribePopupBackdrop } from "@/lib/popupBackdrop";

/**
 * The backdrop under transparent native dialogs: SCRIM FIRST, BLUR SECOND.
 *
 * The old host mounted the community BlurView in the same frame the lease
 * opened — a full-window capture+blur competing with the sheet's entrance
 * spring — then remounted it 180ms later (`key={capture}`) to heal captures
 * taken while the dialog window attached. The blur could paint before the
 * popup it belonged to, and the re-capture was a second full-window pass.
 *
 * Now the sequence follows the sheet:
 *   1. A plain translucent scrim fades in with the entrance (140ms) — cheap,
 *      and it is the whole backdrop while the panel travels.
 *   2. Only once the sheet has seated (~240ms; the popup spring's response
 *      is ~310ms, the sheet spring seats sooner) does the blur mount, at a
 *      lower radius (10, was 14), fading in over the scrim. No capture, no
 *      re-capture remount: on Android 12+ the app's own NativeBlurView puts
 *      a RenderEffect on the app-content target (`blurTargetTag`), so the
 *      page frosts on the render thread with no bitmap snapshot at all; iOS
 *      gets the same view's UIVisualEffect plate. Where the native view or
 *      the target tag is unavailable (older binary, pre-31 Android), the
 *      community BlurView is the fallback, still deferred and one-shot
 *      (`autoUpdate={false}`).
 *   3. On close the layer stays mounted through the slide-down exit and
 *      fades with it (180ms), then unmounts on a hard timer — a missed
 *      animation callback must never leave the app dimmed or frosted.
 *      Unmounting the NativeBlurView is also what clears the target's
 *      RenderEffect (its onDetachedFromWindow), so retention bounds that too.
 */
const BLUR_DELAY_MS = 240;
const BLUR_DELAY_REDUCED_MS = 90;
const BLUR_INTENSITY = 10;

export function PopupBackdropHost({ target }: { target: BlurTargetRef }) {
  const open = useSyncExternalStore(subscribePopupBackdrop, hasPopupBackdrop, () => false);
  const reduced = useReducedMotion();
  const opacity = useSharedValue(0);
  const blurOpacity = useSharedValue(0);
  /* Stay mounted through the fade-out so panels slide down over a backdrop
     that is dissolving in sync, not a suddenly-sharp page. */
  const [retained, setRetained] = useState(open);
  const [blurReady, setBlurReady] = useState(false);
  useEffect(() => {
    if (open) {
      setRetained(true);
      opacity.value = withTiming(1, { duration: reduced ? 0 : 140 });
      if (blurReady) return undefined;
      const seat = setTimeout(() => setBlurReady(true), reduced ? BLUR_DELAY_REDUCED_MS : BLUR_DELAY_MS);
      return () => clearTimeout(seat);
    }
    opacity.value = withTiming(0, { duration: reduced ? 0 : 180 });
    const timer = setTimeout(() => {
      cancelAnimation(opacity);
      opacity.value = 0;
      blurOpacity.value = 0;
      setBlurReady(false);
      setRetained(false);
    }, reduced ? 30 : 260);
    return () => clearTimeout(timer);
  }, [open, reduced, opacity, blurOpacity, blurReady]);
  useEffect(() => {
    if (blurReady && open) blurOpacity.value = withTiming(1, { duration: reduced ? 0 : 140 });
  }, [blurReady, open, reduced, blurOpacity]);
  const fade = useAnimatedStyle(() => ({ opacity: opacity.value }));
  const blurFade = useAnimatedStyle(() => ({ opacity: blurOpacity.value }));
  /* The RenderEffect target tag, resolved only once the blur is due (the
     content wrap is long mounted by then). Guarded: findNodeHandle can
     return null under Fabric for a not-yet-committed view, and the fallback
     below covers that. Android only — the iOS manager exports no such prop
     and its plate blurs what is behind it in the same window. */
  const targetTag = useMemo(() => {
    if (!blurReady || Platform.OS !== "android" || Number(Platform.Version) < 31) return null;
    try {
      return target?.current ? findNodeHandle(target.current) : null;
    } catch {
      return null;
    }
  }, [blurReady, target]);
  if (!open && !retained) return null;
  return (
    <Animated.View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.layer, fade]}>
      {/* ONE dim total: this scrim, plus a whisper of overlay inside the
          blur plate. No stacked films — that stack is what turned backdrops
          opaque black. Sheets add only their own edge-definition scrim. */}
      <View style={[StyleSheet.absoluteFill, styles.scrim]} />
      {blurReady ? (
        <Animated.View style={[StyleSheet.absoluteFill, blurFade]}>
          {Platform.OS === "android" && !targetTag ? (
            <BlurView allowLiveBlur autoUpdate={false} intensity={BLUR_INTENSITY} tint="dark" overlayColor="transparent" style={StyleSheet.absoluteFill} />
          ) : (
            <NativeBlurView
              intensity={BLUR_INTENSITY}
              tint="dark"
              overlayColor="rgba(0,0,0,0.08)"
              {...(targetTag ? { blurTargetTag: targetTag } : {})}
              style={StyleSheet.absoluteFill}
            />
          )}
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}
const styles = StyleSheet.create({
  layer: { ...StyleSheet.absoluteFill, zIndex: 96, elevation: 96 },
  scrim: { backgroundColor: "rgba(0,0,0,0.24)" },
});
