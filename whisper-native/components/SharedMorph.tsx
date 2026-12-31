import React, { useEffect, useRef, useSyncExternalStore } from "react";
import { StyleSheet, Text, View, useWindowDimensions } from "react-native";
import Animated, {
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { LinearGradient } from "expo-linear-gradient";

import { Avatar } from "@/components/Avatar";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { MOTION, MOTION_TIMING } from "@/lib/motion";
import {
  MORPH_MAX_LIFE_MS,
  MORPH_TARGET_WAIT_MS,
  endMorph,
  getMorph,
  getMorphTarget,
  resolveMorphTarget,
  subscribeMorph,
  type MorphRect,
  type MorphRequest,
} from "@/lib/sharedMorph";
import { COLORS, GRADIENT_COLORS, GRADIENT_END, GRADIENT_START, useStyles } from "@/lib/theme";

/**
 * THE MORPH OVERLAY — one clone, above every screen, deaf to touches.
 *
 * Mounted once by the root layout (after the drawer overlay, so a drawer
 * row's container transform paints over the closing panel). It renders
 * nothing until `beginMorph` lands a request; then a clone of the tapped
 * element springs from its measured rect to the destination rect the
 * arriving screen registered (lib/sharedMorph.ts explains why this is a
 * measured overlay and not `sharedTransitionTag`). Navigation is never
 * waited on: the push already happened, the clone is additive paint, and
 * every failure — no target, stale measure, reduced motion — ends with
 * the clone fading away over the ordinary fade/slide.
 */

export function SharedMorphHost() {
  const request = useSyncExternalStore(subscribeMorph, getMorph, () => null);
  const window = useWindowDimensions();
  if (!request) return null;
  return <MorphClone key={request.id} request={request} window={window} />;
}

function MorphClone({
  request,
  window,
}: {
  request: MorphRequest;
  window: { width: number; height: number };
}) {
  const styles = useStyles(makeStyles);
  const x = useSharedValue(request.source.x);
  const y = useSharedValue(request.source.y);
  const width = useSharedValue(request.source.width);
  const height = useSharedValue(request.source.height);
  const radius = useSharedValue(request.radius);
  const opacity = useSharedValue(1);
  const started = useRef(false);

  useEffect(() => {
    let cancelled = false;
    const finish = () => endMorph(request.id);
    /* Hard expiry: whatever the springs or the destination do, the clone
       is gone by this clock. Input is never blocked meanwhile. */
    const expiry = setTimeout(finish, MORPH_MAX_LIFE_MS);

    const springTo = (target: MorphRect) => {
      if (cancelled || started.current) return;
      started.current = true;
      const spring =
        request.kind === "compose" || request.kind === "drawer"
          ? MOTION.spatial.slow
          : MOTION.spatial.default;
      const done = (finished?: boolean) => {
        "worklet";
        if (!finished) return;
        opacity.value = withTiming(0, MOTION_TIMING.fast, (faded) => {
          "worklet";
          if (faded) runOnJS(finish)();
        });
      };
      x.value = withSpring(target.x, spring);
      y.value = withSpring(target.y, spring);
      width.value = withSpring(target.width, spring);
      height.value = withSpring(target.height, spring, done);
      radius.value = withSpring(request.targetRadius, spring);
    };

    const fadeInPlace = () => {
      if (cancelled || started.current) return;
      started.current = true;
      opacity.value = withTiming(0, MOTION_TIMING.default, (faded) => {
        "worklet";
        if (faded) runOnJS(finish)();
      });
    };

    /* The destination may already be mounted (own-profile tab, a detail
       screen under the feed) or may register as it lays out. Wait briefly
       at the source — the clone sits exactly over the tapped element, so
       the wait is invisible — then resolve the fallback. */
    const tryTarget = () => {
      const registered = getMorphTarget(request.targetKey);
      if (registered) {
        const target = resolveMorphTarget(request, registered, window);
        if (target) springTo(target);
        else fadeInPlace();
        return true;
      }
      return false;
    };
    if (!tryTarget()) {
      const unsubscribe = subscribeMorph(() => {
        if (tryTarget()) unsubscribe();
      });
      const wait = setTimeout(() => {
        unsubscribe();
        if (cancelled || started.current) return;
        const target = resolveMorphTarget(request, null, window);
        if (target) springTo(target);
        else fadeInPlace();
      }, MORPH_TARGET_WAIT_MS);
      return () => {
        cancelled = true;
        clearTimeout(expiry);
        clearTimeout(wait);
        unsubscribe();
      };
    }
    return () => {
      cancelled = true;
      clearTimeout(expiry);
    };
    // One clone per request id (keyed by the host); window is read at tap
    // time on purpose — a rotation mid-morph just expires the clone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request.id]);

  useEffect(
    () => () => {
      cancelAnimation(x);
      cancelAnimation(y);
      cancelAnimation(width);
      cancelAnimation(height);
      cancelAnimation(radius);
      cancelAnimation(opacity);
    },
    [x, y, width, height, radius, opacity]
  );

  const frame = useAnimatedStyle(() => ({
    left: x.value,
    top: y.value,
    width: width.value,
    height: height.value,
    borderRadius: radius.value,
    opacity: opacity.value,
  }));

  /* Avatar/card content is laid out once at the source size and scaled to
     the frame, so text and faces never reflow mid-flight; the crossfade
     at the end hides the scale difference from the real destination.
     Compose/drawer content is NOT scaled: a 46dp row expanding to a full
     window would stretch its label seventeen-fold. Their content fills
     the frame and fades as the container grows. */
  const sourceWidth = Math.max(1, request.source.width);
  const sourceHeight = Math.max(1, request.source.height);
  const scaled = request.kind === "avatar" || request.kind === "card";
  const content = useAnimatedStyle(() => ({
    transform: scaled
      ? [
          { scaleX: width.value / sourceWidth },
          { scaleY: height.value / sourceHeight },
        ]
      : [],
  }));
  /* The compose glyph belongs to the button, not the composer: it fades
     as the container grows past button size. */
  const glyph = useAnimatedStyle(() => ({
    opacity: Math.max(0, 1 - (width.value - sourceWidth) / Math.max(1, sourceWidth)),
  }));
  /* The drawer label belongs to the row, not the destination screen: it
     stays at the row's seat and fades as the container grows past it. */
  const labelFade = useAnimatedStyle(() => ({
    opacity: Math.max(0, 1 - (height.value - sourceHeight) / 220),
  }));

  return (
    <View pointerEvents="none" style={styles.layer} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Animated.View
        style={[
          styles.clone,
          request.kind === "avatar"
            ? styles.cloneClear
            : request.kind === "card"
              ? styles.cloneCard
              : styles.clonePlate,
          frame,
        ]}
      >
        <Animated.View
          style={[
            styles.content,
            scaled
              ? { width: sourceWidth, height: sourceHeight }
              : StyleSheet.absoluteFill,
            request.kind === "avatar" && styles.contentCenter,
            content,
          ]}
        >
          {request.kind === "avatar" ? (
            <Avatar
              timeline
              authorId={request.authorId ?? undefined}
              size={request.avatarSize ?? Math.round(sourceWidth)}
              imageUrl={request.imageUrl ?? null}
              ring={false}
            />
          ) : request.kind === "compose" ? (
            <LinearGradient
              colors={GRADIENT_COLORS}
              start={GRADIENT_START}
              end={GRADIENT_END}
              style={styles.composeFill}
            >
              <Animated.View style={glyph}>
                <Ionicons name="add" size={24} color={COLORS.contrast} />
              </Animated.View>
            </LinearGradient>
          ) : request.kind === "drawer" ? (
            <Animated.View style={[styles.drawerRow, labelFade]}>
              <Text style={styles.drawerLabel} numberOfLines={1}>
                {request.title ?? ""}
              </Text>
            </Animated.View>
          ) : (
            <View style={styles.cardRow}>
              <Avatar
                timeline
                authorId={request.authorId ?? undefined}
                size={42}
                imageUrl={request.imageUrl ?? null}
              />
              <View style={styles.cardText}>
                {request.title ? (
                  <Text style={styles.cardTitle} numberOfLines={1}>
                    {request.title}
                  </Text>
                ) : null}
                {request.body ? (
                  <Text style={styles.cardBody} numberOfLines={3}>
                    {request.body}
                  </Text>
                ) : null}
              </View>
            </View>
          )}
        </Animated.View>
      </Animated.View>
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    layer: {
      ...StyleSheet.absoluteFill,
      /* Above screens and the drawer (zIndex 90), below nothing the user
         must tap — the clone is pointerEvents="none" regardless. */
      zIndex: 95,
      elevation: 95,
    },
    clone: {
      position: "absolute",
      overflow: "hidden",
    },
    cloneClear: { backgroundColor: "transparent" },
    clonePlate: { backgroundColor: COLORS.surfaceSolid },
    /* A feed row is the page itself, not a raised card. */
    cloneCard: { backgroundColor: COLORS.background },
    content: {
      position: "absolute",
      left: 0,
      top: 0,
      transformOrigin: "top left",
    },
    composeFill: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
    },
    contentCenter: { alignItems: "center", justifyContent: "center" },
    drawerRow: {
      flex: 1,
      justifyContent: "flex-start",
      paddingTop: 11,
      /* Matches the row's own label inset (padding + icon + gap), so the
         clone label starts exactly where the tapped label sits. */
      paddingLeft: 42,
      paddingRight: 16,
    },
    drawerLabel: { color: COLORS.text, fontSize: 15, fontWeight: "700" },
    cardRow: {
      flexDirection: "row",
      gap: 12,
      paddingHorizontal: 16,
      paddingTop: 12,
    },
    cardText: { flex: 1, minWidth: 0 },
    cardTitle: { color: COLORS.text, fontSize: 15, fontWeight: "700" },
    cardBody: { color: COLORS.text, fontSize: 15, lineHeight: 20, marginTop: 2 },
  });
