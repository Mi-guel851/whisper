/**
 * Blur diagnosis: SpringModal already presents transparent native windows. Its
 * backdrop is leased into the main window, because a modal window cannot sample
 * the activity behind it on iOS. The previous Android plate applied RenderEffect
 * to its own empty view, so chrome showed only its tint; it also depended on a
 * separately resolved target tag for dialogs. Parent clipping and opaque header
 * backgrounds further hide sampled content. Device API and native view mounting
 * cannot be verified without a connected device; do not ship a red debug plate.
 * Community BlurView samples the scene instead. Old Android and missing native
 * binaries use a translucent dark fallback, not a white/grey wash. Repeated
 * feed cards remain outside the live-blur budget.
 */
import { allowsCardGlass } from "./glassBudget";
import { useForegroundSurface } from "./useForegroundSurface";
import React from "react";
import { Platform, StyleSheet, View, type ColorValue, type StyleProp, type ViewStyle } from "react-native";

import { BlurView as CommunityBlurView } from "@react-native-community/blur";
import { UIManager } from "react-native";
import { BLUR_METHOD } from "@/lib/blur";

/** The blur tint vocabulary, kept so call sites and theme tokens type-check. */
export type BlurTint =
  | "light"
  | "dark"
  | "default"
  | "extraLight"
  | "regular"
  | "prominent"
  | "systemUltraThinMaterial"
  | "systemThinMaterial"
  | "systemMaterial"
  | "systemThickMaterial"
  | "systemChromeMaterial"
  | "systemUltraThinMaterialLight"
  | "systemThinMaterialLight"
  | "systemMaterialLight"
  | "systemThickMaterialLight"
  | "systemChromeMaterialLight"
  | "systemUltraThinMaterialDark"
  | "systemThinMaterialDark"
  | "systemMaterialDark"
  | "systemThickMaterialDark"
  | "systemChromeMaterialDark";

export type BlurMethod = "none" | "dimezisBlurView" | "dimezisBlurViewSdk31Plus";

/**
 * Compatibility handle for existing callers. Community BlurView samples the
 * activity content on Android and the containing view hierarchy on iOS.
 */
export type BlurTargetRef = React.RefObject<View | null>;

export type BlurViewProps = {
  intensity?: number;
  tint?: BlurTint;
  blurMethod?: BlurMethod;
  blurTarget?: BlurTargetRef | View | null;
  blurReductionFactor?: number;
  /** Legacy prop name, still accepted. */
  experimentalBlurMethod?: string;
  /** Android: keep re-capturing the window while mounted. Off for a one-shot
      backdrop whose content cannot change under it. */
  autoUpdate?: boolean;
  style?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
  /** Optional material wash over the blur. */
  overlayColor?: ColorValue;
  [key: string]: unknown;
};

/** Android below 12 has no `RenderEffect`; iOS always has a material. */
export function supportsNativeBlur(platform: string, version: number | string): boolean {
  return platform === "ios" || (platform === "android" && Number(version) >= 31);
}

/**
 * Card-glass route gate, without a router subscription per BlurView
 * (phase 4). Every instance used to call usePathname, so a route change
 * re-rendered every mounted glass surface in the app to recompute one
 * boolean. The root's CrashWatch — already subscribed — publishes the
 * pathname here; instances subscribe to the boolean and re-render only
 * when it flips. Before the first publish (or in a test renderer with
 * no router), the answer is the budget's unknown-route default: no
 * card glass.
 */
let cardGlassAllowed = false;
const cardGlassListeners = new Set<() => void>();

export function noteGlassPathname(pathname: string | null): void {
  const next = allowsCardGlass(pathname ?? "");
  if (next === cardGlassAllowed) return;
  cardGlassAllowed = next;
  for (const listener of [...cardGlassListeners]) listener();
}

function useCardGlassAllowed(): boolean {
  return React.useSyncExternalStore(
    (onChange) => {
      cardGlassListeners.add(onChange);
      return () => { cardGlassListeners.delete(onChange); };
    },
    () => cardGlassAllowed,
    () => cardGlassAllowed
  );
}

export function BlurView(props: BlurViewProps & { allowLiveBlur?: boolean }) {
  const foreground = useForegroundSurface();
  const cardGlass = useCardGlassAllowed();
  const {
    allowLiveBlur = false,
    experimentalBlurMethod: legacyMethod,
    blurMethod: requestedMethod,
    blurTarget: _target,
    blurTargetTag: _tag,
    autoUpdate,
    intensity = 20,
    tint = "dark",
    blurReductionFactor = 1,
    overlayColor,
    children,
    style,
    ...viewProps
  } = props;
  const requested = requestedMethod ?? legacyMethod ?? BLUR_METHOD;
  const allowed = allowLiveBlur || (Platform.OS !== "android" && cardGlass);
  const dark = tint === "dark" || tint.toLowerCase().includes("dark") || tint === "default";
  /* Translucent, never near-opaque: 0.60 stacked with sheet scrims read as
     a fully black backdrop on devices without live blur. */
  const fallback = dark ? "rgba(0,0,0,0.32)" : "rgba(255,255,255,0.35)";
  // Older OTA binaries do not contain the community native view. Avoid a crash.
  const nativeName = Platform.OS === "android" ? "AndroidBlurView" : "BlurView";
  const registered = Platform.OS !== "web" && Boolean(UIManager.getViewManagerConfig?.(nativeName));
  const live = foreground && allowed && requested !== "none" && registered &&
    supportsNativeBlur(Platform.OS, Platform.Version);
  const type = dark ? "dark" : "light";

  return (
    <View {...viewProps} style={style}>
      {live ? (
        <CommunityBlurView
          pointerEvents="none"
          accessible={false}
          style={StyleSheet.absoluteFill}
          blurType={type}
          blurAmount={Math.max(1, Math.min(32, Math.round(intensity / Math.max(1, blurReductionFactor))))}
          {...(Platform.OS === "android" ? {
            ...(autoUpdate === undefined ? {} : { autoUpdate }),
            overlayColor: typeof overlayColor === "string" ? overlayColor : dark ? "rgba(0,0,0,0.08)" : "rgba(255,255,255,0.10)",
          } : {})}
          reducedTransparencyFallbackColor={fallback}
        />
      ) : allowed && requested !== "none" ? (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: fallback }]} />
      ) : null}
      {children}
    </View>
  );
}

/** Layout handle retained for existing screen refs. */
export const BlurTargetView = React.forwardRef<View, React.ComponentProps<typeof View>>(
  function BlurTargetView({ children, ...props }, ref) {
    return (
      <View ref={ref} {...props}>
        {children}
      </View>
    );
  }
);

export default BlurView;
