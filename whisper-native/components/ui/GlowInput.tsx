import { usePopupChrome } from "@/lib/popupChrome";
import { PopupTextInput } from "@/components/PopupTextInput";
import Animated, { cancelAnimation, interpolateColor, useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";
import { useEffect } from "react";
import { SPRINGS, MOTION_DISTANCE } from "@/lib/springs";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { AuthIcon, authIconForIon } from "./AuthIcons";
import { BlurView } from "@/lib/safeBlur";
import { BLUR_METHOD, BLUR_REDUCTION_LIST } from "@/lib/blur";
import React, { useRef, useState } from "react";
import { StyleSheet, Text, TextInput, View, type StyleProp, type TextInputProps, type TextStyle, type ViewStyle } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";

import { emojiSafeLineHeight } from "@/lib/emojiFit";
import { COLORS, FLAT_TEXT, GLASS, GLASS_LEVELS, useStyles } from "@/lib/theme";
import { useAuthControlBlurMethod, useAuthFieldFill } from "./AuthGlass";
import { useAuthChrome } from "@/lib/useAuthChrome";
import { AUTH } from "./tokens";
import { emitInputFocus } from "@/lib/keyboardLift";
import { emitSparkAtCaret } from "@/lib/typingCaret";
import { useReducedMotion } from "./useReducedMotion";

const AnimatedBlurView = Animated.createAnimatedComponent(BlurView);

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
 * Cubes burst off the caret through the root `TypingSparks` layer. That is the
 * only typing motion. The field border stays put, and the letters keep their
 * normal colour — no sweep, no glowing caret, no lit edge.
 *
 * DELIBERATELY QUIET ON SECRETS
 *
 * Sparks are off for `secureTextEntry` fields: a burst that marks the caret is a
 * visible character count. `caretGlow` forces the sparks either way.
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
  /** Placeholder-only field, as the auth screens draw them: the label is
      kept for the accessibility name but not painted above the pill. */
  hideLabel?: boolean;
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
function fieldFill(isDark: boolean) {
  return isDark ? GLASS_LEVELS.subtle.backgroundDark : GLASS_LEVELS.subtle.backgroundLight;
}

export function GlowInput({
  value,
  onChangeText,
  onFocus,
  onBlur,
  label,
  hideLabel = false,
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
  const popupChrome=usePopupChrome();
  const InputComponent = PopupTextInput;
  const styles = useStyles(makeStyles);
  const reduced = useReducedMotion();
  const focusProgress = useSharedValue(0);
  useEffect(() => () => cancelAnimation(focusProgress), [focusProgress]);
  const isDark = GLASS.tint === "dark";
  /* The flow decides whether this field may mount a native blur surface; on its
     own (a field inside the app) it keeps the app-wide real-blur policy. */
  const blurMethod = useAuthControlBlurMethod(BLUR_METHOD);
  /* Inside the auth flow the field wears the web's film (5.5% white); elsewhere
     it keeps the app's neutral glass level. The auth ground is always dark, the
     way the web shell forces `data-surface="dark"`. A light-theme phone must
     not paint light ink or a light film onto that ground. */
  const authFill = useAuthFieldFill();
  useAuthChrome();
  const onAuth = authFill != null;
  const inkDark = isDark || onAuth;

  const [revealed, setRevealed] = useState(false);
  const frameRef = useRef<View | null>(null);
  const actualInputRef = useRef<TextInput | null>(null);

  const cornerRadius = radius ?? (compact ? 999 : AUTH.inputRadius);
  const secure = secureTextEntry && !revealed;
  const wantsReveal = revealToggle ?? (secureTextEntry && !rightAccessory);
  const wantsCaret = !secureTextEntry && (caretGlow ?? true);
  const effectOn = burst && editable && !reduced;

  const handleChange = (next: string) => {
    onChangeText(next);

    /* Cubes only. The border does not travel, and the glyphs do not light up. */
    if (effectOn && wantsCaret && next !== value) {
      emitSparkAtCaret(actualInputRef.current, inkDark ? AUTH.cyan : "#6D3FE0");
    }
  };

  const handleFocus = () => {
    focusProgress.value = reduced ? 1 : withSpring(1, SPRINGS.snappy);
    emitInputFocus();
    onFocus?.();
  };

  const handleBlur = () => {
    focusProgress.value = reduced ? 0 : withSpring(0, SPRINGS.snappy);
    onBlur?.();
  };

  /* The frame's edge is ONE hairline (web `.auth-input-wrap`: 12% white), not
     the fill itself — that hairline plus the inset highlight below is what makes
     the rectangle read as a material rather than a smudge of colour. */
  const baseBorder = error
    ? COLORS.danger
    : inkDark
      ? AUTH.inputHairline
      : "rgba(22,23,44,0.12)";
  const iconColor = error ? COLORS.danger : onAuth ? AUTH.iconOnAuth : COLORS.subtle;

  /* No focus scale/stroke jump on auth: one clean field, border merely
     brightens a step. (Scale + thick cyan border + Android's EditText
     underline drawable read as a double stroke while typing.) */
  const focusStyle = useAnimatedStyle(() => ({
    transform: [{ scale: onAuth || reduced ? 1 : 1 + (MOTION_DISTANCE.focus - 1) * focusProgress.value }],
  }));
  const borderStyle = useAnimatedStyle(() => ({ borderColor: interpolateColor(focusProgress.value, [0, 1], [baseBorder, error ? COLORS.danger : onAuth ? "rgba(255,255,255,0.34)" : COLORS.cyan]) }));
  const frameStyle = [
    styles.frame,
    compact && styles.frameCompact,
    {
      borderRadius: cornerRadius,
      borderWidth: popupChrome ? 0 : 1,
      borderColor: baseBorder,
      backgroundColor: authFill ? authFill.dark : fieldFill(isDark),
    },
    !editable && styles.disabled,
  ];

  /* The field's interior, shared by both frame branches below. */
  const fieldInner = (
    <View style={[styles.inner, onAuth && { gap: 16, paddingLeft: icon ? 18.4 : 16, paddingRight: wantsReveal ? 8 : 16 }, compact && styles.innerCompact, multiline && styles.innerMultiline]}>
      {icon ? (
        onAuth && authIconForIon(icon) ? (
          <AuthIcon name={authIconForIon(icon)!} size={18} color={iconColor} />
        ) : (
          <Ionicons
            name={icon}
            size={17}
            color={iconColor}
            style={multiline ? styles.iconMultiline : undefined}
          />
        )
      ) : null}

      <InputComponent
        ref={node => {
          actualInputRef.current = node ?? null;
          if (inputRef) (inputRef as React.MutableRefObject<TextInput | null>).current = node ?? null;
        }}
        value={value}
        onChangeText={handleChange}
        onFocus={handleFocus}
        onBlur={handleBlur}
        placeholder={placeholder}
        placeholderTextColor={placeholderTextColor ?? (inkDark ? AUTH.placeholderOnAuth : COLORS.placeholder)}
        secureTextEntry={secure}
        multiline={multiline}
        numberOfLines={multiline ? undefined : 1}
        textAlignVertical={multiline ? "top" : "center"}
        editable={editable}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardAppearance={inkDark ? "dark" : "light"}
        underlineColorAndroid="transparent"
        selectionColor={inkDark ? "rgba(255,255,255,0.28)" : "rgba(22,23,44,0.2)"}
        cursorColor={onAuth ? AUTH.textOnAuth : COLORS.text}
        accessibilityLabel={rest.accessibilityLabel ?? label}
        style={[styles.input, onAuth && styles.inputOnAuth, compact && styles.inputCompact, multiline && styles.inputMultiline, inputStyle, FLAT_TEXT]}
        {...rest}
      />

      {wantsReveal ? (
        <Pressable
          onPress={() => setRevealed((current) => !current)}
          hitSlop={10}
          style={[styles.reveal, onAuth && { paddingHorizontal: 8, paddingVertical: 8 }]}
          accessibilityRole="button"
          accessibilityLabel={revealed ? "Hide password" : "Show password"}
        >
          {onAuth ? (
            <AuthIcon
              name={revealed ? "eye-off" : "eye"}
              size={18}
              color={AUTH.iconOnAuth}
            />
          ) : (
            <Ionicons
              name={revealed ? "eye-off-outline" : "eye-outline"}
              size={17}
              color={COLORS.subtle}
            />
          )}
        </Pressable>
      ) : (
        rightAccessory
      )}
    </View>
  );

  return (
    <View style={[styles.host, style]}>
      {label && (onAuth || !hideLabel) ? <Text style={[styles.label, onAuth && { color: AUTH.textOnAuth, fontSize: 12.5, fontWeight: "600", lineHeight: 18, marginBottom: 6 }]}>{label}</Text> : null}

      <Animated.View ref={frameRef} style={[styles.frameWrap, focusStyle]}>
        {/* Inside the auth flow the policy is "none" (see AuthGlass): the field
            keeps its identical translucent frame with no native blur surface,
            which is the one thing the launch has not already proven on this
            device. Everywhere else in the app this is the real BlurView. */}
        {/* The light source: a single hairline along the top inside edge, the
            native twin of the web frame's inset highlight. Clipped by the
            frame's own radius, so it follows the 14px corner. */}
        {blurMethod === "none" ? (
          <Animated.View style={[frameStyle, borderStyle]}>
            <View pointerEvents="none" style={[styles.topHighlight, !inkDark && styles.topHighlightLight]} />
            {fieldInner}
          </Animated.View>
        ) : (
          <AnimatedBlurView
            intensity={GLASS_LEVELS.subtle.blurIntensity}
            blurMethod={blurMethod}
            blurReductionFactor={BLUR_REDUCTION_LIST}
            tint={inkDark ? "dark" : GLASS.tint}
            style={[frameStyle, borderStyle]}
          >
            <View pointerEvents="none" style={[styles.topHighlight, !inkDark && styles.topHighlightLight]} />
            {fieldInner}
          </AnimatedBlurView>
        )}
      </Animated.View>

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
    /* The inset top edge. One point, no blur, no glow: light, not gloss. */
    topHighlight: {
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
      height: 1,
      backgroundColor: AUTH.inputHighlight,
    },
    topHighlightLight: {
      backgroundColor: "rgba(255,255,255,0.9)",
    },
    frameCompact: {
      borderRadius: 999,
    },
    /* Multiline changes the geometry of the inner row and the TextInput, not the
       frame's radius — that comes from the `radius` prop, so a form can ask for
       a rounder multiline field (Field passes RADIUS.xl) without this fighting it. */
    disabled: { opacity: 0.6 },
    tint: {
      ...StyleSheet.absoluteFill,
    },
    inner: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingHorizontal: 16,
      minHeight: 56,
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
      minWidth: 0,
      backgroundColor: "transparent",
      borderWidth: 0,
      color: COLORS.text,
      fontSize: 15.5,
      lineHeight: emojiSafeLineHeight(15.5),
      fontWeight: "500",
      paddingVertical: 13,
      includeFontPadding: false,
    },
    inputOnAuth: { color: AUTH.textOnAuth, fontSize: 16, lineHeight: 24, includeFontPadding: true, paddingVertical: 14, minHeight: 56 },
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
