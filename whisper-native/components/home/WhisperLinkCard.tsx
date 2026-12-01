import { MotionPresence } from "@/components/SpringModal";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { useSignInGate } from "@/components/SignInPrompt";
import { LinearGradient } from "expo-linear-gradient";
import { FrostPanel } from "@/components/glass/FrostPanel";
import * as Clipboard from "expo-clipboard";
import { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import ShareMessageCard from "@/components/ShareMessageCard";

import { publicProfileLabel, publicProfileUrl } from "@/lib/publicUrls";
import { vibrate } from "@/lib/haptics";
import { useSession } from "@/lib/session";
import { supabase } from "@/lib/supabase";
import { useToast } from "@/lib/toast";
import { COLORS, GLASS, GRADIENT_COLORS, useStyles } from "@/lib/theme";

/**
 * YOUR WHISPER LINK — the dashboard's share card, ported from the web's
 * `LinkCard`.
 *
 *   eyebrow  "YOUR WHISPER LINK" in cyan, with the link glyph
 *   title    "A little curiosity starts here."
 *   field    `whi-sper.me/u/<name>` — the vanity form (the brand, not the
 *            deployment host). The clipboard and the share sheet carry the
 *            real URL.
 *   actions  Copy (settles into "Copied" with a check) and Share (brand ramp)
 *
 * The card is one flat, opaque surface with the edge-lit treatment painted as
 * a gradient rim; the web's live conic highlight is a browser effect, and the
 * native audit keeps cards off animated shadow/edge rasterisation.
 */
export function WhisperLinkCard({ username: usernameProp }: { username?: string | null }) {
  const styles = useStyles(makeStyles);
  const { userId } = useSession();
  const { gate, prompt, signedIn } = useSignInGate();
  const { showToast } = useToast();
  const [username, setUsername] = useState<string | null>(usernameProp ?? null);
  const [copied, setCopied] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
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

  const link = publicProfileUrl(username);
  const displayPath = username ? publicProfileLabel(username) : null;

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
    setShareOpen(true);
  }, [link, showToast]);

  return (
    <FrostPanel variant="prominent" style={styles.card}>
      {/* The edge light: a hairline ramp around one frosted surface. */}
      <LinearGradient
        colors={GRADIENT_COLORS}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        pointerEvents="none"
        style={styles.rim}
      />
      <View style={styles.inner}>
        <View style={styles.heading}>
          <Ionicons name="link-outline" size={14} color={COLORS.cyan} />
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
          <Pressable
            style={styles.copyBtn}
            onPress={() => gate("To share your whisper link", () => void copyLink())}
            disabled={signedIn && !link}
            accessibilityRole="button"
            accessibilityLabel="Copy whisper link"
          >
            <Ionicons name={copied ? "checkmark" : "copy-outline"} size={15} color={COLORS.textSoft} />
            <Text style={styles.copyText}>{copied ? "Copied" : "Copy"}</Text>
          </Pressable>
          <Pressable
            style={styles.shareBtn}
            onPress={() => gate("To share your whisper link", () => void shareLink())}
            disabled={signedIn && !link}
            accessibilityRole="button"
            accessibilityLabel="Share whisper link"
          >
            <LinearGradient colors={GRADIENT_COLORS} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={StyleSheet.absoluteFill} />
            <Ionicons name="share-social-outline" size={15} color={COLORS.contrast} />
            <Text style={styles.shareText}>Share</Text>
          </Pressable>
        </View>
      </View>
      {prompt}
      <MotionPresence>{shareOpen && link ? <ShareMessageCard message="" template="profile" shareUrl={link} onClose={() => setShareOpen(false)} /> : null}</MotionPresence>
    </FrostPanel>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    card: {
      borderRadius: 22,
      overflow: "hidden",
      borderWidth: 1,
      borderColor: GLASS.tint === "dark" ? "rgba(168, 85, 247, 0.28)" : "rgba(109, 63, 224, 0.18)",
      backgroundColor: GLASS.card.bg,
    },
    /* A 1px gradient frame: the outer card keeps its own opaque fill, this sits
       on top of the border box only. */
    rim: { position: "absolute", top: 0, left: 0, right: 0, height: 1, opacity: 0.9 },
    inner: { padding: 18, gap: 12 },
    heading: { flexDirection: "row", alignItems: "center", gap: 7 },
    headingText: { color: COLORS.cyan, fontSize: 11.5, fontWeight: "900", letterSpacing: 1.4 },
    tagline: { color: COLORS.text, fontSize: 19, fontWeight: "800", letterSpacing: -0.3 },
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
      height: 48,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: COLORS.border,
      backgroundColor: GLASS.buttonSecondary.bg,
      alignItems: "center",
      justifyContent: "center",
      flexDirection: "row",
      gap: 7,
    },
    copyText: { color: COLORS.text, fontSize: 14, fontWeight: "800" },
    shareBtn: {
      flex: 1,
      height: 48,
      borderRadius: 14,
      overflow: "hidden",
      alignItems: "center",
      justifyContent: "center",
      flexDirection: "row",
      gap: 7,
    },
    shareText: { color: COLORS.contrast, fontSize: 14, fontWeight: "800" },
  });
