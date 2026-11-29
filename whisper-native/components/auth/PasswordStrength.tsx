import React from "react";
import { AuthIcon } from "@/components/ui/AuthIcons";
import { StyleSheet, Text, View } from "react-native";

import { checkPassword } from "@/lib/passwordStrength";
import { COLORS, useStyles } from "@/lib/theme";
import { AUTH } from "@/components/ui/tokens";
import { useOnAuthSurface } from "@/components/ui/AuthGlass";

/**
 * The live password checker — native twin of the web's
 * `components/auth/PasswordStrength.tsx`, on the same `checkPassword` rule.
 * Four-segment bar coloured by score, the word beside it, and the three
 * requirements ticked as they are met. Keeps its requirements visible so typing does not move the form.
 */
const BAR_COLOURS = ["#ef4444", "#ef4444", "#f59e0b", "#22c55e", "#22d3ee"];

export function PasswordStrength({ password }: { password: string }) {
  const styles = useStyles(makeStyles);
  const onAuth = useOnAuthSurface();
  const result = checkPassword(password);
  const colour = BAR_COLOURS[result.score];
  const rows = [
    { ok: result.checks.length, text: "At least 8 characters" },
    { ok: result.checks.letter, text: "Contains a letter" },
    { ok: result.checks.digit, text: "Contains a number" },
  ];
  return (
    <View style={styles.wrap} accessibilityLiveRegion="polite" accessibilityLabel={`Password strength ${result.label}`}>
      <View style={styles.barRow}>
        <View style={styles.bar}>
          {[0, 1, 2, 3].map((i) => (
            <View key={i} style={[styles.segment, { backgroundColor: i < result.score ? colour : onAuth ? "rgba(255,255,255,0.16)" : COLORS.border }]} />
          ))}
        </View>
        <Text style={[styles.label, { color: colour }]}>{password ? result.label : "Requirements"}</Text>
      </View>
      {rows.map((row) => (
        <View key={row.text} style={styles.row}>
          <AuthIcon name={row.ok ? "check" : "x"} size={12} strokeWidth={row.ok ? 3 : 2.5} color={row.ok ? COLORS.success : onAuth ? AUTH.footnoteOnAuth : COLORS.subtle} />
          <Text style={[styles.rowText, { color: row.ok ? COLORS.success : onAuth ? AUTH.footnoteOnAuth : COLORS.subtle }]}>{row.text}</Text>
        </View>
      ))}
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    wrap: { marginTop: 8, gap: 4 },
    barRow: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 2 },
    bar: { flex: 1, flexDirection: "row", gap: 4 },
    segment: { flex: 1, height: 4, borderRadius: 2 },
    label: { fontSize: 12, fontWeight: "700" },
    row: { flexDirection: "row", alignItems: "center", gap: 6 },
    rowText: { fontSize: 12, fontWeight: "600" },
  });
