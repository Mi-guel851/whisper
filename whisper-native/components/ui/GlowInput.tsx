import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import { BLUR_METHOD } from "@/lib/blur";
import { LinearGradient } from "expo-linear-gradient";
import React, { useMemo, useRef, useState } from "react";
import {
  Animated,
  Easing,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from "react-native";

import { COLORS, GLASS, GLASS_LEVELS, useStyles } from "@/lib/theme";
import { AUTH } from "./tokens";
import { emitTypingSpark } from "@/lib/typingSparks";
import { useReducedMotion } from "./useReducedMotion";

/**
 * GLOW INPUT — a text field that reacts to being typed in.
 *
 * The website runs one global emitter (`components/TypingSparks`) that bursts
 * cubes off the caret in every field on the page. Native has no document-level
 * input event to hang that on, so the effect lives in the field: one component,
 * used everywhere, which is the same end state — no screen has to wire it up.
 *
 * WHAT HAPPENS ON A KEYSTROKE
 *
 *   1. **Border sweep (400ms).** A ring over the field's border runs
 *      `rgba(139,92,246,0.3)` → `rgba(34,211,238,0.8)` → `rgba(139,92,246,0.3)`
 *      → nothing, as one `Animated.sequence` of four `Animated.timing` steps,
 *      then leaves the resting border (`rgba(255,255,255,0.1)`) showing through.
 *      The sweep is a separate ring rather than the field's own `borderColor`
 *      so the resting colour never has to be re-derived mid-animation — and so
 *      a keystroke that lands while the last one is still fading restarts the
 *      sequence cleanly instead of fighting it.
 *   2. **Caret burst.** A small radial glow (an `Animated` opacity + scale View,
 *      plus a wider soft halo behind it) flashes at the caret, on the bottom
 *      edge of the field. RN does not expose caret geometry, so the x is
 *      estimated from the value's length and clamped to the field — it tracks
 *      the thumb closely enough to read as "light where I typed", and clamping
 *      means a long value never pushes the glow off the field.
 *   3. **Edge bar.** The bottom edge lights cyan→purple for the same 400ms, so
 *      the field looks lit from underneath rather than outlined.
 *
 * WHAT HAPPENS ON FOCUS
 *
 * The border transitions to a gradient-coloured glow: a cyan ring, a wider soft
 * halo outside it, a violet wash inside the glass, and a cyan→purple bar along
 * the bottom edge — all cross-faded by one native-driven value, which is the
 * web's `:focus-within` treatment.
 *
 * DELIBERATELY QUIET ON SECRETS
 *
 * The caret glow is off for `secureTextEntry` fields, and that is the site's own
 * reasoning carried over: a burst that marks the caret is a visible character
 * count, which is a shoulder-surfing tell on exactly the field where it matters.
 * Those fields still get the border sweep and the edge bar — the feedback, not
 * the count. `caretGlow` forces it either way.
 *
 * Drop-in for `components/Input.tsx`'s `Field` (which now delegates here), so
 * every field in the app has the effect, not just the auth ones.
 */

export type GlowInputProps = Omit<
  TextInputProps,
  "style" | "value" | "onChangeText" | "onFocus" | "onBlur"
> & {
  value: string;
  onChangeText: (value: string) => void;
  onFocus?: () => void;
  onBlur?: () => void;

  /** Label above the field. */
  label?: string;
  /** Leading icon, Ionicons name. */
  icon?: keyof typeof Ionicons.glyphMap;
  /** Error message under the field — turns the resting border red. */
  error?: string | null;
  /** Helper text under the field, shown when there is no error. */
  hint?: string | null;

  /** Host (label + field + message) styling. */
  style?: StyleProp<ViewStyle>;
  /** The TextInput's own styling. */
  inputStyle?: StyleProp<TextStyle>;

  radius?: number;
  /** One-line, pill-height variant — the search field's geometry. */
  compact?: boolean;
  /** Show the reveal toggle on a secure field. Defaults to `secureTextEntry`. */
  revealToggle?: boolean;
  /** Replaces the reveal toggle with arbitrary trailing content. */
  rightAccessory?: React.ReactNode;
  /** Force the caret burst on or off (default: off for secure fields). */
  caretGlow?: boolean;
  /** Turn the whole typing effect off — a field that is not really being typed
      into (a pasted token, a search-as-you-type filter) can opt out. */
  burst?: boolean;
  /** Escape hatch for screens that need to focus or clear the field. */
  inputRef?: React.RefObject<TextInput | null>;
};

/** The resting field fill: level-1 glass, the same material the app's other
    fields use, so this component can replace them without a visual seam. */
function fieldFill(focused: boolean, isDark: boolean) {
  if (isDark) return focused ? "rgba(34,211,238,0.05)" : GLASS_LEVELS.subtle.backgroundDark;
  return focused ? "rgba(109,63,224,0.05)" : GLASS_LEVELS.subtle.backgroundLight;
}

export function GlowInput({
  value,
  onChangeText,
  onFocus,
  onBlur,
  label,
  icon,
  error,
  hint,
  style,
  inputStyle,
  compact = false,
  radius,
  revealToggle,
  rightAccessory,
  caretGlow,
  burst = true,
  inputRef,
  secureTextEntry = false,
  multiline = false,
  editable = true,
  placeholder,
  placeholderTextColor,
  ...rest
}: GlowInputProps) {
  const styles = useStyles(makeStyles);
  const reduced = useReducedMotion();
  const isDark = GLASS.tint === "dark";

  const [focused, setFocused] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [width, setWidth] = useState(0);
  const frameRef = useRef<View | null>(null);

  /* One value per effect, each on the driver it needs: the border sweep has to
     interpolate a colour (JS thread), the caret burst and the focus cross-fade
     are opacity + transform only (UI thread). */
  const pulse = useRef(new Animated.Value(0)).current;
  const spark = useRef(new Animated.Value(0)).current;
  const focusValue = useRef(new Animated.Value(0)).current;

  const cornerRadius = radius ?? (compact ? 999 : AUTH.inputRadius);
  const secure = secureTextEntry && !revealed;
  const wantsReveal = revealToggle ?? (secureTextEntry && !rightAccessory);
  const wantsCaret = caretGlow ?? (!secureTextEntry && !multiline);
  const effectOn = burst && editable && !reduced;

  const burstColor = useMemo(
    () =>
      pulse.interpolate({
        inputRange: [0, 0.3, 1],
        outputRange: [
          isDark ? "rgba(139,92,246,0)" : "rgba(109,63,224,0)",
          isDark ? AUTH.inputBurstViolet : "rgba(109,63,224,0.45)",
          isDark ? AUTH.inputBurstCyan : "rgba(37,99,235,0.75)",
        ],
        extrapolate: "clamp",
      }),
    [isDark, pulse],
  );

  const sparkOpacity = spark.interpolate({ inputRange: [0, 1], outputRange: [0, 0.95] });
  const sparkScale = spark.interpolate({ inputRange: [0, 1], outputRange: [0.5, 1.3] });
  const haloOpacity = spark.interpolate({ inputRange: [0, 1], outputRange: [0, 0.4] });
  const haloScale = spark.interpolate({ inputRange: [0, 1], outputRange: [0.7, 1.75] });
  const burstBarOpacity = spark.interpolate({ inputRange: [0, 1], outputRange: [0, 0.9] });

  const handleChange = (next: string) => {
    onChangeText(next);

    /* Publish the caret in window coordinates for the single root spark layer.
       The local ring below remains responsible for the field's border feedback;
       this is the unclipped cube burst that also works above short composers. */
    if (effectOn && wantsCaret && next.length > value.length) {
      frameRef.current?.measureInWindow((x, y, measuredWidth, measuredHeight) => {
        const contentStart = 14 + (icon ? 27 : 0);
        const travel = Math.max(0, measuredWidth - contentStart - 26);
        const caret = contentStart + Math.min(next.length * 8.1, travel);
        emitTypingSpark({ x: x + caret, y: y + measuredHeight * 0.46, color: isDark ? AUTH.cyan : "#6D3FE0" });
      });
    }

    if (!effectOn) return;

    /* Restart, never stack: two sequences on one value fight over the colour. */
    pulse.stopAnimation();
    pulse.setValue(0);
    Animated.sequence([
      Animated.timing(pulse, { toValue: 0.3, duration: 100, easing: Easing.out(Easing.quad), useNativeDriver: false }),
      Animated.timing(pulse, { toValue: 1, duration: 120, easing: Easing.out(Easing.quad), useNativeDriver: false }),
      Animated.timing(pulse, { toValue: 0.55, duration: 100, easing: Easing.inOut(Easing.quad), useNativeDriver: false }),
      Animated.timing(pulse, { toValue: 0, duration: 80, easing: Easing.in(Easing.quad), useNativeDriver: false }),
    ]).start();

    spark.stopAnimation();
    spark.setValue(0);
    Animated.sequence([
      Animated.timing(spark, { toValue: 1, duration: 130, easing: Easing.out(Easing.quad), useNativeDriver: true }),
      Animated.timing(spark, { toValue: 0, duration: 300, easing: Easing.in(Easing.quad), useNativeDriver: true }),
    ]).start();
  };

  const handleFocus = () => {
    setFocused(true);
    Animated.timing(focusValue, { toValue: 1, duration: 200, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
    onFocus?.();
  };

  const handleBlur = () => {
    setFocused(false);
    Animated.timing(focusValue, { toValue: 0, duration: 240, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
    onBlur?.();
  };

  const onFrameLayout = (event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.width;
    if (Math.abs(next - width) > 0.5) setWidth(next);
  };

  /* Caret x, estimated: the content's start plus an average glyph advance,
     clamped so a long value keeps the glow inside the field. */
  const caretX = (() => {
    const contentStart = 14 + (icon ? 27 : 0);
    if (width <= 0) return contentStart + 8;
    const travel = Math.max(0, width - contentStart - 26);
    return contentStart + Math.min(value.length * 8.1, travel);
  })();

  const baseBorder = error
    ? COLORS.danger
    : isDark
      ? AUTH.inputRest
      : "rgba(22,23,44,0.12)";
  const iconColor = error ? COLORS.danger : focused ? COLORS.cyan : COLORS.subtle;

  return (
    <View style={[styles.host, style]}>
      {label ? <Text style={styles.label}>{label}</Text> : null}

      <View ref={frameRef} style={styles.frameWrap} onLayout={onFrameLayout}>
        {/* Focus halo — outside the frame, so it can glow past the border. */}
        <Animated.View
          pointerEvents="none"
          style={[
            styles.halo,
            {
              borderRadius: cornerRadius + 5,
              borderColor: isDark ? AUTH.inputFocusHalo : "rgba(109,63,224,0.14)",
              opacity: focusValue,
            },
          ]}
        />

        <BlurView
          intensity={GLASS_LEVELS.subtle.blurIntensity}
          experimentalBlurMethod={BLUR_METHOD}
          tint={GLASS.tint}
          style={[
            styles.frame,
            compact && styles.frameCompact,
            {
              borderRadius: cornerRadius,
              borderWidth: 1,
              borderColor: baseBorder,
              backgroundColor: fieldFill(focused, isDark),
            },
            !editable && styles.disabled,
          ]}
        >
          {/* The violet wash that arrives with focus. */}
          <Animated.View
            pointerEvents="none"
            style={[
              styles.tint,
              {
                borderRadius: cornerRadius,
                backgroundColor: isDark ? AUTH.inputFocusTint : "rgba(109,63,224,0.06)",
                opacity: focusValue,
              },
            ]}
          />

          <View style={[styles.inner, compact && styles.innerCompact, multiline && styles.innerMultiline]}>
            {icon ? (
              <Ionicons
                name={icon}
                size={17}
                color={iconColor}
                style={multiline ? styles.iconMultiline : undefined}
              />
            ) : null}

            <TextInput
              ref={inputRef}
              value={value}
              onChangeText={handleChange}
              onFocus={handleFocus}
              onBlur={handleBlur}
              placeholder={placeholder}
              placeholderTextColor={placeholderTextColor ?? (isDark ? AUTH.placeholderOnAuth : COLORS.placeholder)}
              secureTextEntry={secure}
              multiline={multiline}
              editable={editable}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardAppearance={isDark ? "dark" : "light"}
              selectionColor={COLORS.cyan}
              accessibilityLabel={rest.accessibilityLabel ?? label}
              style={[styles.input, compact && styles.inputCompact, multiline && styles.inputMultiline, inputStyle]}
              {...rest}
            />

            {wantsReveal ? (
              <Pressable
                onPress={() => setRevealed((current) => !current)}
                hitSlop={10}
                style={styles.reveal}
                accessibilityRole="button"
                accessibilityLabel={revealed ? "Hide password" : "Show password"}
              >
                <Ionicons
                  name={revealed ? "eye-off-outline" : "eye-outline"}
                  size={17}
                  color={focused ? COLORS.cyan : COLORS.subtle}
                />
              </Pressable>
            ) : (
              rightAccessory
            )}
          </View>
        </BlurView>

        {/* Focus ring: the border's gradient-coloured state. */}
        <Animated.View
          pointerEvents="none"
          style={[
            styles.ring,
            {
              borderRadius: cornerRadius + 1,
              borderColor: isDark ? AUTH.inputFocusRing : "rgba(109,63,224,0.55)",
              opacity: focusValue,
            },
          ]}
        />

        {/* Typing burst ring — the 400ms violet→cyan→violet sweep. */}
        <Animated.View
          pointerEvents="none"
          style={[styles.ring, styles.burstRing, { borderRadius: cornerRadius + 1, borderColor: burstColor }]}
        />

        {/* The bottom edge lit while the field holds focus: gradient, so the
            border's focus state reads as the same material as the buttons. */}
        <Animated.View
          pointerEvents="none"
          style={[styles.barWrap, { opacity: focusValue, borderRadius: 2 }]}
        >
          <LinearGradient
            colors={[AUTH.cyan, AUTH.purple]}
            start={{ x: 0, y: 0.5 }}
            end={{ x: 1, y: 0.5 }}
            style={styles.bar}
          />
        </Animated.View>

        {/* …and the same edge flaring brighter on each keystroke. */}
        <Animated.View
          pointerEvents="none"
          style={[styles.barWrap, styles.burstBar, { opacity: burstBarOpacity, borderRadius: 3 }]}
        >
          <LinearGradient
            colors={[AUTH.cyan, "#ffffff", AUTH.purple]}
            start={{ x: 0, y: 0.5 }}
            end={{ x: 1, y: 0.5 }}
            style={styles.bar}
          />
        </Animated.View>

        {/* Caret burst. Quiet on secure fields — see the header. */}
        {wantsCaret && effectOn ? (
          <>
            <Animated.View
              pointerEvents="none"
              style={[
                styles.sparkHalo,
                {
                  left: caretX - 17,
                  backgroundColor: isDark ? "rgba(34,211,238,0.30)" : "rgba(109,63,224,0.24)",
                  opacity: haloOpacity,
                  transform: [{ scale: haloScale }],
                },
              ]}
            />
            <Animated.View
              pointerEvents="none"
              style={[
                styles.spark,
                {
                  left: caretX - 6,
                  backgroundColor: isDark ? AUTH.cyan : "#6D3FE0",
                  opacity: sparkOpacity,
                  transform: [{ scale: sparkScale }],
                },
              ]}
            />
          </>
        ) : null}
      </View>

      {error ? (
        <Text style={styles.errorText} accessibilityRole="alert">
          {error}
        </Text>
      ) : hint ? (
        <Text style={styles.hint}>{hint}</Text>
      ) : null}
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    host: {
      /* Gap between label, field and message is each element's own margin, so a
         field with no label still lines up with one that has. */
    },
    label: {
      color: COLORS.textSoft,
      fontSize: 13,
      fontWeight: "600",
      letterSpacing: 0,
      marginBottom: 7,
      marginLeft: 0,
    },
    frameWrap: {
      /* Not clipped: the halo, the caret burst and the edge bar all sit a pixel
         or two outside the field on purpose. */
    },
    frame: {
      overflow: "hidden",
    },
    frameCompact: {
      borderRadius: 999,
    },
    /* Multiline changes the geometry of the inner row and the TextInput, not the
       frame's radius — that comes from the `radius` prop, so a form can ask for
       a rounder multiline field (Field passes RADIUS.xl) without this fighting it. */
    disabled: { opacity: 0.6 },
    tint: {
      ...StyleSheet.absoluteFillObject,
    },
    inner: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingHorizontal: 14,
      minHeight: 50,
    },
    innerCompact: {
      minHeight: 42,
      paddingHorizontal: 12,
      gap: 8,
    },
    innerMultiline: {
      alignItems: "flex-start",
      minHeight: 110,
      paddingTop: 4,
    },
    iconMultiline: {
      marginTop: 16,
    },
    input: {
      flex: 1,
      color: COLORS.text,
      fontSize: 15.5,
      fontWeight: "500",
      paddingVertical: 13,
      includeFontPadding: false,
    },
    inputCompact: {
      paddingVertical: 0,
      fontSize: 15,
    },
    inputMultiline: {
      minHeight: 110,
      textAlignVertical: "top",
      paddingTop: 14,
    },
    reveal: {
      paddingHorizontal: 2,
      paddingVertical: 6,
    },
    ring: {
      position: "absolute",
      top: -1,
      left: -1,
      right: -1,
      bottom: -1,
      borderWidth: 1.4,
    },
    burstRing: {
      borderWidth: 1.8,
    },
    halo: {
      position: "absolute",
      top: -5,
      left: -5,
      right: -5,
      bottom: -5,
      borderWidth: 5,
    },
    barWrap: {
      position: "absolute",
      bottom: -1,
      left: 12,
      right: 12,
      height: 2,
      overflow: "hidden",
    },
    burstBar: {
      bottom: -2,
      left: 24,
      right: 24,
      height: 3,
    },
    bar: {
      flex: 1,
    },
    spark: {
      position: "absolute",
      bottom: -6,
      width: 12,
      height: 12,
      borderRadius: 6,
    },
    sparkHalo: {
      position: "absolute",
      bottom: -13,
      width: 34,
      height: 34,
      borderRadius: 17,
    },
    errorText: {
      color: COLORS.danger,
      fontSize: 12.5,
      marginTop: 6,
      marginLeft: 4,
      fontWeight: "600",
      lineHeight: 17,
    },
    hint: {
      color: COLORS.subtle,
      fontSize: 12,
      marginTop: 6,
      marginLeft: 4,
      fontWeight: "600",
      lineHeight: 16,
    },
  });
