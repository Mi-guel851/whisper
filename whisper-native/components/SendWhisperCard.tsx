import { KeyboardShift } from "@/components/KeyboardShift";
import { SparkTextInput } from "@/components/ui/SparkTextInput";
import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import { BLUR_METHOD } from "@/lib/blur";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";

import { Avatar } from "@/components/Avatar";
import { VerifiedBadge } from "@/components/profile/CoverBanner";
import { Screen } from "@/components/Screen";
import { ANON_MESSAGE_SUGGESTIONS } from "@/lib/anonMessageSuggestions";
import { apiBase } from "@/lib/feed";
import { vibrate } from "@/lib/haptics";
import { useSession } from "@/lib/session";
import { useToast } from "@/lib/toast";
import { supabase } from "@/lib/supabase";
import { CARD_SHADOW, COLORS, GLASS, useStyles } from "@/lib/theme";
import { fetchProfileVerified } from "@/lib/profile";
import { uploadImage, type LocalImage } from "@/lib/uploads";
import { sendWhisper, type SenderContext } from "@/lib/whispers";

const MESSAGE_LIMIT = 2000;

export type SendSubject = {
  id: string;
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
  bio: string | null;
  /** Server-computed live badge state, matching the shared profile flow. */
  verified: boolean;
};

/**
 * The recipient read, shared by the pop-up and the /whisper route so the two
 * can never drift apart.
 */
export function useSendSubject(username?: string, userId?: string) {
  const [subject, setSubject] = useState<SendSubject | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    (async () => {
      try {
        if (userId) {
          const { data } = await supabase
            .from("profiles")
            .select("id,username,display_name,avatar_url,bio")
            .eq("id", userId)
            .maybeSingle();
          const profile = (data as Omit<SendSubject, "verified"> | null) ?? null;
          const verified = profile?.username ? await fetchProfileVerified(profile.username) : false;
          if (alive) setSubject(profile ? { ...profile, verified } : null);
        } else if (username) {
          const { data } = await supabase
            .from("profiles")
            .select("id,username,display_name,avatar_url,bio")
            .eq("username", String(username).toLowerCase().replace(/^@/, ""))
            .maybeSingle();
          const profile = (data as Omit<SendSubject, "verified"> | null) ?? null;
          const verified = profile?.username ? await fetchProfileVerified(profile.username) : false;
          if (alive) setSubject(profile ? { ...profile, verified } : null);
        }
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [username, userId]);

  return { subject, loading };
}

/* --------------------------------------------------------------------------
 * THE TEMPLATE — the same glass container the web pop-up wears (the screenshot
 * this surface is cut to match): identity first (avatar with the ring, name,
 * @handle), the bio line, the "Send an anonymous message" label, the write
 * box, the dashed attach row and the gradient pill — one floating card.
 * ------------------------------------------------------------------------ */
export function SendWhisperCard({
  subject,
  onDismiss,
}: {
  subject: SendSubject;
  onDismiss?: () => void;
}) {
  const styles = useStyles(makeStyles);
  const { session, userId: myId } = useSession();
  const { showToast } = useToast();

  const [message, setMessage] = useState("");
  const [image, setImage] = useState<LocalImage | null>(null);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const placeholderIndexRef = useRef(Math.floor(Math.random() * ANON_MESSAGE_SUGGESTIONS.length));
  const [placeholderIndex, setPlaceholderIndex] = useState(placeholderIndexRef.current);
  const placeholderOpacity = useRef(new Animated.Value(1)).current;

  const contextRef = useRef<Promise<SenderContext> | null>(null);
  useEffect(() => {
    contextRef.current = (async (): Promise<SenderContext> => {
      const device =
        Platform.OS === "ios" ? "iPhone" : Platform.OS === "android" ? "Android device" : Platform.OS;
      try {
        const res = await fetch(`${apiBase()}/api/sender-context`);
        if (!res.ok) return { country: null, state: null, city: null, device };
        const data = (await res.json()) as Partial<SenderContext>;
        return {
          country: data.country ?? null,
          state: data.state ?? null,
          city: data.city ?? null,
          device,
        };
      } catch {
        return { country: null, state: null, city: null, device };
      }
    })();
    return () => {
      contextRef.current = null;
    };
  }, []);

  const rotatePlaceholder = useCallback(
    (randomize = false) => {
      if (message) return;
      const total = ANON_MESSAGE_SUGGESTIONS.length;
      let next = randomize
        ? Math.floor(Math.random() * total)
        : (placeholderIndexRef.current + 1) % total;
      if (total > 1 && next === placeholderIndexRef.current) next = (next + 1) % total;

      placeholderOpacity.stopAnimation();
      Animated.timing(placeholderOpacity, {
        toValue: 0,
        duration: 180,
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (!finished) return;
        placeholderIndexRef.current = next;
        setPlaceholderIndex(next);
        Animated.timing(placeholderOpacity, {
          toValue: 1,
          duration: 180,
          useNativeDriver: true,
        }).start();
      });
    },
    [message, placeholderOpacity]
  );

  useEffect(() => {
    if (message) {
      placeholderOpacity.stopAnimation();
      placeholderOpacity.setValue(0);
      return;
    }

    placeholderOpacity.setValue(1);
    const timer = setInterval(() => rotatePlaceholder(), 3500);
    return () => {
      clearInterval(timer);
      placeholderOpacity.stopAnimation();
    };
  }, [message, placeholderOpacity, rotatePlaceholder]);

  const pickImage = useCallback(async () => {
    if (image) {
      setImage(null);
      showToast("Photo removed", { variant: "subtle" });
      return;
    }
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      showToast("Photo access is off. Turn it on in your settings.", { variant: "warning" });
      return;
    }
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      quality: 0.85,
      allowsEditing: false,
    });
    if (picked.canceled || !picked.assets[0]) return;
    const asset = picked.assets[0];
    setImage({
      uri: asset.uri,
      mimeType: asset.mimeType ?? "image/jpeg",
      fileName: asset.fileName ?? `whisper-${Date.now()}.jpg`,
    });
  }, [image, showToast]);

  const send = useCallback(async () => {
    if (sending || sent) return;
    if (!message.trim() && !image) {
      showToast("Write something first — a whisper needs words or a photo.", { variant: "warning" });
      return;
    }
    if (myId && myId === subject.id) {
      showToast("That's you — whispers are for other people.", { variant: "warning" });
      return;
    }

    vibrate();
    setSending(true);
    try {
      const contextPromise = contextRef.current;
      const context = contextPromise ? await contextPromise : undefined;

      let imageUrl: string | null = null;
      if (image && session?.access_token) {
        setUploading(true);
        try {
          const uploaded = await uploadImage(image, `whisper/message-images/${subject.id}`, session.access_token);
          imageUrl = uploaded.url;
        } catch (error) {
          showToast(error instanceof Error ? error.message : "Couldn't upload that photo.", {
            variant: "error",
          });
          return;
        } finally {
          setUploading(false);
        }
      }

      const result = await sendWhisper({ recipientId: subject.id, message, imageUrl, context });
      if (!result.ok) {
        showToast(result.error, { variant: "error" });
        return;
      }
      vibrate();
      setSent(true);
      showToast("Sent anonymously", { variant: "success" });
    } finally {
      setSending(false);
    }
  }, [image, message, myId, sent, sending, session?.access_token, showToast, subject]);

  const name = subject.display_name?.trim() || subject.username || "Anonymous user";

  return (
    <View style={styles.card} pointerEvents="auto">
      <BlurView intensity={42} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={StyleSheet.absoluteFill} />
      <View style={styles.cardInner}>
        {sent ? (
          <View style={styles.done}>
            <View style={styles.doneMark}>
              <Ionicons name="checkmark" size={30} color={COLORS.cyan} />
            </View>
            <Text style={styles.doneTitle}>Sent!</Text>
            <Text style={styles.doneBody}>
              Completely anonymous — they&apos;ll never know it was you.
            </Text>
            <Pressable
              style={styles.doneButton}
              onPress={() => {
                setSent(false);
                setMessage("");
                setImage(null);
              }}
              accessibilityRole="button"
              accessibilityLabel="Send another"
            >
              <Text style={styles.doneButtonText}>Send another</Text>
            </Pressable>
            {onDismiss ? (
              <Pressable style={styles.doneGhost} onPress={onDismiss} accessibilityRole="button" accessibilityLabel="Done">
                <Text style={styles.doneGhostText}>Done</Text>
              </Pressable>
            ) : null}
          </View>
        ) : (
          <>
            {/* ── IDENTITY ── */}
            <View style={styles.identity}>
              <View style={styles.avatarRing}>
                <Avatar authorId={subject.id} size={52} imageUrl={subject.avatar_url} />
              </View>
              <View style={styles.identityText}>
                <View style={styles.identityNameRow}>
                  <Text style={styles.identityName} numberOfLines={1}>
                    {name}
                  </Text>
                  {subject.verified ? <VerifiedBadge size={17} /> : null}
                </View>
                <Text style={styles.identityHandle} numberOfLines={1}>
                  {subject.username ? `@${subject.username}` : "Anonymous user"}
                </Text>
              </View>
              {onDismiss ? (
                <Pressable onPress={onDismiss} hitSlop={12} style={styles.close} accessibilityLabel="Close">
                  <Ionicons name="close" size={17} color={COLORS.muted} />
                </Pressable>
              ) : null}
            </View>

            {subject.bio?.trim() ? (
              <Text style={styles.bio} numberOfLines={3}>
                {subject.bio.trim()}
              </Text>
            ) : null}

            <Text style={styles.label}>Send an anonymous message</Text>

            {/* ── WRITE BOX ── */}
            <View style={styles.fieldWrap}>
              <SparkTextInput
                value={message}
                onChangeText={setMessage}
                placeholder=""
                multiline
                maxLength={MESSAGE_LIMIT}
                autoCapitalize="sentences"
                style={styles.field}
              />
              {!message ? (
                <Animated.Text
                  pointerEvents="none"
                  style={[styles.fieldPlaceholder, { opacity: placeholderOpacity }]}
                >
                  {ANON_MESSAGE_SUGGESTIONS[placeholderIndex]}
                </Animated.Text>
              ) : null}
              <Pressable
                onPress={() => {
                  vibrate("tap");
                  rotatePlaceholder(true);
                }}
                style={styles.diceButton}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel="Random suggestion"
              >
                <Ionicons name="dice-outline" size={16} color={COLORS.violet} />
              </Pressable>
            </View>

            {/* ── DASHED ATTACH ROW ── */}
            {image ? (
              <View style={styles.imageRow}>
                <Image source={{ uri: image.uri }} style={styles.imageThumb} contentFit="cover" />
                <Pressable onPress={() => setImage(null)} style={styles.imageRemove} hitSlop={8} accessibilityLabel="Remove photo">
                  <Ionicons name="close-circle" size={22} color={COLORS.danger} />
                </Pressable>
              </View>
            ) : (
              <Pressable style={styles.attach} onPress={() => void pickImage()} accessibilityRole="button" accessibilityLabel="Attach an image">
                <Ionicons name="image-outline" size={18} color={COLORS.muted} />
                <Text style={styles.attachText}>Attach an image (optional)</Text>
                {uploading ? <ActivityIndicator size="small" color={COLORS.cyan} /> : null}
              </Pressable>
            )}

            {/* ── GRADIENT PILL ── */}
            <LinearGradient
              colors={["#22d3ee", "#a855f7"]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={styles.sendPill}
            >
              <Pressable
                onPress={() => void send()}
                disabled={sending || uploading || (!message.trim() && !image)}
                accessibilityRole="button"
                accessibilityLabel="Send message"
                style={styles.sendPress}
              >
                {sending || uploading ? (
                  <ActivityIndicator size="small" color={COLORS.contrast} />
                ) : (
                  <Text style={styles.sendText}>Send Message</Text>
                )}
              </Pressable>
            </LinearGradient>
            <Text style={styles.sendNote}>They&apos;ll never know it was you.</Text>
          </>
        )}
      </View>
    </View>
  );
}

/** The blocked face of the same glass container. */
export function SendWhisperBlockedPanel({
  subject,
  onUnblock,
  busy,
  onDismiss,
}: {
  subject: SendSubject;
  onUnblock: () => void;
  busy?: boolean;
  onDismiss?: () => void;
}) {
  const styles = useStyles(makeStyles);
  const name = subject.display_name?.trim() || (subject.username ? `@${subject.username}` : "This account");
  return (
    <View style={styles.card} pointerEvents="auto">
      <BlurView intensity={42} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={StyleSheet.absoluteFill} />
      <View style={[styles.cardInner, { alignItems: "center" }]}>
        {onDismiss ? (
          <Pressable onPress={onDismiss} hitSlop={12} style={[styles.close, { position: "absolute", right: 14, top: 14 }]} accessibilityLabel="Close">
            <Ionicons name="close" size={17} color={COLORS.muted} />
          </Pressable>
        ) : null}
        <View style={styles.blockMark}>
          <Ionicons name="ban-outline" size={24} color={COLORS.danger} />
        </View>
        <Text style={styles.blockTitle}>{name} is blocked</Text>
        <Text style={styles.blockBody}>
          Anonymous messages and calls are off between you while the block stands. Your friendship
          is paused, not ended — unblocking brings it straight back.
        </Text>
        <Pressable style={styles.unblockButton} onPress={onUnblock} disabled={busy} accessibilityRole="button" accessibilityLabel={`Unblock ${name}`}>
          <Text style={styles.unblockText}>{busy ? "Unblocking..." : `Unblock ${name}`}</Text>
        </Pressable>
      </View>
    </View>
  );
}

/**
 * THE POP-UP — a centred floating glass card over a blurred veil, the native
 * twin of the web sheet. The profile screen's primary button opens this
 * instead of pushing a route; the /whisper route keeps working for deep links
 * by hosting the same card in a screen of its own.
 */
export function SendWhisperSheet({
  visible,
  onClose,
  username,
  userId,
  blocked = false,
  onUnblock,
  unblockBusy = false,
}: {
  visible: boolean;
  onClose: () => void;
  username?: string;
  userId?: string;
  blocked?: boolean;
  onUnblock?: () => void;
  unblockBusy?: boolean;
}) {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { subject, loading } = useSendSubject(visible ? username : undefined, visible ? userId : undefined);

  return (
    <Modal transparent visible={visible} animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={[styles.overlay, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <BlurView intensity={20} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={StyleSheet.absoluteFill} />
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close" />
        <KeyboardAvoidingView
          behavior="padding"
          style={styles.centerWrap}
          pointerEvents="box-none"
        >
          <KeyboardShift ownsModal active={visible} style={styles.centerWrap}>
          <ScrollView
            contentContainerStyle={styles.centerScroll}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            bounces={false}
          >
            {loading ? (
              <View style={styles.card}>
                <BlurView intensity={42} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={StyleSheet.absoluteFill} />
                <View style={[styles.cardInner, { alignItems: "center", paddingVertical: 34 }]}>
                  <ActivityIndicator color={COLORS.cyan} />
                </View>
              </View>
            ) : !subject ? (
              <View style={styles.card}>
                <BlurView intensity={42} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={StyleSheet.absoluteFill} />
                <View style={[styles.cardInner, { alignItems: "center" }]}>
                  <Ionicons name="person-circle-outline" size={44} color={COLORS.muted} />
                  <Text style={styles.blockTitle}>No such user</Text>
                  <Text style={styles.blockBody}>
                    This Whisper link doesn&apos;t point at anyone. Check the username and try
                    again.
                  </Text>
                </View>
              </View>
            ) : blocked && onUnblock ? (
              <SendWhisperBlockedPanel
                subject={subject}
                onUnblock={onUnblock}
                busy={unblockBusy}
                onDismiss={onClose}
              />
            ) : (
              <SendWhisperCard subject={subject} onDismiss={onClose} />
            )}
          </ScrollView>
          </KeyboardShift>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

/** The /whisper route's body: the same card, hosted in a screen so deep links
    and share-sheet targets keep working exactly as before. */
export function SendWhisperScreen({ username, userId }: { username?: string; userId?: string }) {
  const styles = useStyles(makeStyles);
  const { subject, loading } = useSendSubject(username, userId);

  if (loading) {
    return (
      <Screen>
        <View style={styles.routeCenter}>
          <ActivityIndicator color={COLORS.cyan} />
        </View>
      </Screen>
    );
  }

  if (!subject) {
    return (
      <Screen>
        <View style={styles.routeCenter}>
          <Ionicons name="person-circle-outline" size={56} color={COLORS.muted} />
          <Text style={styles.blockTitle}>No such user</Text>
          <Text style={styles.blockBody}>
            This Whisper link doesn&apos;t point at anyone. Check the username and try again.
          </Text>
        </View>
      </Screen>
    );
  }

  return (
    <Screen edges={["top", "left", "right"]}>
      <ScrollView contentContainerStyle={styles.routeScroll} keyboardShouldPersistTaps="handled">
        <SendWhisperCard subject={subject} />
      </ScrollView>
    </Screen>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    overlay: { flex: 1, backgroundColor: GLASS.tint === "dark" ? "rgba(4,4,10,0.44)" : "rgba(22,23,44,0.18)" },
    centerWrap: { flex: 1 },
    centerScroll: { flexGrow: 1, justifyContent: "center", padding: 20 },

    card: {
      borderRadius: 28,
      borderWidth: 1,
      borderColor: GLASS.card.border,
      overflow: "hidden",
      ...CARD_SHADOW,
    },
    cardInner: {
      padding: 20,
      gap: 12,
      backgroundColor: GLASS.card.bg,
    },

    identity: { flexDirection: "row", alignItems: "center", gap: 12 },
    avatarRing: {
      borderRadius: 30,
      borderWidth: 2,
      borderColor: COLORS.violet,
      overflow: "hidden",
    },
    identityText: { flex: 1, gap: 1, minWidth: 0 },
    identityNameRow: { flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0 },
    identityName: { color: COLORS.text, fontSize: 20, fontWeight: "800", flexShrink: 1 },
    identityHandle: { color: COLORS.violet, fontSize: 13, fontWeight: "600" },
    close: { width: 30, height: 30, alignItems: "center", justifyContent: "center", borderRadius: 15 },

    bio: { color: COLORS.text, fontSize: 14, lineHeight: 20 },
    label: { color: COLORS.muted, fontSize: 13.5, fontWeight: "600" },

    fieldWrap: {
      position: "relative",
      borderRadius: 18,
      borderWidth: 1,
      borderColor: GLASS.border,
      backgroundColor: GLASS.buttonSecondary.bg,
      overflow: "hidden",
    },
    field: {
      minHeight: 132,
      padding: 14,
      paddingRight: 52,
      color: COLORS.text,
      fontSize: 15,
      lineHeight: 21,
      textAlignVertical: "top",
    },
    fieldPlaceholder: {
      position: "absolute",
      top: 14,
      left: 14,
      right: 52,
      color: COLORS.violet,
      opacity: 0.48,
      fontSize: 13,
      fontStyle: "italic",
      lineHeight: 19,
    },
    diceButton: {
      position: "absolute",
      right: 10,
      bottom: 10,
      width: 30,
      height: 30,
      borderRadius: 15,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: GLASS.buttonSecondary.bg,
      borderWidth: 1,
      borderColor: GLASS.border,
    },

    imageRow: { alignSelf: "flex-start" },
    imageThumb: { width: 96, height: 96, borderRadius: 16 },
    imageRemove: { position: "absolute", top: -8, right: -8 },

    attach: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      borderRadius: 18,
      borderWidth: 1,
      borderStyle: "dashed",
      borderColor: GLASS.borderStrong,
      paddingVertical: 14,
    },
    attachText: { color: COLORS.muted, fontSize: 13.5, fontWeight: "600" },

    sendPill: {
      borderRadius: 999,
      overflow: "hidden",
    },
    sendPress: { paddingVertical: 15, alignItems: "center", justifyContent: "center" },
    sendText: { color: COLORS.contrast, fontSize: 15.5, fontWeight: "800" },
    sendNote: { color: COLORS.subtle, fontSize: 11.5, lineHeight: 17, textAlign: "center" },

    done: { alignItems: "center", gap: 10, paddingVertical: 8 },
    doneMark: {
      width: 64,
      height: 64,
      borderRadius: 32,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: COLORS.cyanSoft,
      borderWidth: 1,
      borderColor: COLORS.borderStrong,
    },
    doneTitle: { color: COLORS.text, fontSize: 18, fontWeight: "800" },
    doneBody: { color: COLORS.muted, fontSize: 13, lineHeight: 19, textAlign: "center" },
    doneButton: {
      marginTop: 4,
      alignSelf: "stretch",
      borderRadius: 999,
      borderWidth: 1,
      borderColor: GLASS.buttonSecondary.border,
      backgroundColor: GLASS.buttonSecondary.bg,
      paddingVertical: 12,
      alignItems: "center",
    },
    doneButtonText: { color: COLORS.text, fontSize: 14, fontWeight: "700" },
    doneGhost: { paddingVertical: 8 },
    doneGhostText: { color: COLORS.muted, fontSize: 13, fontWeight: "600" },

    blockMark: {
      width: 56,
      height: 56,
      borderRadius: 28,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: COLORS.dangerSoft,
      borderWidth: 1,
      borderColor: COLORS.borderStrong,
    },
    blockTitle: { color: COLORS.text, fontSize: 17, fontWeight: "800", textAlign: "center" },
    blockBody: {
      color: COLORS.muted,
      fontSize: 13,
      lineHeight: 19,
      textAlign: "center",
      paddingHorizontal: 6,
    },
    unblockButton: {
      marginTop: 6,
      alignSelf: "stretch",
      borderRadius: 999,
      borderWidth: 1,
      borderColor: GLASS.buttonSecondary.border,
      backgroundColor: GLASS.buttonSecondary.bg,
      paddingVertical: 12,
      alignItems: "center",
    },
    unblockText: { color: COLORS.text, fontSize: 14, fontWeight: "700" },

    routeCenter: { flex: 1, alignItems: "center", justifyContent: "center", gap: 10, padding: 24 },
    routeScroll: { flexGrow: 1, justifyContent: "center", padding: 20, paddingBottom: 40 },
  });
