import { safeErrorMessage } from "@/lib/errors";
import { KeyboardShift } from "@/components/KeyboardShift";
import { SparkTextInput } from "@/components/ui/SparkTextInput";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { BlurView } from "expo-blur";
import { BLUR_METHOD, POPUP_BLUR_METHOD, popupScrim } from "@/lib/blur";
import { usePopupFade } from "@/lib/popupAnim";
import { LoadingImage } from "@/components/LoadingImage";
import * as ImagePicker from "expo-image-picker";
import { useCallback, useEffect, useRef, useState } from "react";
import Reanimated from "react-native-reanimated";
import {
  Animated,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";

import { Avatar } from "@/components/Avatar";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { Screen } from "@/components/Screen";
import { ANON_MESSAGE_SUGGESTIONS } from "@/lib/anonMessageSuggestions";
import { vibrate } from "@/lib/haptics";
import { useSession } from "@/lib/session";
import { fetchPublicLinkIdentity, type PublicLinkIdentity } from "@/lib/profile";
import { useToast } from "@/lib/toast";
import { supabase } from "@/lib/supabase";
import { CARD_SHADOW, COLORS, FLAT_TEXT, GLASS, GRADIENT_COLORS, GRADIENT_END, GRADIENT_START, useStyles, withAlpha } from "@/lib/theme";
import { useAnonName } from "@/lib/identity";
import { uploadImage, type LocalImage } from "@/lib/uploads";
import { sendWhisper } from "@/lib/whispers";
import { Spinner } from "@/components/Spinner";
import { useVerified } from "@/lib/verified";

const MESSAGE_LIMIT = 2000;

export type SendSubject = {
  id: string;
  username: string | null;
  display_name?: string | null;
  avatar_url: string | null;
  bio: string | null;
  /**
   * The badge is NOT part of this read. It used to be fetched here with
   * `profile_is_verified_by_username`, one call per mount, starting at
   * `false` — so this card could show an unverified name for a person every
   * other surface had already marked verified. The card now reads the shared
   * store with `useVerified(subject.id)`.
   */
  publicIdentity?: boolean;
};

/**
 * The recipient read, shared by the pop-up and the /whisper route so the two
 * can never drift apart.
 */
export function useSendSubject(username?: string, userId?: string) {
  const [subject, setSubject] = useState<SendSubject | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [settledFor, setSettledFor] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const subjectKey = userId ? `id:${userId}` : username ? `name:${username}` : null;

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setFailed(false);
    const timer = subjectKey ? setTimeout(() => {
      if (!alive) return;
      setSettledFor(subjectKey);
      setFailed(true);
      setLoading(false);
    }, 8_000) : null;
    void (async () => {
      try {
        if (!userId && !username) {
          if (alive) setSubject(null);
          return;
        }
        const query = supabase.from("profiles").select("id,username,avatar_url,bio");
        const { data, error } = await (userId
          ? query.eq("id", userId)
          : query.eq("username", String(username).toLowerCase().replace(/^@/, ""))
        ).maybeSingle();
        if (error) throw error;
        if (alive) {
          const row = (data as SendSubject | null) ?? null;
          /* The gate. `public_link_identity_for` is the only route to a real
             display name on a public link, and the server decides: a
             signed-in visitor keeps the anonymous handle, an outside guest
             gets the real name only when the owner opted in. */
          let identity: PublicLinkIdentity | null = null;
          if (row?.username) {
            identity = await fetchPublicLinkIdentity(row.username);
          }
          if (!alive) return;
          /* `row` may be null (no such profile); the gated identity alone
             never invents one. The explicit SendSubject keeps the spread
             from widening to a partial row. */
          const resolved: SendSubject | null = row && identity ? {
            ...row,
            display_name: identity.display_name,
            avatar_url: identity.avatar_url ?? row.avatar_url ?? null,
            bio: identity.bio ?? row.bio ?? null,
          } : row;
          setSubject(resolved);
          setFailed(false);
        }
      } catch {
        if (alive) {
          setSubject(null);
          setFailed(true);
        }
      } finally {
        if (timer) clearTimeout(timer);
        if (alive) {
          setSettledFor(subjectKey);
          setLoading(false);
        }
      }
    })();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [username, userId, subjectKey, attempt]);

  const current = settledFor === subjectKey;
  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  return { subject: current ? subject : null, loading: !current || loading, error: current && failed, retry };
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
  const { session, userId: myId, loading: sessionLoading } = useSession();
  const { showToast } = useToast();
  const anonymousName = useAnonName(subject.id);
  const subjectVerified = useVerified(subject.id);
  const showPublicIdentity = subject.publicIdentity !== false && !sessionLoading && !myId;

  const [message, setMessage] = useState("");
  const [image, setImage] = useState<LocalImage | null>(null);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const placeholderIndexRef = useRef(Math.floor(Math.random() * ANON_MESSAGE_SUGGESTIONS.length));
  const [placeholderIndex, setPlaceholderIndex] = useState(placeholderIndexRef.current);
  const placeholderOpacity = useRef(new Animated.Value(1)).current;
  /* The web pop-up's dice, ported: tapped it inserts a suggestion into the box
     (never the one currently written, never the last one rolled) and jumps the
     caret in so the visitor can edit or send straight away. */
  const fieldRef = useRef<TextInput | null>(null);
  const lastSuggestionRef = useRef<string | null>(null);
  const diceWiggle = useRef(new Animated.Value(0)).current;

  const rollSuggestion = useCallback(() => {
    vibrate("tap");
    const total = ANON_MESSAGE_SUGGESTIONS.length;
    const exclude = message.trim() || lastSuggestionRef.current;
    let next = ANON_MESSAGE_SUGGESTIONS[placeholderIndexRef.current];
    let attempts = 0;
    while (total > 1 && next === exclude && attempts < 20) {
      next = ANON_MESSAGE_SUGGESTIONS[Math.floor(Math.random() * total)];
      attempts += 1;
    }
    if (next === exclude) {
      next = ANON_MESSAGE_SUGGESTIONS[(placeholderIndexRef.current + 1) % total];
    }
    placeholderIndexRef.current = ANON_MESSAGE_SUGGESTIONS.indexOf(next);
    if (placeholderIndexRef.current < 0) placeholderIndexRef.current = 0;
    setPlaceholderIndex(placeholderIndexRef.current);
    lastSuggestionRef.current = next;
    setMessage(next);
    /* Drop the caret in, like the web's focus-after-roll. */
    requestAnimationFrame(() => fieldRef.current?.focus());

    /* A quick wiggle so the tap is felt — the site's dice-wiggle keyframe. */
    diceWiggle.stopAnimation();
    diceWiggle.setValue(0);
    Animated.timing(diceWiggle, { toValue: 1, duration: 220, useNativeDriver: true }).start();
  }, [message, diceWiggle]);

  const rotatePlaceholder = useCallback(
    () => {
      if (message) return;
      const total = ANON_MESSAGE_SUGGESTIONS.length;
      let next = (placeholderIndexRef.current + 1) % total;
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
    /* Android's system Photo Picker returns the chosen asset without any
       media-library grant, so this screen does not ask for one. */
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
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
      let imageUrl: string | null = null;
      if (image && session?.access_token) {
        setUploading(true);
        try {
          const uploaded = await uploadImage(image, `whisper/message-images/${subject.id}`, session.access_token);
          imageUrl = uploaded.url;
        } catch (error) {
          showToast(safeErrorMessage(error, "Couldn't upload that photo."), {
            variant: "error",
          });
          return;
        } finally {
          setUploading(false);
        }
      }

      const result = await sendWhisper({ recipientId: subject.id, message, imageUrl });
      if (!result.ok) {
        showToast(safeErrorMessage(result.error), { variant: "error" });
        return;
      }
      vibrate();
      setSent(true);
      showToast("Sent anonymously", { variant: "success" });
    } finally {
      setSending(false);
    }
  }, [image, message, myId, sent, sending, session?.access_token, showToast, subject]);

  /* The gate decides. An outside guest may see the owner's real name when
     the server released it; a signed-in visitor inside the app keeps the
     anonymous handle, so a link click can never de-anonymise a handle. */
  const name = showPublicIdentity && subject.display_name?.trim()
    ? subject.display_name.trim()
    : anonymousName;

  return (
    <View style={styles.card} pointerEvents="auto">
      <BlurView intensity={80} tint={GLASS.tint} blurMethod={POPUP_BLUR_METHOD} style={StyleSheet.absoluteFill} />
      <View style={styles.cardInner}>
        {sent ? (
          <View style={styles.done}>
            <View style={styles.doneMark}>
              <Ionicons name="checkmark" size={30} color={COLORS.cyan} />
            </View>
            <Text style={styles.doneTitle}>Sent!</Text>
            <Text style={styles.doneBody}>
              Sent anonymously. Your name and account were not shared with the recipient.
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
                {/* h-14 w-14 on the web sheet is 56pt. */}
                <Avatar authorId={subject.id} size={56} imageUrl={showPublicIdentity ? subject.avatar_url : undefined} />
              </View>
              <View style={styles.identityText}>
                <View style={styles.identityNameRow}>
                  <Text style={styles.identityName} numberOfLines={1}>
                    {name}
                  </Text>
                  {subjectVerified ? <VerifiedBadge size={17} userId={subject.id} /> : null}
                </View>
                <Text style={styles.identityHandle} numberOfLines={1}>
                  {showPublicIdentity && subject.username ? `@${subject.username}` : "Anonymous identity"}
                </Text>
              </View>
              {onDismiss ? (
                <Pressable onPress={onDismiss} hitSlop={12} style={styles.close} accessibilityLabel="Close">
                  <Ionicons name="close" size={17} color={COLORS.muted} />
                </Pressable>
              ) : null}
            </View>

            {showPublicIdentity && subject.bio?.trim() ? (
              <Text style={styles.bio} numberOfLines={3}>
                {subject.bio.trim()}
              </Text>
            ) : null}

            <Text style={styles.label}>Send an anonymous message</Text>

            {/* ── WRITE BOX ── */}
            <View style={styles.fieldWrap}>
              <SparkTextInput
                ref={fieldRef}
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
              {/* The dice is a feature, not a decoration: clearly visible, and a
                  tap TYPES a suggestion into the box (the web behaviour). */}
              <Pressable
                onPress={rollSuggestion}
                style={({ pressed }) => [styles.diceButton, pressed && styles.diceButtonPressed]}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Insert a random suggestion"
              >
                <Animated.View
                  style={{
                    transform: [
                      {
                        rotate: diceWiggle.interpolate({
                          inputRange: [0, 0.25, 0.5, 0.75, 1],
                          outputRange: ["0deg", "-15deg", "14deg", "-8deg", "0deg"],
                        }),
                      },
                    ],
                  }}
                >
                  <Ionicons name="dice" size={17} color={COLORS.cyan} />
                </Animated.View>
              </Pressable>
            </View>

            {/* ── DASHED ATTACH ROW ── */}
            {image ? (
              <View style={styles.imageRow}>
                <LoadingImage uri={image.uri} style={styles.imageThumb} contentFit="cover" cachePolicy="memory" />
                <Pressable onPress={() => setImage(null)} style={styles.imageRemove} hitSlop={8} accessibilityLabel="Remove photo">
                  <Ionicons name="close-circle" size={22} color={COLORS.danger} />
                </Pressable>
              </View>
            ) : (
              <Pressable style={styles.attach} onPress={() => void pickImage()} accessibilityRole="button" accessibilityLabel="Attach an image">
                <Ionicons name="image-outline" size={20} color={COLORS.muted} />
                <Text style={styles.attachText}>Attach an image (optional)</Text>
                {uploading ? <Spinner size="small" color={COLORS.cyan} /> : null}
              </Pressable>
            )}

            {/* ── GRADIENT PILL ── */}
            <LinearGradient
              colors={GRADIENT_COLORS}
              start={GRADIENT_START}
              end={GRADIENT_END}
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
                  <Spinner size="small" color={COLORS.contrast} />
                ) : (
                  <Text style={styles.sendText}>Send Message</Text>
                )}
              </Pressable>
            </LinearGradient>
            <Text style={styles.sendNote}>Your account stays private; hints may show coarse region or device estimates.</Text>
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
  const { userId, loading: sessionLoading } = useSession();
  const anonymousName = useAnonName(subject.id);
  const showPublicIdentity = subject.publicIdentity !== false && !sessionLoading && !userId;
  /* The gate decides. An outside guest may see the owner's real name when
     the server released it; a signed-in visitor inside the app keeps the
     anonymous handle. */
  const name = showPublicIdentity && subject.display_name?.trim()
    ? subject.display_name.trim()
    : anonymousName;
  return (
    <View style={styles.card} pointerEvents="auto">
      <BlurView intensity={80} tint={GLASS.tint} blurMethod={POPUP_BLUR_METHOD} style={StyleSheet.absoluteFill} />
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
  publicIdentity = true,
}: {
  visible: boolean;
  onClose: () => void;
  username?: string;
  userId?: string;
  blocked?: boolean;
  onUnblock?: () => void;
  unblockBusy?: boolean;
  publicIdentity?: boolean;
}) {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { subject: loadedSubject, loading, error, retry } = useSendSubject(visible ? username : undefined, visible ? userId : undefined);
  const subject = loadedSubject ? { ...loadedSubject, publicIdentity } : null;
  const { mounted, backdropStyle, popStyle } = usePopupFade(visible);

  if (!mounted) return null;

  return (
    <Modal transparent visible={mounted} animationType="none" onRequestClose={onClose} statusBarTranslucent>
      <View style={[styles.overlay, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <Reanimated.View style={[styles.backdrop, backdropStyle]}>
          <BlurView intensity={36} tint={GLASS.tint} blurMethod={POPUP_BLUR_METHOD} style={StyleSheet.absoluteFill} />
          <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close" />
        </Reanimated.View>
        <Reanimated.View style={[styles.centerWrap, popStyle]}>
        <KeyboardAvoidingView
          behavior="padding"
          style={styles.centerWrap}
          pointerEvents="box-none"
        >
          <KeyboardShift ownsModal active={visible} style={styles.centerWrap}>
          {/*
            The width here MATTERS: the modal chain (KeyboardShift centres its
            child) shrink-wraps a width-less ScrollView to the card's intrinsic
            content, which is why the pop-up used to collapse into a tall,
            narrow strip. `width: 100%` pins the scroll area to the screen, and
            `centerScroll` caps the card at the web sheet's max-w-lg.
          */}
          <ScrollView
            style={styles.fillWidth}
            contentContainerStyle={styles.centerScroll}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            bounces={false}
          >
            {loading ? (
              <View style={styles.card}>
                <BlurView intensity={80} tint={GLASS.tint} blurMethod={POPUP_BLUR_METHOD} style={StyleSheet.absoluteFill} />
                <View style={[styles.cardInner, { alignItems: "center", paddingVertical: 34 }]}>
                  <Spinner color={COLORS.cyan} />
                </View>
              </View>
            ) : error ? (
              <View style={styles.card}>
                <BlurView intensity={80} tint={GLASS.tint} blurMethod={POPUP_BLUR_METHOD} style={StyleSheet.absoluteFill} />
                <View style={[styles.cardInner, { alignItems: "center" }]}>
                  <Ionicons name="cloud-offline-outline" size={44} color={COLORS.muted} />
                  <Text style={styles.blockTitle}>Profile unavailable</Text>
                  <Text style={styles.blockBody}>Check your connection and try again.</Text>
                  <Pressable accessibilityRole="button" accessibilityLabel="Retry loading profile" onPress={retry}>
                    <Text style={styles.blockTitle}>Try again</Text>
                  </Pressable>
                </View>
              </View>
            ) : !subject ? (
              <View style={styles.card}>
                <BlurView intensity={80} tint={GLASS.tint} blurMethod={POPUP_BLUR_METHOD} style={StyleSheet.absoluteFill} />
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
        </Reanimated.View>
      </View>
    </Modal>
  );
}

/** The /whisper route's body: the same card, hosted in a screen so deep links
    and share-sheet targets keep working exactly as before. */
export function SendWhisperScreen({ username, userId }: { username?: string; userId?: string }) {
  const styles = useStyles(makeStyles);
  const { subject, loading, error, retry } = useSendSubject(username, userId);

  if (loading) {
    return (
      <Screen>
        <View style={styles.routeCenter}>
          <Spinner color={COLORS.cyan} />
        </View>
      </Screen>
    );
  }

  if (error) {
    return (
      <Screen>
        <View style={styles.routeCenter}>
          <Ionicons name="cloud-offline-outline" size={56} color={COLORS.muted} />
          <Text style={styles.blockTitle}>Profile unavailable</Text>
          <Text style={styles.blockBody}>Check your connection and try again.</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Retry loading profile" onPress={retry}>
            <Text style={styles.blockTitle}>Try again</Text>
          </Pressable>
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
    overlay: { flex: 1 },
    backdrop: { ...StyleSheet.absoluteFill, backgroundColor: popupScrim(GLASS.tint === "dark") },
    centerWrap: { flex: 1 },
    fillWidth: { width: "100%" },
    centerScroll: { flexGrow: 1, justifyContent: "center", padding: 20 },

    /* The web sheet is Modal size="lg" (max-w-lg, 512px) with 20px chrome on a
       phone — an exact port of that is a full-bleed card capped at 512. */
    card: {
      width: "100%",
      maxWidth: 512,
      alignSelf: "center",
      borderRadius: 28,
      borderWidth: 1,
      borderColor: GLASS.card.border,
      overflow: "hidden",
      ...CARD_SHADOW,
    },
    cardInner: {
      padding: 20,
      gap: 14,
      backgroundColor: COLORS.surfaceSolid,
    },

    identity: { flexDirection: "row", alignItems: "center", gap: 14 },
    avatarRing: {
      borderRadius: 30,
      borderWidth: 2,
      /* The web ring is the brand accent at 55%, no glow. */
      borderColor: withAlpha(COLORS.cyan, 0.55),
      overflow: "hidden",
    },
    identityText: { flex: 1, gap: 2, minWidth: 0 },
    identityNameRow: { flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0 },
    identityName: { color: COLORS.text, fontSize: 21, fontWeight: "700", letterSpacing: -0.2, flexShrink: 1 },
    identityHandle: { color: COLORS.cyan, fontSize: 13.5, fontWeight: "500" },
    close: { width: 30, height: 30, alignItems: "center", justifyContent: "center", borderRadius: 15 },

    bio: { color: COLORS.text, fontSize: 14.5, lineHeight: 21 },
    label: { color: COLORS.muted, fontSize: 14, fontWeight: "400" },

    fieldWrap: {
      position: "relative",
      /* rounded-2xl on the web write box is 16pt of corner. */
      borderRadius: 16,
      borderWidth: 1,
      borderColor: GLASS.border,
      backgroundColor: GLASS.buttonSecondary.bg,
      overflow: "hidden",
    },
    field: {
      /* The web textarea is min-h-[168px] with p-4 / pr-12. */
      minHeight: 168,
      paddingTop: 16,
      paddingBottom: 16,
      paddingLeft: 16,
      paddingRight: 56,
      color: COLORS.text,
      fontSize: 16,
      lineHeight: 24,
      textAlignVertical: "top",
    },
    fieldPlaceholder: {
      position: "absolute",
      top: 16,
      left: 16,
      right: 56,
      color: COLORS.cyan,
      opacity: 0.45,
      fontSize: 13,
      fontStyle: "italic",
      lineHeight: 19,
    },
    /* A visible button, like the site: violet film, violet hairline, bottom-3
       right-3 of the box. Tapping it types a suggestion, it does not just jog
       the placeholder. */
    diceButton: {
      position: "absolute",
      right: 12,
      bottom: 12,
      width: 32,
      height: 32,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: withAlpha(COLORS.cyan, GLASS.tint === "dark" ? 0.16 : 0.12),
      borderWidth: 1,
      borderColor: withAlpha(COLORS.cyan, 0.32),
    },
    diceButtonPressed: { opacity: 0.85 },

    imageRow: { alignSelf: "stretch", position: "relative" },
    imageThumb: { width: "100%", height: 180, borderRadius: 16 },
    imageRemove: { position: "absolute", top: 8, right: 8, backgroundColor: "rgba(0,0,0,0.55)", borderRadius: 12 },

    attach: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      borderRadius: 16,
      borderWidth: 1,
      borderStyle: "dashed",
      borderColor: GLASS.borderStrong,
      paddingVertical: 16,
    },
    attachText: { color: COLORS.muted, fontSize: 14, fontWeight: "400" },

    sendPill: {
      borderRadius: 999,
      overflow: "hidden",
    },
    sendPress: { paddingVertical: 16, alignItems: "center", justifyContent: "center" },
    // Flat white ink on the brand ramp — what `.premium-button-primary` says.
    sendText: { color: COLORS.contrast, fontSize: 16, fontWeight: "700" }, FLAT_TEXT,
    sendNote: { color: COLORS.subtle, fontSize: 12, lineHeight: 17, textAlign: "center" },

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
