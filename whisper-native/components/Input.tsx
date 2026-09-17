import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import { useState } from "react";
import { StyleSheet, Text, TextInput, View, type KeyboardTypeOptions, type StyleProp, type ViewStyle } from "react-native";

import { COLORS, GLASS, GLASS_LEVELS, RADIUS, useStyles } from "@/lib/theme";

/**
 * WHISPER NATIVE 2.0 — Glass Inputs (Spec §5, §12, §32)
 * Level 1 (subtle): high transparency, low/moderate blur, thin border
 * Focus: cyan border — the only place accent appears outside a button.
 * Premium, native keyboard behavior, accessible focus states.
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
  const styles = useStyles(makeStyles);
  const [focused, setFocused] = useState(false);
  const isDark = GLASS.tint === "dark";
  const subtle = GLASS_LEVELS.subtle;

  return (
    <View style={style}>
      {label && <Text style={styles.label}>{label}</Text>}
      <BlurView
        intensity={subtle.blurIntensity}
        tint={GLASS.tint}
        style={[
          styles.frame,
          multiline && styles.frameMultiline,
          {
            borderColor: error ? COLORS.danger : focused ? COLORS.cyan : isDark ? subtle.borderDark : subtle.borderLight,
            backgroundColor: focused
              ? isDark
                ? "rgba(34,211,238,0.07)"
                : "rgba(109,63,224,0.06)"
              : isDark
                ? subtle.backgroundDark
                : subtle.backgroundLight,
          },
        ]}
      >
        <View style={styles.inner}>
          {icon && (
            <Ionicons
              name={icon}
              size={17}
              color={focused ? COLORS.cyan : COLORS.subtle}
              style={multiline ? styles.iconMultiline : undefined}
            />
          )}
          <TextInput
            value={value}
            onChangeText={onChangeText}
            placeholder={placeholder}
            placeholderTextColor={COLORS.placeholder}
            secureTextEntry={secureTextEntry}
            keyboardType={keyboardType}
            autoCapitalize={autoCapitalize}
            autoComplete={autoComplete as any}
            autoCorrect={false}
            multiline={multiline}
            maxLength={maxLength}
            editable={editable}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onSubmitEditing={onSubmitEditing}
            returnKeyType={returnKeyType}
            blurOnSubmit={blurOnSubmit}
            keyboardAppearance={GLASS.tint === "light" ? "light" : "dark"}
            selectionColor={COLORS.cyan}
            style={[styles.input, multiline && styles.inputMultiline]}
            // Prevent Android crash on secureTextEntry toggle by keeping stable key
            importantForAutofill="yes"
          />
        </View>
      </BlurView>
      {error && <Text style={styles.error}>{error}</Text>}
    </View>
  );
}

export function SearchField({
  value,
  onChangeText,
  placeholder = "Search",
  style,
}: {
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const styles = useStyles(makeStyles);
  const [focused, setFocused] = useState(false);
  const subtle = GLASS_LEVELS.subtle;
  const isDark = GLASS.tint === "dark";

  return (
    <BlurView
      intensity={subtle.blurIntensity}
      tint={GLASS.tint}
      style={[
        styles.searchFrame,
        {
          borderColor: focused ? COLORS.cyan : isDark ? subtle.borderDark : subtle.borderLight,
          backgroundColor: focused ? (isDark ? "rgba(34,211,238,0.06)" : "rgba(109,63,224,0.05)") : isDark ? subtle.backgroundDark : subtle.backgroundLight,
        },
        style,
      ]}
    >
      <Ionicons name="search" size={16} color={COLORS.subtle} />
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={COLORS.placeholder}
        autoCorrect={false}
        autoCapitalize="none"
        returnKeyType="search"
        keyboardAppearance={GLASS.tint === "light" ? "light" : "dark"}
        selectionColor={COLORS.cyan}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={styles.searchInput}
      />
    </BlurView>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    label: {
      color: COLORS.muted,
      fontSize: 11,
      fontWeight: "700",
      textTransform: "uppercase",
      letterSpacing: 0.7,
      marginBottom: 7,
      marginLeft: 4,
    },
    frame: {
      borderRadius: RADIUS.lg,
      borderWidth: 1,
      overflow: "hidden",
    },
    frameMultiline: { borderRadius: RADIUS.xl },
    inner: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingHorizontal: 14,
      minHeight: 50,
    },
    iconMultiline: { alignSelf: "flex-start", marginTop: 16 },
    input: {
      flex: 1,
      color: COLORS.text,
      fontSize: 15.5,
      fontWeight: "500",
      paddingVertical: 13,
      includeFontPadding: false as any,
    },
    inputMultiline: {
      minHeight: 110,
      textAlignVertical: "top",
      paddingTop: 14,
    },
    error: { color: COLORS.danger, fontSize: 12.5, marginTop: 6, marginLeft: 4, fontWeight: "600" },
    searchFrame: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      borderRadius: RADIUS.pill,
      borderWidth: 1,
      paddingHorizontal: 14,
      height: 42,
      overflow: "hidden",
    },
    searchInput: { flex: 1, color: COLORS.text, fontSize: 15, paddingVertical: 0, includeFontPadding: false as any },
  });
