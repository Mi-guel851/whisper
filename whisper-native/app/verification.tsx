import React from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { router } from "expo-router";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { Screen } from "@/components/Screen";
import { VerificationCenter } from "@/components/membership/VerificationCenter";
import { COLORS, useStyles } from "@/lib/theme";

export default function VerificationRoute() {
  const styles = useStyles(makeStyles);
  return <Screen padded={false}><ScrollView contentContainerStyle={styles.content}><View style={styles.header}><Pressable accessibilityRole="button" accessibilityLabel="Back to Whisper Coins" onPress={() => router.push("/coins")} style={styles.back}><Ionicons name="arrow-back" size={21} color={COLORS.text} /></Pressable><Text style={styles.title}>Whisper verification</Text></View><VerificationCenter /></ScrollView></Screen>;
}
const makeStyles = () => StyleSheet.create({ content: { padding: 18, paddingBottom: 40, maxWidth: 760, width: "100%", alignSelf: "center" }, header: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 24 }, back: { padding: 8 }, title: { color: COLORS.text, fontSize: 17, fontWeight: "700" } });
