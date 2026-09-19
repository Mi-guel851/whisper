import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import React, { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View, KeyboardAvoidingView, Platform } from "react-native";
import { BlurView } from "expo-blur";
import Animated, { FadeInDown } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AuthBackground, GlowInput } from "@/components/ui";
import { GhostMark } from "@/components/Logo";
import { COLORS, RADIUS, useStyles, GRADIENT_COLORS } from "@/lib/theme";

/**
 * WHISPER NATIVE 3.0 — Forgot Password Premium Rebuild
 */

export default function ForgotPassword() {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const [username, setUsername] = useState("");
  const [phrase, setPhrase] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");

  return (
    <View style={styles.root}>
      <AuthBackground />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView contentContainerStyle={[styles.scroll, { paddingTop: insets.top + 20 }]} showsVerticalScrollIndicator={false}>
          <Pressable onPress={() => router.back()} style={styles.backButton}>
             <Ionicons name="arrow-back" size={24} color="#FFFFFF" />
             <Text style={styles.backText}>Back to login</Text>
          </Pressable>

          <View style={styles.brand}>
             <View style={styles.logoRing}>
                <LinearGradient colors={GRADIENT_COLORS} style={StyleSheet.absoluteFill} />
                <View style={styles.logoInner}><GhostMark size={40} /></View>
             </View>
             <Text style={styles.title}>Whisper</Text>
             <Text style={styles.subtitle}>Recover it with your phrase</Text>
          </View>

          <Animated.View entering={FadeInDown.springify()} style={styles.cardWrap}>
             <BlurView intensity={70} tint="dark" style={styles.card}>
                <Text style={styles.cardTitle}>Reset password</Text>
                <Text style={styles.cardDesc}>Enter your username and the recovery phrase you saved when you created your account.</Text>

                <View style={styles.fields}>
                   <GlowInput label="USERNAME" value={username} onChangeText={setUsername} placeholder="your_username" autoCapitalize="none" />
                   <GlowInput label="RECOVERY PHRASE" value={phrase} onChangeText={setPhrase} placeholder="12 random words..." multiline />
                   <GlowInput label="NEW PASSWORD" value={password} onChangeText={setPassword} secureTextEntry />
                   <GlowInput label="CONFIRM PASSWORD" value={confirm} onChangeText={setConfirm} secureTextEntry />
                </View>

                <Pressable onPress={() => {}} style={styles.resetButton}>
                   <LinearGradient colors={GRADIENT_COLORS} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={StyleSheet.absoluteFill} />
                   <Ionicons name="shield-checkmark" size={18} color="#FFFFFF" />
                   <Text style={styles.resetText}>Reset password</Text>
                </Pressable>

                <Pressable onPress={() => router.back()} style={styles.noPhrase}>
                   <Text style={styles.noPhraseText}>No recovery phrase? <Text style={styles.link}>Back to login</Text></Text>
                </Pressable>
             </BlurView>
          </Animated.View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  root: { flex: 1, backgroundColor: "#000000" },
  scroll: { padding: 24, flexGrow: 1, justifyContent: "center" },
  backButton: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 32 },
  backText: { color: "rgba(255,255,255,0.6)", fontSize: 15, fontWeight: "600" },
  brand: { alignItems: "center", marginBottom: 32, gap: 12 },
  logoRing: { width: 84, height: 84, borderRadius: 42, padding: 3, alignItems: "center", justifyContent: "center" },
  logoInner: { width: 78, height: 78, borderRadius: 39, backgroundColor: "#000000", alignItems: "center", justifyContent: "center" },
  title: { color: "#FFFFFF", fontSize: 32, fontWeight: "900", letterSpacing: -1 },
  subtitle: { color: "rgba(255,255,255,0.5)", fontSize: 15, fontWeight: "600" },
  cardWrap: { borderRadius: 32, overflow: "hidden", borderWidth: 1, borderColor: "rgba(255,255,255,0.13)" },
  card: { padding: 24, backgroundColor: "rgba(255,255,255,0.07)" },
  cardTitle: { color: "#FFFFFF", fontSize: 20, fontWeight: "800", marginBottom: 8 },
  cardDesc: { color: "rgba(255,255,255,0.5)", fontSize: 13, lineHeight: 18, marginBottom: 24 },
  fields: { gap: 16 },
  resetButton: { height: 54, borderRadius: 16, overflow: "hidden", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, marginTop: 24 },
  resetText: { color: "#FFFFFF", fontSize: 16, fontWeight: "800" },
  noPhrase: { alignItems: "center", marginTop: 20 },
  noPhraseText: { color: "rgba(255,255,255,0.4)", fontSize: 13 },
  link: { color: COLORS.cyan, fontWeight: "700" },
});
