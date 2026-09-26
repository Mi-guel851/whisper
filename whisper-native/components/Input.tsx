import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import type { ReactNode } from "react";
import type { KeyboardTypeOptions, StyleProp, ViewStyle } from "react-native";

import { GlowInput } from "@/components/ui/GlowInput";
import { RADIUS } from "@/lib/theme";

/**
 * WHISPER NATIVE 2.0 — Glass Inputs (Spec §5, §12, §32)
 * Level 1 (subtle): high transparency, low/moderate blur, thin border
 * Focus: cyan border — the only place accent appears outside a button.
 * Premium, native keyboard behavior, accessible focus states.
 *
 * WHY THIS FILE IS NOW MOSTLY A SIGNPOST
 *
 * `Field` and `SearchField` are the app's two text inputs, and both are thin
 * wrappers over `components/ui/GlowInput` — the field that reacts to being typed
 * in (border sweep, caret burst, gradient focus ring). The website gets that
 * effect from one global emitter (`components/TypingSparks`) hanging off
 * `document`; React Native has no document-level input event, so the equivalent
 * of "one emitter, every field" is one component that every field already goes
 * through. Delegating here means the thirty-odd fields across the app — chat
 * composer, feed search, coin tip, support form — all have it, with no screen
 * touched and no wrapper per field.
 *
 * Both wrappers keep their old signatures exactly, including the level-1 glass
 * frame and the 18px radius the rest of the app is laid out against; only the
 * auth screens ask for the tighter 14px of the brief.
 */
export function Field({
  label,
  icon,
  value,
  onChangeText,
  placeholder,
  secureTextEntry = false,
  keyboardType,
  autoCapitalize = "none",
  autoComplete,
  multiline = false,
  maxLength,
  editable = true,
  error,
  style,
  onSubmitEditing,
  returnKeyType,
  blurOnSubmit,
}: {
  label?: string;
  icon?: keyof typeof Ionicons.glyphMap;
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  secureTextEntry?: boolean;
  keyboardType?: KeyboardTypeOptions;
  autoCapitalize?: "none" | "sentences" | "words" | "characters";
  autoComplete?: "email" | "password" | "username" | "name" | "off";
  multiline?: boolean;
  maxLength?: number;
  editable?: boolean;
  error?: string | null;
  style?: StyleProp<ViewStyle>;
  onSubmitEditing?: () => void;
  returnKeyType?: "done" | "next" | "go" | "send" | "search";
  blurOnSubmit?: boolean;
}) {
  return (
    <GlowInput
      label={label}
      icon={icon}
      value={value}
      onChangeText={onChangeText}
      placeholder={placeholder}
      secureTextEntry={secureTextEntry}
      keyboardType={keyboardType}
      autoCapitalize={autoCapitalize}
      autoComplete={autoComplete}
      multiline={multiline}
      maxLength={maxLength}
      editable={editable}
      error={error}
      style={style}
      onSubmitEditing={onSubmitEditing}
      returnKeyType={returnKeyType}
      blurOnSubmit={blurOnSubmit}
      /* The app's fields have always been 18px; only the auth kit is 14px. */
      radius={multiline ? RADIUS.xl : RADIUS.lg}
      /* Screens that wanted a reveal toggle drew their own, beside the field —
         keep that exactly as it was rather than growing an eye inside it. */
      revealToggle={false}
      importantForAutofill="yes"
    />
  );
}

export function SearchField({
  value,
  onChangeText,
  placeholder = "Search",
  style,
  radius,
  rightAccessory,
}: {
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  style?: StyleProp<ViewStyle>;
  /** Corner radius override — the web's search wells are rounded-2xl (16). */
  radius?: number;
  /** Trailing content inside the field (e.g. a clear button). */
  rightAccessory?: ReactNode;
}) {
  return (
    <GlowInput
      compact
      icon="search"
      value={value}
      onChangeText={onChangeText}
      placeholder={placeholder}
      returnKeyType="search"
      autoCorrect={false}
      autoCapitalize="none"
      style={style}
      radius={radius}
      rightAccessory={rightAccessory}
      /* Search inputs are sparkable on the web too; keep the native field in
        sync with the site's global typing emitter. */
      caretGlow
    />
  );
}
