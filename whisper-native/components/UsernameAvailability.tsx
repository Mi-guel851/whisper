import { StyleSheet, Text, View } from "react-native";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { Spinner } from "@/components/Spinner";
import { vibrate } from "@/lib/haptics";
import { COLORS, useStyles } from "@/lib/theme";
import { useAuthChrome } from "@/lib/useAuthChrome";
import type { UsernameAvailability as Availability } from "@/lib/usernameAvailability";

/**
 * The live line under a username field: checking / available / taken /
 * invalid / couldn't-check, plus tappable checked-available suggestions
 * when the name is taken. Announced as a live region; colours come from
 * the auth chrome or app palette so both dark themes stay readable.
 */
export function UsernameAvailability({
  availability,
  onPick,
  variant = "auth",
}: {
  availability: Availability;
  onPick: (username: string) => void;
  variant?: "auth" | "profile";
}) {
  const styles = useStyles(makeStyles);
  const chrome = useAuthChrome();
  const { status, message, suggestions } = availability;
  if (status === "idle") return null;

  const ink =
    status === "available"
      ? variant === "auth"
        ? chrome.successOnAuth
        : COLORS.success
      : status === "taken" || status === "invalid"
        ? COLORS.danger
        : variant === "auth"
          ? chrome.subtitleOnAuth
          : COLORS.muted;
  const chipInk = variant === "auth" ? chrome.link : COLORS.text;
  const chipBorder = variant === "auth" ? chrome.inputHairline : COLORS.border;

  return (
    <View accessibilityLiveRegion="polite">
      <View style={styles.line}>
        {status === "checking" ? (
          <Spinner size={14} color={ink} />
        ) : status === "available" ? (
          <Ionicons name="checkmark" size={14} color={ink} />
        ) : status === "taken" || status === "invalid" ? (
          <Ionicons name="close" size={14} color={ink} />
        ) : null}
        <Text style={[styles.message, { color: ink }]}>{message}</Text>
      </View>
      {status === "taken" && suggestions.length > 0 ? (
        <View style={styles.suggestions}>
          <Text style={[styles.tryLabel, { color: variant === "auth" ? chrome.subtitleOnAuth : COLORS.muted }]}>
            Try:
          </Text>
          {suggestions.map((suggestion) => (
            <Pressable
              key={suggestion}
              accessibilityRole="button"
              accessibilityLabel={`Use username ${suggestion}`}
              onPress={() => {
                vibrate("select");
                onPick(suggestion);
              }}
              style={[styles.chip, { borderColor: chipBorder }]}
            >
              <Text style={[styles.chipText, { color: chipInk }]}>@{suggestion}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    line: { flexDirection: "row", alignItems: "center", gap: 6 },
    message: { fontSize: 13, fontWeight: "600", flexShrink: 1 },
    suggestions: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      gap: 8,
      marginTop: 8,
    },
    tryLabel: { fontSize: 13, fontWeight: "500" },
    chip: {
      borderWidth: 1,
      borderRadius: 999,
      paddingHorizontal: 12,
      minHeight: 32,
      justifyContent: "center",
    },
    chipText: { fontSize: 13, fontWeight: "600" },
  });
