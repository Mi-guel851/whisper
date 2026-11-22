import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { findNodeHandle, StyleSheet, View } from "react-native";
import Animated, { cancelAnimation, useAnimatedStyle, useSharedValue, withDelay, withTiming } from "react-native-reanimated";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { useReducedMotion } from "@/components/ui/useReducedMotion";
import { LIKE_BURST_HEARTS } from "../../../shared/likeBurst";

const BLUES = ["#38BDF8", "#0EA5E9", "#60A5FA", "#2563EB", "#7DD3FC", "#0D74D4"];

type Shot = { id: number; x: number; y: number };
type Origin = { x: number; y: number };

type BurstApi = {
  fire: (anchor: View) => void;
  remember: (anchor: View) => void;
  shots: Shot[];
  dismiss: (id: number) => void;
};

const BurstContext = createContext<BurstApi | null>(null);
const RETRIES = 6;

function sample(t: number, start: number, mid: number, end: number) {
  "worklet";
  if (t <= 0.12) return start + (mid - start) * (t / 0.12);
  return mid + (end - mid) * ((t - 0.12) / 0.88);
}

/**
 * Holds the fountain for one card. `LikeBurstLayer` must be rendered inside
 * the host — the card or row, not the icon — because Android clips anything
 * that leaves a small parent. A burst drawn on the button itself reads as one
 * heart.
 *
 * The origin is the icon centre in the host's own coordinates. Window
 * coordinates are not used: a host that measured as 0,0 turned the icon's
 * screen Y into a shot at the bottom of the post.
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
  const cached = useRef<Origin | null>(null);
  const mounted = useRef(true);
  const frames = useRef(new Set<number>());
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      for (const frame of frames.current) cancelAnimationFrame(frame);
      frames.current.clear();
    };
  }, []);

  const place = useCallback((anchor: View, attempt: number, commit: (origin: Origin) => void) => {
    const host = hostRef.current;
    if (!mounted.current || !host || reduced) return;
    const retry = () => {
      if (!mounted.current) return;
      if (attempt < RETRIES) {
        const frame = requestAnimationFrame(() => { frames.current.delete(frame); place(anchor, attempt + 1, commit); });
        frames.current.add(frame);
      }
      else if (cached.current) commit(cached.current);
    };
    const accept = (origin: Origin) => {
      if (!mounted.current) return;
      cached.current = origin;
      commit(origin);
    };
    let relative: ReturnType<typeof findNodeHandle> = null;
    try { relative = findNodeHandle(host); } catch { return; }
    if (relative == null) {
      retry();
      return;
    }
    const fromWindow = () => {
      anchor.measureInWindow((ax, ay, aw, ah) => {
        host.measureInWindow((hx, hy, hw, hh) => {
          /* A host that has not been laid out reports 0×0. Treating that as
             the origin used the icon's screen Y and painted the fountain at
             the bottom of the card. Drop it and retry instead. */
          if (aw < 1 || ah < 1 || hw < 1 || hh < 1) {
            retry();
            return;
          }
          const x = ax - hx + aw / 2;
          const y = ay - hy + ah / 2;
          if (!Number.isFinite(x) || !Number.isFinite(y)) {
            retry();
            return;
          }
          accept({ x, y });
        });
      });
    };
    try {
      anchor.measureLayout(
        relative,
        (x, y, width, height) => {
          if (width < 1 || height < 1 || !Number.isFinite(x) || !Number.isFinite(y)) {
            retry();
            return;
          }
          accept({ x: x + width / 2, y: y + height / 2 });
        },
        fromWindow,
      );
    } catch {
      fromWindow();
    }
  }, [hostRef, reduced]);

  const fire = useCallback((anchor: View) => {
    place(anchor, 0, (origin) => {
      setShots((current) => [...current.slice(-1), { id: Date.now() + Math.random(), ...origin }]);
    });
  }, [place]);
  const remember = useCallback((anchor: View) => {
    place(anchor, 0, () => {});
  }, [place]);
  const dismiss = useCallback((id: number) => {
    setShots((current) => current.filter((shot) => shot.id !== id));
  }, []);
  const api = useMemo(() => ({ fire, remember, shots, dismiss }), [fire, remember, shots, dismiss]);
  return <BurstContext.Provider value={api}>{children}</BurstContext.Provider>;
}

/** Paint the fountain across the host. Place this as a child of `hostRef`. */
export function LikeBurstLayer() {
  const api = useContext(BurstContext);
  if (!api) return null;
  return (
    <View pointerEvents="none" collapsable={false} style={styles.layer}>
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
    progress.value = withDelay(delay, withTiming(1, { duration: 920 }));
    return () => cancelAnimation(progress);
  }, [delay, play, progress]);
  const style = useAnimatedStyle(() => {
    const t = progress.value;
    return {
      opacity: sample(t, 0, 1, 0),
      transform: [
        { translateX: sample(t, x * 0.08, x * 0.42, x) },
        { translateY: sample(t, y * 0.06, y * 0.38, y) },
        { scale: sample(t, 0.3, 1.12, 0.8) },
        { rotate: `${sample(t, 0, rotate * 0.4, rotate)}deg` },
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
    const timer = setTimeout(() => onDone(shot.id), 1080);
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
  return (
    <View
      ref={anchor}
      collapsable={false}
      pointerEvents="none"
      onLayout={() => {
        if (api && anchor.current) api.remember(anchor.current);
      }}
      style={styles.anchor}
    />
  );
}

const styles = StyleSheet.create({
  layer: { ...StyleSheet.absoluteFill, zIndex: 30, overflow: "visible" },
  stage: { position: "absolute", overflow: "visible" },
  heart: { position: "absolute", left: STAGE.left, top: STAGE.top },
  anchor: { ...StyleSheet.absoluteFill },
});
