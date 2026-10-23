import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { useSignInGate } from "@/components/SignInPrompt";
import { LinearGradient } from "expo-linear-gradient";
import React, { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { FrostPanel } from "@/components/glass/FrostPanel";

import { withAuthTimeout } from "@/lib/authTimeout";
import { createFeedPost, sanitizePost } from "@/lib/feed";
import { safeErrorMessage } from "@/lib/errors";
import { vibrate } from "@/lib/haptics";
import { emitOwnPost } from "@/lib/ownPosts";
import { supabase } from "@/lib/supabase";
import { COLORS, GRADIENT_COLORS, GRADIENT_END, GRADIENT_START, useStyles } from "@/lib/theme";
import { useToast } from "@/lib/toast";

/**
 * SECTION 3 — PUBLIC FEED HEADER + COMPOSE BAR.
 *
 *   head     "Public feed" (bold section title) · "Your feed ▾" on the right.
 *            The dropdown is a wired-nothing placeholder: tapping it today is
 *            a no-op reserved for the feed filter that lands later.
 *   compose  one line: pencil glyph, "Share a thought anonymously...", and a
 *            circular brand-ramp send button. Submitting publishes a real
 *            anonymous post through the one route both clients share
 *            (`/api/coins/feed-post`, via `createFeedPost`) and prepends the
 *            confirmed row to the list below through the own-post bus — the
 *            same path the full composer uses.
 */
const BODY_LIMIT = 280;

export function PublicFeedComposeBar() {
  const styles = useStyles(makeStyles);
  const { gate, prompt } = useSignInGate();
  const { showToast } = useToast();
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);

  const submit = () =>
    gate("To share a thought", () => {
      const text = body.trim();
      if (!text || sending) return;
      vibrate("tap");
      setSending(true);
      void (async () => {
        try {
          const { data } = await withAuthTimeout("getSession", () => supabase.auth.getSession());
          if (!data.session) {
            showToast("Login required", { variant: "error" });
            return;
          }
          const result = await createFeedPost({ body: text, isAnonymous: true }, data.session.access_token);
          if ("error" in result) {
            /* The route's own sentences are user-facing by design, but they
               reach the toast through the denylist helper — same discipline
               as the full composer (403 and 429 keep their own words). */
            if (result.status === 403) {
              showToast("Your account can't post right now.", { variant: "error" });
            } else if (result.status === 429) {
              showToast("Slow down a moment — too many posts in a row.", { variant: "warning" });
            } else {
              showToast(safeErrorMessage(result.error), { variant: "error" });
            }
            return;
          }
          setBody("");
          emitOwnPost(sanitizePost(result.post));
          showToast("Whispered anonymously", { variant: "subtle" });
        } catch {
          showToast("Couldn't post that. Check your connection.", { variant: "error" });
        } finally {
          setSending(false);
        }
      })();
    });

  return (
    <View>
      <View style={styles.head}>
        <Text style={styles.title}>Public feed</Text>
        {/* TODO(feed filters): this label becomes the feed-scope dropdown.
            Until then it is an intentional no-op — it must stay tappable and
            visibly inert rather than disappear. */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Your feed — filtering coming soon"
          onPress={() => vibrate("tap")}
          style={({ pressed }) => [styles.scope, pressed && styles.pressed]}
        >
          <Text style={styles.scopeText}>Your feed</Text>
          <Ionicons name="caret-down" size={12} color={COLORS.violet} />
        </Pressable>
      </View>

      <FrostPanel variant="subtle" style={[styles.bar, { borderColor: COLORS.border }]}>
        <Ionicons name="create-outline" size={17} color={COLORS.subtle} style={styles.pencil} />
        <TextInput
          style={styles.input}
          placeholder="Share a thought anonymously..."
          placeholderTextColor={COLORS.placeholder}
          value={body}
          onChangeText={setBody}
          maxLength={BODY_LIMIT}
          returnKeyType="send"
          onSubmitEditing={submit}
          blurOnSubmit
          accessibilityLabel="Share a thought anonymously"
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Post anonymously"
          disabled={sending || body.trim().length === 0}
          onPress={submit}
          style={({ pressed }) => [styles.send, pressed && styles.pressed, (sending || !body.trim()) && styles.sendIdle]}
        >
          <LinearGradient
            colors={GRADIENT_COLORS}
            start={GRADIENT_START}
            end={GRADIENT_END}
            style={StyleSheet.absoluteFill}
          />
          <Ionicons name="send" size={16} color={COLORS.contrast} />
        </Pressable>
      </FrostPanel>
      {prompt}
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
    title: { flexShrink: 1, fontSize: 17, fontWeight: "800", letterSpacing: -0.3, color: COLORS.text },
    scope: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      minHeight: 44,
      justifyContent: "center",
      paddingHorizontal: 4,
    },
    scopeText: { color: COLORS.violet, fontSize: 12.5, fontWeight: "700" },
    bar: {
      marginTop: 10,
      minHeight: 56,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 16,
      borderWidth: 1,
    },
    pencil: { marginLeft: 4 },
    input: {
      flex: 1,
      minWidth: 0,
      minHeight: 44,
      padding: 0,
      color: COLORS.text,
      fontSize: 13.5,
      fontWeight: "500",
    },
    send: {
      width: 44,
      height: 44,
      borderRadius: 22,
      overflow: "hidden",
      alignItems: "center",
      justifyContent: "center",
    },
    sendIdle: { opacity: 0.5 },
    pressed: { opacity: 0.85 },
  });
