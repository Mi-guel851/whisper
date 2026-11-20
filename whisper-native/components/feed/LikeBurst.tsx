import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { StyleSheet, View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withDelay, withTiming } from "react-native-reanimated";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { useReducedMotion } from "@/components/ui/useReducedMotion";
import { LIKE_BURST_HEARTS } from "../../../shared/likeBurst";

const BLUES = ["#38BDF8", "#0EA5E9", "#60A5FA", "#2563EB", "#7DD3FC", "#0D74D4"];

type Shot = { id: number; x: number; y: number };

type BurstApi = {
  fire: (anchor: View) => void;
  shots: Shot[];
  dismiss: (id: number) => void;
};

const BurstContext = createContext<BurstApi | null>(null);

/**
 * Holds the fountain for one card. `LikeBurstLayer` must be rendered inside the
 * host view — the card or row, not the icon — because Android clips anything
 * that leaves a small parent. A burst drawn on the button itself reads as one
 * heart.
 */
export function LikeBurstProvider({
  hostRef,
  children,
}: {
  hostRef: RefObject<View | null>;
  children: ReactNode;
}) {
  const reduced = useReducedMotion();
  const [shots, setShots] = useState<Shot[]>([]);
  const fire = useCallback((anchor: View, attempt = 0) => {
    const host = hostRef.current;
    if (!host || reduced) return;
    anchor.measureInWindow((ax, ay, aw, ah) => {
      host.measureInWindow((hx, hy) => {
        if (aw < 1 && ah < 1) {
          if (attempt < 2) requestAnimationFrame(() => fire(anchor, attempt + 1));
          return;
        }
        setShots((current) => [
          ...current.slice(-3),
          { id: Date.now() + Math.random(), x: ax - hx + aw / 2, y: ay - hy + ah / 2 },
        ]);
      });
    });
  }, [hostRef, reduced]);
  const dismiss = useCallback((id: number) => {
    setShots((current) => current.filter((shot) => shot.id !== id));
  }, []);
  const api = useMemo(() => ({ fire, shots, dismiss }), [fire, shots, dismiss]);
  return <BurstContext.Provider value={api}>{children}</BurstContext.Provider>;
}

/** Paint the fountain across the host. Place this as a child of `hostRef`. */
export function LikeBurstLayer() {
  const api = useContext(BurstContext);
  if (!api || api.shots.length === 0) return null;
  return (
    <View pointerEvents="none" style={styles.layer}>
      {api.shots.map((shot) => (
        <BurstCluster key={shot.id} shot={shot} onDone={api.dismiss} />
      ))}
    </View>
  );
}

function BurstHeart({
  x,
  y,
  rotate,
  delay,
  size,
  color,
  play,
}: {
  x: number;
  y: number;
  rotate: number;
  delay: number;
  size: number;
  color: string;
  play: number;
}) {
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.value = 0;
    progress.value = withDelay(delay, withTiming(1, { duration: 880 }));
  }, [delay, play, progress]);
  const style = useAnimatedStyle(() => {
    const t = progress.value;
    const travel = 0.22 + t * 0.78;
    const opacity = t < 0.14 ? t / 0.14 : 1 - (t - 0.14) / 0.86;
    const scale = t < 0.22 ? 0.35 + (t / 0.22) * 0.9 : 1.25 - (t - 0.22) * 0.45;
    return {
      opacity,
      transform: [
        { translateX: x * travel },
        { translateY: y * travel },
        { scale },
        { rotate: `${rotate * t}deg` },
      ],
    };
  });
  return (
    <Animated.View pointerEvents="none" style={[styles.heart, { width: size, height: size, marginLeft: -size / 2, marginTop: -size / 2 }, style]}>
      <Ionicons name="heart" size={size} color={color} />
    </Animated.View>
  );
}

/* The stage is big enough to hold every heart's whole path. Android clips a
   child to its parent, so a 16px icon cannot be the parent of a fountain. */
const STAGE = { left: 48, top: 132, width: 148, height: 156 };

function BurstCluster({ shot, onDone }: { shot: Shot; onDone: (id: number) => void }) {
  useEffect(() => {
    const timer = setTimeout(() => onDone(shot.id), 1040);
    return () => clearTimeout(timer);
  }, [onDone, shot.id]);
  return (
    <View
      pointerEvents="none"
      style={[styles.stage, { left: shot.x - STAGE.left, top: shot.y - STAGE.top, width: STAGE.width, height: STAGE.height }]}
    >
      {LIKE_BURST_HEARTS.map((heart, index) => (
        <BurstHeart key={index} play={shot.id} color={BLUES[index % BLUES.length]} {...heart} />
      ))}
    </View>
  );
}

/** Marks the icon. The fountain itself is painted by `LikeBurstLayer`. */
export function LikeBurst({ active }: { active: boolean }) {
  const api = useContext(BurstContext);
  const anchor = useRef<View>(null);
  const was = useRef(active);
  useEffect(() => {
    if (active && !was.current && api && anchor.current) api.fire(anchor.current);
    was.current = active;
  }, [active, api]);
  return <View ref={anchor} collapsable={false} pointerEvents="none" style={StyleSheet.absoluteFill} />;
}

const styles = StyleSheet.create({
  layer: { ...StyleSheet.absoluteFillObject, zIndex: 30 },
  stage: { position: "absolute" },
  heart: { position: "absolute", left: STAGE.left, top: STAGE.top },
});
