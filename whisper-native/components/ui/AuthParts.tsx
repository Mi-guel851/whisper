import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { AuthIcon } from "./AuthIcons";
import { StyleSheet, Text, View, useWindowDimensions, type StyleProp, type ViewStyle } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";

import { COLORS, GLASS, GLASS_LEVELS, RADIUS, useStyles } from "@/lib/theme";
import { useOnAuthSurface } from "./AuthGlass";
import { useAuthChrome } from "@/lib/useAuthChrome";
import { LinearGradient } from "expo-linear-gradient";
import { AUTH } from "./tokens";
import { authLayoutForWidth } from "./authLayout";

/**
 * AUTH PARTS — the pieces an auth screen is assembled from, besides the shell.
 *
 * Every one of these exists because the brief for the auth screens is a
 * *hierarchy*, not a layout: the same heading sizes, the same "or" divider, the
 * same gradient link in the swap line, the same banner for an error, on every
 * screen. Keeping them here is what stops Login and Forgot Password from
 * drifting a font size apart the next time either is touched — the same argument
 * `components/glass/index.tsx` makes for the app's cards.
 *
 * Gradient links are a row of `GradientText` + `Text`, not nested `<Text>`:
 * gradient text is a `MaskedView`, which is a view and cannot live inside a text
 * run. The row wraps, so a long line still centres correctly on a small phone.
 */

/* ------------------------------------------------------------------ */
/* Heading                                                             */
/* ------------------------------------------------------------------ */

export function AuthHeading({
  title,
  subtitle,
  size = AUTH.titleSize,
  align = "left",
  style,
}: {
  title: string;
  subtitle?: string;
  /** 22 for a form, 24 for the screen a user lands on first. */
  size?: number;
  align?: "left" | "center";
  style?: StyleProp<ViewStyle>;
}) {
  const styles = useStyles(makeStyles);
  const onAuth = useOnAuthSurface();
  const layout = authLayoutForWidth(useWindowDimensions().width);
  const titleSize = onAuth && size === AUTH.titleSizeLarge ? layout.titleSize : size;
  return (
    <View style={[align === "center" && styles.centered, style]}>
      <Text accessibilityRole="header" style={[styles.title, onAuth && styles.titleOnAuth, { fontSize: titleSize, lineHeight: titleSize * 1.08, ...(onAuth ? { letterSpacing: titleSize * -0.035 } : {}) }, align === "center" && styles.centeredText]}>
        {title}
      </Text>
      {subtitle ? (
        <Text style={[styles.subtitle, onAuth && styles.subtitleOnAuth, align === "center" && styles.centeredText]}>{subtitle}</Text>
      ) : null}
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Divider                                                             */
/* ------------------------------------------------------------------ */

/** The thin rule with "or" in the middle, between the two doors. */
export function AuthDivider({ label = "or", style }: { label?: string; style?: StyleProp<ViewStyle> }) {
  const styles = useStyles(makeStyles);
  const onAuth = useOnAuthSurface();
  return (
    <View style={[styles.dividerRow, style]}>
      <View style={[styles.dividerLine, onAuth && styles.dividerLineOnAuth]} />
      <Text style={[styles.dividerLabel, onAuth && styles.dividerLabelOnAuth]}>{label}</Text>
      <View style={[styles.dividerLine, onAuth && styles.dividerLineOnAuth]} />
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Swap line                                                           */
/* ------------------------------------------------------------------ */

/**
 * "Already have an account? **Login**" — the link in gradient text, because it
 * is the way off this screen and should read as the same material as a CTA.
 */
export function AuthSwap({
  text,
  linkLabel,
  onPress,
  style,
}: {
  text: string;
  linkLabel: string;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const styles = useStyles(makeStyles);
  const onAuth = useOnAuthSurface();
  return (
    <View style={[styles.swapRow, onAuth && styles.rowLeft, style]}>
      <Text style={[styles.swapText, onAuth && styles.swapTextOnAuth]}>{text}</Text>
      <Pressable onPress={onPress} hitSlop={8} accessibilityRole="link" accessibilityLabel={linkLabel}>
        <Text style={styles.swapLink}>
          {linkLabel}
        </Text>
      </Pressable>
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Terms                                                               */
/* ------------------------------------------------------------------ */

/**
 * The consent line, tiny and centred, with gradient links.
 *
 * Both documents open **in the app** (`/legal?slug=…`) rather than in a browser:
 * the text is the web's own, extracted verbatim into `lib/legal.ts`, and leaving
 * the app to read the terms you are about to agree to is a worse journey than
 * the one the complete-profile consent tick already uses.
 */
export function TermsLine({
  onTerms,
  onPrivacy,
  lead = "By signing up you agree to our ",
  termsLabel = "Terms of Service",
  privacyLabel = "Privacy Policy",
  style,
}: {
  onTerms: () => void;
  onPrivacy: () => void;
  lead?: string;
  termsLabel?: string;
  privacyLabel?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const styles = useStyles(makeStyles);
  const onAuth = useOnAuthSurface();
  return (
    <View style={[styles.termsRow, onAuth && styles.rowLeft, style]}>
      <Text style={[styles.termsText, onAuth && styles.termsTextOnAuth]}>{lead}</Text>
      <Pressable onPress={onTerms} hitSlop={6} accessibilityRole="link" accessibilityLabel={termsLabel}>
        <Text style={styles.termsLink}>
          {termsLabel}
        </Text>
      </Pressable>
      <Text style={[styles.termsText, onAuth && styles.termsTextOnAuth]}> and </Text>
      <Pressable onPress={onPrivacy} hitSlop={6} accessibilityRole="link" accessibilityLabel={privacyLabel}>
        <Text style={styles.termsLink}>
          {privacyLabel}
        </Text>
      </Pressable>
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Banners                                                             */
/* ------------------------------------------------------------------ */

export type AuthBannerTone = "error" | "info" | "warning";

/**
 * Inline error / notice. Never an alert: an alert on an auth screen is a
 * interruption for something the user can read in place, and it hides the field
 * that caused it.
 */
export function AuthBanner({
  tone = "error",
  children,
  icon,
  style,
}: {
  tone?: AuthBannerTone;
  children: string;
  icon?: keyof typeof Ionicons.glyphMap;
  style?: StyleProp<ViewStyle>;
}) {
  const styles = useStyles(makeStyles);
  const palette =
    tone === "error"
      ? { bg: "rgba(239,68,68,0.10)", border: "rgba(239,68,68,0.22)", text: COLORS.danger, glyph: COLORS.danger }
      : tone === "warning"
        ? { bg: "rgba(245,158,11,0.10)", border: "rgba(245,158,11,0.28)", text: COLORS.warning, glyph: COLORS.warning }
        : { bg: "rgba(34,211,238,0.08)", border: "rgba(34,211,238,0.20)", text: COLORS.cyan, glyph: COLORS.cyan };

  const name = icon ?? (tone === "error" ? "alert-circle" : tone === "warning" ? "construct-outline" : "information-circle-outline");

  return (
    <View
      style={[styles.banner, { backgroundColor: palette.bg, borderColor: palette.border }, style]}
      accessibilityRole={tone === "error" ? "alert" : undefined}
    >
      <Ionicons name={name} size={16} color={palette.glyph} style={styles.bannerIcon} />
      <Text style={[styles.bannerText, { color: palette.text }]}>{children}</Text>
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Back                                                                */
/* ------------------------------------------------------------------ */

/** Top-left way back: the site's `.auth-back` glass circle. The destination
 *  stays in the accessible name; the circle itself carries no caption. */
export function AuthBackButton({
  label = "Back",
  onPress,
  style,
}: {
  label?: string;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const styles = useStyles(makeStyles);
  const chrome = useAuthChrome();
  return (
    <Pressable
      /* No tick here on purpose: the app's other back buttons (legal, help,
         support, feedback, favorites) navigate silently, and a back chevron that
         buzzes while nothing else in the app does is an inconsistency, not a
         nicety. Haptics belong to the CTAs — `AuthButton` fires one on every
         press, through `vibrate("tap")`, which is impactAsync(Light) on iOS and
         CLOCK_TICK on Android, and is switched off by the user's own haptics
         setting. */
      onPress={onPress}
      hitSlop={12}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.back, pressed && styles.backPressed, style]}
    >
      <View style={[styles.backCircle, chrome.solid && styles.backCircleSolid]}>
        <AuthIcon name="chevron-left" size={20} color={AUTH.backIcon} />
      </View>
    </Pressable>
  );
}

/* ------------------------------------------------------------------ */
/* Picker field                                                        */
/* ------------------------------------------------------------------ */

/**
 * A pressable that looks exactly like a `GlowInput` — for the choices that are
 * not text (the country picker on complete-profile). A select that does not
 * match the fields beside it reads as a different form.
 */
export function PickerField({
  label,
  value,
  leading,
  onPress,
  placeholder,
  icon = "chevron-down",
  style,
}: {
  label?: string;
  value: string;
  /** Emoji flag, or any short leading node. */
  leading?: string;
  onPress: () => void;
  placeholder?: string;
  icon?: keyof typeof Ionicons.glyphMap;
  style?: StyleProp<ViewStyle>;
}) {
  const styles = useStyles(makeThemedStyles);
  const onAuth = useOnAuthSurface();
  const chrome = useAuthChrome();
  return (
    <View style={style}>
      {label ? <Text style={[styles.label, onAuth && styles.labelOnAuth]}>{label}</Text> : null}
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={label ? `${label}: ${value}` : value}
        style={({ pressed }) => [styles.picker, onAuth && styles.pickerOnAuth, onAuth && chrome.solid && { borderWidth: 1.5 }, pressed && styles.pickerPressed]}
      >
        {leading ? <Text style={styles.pickerLeading}>{leading}</Text> : null}
        <Text style={[styles.pickerValue, onAuth && styles.pickerValueOnAuth, !value && styles.pickerPlaceholder, onAuth && !value && styles.pickerPlaceholderOnAuth]} numberOfLines={1}>
          {value || placeholder || "Select"}
        </Text>
        <Ionicons name={icon} size={16} color={onAuth ? AUTH.iconOnAuth : COLORS.subtle} />
      </Pressable>
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Step chips + link preview (web .auth-steps / .auth-link-preview)    */
/* ------------------------------------------------------------------ */

/** 1 Username · 2 Recovery phrase · 3 New password — decorative progress
    copy; the fields below carry the accessible names. */
export function AuthSteps({ steps, style }: { steps: readonly string[]; style?: StyleProp<ViewStyle> }) {
  const styles = useStyles(makeStyles);
  const chrome = useAuthChrome();
  return (
    <View style={[styles.stepsRow, style]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {steps.map((step, index) => (
        <View key={step} style={[styles.stepChip, { backgroundColor: AUTH.inputRest, borderColor: AUTH.inputHairline }]}>
          <LinearGradient colors={[...chrome.ctaColors]} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={styles.stepNumber}>
            <Text style={[styles.stepNumberText, { color: chrome.ctaText }]}>{index + 1}</Text>
          </LinearGradient>
          <Text style={[styles.stepText, { color: AUTH.subtitleOnAuth }]}>{step}</Text>
        </View>
      ))}
    </View>
  );
}

/** "Your link: whi-sper.me/@username" under the username field. */
export function AuthLinkPreview({ username, style }: { username: string; style?: StyleProp<ViewStyle> }) {
  const styles = useStyles(makeStyles);
  const chrome = useAuthChrome();
  if (!username) return null;
  return (
    <Text style={[styles.linkPreview, { color: chrome.solid ? "#6ee7b7" : AUTH.successOnAuth }, style]}>
      <Text style={styles.linkPreviewLead}>Your link: </Text>
      {`whi-sper.me/@${username}`}
    </Text>
  );
}

/* ------------------------------------------------------------------ */
/* Styles                                                              */
/* ------------------------------------------------------------------ */

const makeStyles = () => StyleSheet.create({
  centered: { alignItems: "center" },
  rowLeft: { justifyContent: "flex-start" },
  centeredText: { textAlign: "center" },

  title: {
    color: COLORS.text,
    fontWeight: "800",
    letterSpacing: -0.4,
    lineHeight: 30,
  },
  titleOnAuth: { color: AUTH.textOnAuth },
  subtitle: {
    color: COLORS.textSoft,
    opacity: 0.75,
    fontSize: 15.5,
    fontWeight: "500",
    lineHeight: 24,
    marginTop: 10,
  },
  subtitleOnAuth: { color: AUTH.subtitleOnAuth, opacity: 1, fontWeight: "400" },

  dividerRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  dividerLine: {
    flex: 1,
    height: StyleSheet.hairlineWidth,
    backgroundColor: COLORS.border,
  },
  dividerLineOnAuth: { backgroundColor: AUTH.dividerOnAuth, height: 1 },
  dividerLabel: {
    color: COLORS.muted,
    fontSize: 12,
    fontWeight: "600",
    textTransform: "lowercase",
    letterSpacing: 0.4,
  },
  dividerLabelOnAuth: { color: AUTH.dividerLabel, fontWeight: "500", textTransform: "none", letterSpacing: 0 },

  swapRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "center",
  },
  swapText: {
    color: COLORS.text,
    opacity: 0.55,
    fontSize: AUTH.subtitleSize + 0.5,
    fontWeight: "500",
  },
  swapTextOnAuth: { color: AUTH.footnoteOnAuth, opacity: 1 },
  swapLink: {
    fontSize: AUTH.subtitleSize + 0.5,
    fontWeight: "700",
    letterSpacing: -0.2,
    color: AUTH.link,
  },

  termsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "center",
  },
  termsText: {
    color: COLORS.subtle,
    fontSize: 11,
    lineHeight: 16,
  },
  termsTextOnAuth: { color: AUTH.footnoteOnAuth },
  termsLink: {
    fontSize: 11,
    fontWeight: "700",
    lineHeight: 16,
    letterSpacing: 0,
    color: AUTH.link,
  },

  stepsRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 18 },
  stepChip: {
    flexDirection: "row", alignItems: "center", gap: 7,
    borderWidth: 1, borderRadius: 999, paddingVertical: 6, paddingHorizontal: 13,
  },
  stepNumber: {
    width: 18, height: 18, borderRadius: 9,
    alignItems: "center", justifyContent: "center", overflow: "hidden",
  },
  stepNumberText: { fontSize: 11, fontWeight: "800", lineHeight: 14 },
  stepText: { fontSize: 13, fontWeight: "600" },
  linkPreview: { marginTop: 9, fontSize: 13.5, fontWeight: "600", color: "#6ee7b7" },
  linkPreviewLead: { color: AUTH.subtitleOnAuth, fontWeight: "500" },

  banner: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    padding: 12,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  bannerIcon: { marginTop: 1 },
  bannerText: { flex: 1, fontSize: 13, lineHeight: 18, fontWeight: "600" },

  back: {
    alignSelf: "flex-start",
  },
  backPressed: { opacity: 0.7 },
  /* `.auth-back`: 40px dark glass circle, not a white disc with a caption. */
  backCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.05)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
  },
  /* Web .auth-back redesign: 38pt solid #101016 disc, 0.16 hairline. */
  backCircleSolid: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: "#101016",
    borderColor: "rgba(255,255,255,0.16)",
  },
});

/** The picker mirrors `GlowInput`'s frame, so it has to follow the live theme
    the way that component does. */
const makeThemedStyles = () => {
  const isDark = GLASS.tint === "dark";
  const subtle = GLASS_LEVELS.subtle;

  return StyleSheet.create({
    label: {
      color: COLORS.muted,
      fontSize: 11,
      fontWeight: "700",
      textTransform: "uppercase",
      letterSpacing: 0.7,
      marginBottom: 7,
      marginLeft: 4,
    },
    labelOnAuth: { color: AUTH.textOnAuth, fontSize: 12.5, fontWeight: "600", textTransform: "none", letterSpacing: 0, marginBottom: 6, marginLeft: 0 },
    picker: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      minHeight: 50,
      paddingHorizontal: 14,
      borderRadius: AUTH.inputRadius,
      borderWidth: 1,
      borderColor: isDark ? AUTH.inputRest : "rgba(22,23,44,0.12)",
      backgroundColor: isDark ? subtle.backgroundDark : subtle.backgroundLight,
      overflow: "hidden",
    },
    pickerPressed: { opacity: 0.85 },
    pickerLeading: { fontSize: 18 },
    pickerOnAuth: {
      minHeight: 56,
      borderColor: AUTH.inputHairline,
      backgroundColor: AUTH.inputRest,
    },
    pickerValue: { flex: 1, color: COLORS.text, fontSize: 15.5, fontWeight: "600" },
    pickerValueOnAuth: { color: AUTH.textOnAuth },
    pickerPlaceholder: { color: COLORS.placeholder, fontWeight: "500" },
    pickerPlaceholderOnAuth: { color: AUTH.placeholderOnAuth },
  });
};
