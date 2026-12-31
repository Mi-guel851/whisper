import { MOTION, MOTION_TIMING } from "@/lib/motion";
import { TYPE } from "@/lib/typography";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { LinearGradient } from "expo-linear-gradient";
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { haptic } from "@/lib/haptics";
import { GlassSurface } from "@/components/glass/GlassSurface";
import { COLORS, FLAT_CONTROL, FLAT_TEXT, GLASS, GLASS_LEVELS, GRADIENT_COLORS, GRADIENT_END, GRADIENT_START, RADIUS, useStyles } from "@/lib/theme";
import { Spinner } from "@/components/Spinner";

/**
 * The primary button — `.premium-button.premium-button-primary`.
 *
 * Branded primary actions share the welcome artwork's cyan → blue → violet
 * Start-button gradient, left to right, with white ink. The same live theme token
 * also colors the auth CTA, purchase actions, floating actions and accent icons.
 *
 * Three variants, because the app needs exactly three and a fourth would mean a
 * screen had invented its own emphasis:
 *
 *   primary   the brand gradient, white ink. One per screen wherever possible.
 *   glass     a solid, matte pill for secondary actions ("Cancel", "Share").
 *   ghost     bare text for tertiary actions inside a card.
 *
 * Press state is a small scale plus a darkening overlay, driven on the UI thread
 * by reanimated so it keeps up with the thumb even while the JS thread is busy
 * rendering a list.
 */

type Variant = "primary" | "glass" | "ghost";

export function GradientButton({
  label,
  onPress,
  variant = "primary",
  icon,
  iconRight,
  loading = false,
  disabled = false,
  size = "md",
  fullWidth = true,
  recordOrigin = false,
  style,
}: {
  label: string;
  onPress: () => void;
  variant?: Variant;
  icon?: keyof typeof Ionicons.glyphMap;
  iconRight?: keyof typeof Ionicons.glyphMap;
  loading?: boolean;
  disabled?: boolean;
  size?: "sm" | "md" | "lg";
  fullWidth?: boolean;
  /** See SpringPressable.recordOrigin — only for presses a transition morphs/bursts from. */
  recordOrigin?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const styles = useStyles(makeStyles);
  const scale = useSharedValue(1);
  const pressed = useSharedValue(0);
  const inactive = disabled || loading;

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
    opacity: withTiming(inactive ? 0.55 : 1, MOTION_TIMING.fast),
  }));

  const overlayStyle = useAnimatedStyle(() => ({
    opacity: pressed.value * 0.18,
  }));

  const heights = { sm: 40, md: 52, lg: 58 } as const;
  const fontSizes = { sm: TYPE.labelLarge.fontSize, md: TYPE.titleMedium.fontSize, lg: TYPE.titleLarge.fontSize } as const;

  const content = (
    <View style={[styles.content, { height: heights[size] }]}>
      {loading ? (
        <Spinner color={variant === "primary" ? COLORS.contrast : COLORS.text} size="small" />
      ) : (
        <>
          {icon && (
            <Ionicons
              name={icon}
              size={fontSizes[size] + 2}
              color={variant === "primary" ? COLORS.contrast : COLORS.text}
            />
          )}
          {/* One label, two inks: `#ffffff` on the brand ramp (the web's
              `.premium-button-primary { color: #ffffff }`), the theme's own text
              everywhere else. Never a gradient, in either case. */}
          <Text
            numberOfLines={1}
            style={[styles.label, { fontSize: fontSizes[size], color: variant === "primary" ? COLORS.contrast : COLORS.text }, FLAT_TEXT]}
          >
            {label}
          </Text>
          {iconRight && (
            <Ionicons
              name={iconRight}
              size={fontSizes[size] + 2}
              color={variant === "primary" ? COLORS.contrast : COLORS.text}
            />
          )}
        </>
      )}
    </View>
  );

  return (
    <Animated.View
      style={[
        fullWidth && styles.fullWidth,
        style,
        animatedStyle,
        FLAT_CONTROL,
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: inactive, busy: loading }}
        disabled={inactive}
        recordOrigin={recordOrigin}
        hitSlop={size === "sm" ? { top: 4, bottom: 4 } : undefined}
        onPressIn={() => {
          
          pressed.value = withTiming(1, MOTION_TIMING.fast);
        }}
        onPressOut={() => {
          
          pressed.value = withTiming(0, MOTION_TIMING.default);
        }}
        onPress={() => {
          haptic("light");
          onPress();
        }}
      >
        {variant === "primary" ? (
          /* Match the welcome artwork's left-to-right Start-button ramp. */
          <LinearGradient
            colors={GRADIENT_COLORS}
            start={GRADIENT_START}
            end={GRADIENT_END}
            style={styles.gradient}
          >
            <Animated.View style={[styles.overlay, overlayStyle]} />
            {content}
          </LinearGradient>
        ) : variant === "glass" ? (
          <GlassSurface material="tint" style={styles.glass}>
            <Animated.View style={[styles.overlay, overlayStyle]} />
            {content}
          </GlassSurface>
        ) : (
          <View style={styles.ghost}>
            <Animated.View style={[styles.overlay, overlayStyle]} />
            {content}
          </View>
        )}
      </Pressable>
    </Animated.View>
  );
}

/**
 * A round icon button.
 *
 * Used for the header actions (back, bell, share) and the floating compose
 * button on the feed. `gradient` gives it the brand fill — which is what the
 * compose button uses, because creating a whisper is the app's primary action.
 */
export function IconButton({
  icon,
  onPress,
  gradient = false,
  size = 44,
  color,
  badge,
  disabled = false,
  accessibilityLabel,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  onPress: () => void;
  gradient?: boolean;
  size?: number;
  color?: string;
  badge?: number;
  disabled?: boolean;
  accessibilityLabel?: string;
}) {
  const styles = useStyles(makeStyles);
  const scale = useSharedValue(1);
  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  const inner = (
    <View style={[styles.iconInner, { width: size, height: size, borderRadius: size / 2 }]}>
      <Ionicons
        name={icon}
        size={size * 0.45}
        color={gradient ? COLORS.contrast : color ?? COLORS.text}
      />
      {badge !== undefined && badge > 0 && (
        <View style={styles.badge}>
          <Text style={[styles.badgeText, FLAT_TEXT]}>{badge > 9 ? "9+" : badge}</Text>
        </View>
      )}
    </View>
  );

  return (
    <Animated.View style={animatedStyle}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? label(icon)}
        disabled={disabled}
        hitSlop={size < 48 ? Math.ceil((48 - size) / 2) : undefined}
        onPressIn={() => {
          
        }}
        onPressOut={() => {
          
        }}
        onPress={() => {
          haptic("light");
          onPress();
        }}
        style={disabled ? styles.disabled : undefined}
      >
        {gradient ? (
          <LinearGradient
            colors={GRADIENT_COLORS}
            start={{ x: 0, y: 0.5 }}
            end={{ x: 1, y: 0.5 }}
            style={{ borderRadius: size / 2 }}
          >
            {inner}
          </LinearGradient>
        ) : (
          <GlassSurface material="tint" style={[styles.iconSurface, { borderRadius: size / 2 }]}>
            {inner}
          </GlassSurface>
        )}
      </Pressable>
    </Animated.View>
  );
}

/** A readable accessibility label from an Ionicons name. */
function label(icon: keyof typeof Ionicons.glyphMap): string {
  return String(icon).replace(/-outline$/, "").replace(/-/g, " ");
}

const makeStyles = () => StyleSheet.create({
  fullWidth: { width: "100%" },
  gradient: {
    borderRadius: RADIUS.pill,
    overflow: "hidden",
    justifyContent: "center",
  },
  glass: {
    borderRadius: RADIUS.pill,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: GLASS.border,
    backgroundColor: GLASS_LEVELS.subtle.backgroundDark,
    justifyContent: "center",
  },
  ghost: { justifyContent: "center" },
  content: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingHorizontal: 20,
  },
  label: { ...TYPE.labelLarge, fontWeight: "800", letterSpacing: 0.2 },
  overlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "#000000", // press darkens instead of lighting up the control
  },
  iconSurface: {
    backgroundColor: GLASS_LEVELS.subtle.backgroundDark,
    borderWidth: 1,
    borderColor: GLASS.border,
  },
  iconInner: { alignItems: "center", justifyContent: "center" },
  badge: {
    position: "absolute",
    top: -2,
    right: -2,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    backgroundColor: COLORS.rose,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1.5,
    borderColor: COLORS.background,
  },
  badgeText: { color: COLORS.text, fontSize: 10, fontWeight: "900" },
  disabled: { opacity: 0.5 },
});

/** Motion helper for screens that need the same spring outside a button. */
export const pressSpring = MOTION.spatial.fast;
