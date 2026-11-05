import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { COLORS, RADIUS, useStyles } from "@/lib/theme";
import { verificationRequirements, type BlueVerificationEligibility } from "../../../shared/member-verification";

export function BlueEligibilityStatus({ eligibility }: { eligibility: BlueVerificationEligibility }) {
  const styles = useStyles(makeStyles);
  return <View style={styles.list} accessibilityLabel="Blue verification eligibility">
    {verificationRequirements(eligibility).map((item, index) => <View key={index} style={styles.row}>
      <Ionicons name={item.met ? "checkmark-circle" : "close-circle"} size={23} color={item.met ? COLORS.success : COLORS.danger} />
      <View style={styles.copy}>
        <Text style={styles.label} accessibilityLabel={`${item.met ? "Passed" : "Not met"}: ${item.label}`}>{item.label}</Text>
        <Text style={styles.detail}>{index === 0 ? "Whisper Premium and Whisper Gold both qualify. A paid plan does not award a badge." : "Existing recorded moderation violations are checked over the last seven days. Private records are never shown."}</Text>
      </View>
    </View>)}
  </View>;
}
const makeStyles = () => StyleSheet.create({
  list: { gap: 12, marginVertical: 16 },
  row: { flexDirection: "row", alignItems: "flex-start", gap: 12, padding: 15, borderRadius: RADIUS.md, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.card },
  copy: { flex: 1, gap: 5 },
  label: { color: COLORS.text, fontSize: 14, fontWeight: "700", lineHeight: 21 },
  detail: { color: COLORS.muted, fontSize: 12, lineHeight: 19 },
});
