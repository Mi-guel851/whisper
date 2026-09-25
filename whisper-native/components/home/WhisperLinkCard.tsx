import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import { LinearGradient } from "expo-linear-gradient";
import * as Clipboard from "expo-clipboard";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, Share, StyleSheet, Text, View } from "react-native";

import { GradientText } from "@/components/GradientText";
import { BLUR_METHOD } from "@/lib/blur";
import { apiBase } from "@/lib/feed";
import { vibrate } from "@/lib/haptics";
import { useSession } from "@/lib/session";
import { supabase } from "@/lib/supabase";
import { useToast } from "@/lib/toast";
import { COLORS, GLASS, GRADIENT_COLORS, GRADIENT_TEXT, useStyles } from "@/lib/theme";

/**
 * YOUR WHISPER LINK — the share card, ported from the web's `LinkCard`.
 *
 * The displayed path is the vanity form (`whisper.app/u/name` — the brand,
 * not the deployment host); the clipboard and the share sheet carry the real
 * URL. The button keeps its compact checkmark state, while the shared native
 * toast confirms the copy so the result is consistent with every other action.
 */
export function WhisperLinkCard({ username: usernameProp }: { username?: string | null }) {
  const styles = useStyles(makeStyles);
  const { userId } = useSession();
  const { showToast } = useToast();
  const [username, setUsername] = useState<string | null>(usernameProp ?? null);
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => { if (copiedTimer.current) clearTimeout(copiedTimer.current); }, []);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (usernameProp) {
        setUsername(usernameProp);
        return;
      }
      if (!userId) return;
      const { data } = await supabase.from("profiles").select("username").eq("id", userId).maybeSingle();
      if (!cancelled && data?.username) setUsername(data.username as string);
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [userId, usernameProp]);

  const link = username ? `${apiBase()}/u/${username}` : null;
  const displayPath = username ? `whisper.app/u/${username}` : null;

  const copyLink = useCallback(async () => {
    if (!link) return;
    vibrate("tap");
    try {
      await Clipboard.setStringAsync(link);
      setCopied(true);
      showToast("Link copied", { variant: "subtle" });
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(false), 1800);
    } catch {
      showToast("Couldn't copy that link.", { variant: "error" });
    }
  }, [link, showToast]);

  const shareLink = useCallback(async () => {
    if (!link) return;
    vibrate("tap");
    try {
      const result = await Share.share({ message: `Send me an anonymous whisper 👻 ${link}`, url: link });
      if (result.action === Share.sharedAction) showToast("Shared", { variant: "subtle" });
    } catch {
      /* The share sheet was dismissed — nothing to report. */
    }
  }, [link, showToast]);

  return (
    <BlurView intensity={GLASS.card.intensity} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={styles.card}>
      <View style={styles.inner}>
        <View style={styles.heading}>
          <Ionicons name="link-outline" size={13} color={COLORS.cyan} />
          <Text style={styles.headingText}>YOUR WHISPER LINK</Text>
        </View>
        <Text style={styles.tagline}>A little curiosity starts here.</Text>

        {displayPath ? (
          <View style={styles.linkRow}>
            <Ionicons name="link" size={15} color={COLORS.subtle} />
            <Text style={styles.linkText} numberOfLines={1}>{displayPath}</Text>
          </View>
        ) : null}

        <View style={styles.actions}>
          <Pressable style={styles.copyBtn} onPress={() => void copyLink()} disabled={!link} accessibilityRole="button" accessibilityLabel="Copy whisper link">
            <Ionicons name={copied ? "checkmark" : "copy-outline"} size={15} color={GRADIENT_TEXT[0]} />
            <GradientText style={styles.copyText}>{copied ? "Copied" : "Copy"}</GradientText>
          </Pressable>
          <Pressable style={styles.shareBtn} onPress={() => void shareLink()} disabled={!link} accessibilityRole="button" accessibilityLabel="Share whisper link">
            <LinearGradient colors={GRADIENT_COLORS} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={StyleSheet.absoluteFill} />
            <Ionicons name="share-social-outline" size={15} color={COLORS.contrast} />
            <Text style={styles.shareText}>Share</Text>
          </Pressable>
        </View>
      </View>
    </BlurView>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    card: {
      borderRadius: 24,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: GLASS.card.border,
      backgroundColor: GLASS.card.bg,
    },
    inner: { padding: 18, gap: 12 },
    heading: { flexDirection: "row", alignItems: "center", gap: 6 },
    headingText: { color: COLORS.cyan, fontSize: 11.5, fontWeight: "900", letterSpacing: 1.2 },
    tagline: { color: COLORS.text, fontSize: 17, fontWeight: "800" },
    linkRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: GLASS.border,
      backgroundColor: GLASS.input.bg,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    linkText: { color: COLORS.textSoft, fontSize: 13.5, fontWeight: "600", flex: 1 },
    actions: { flexDirection: "row", gap: 10 },
    copyBtn: {
      flex: 1,
      height: 46,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: COLORS.border,
      backgroundColor: COLORS.card,
      alignItems: "center",
      justifyContent: "center",
      flexDirection: "row",
      gap: 7,
    },
    copyText: { color: COLORS.text, fontSize: 14, fontWeight: "800" },
    shareBtn: {
      flex: 1,
      height: 46,
      borderRadius: 14,
      overflow: "hidden",
      alignItems: "center",
      justifyContent: "center",
      flexDirection: "row",
      gap: 7,
    },
    shareText: { color: COLORS.contrast, fontSize: 14, fontWeight: "800" },
  });
