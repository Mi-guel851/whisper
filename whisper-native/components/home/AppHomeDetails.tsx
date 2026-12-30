import { MotionPresence } from "@/components/SpringModal";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import ShareMessageCard from "@/components/ShareMessageCard";
import { useSignInGate } from "@/components/SignInPrompt";
import * as Clipboard from "expo-clipboard";
import { LinearGradient } from "expo-linear-gradient";
import { router, usePathname } from "expo-router";
import { openTab } from "@/lib/navigationActions";
import { useCallback, useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { TabSwipeYield } from "@/components/TabSwipeYield";

import { ROUTES } from "@/constants/routes";
import { apiBase } from "@/lib/feed";
import { timeAgo } from "@/lib/format";
import {
  PROMPT_CATEGORIES,
  formatPromptDate,
  nextPrompt,
  promptForDate,
  type PromptCategory,
  type WhisperPrompt,
} from "@/lib/games";
import { vibrate } from "@/lib/haptics";
import { useSession } from "@/lib/session";
import { supabase } from "@/lib/supabase";
import { COLORS, GRADIENT_COLORS, GRADIENT_END, GRADIENT_START, useStyles } from "@/lib/theme";
import { SkeletonBox, SkeletonPulseProvider } from "@/components/skeleton/primitives";
import { useToast } from "@/lib/toast";
import type { Whisper } from "@/lib/types";

/* The daily prompt leaves as a story card painted in the same two stops the
   share button uses — the web's `DAILY_ACCENT`. */
const DAILY_ACCENT = ["#8b5cf6", "#ec4899"] as const;

/**
 * THE TWO <details> ROWS — `app/dashboard/page.tsx`'s collapsible panels,
 * ported as native disclosures.
 *
 *   "Activity & recent whispers"  → "View details +"
 *       the web opens an ActivityChart and a RecentMessages list. Here the
 *       panel carries the same recent-whisper rows (three, newest first) and a
 *       way through to the inbox — the chart belongs to /analytics, which is
 *       already a route.
 *
 *   "Need something to share?"    → "Daily prompt +"
 *       the web opens `DailyWhisperCard`: today's prompt, a shuffle, and a
 *       share that sends the prompt *with* the link, because a link on its own
 *       asks nothing and gets ignored.
 *
 * Both rows are the same shape on purpose: title on the left, an "… +" action
 * on the right, and the whole row is the target.
 */
export function AppHomeDetails({ username }: { username?: string | null }) {
  return (
    <View style={styles_section.wrap}>
      <Disclosure title="Activity & recent whispers" action="View details" gateDetail="To see your recent whispers">
        <RecentWhispers />
      </Disclosure>
      <Disclosure title="Need something to share?" action="Daily prompt">
        <DailyPrompt username={username} />
      </Disclosure>
    </View>
  );
}

const styles_section = StyleSheet.create({ wrap: { gap: 10 } });

function Disclosure({
  title,
  action,
  gateDetail,
  children,
}: {
  title: string;
  action: string;
  /** When set, opening the panel needs an account — the panel's contents are
      the reader's own whispers, so a signed-out tap asks for the account
      instead of unfolding an empty list. */
  gateDetail?: string;
  children: React.ReactNode;
}) {
  const styles = useStyles(makeStyles);
  const { gate, prompt } = useSignInGate();
  const [open, setOpen] = useState(false);

  return (
    <View style={styles.panel}>
      <Pressable
        onPress={() => {
          if (open || !gateDetail) {
            vibrate("tap");
            setOpen((value) => !value);
            return;
          }
          gate(gateDetail, () => setOpen(true));
        }}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${title}. ${open ? "Hide" : action}`}
        style={({ pressed }) => [styles.summary, pressed && styles.pressed]}
      >
        <Text style={styles.summaryTitle}>{title}</Text>
        <View style={styles.summaryAction}>
          <Text style={styles.summaryActionText}>{action}</Text>
          <Ionicons name={open ? "remove" : "add"} size={15} color={COLORS.muted} />
        </View>
      </Pressable>
      {open ? <View style={styles.body}>{children}</View> : null}
      {prompt}
    </View>
  );
}

/* ---------------------------------------------------------------------------
 * Activity & recent whispers
 * ------------------------------------------------------------------------ */

function RecentWhispers() {
  const pathname = usePathname();
  const styles = useStyles(makeStyles);
  const { userId } = useSession();
  const [rows, setRows] = useState<Whisper[]>([]);
  const [loading, setLoading] = useState(true);
  const [sharing, setSharing] = useState<{ message: string; imageUrl: string | null } | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!userId) {
        setLoading(false);
        return;
      }
      /* Explicit columns: the sender_* hints are revoked from browser roles, so
         a bare `*` is rejected and this card would read as empty. */
      const { data, error } = await supabase
        .from("messages")
        .select("id,message,image_url,created_at,is_read")
        .eq("recipient_id", userId)
        .order("created_at", { ascending: false })
        .limit(3);
      if (cancelled) return;
      if (error) console.warn("[home] recent whispers unavailable:", error.message);
      setRows((data ?? []) as Whisper[]);
      setLoading(false);
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [userId]);

  return (
    <View style={styles.list}>
      {/* The web card's own header: "Latest whispers" with a cyan way through
          to the inbox. */}
      <View style={styles.listHead}>
        <Text style={styles.listTitle}>Latest whispers</Text>
        <Pressable
          onPress={() => {
            vibrate("tap");
            openTab("notifications", { pathname });
          }}
          accessibilityRole="button"
          accessibilityLabel="View all whispers"
          style={({ pressed }) => [styles.listAction, pressed && styles.pressed]}
        >
          <Text style={styles.listActionText}>View all</Text>
          <Ionicons name="arrow-up" size={13} color={COLORS.cyan} />
        </Pressable>
      </View>

      {loading ? (
        /* Three whisper cards in their settled slots — surface, padding and
           rhythm identical to `whisperRow`, text line and meta row inside —
           so the recent whispers land exactly where the shimmer stood. */
        <SkeletonPulseProvider>
          <View style={{ gap: 12 }} accessibilityLabel="Loading latest whispers">
            {[0, 1, 2].map((row) => (
              <View key={row} style={styles.whisperRow}>
                <SkeletonBox width={row === 1 ? "72%" : "92%"} height={13} radius={6.5} />
                <View style={[styles.whisperMeta, { marginTop: 10 }]}>
                  <SkeletonBox width={88} height={10} radius={5} />
                  <SkeletonBox width={44} height={10} radius={5} />
                </View>
              </View>
            ))}
          </View>
        </SkeletonPulseProvider>
      ) : rows.length === 0 ? (
        <Text style={styles.empty}>No whispers yet 👻</Text>
      ) : (
        <>
          {/* A row is the message; tapping it opens the share card the web opens
              (`ShareMessageCard`), so a whisper can leave as a story. */}
          {rows.map((row) => (
            <Pressable
              key={row.id}
              onPress={() => {
                vibrate("tap");
                setSharing({ message: row.message || "", imageUrl: row.image_url || null });
              }}
              accessibilityRole="button"
              accessibilityLabel={row.message ? `Share the whisper: ${row.message}` : "Share this photo whisper"}
              style={({ pressed }) => [styles.whisperRow, pressed && styles.pressed]}
            >
              {row.message ? (
                <Text style={styles.whisperText}>“{row.message}”</Text>
              ) : row.image_url ? (
                <View style={styles.whisperPhoto}>
                  <Ionicons name="image-outline" size={14} color={COLORS.textSoft} />
                  <Text style={styles.whisperText}>Photo</Text>
                </View>
              ) : null}
              <View style={styles.whisperMeta}>
                <View style={styles.whisperMetaSide}>
                  <Ionicons name="chatbox-ellipses-outline" size={13} color={COLORS.muted} />
                  <Text style={styles.whisperMetaText}>Anonymous</Text>
                </View>
                <Text style={styles.whisperMetaText}>{timeAgo(row.created_at)}</Text>
              </View>
            </Pressable>
          ))}
        </>
      )}

      <MotionPresence>{sharing ? (
        <ShareMessageCard message={sharing.message} imageUrl={sharing.imageUrl} onClose={() => setSharing(null)} />
      ) : null}</MotionPresence>
    </View>
  );
}

/* ---------------------------------------------------------------------------
 * Need something to share? — the daily prompt
 * ------------------------------------------------------------------------ */

function DailyPrompt({ username }: { username?: string | null }) {
  const styles = useStyles(makeStyles);
  const { gate } = useSignInGate();
  const { showToast } = useToast();
  /* Today's prompt until the reader changes it — and the header says which one
     they are looking at, because "Today's Whisper" stops being true the moment
     a shuffle lands. */
  const [prompt, setPrompt] = useState<WhisperPrompt>(() => promptForDate(new Date()));
  const [today, setToday] = useState(() => formatPromptDate(new Date()));
  const [category, setCategory] = useState<PromptCategory>("random");
  const [isToday, setIsToday] = useState(true);
  const [sharing, setSharing] = useState(false);

  const link = username ? `${apiBase()}/u/${username}` : "";

  const shuffle = useCallback(() => {
    vibrate("tap");
    setPrompt((current) => nextPrompt(category, current.id));
    setIsToday(false);
  }, [category]);

  const pickCategory = useCallback((next: PromptCategory) => {
    vibrate("tap");
    setCategory(next);
    setPrompt(nextPrompt(next));
    setIsToday(false);
  }, []);

  const backToToday = useCallback(() => {
    vibrate("tap");
    setPrompt(promptForDate(new Date()));
    setToday(formatPromptDate(new Date()));
    setIsToday(true);
  }, []);

  const copy = useCallback(async () => {
    vibrate("tap");
    await Clipboard.setStringAsync(prompt.text);
    showToast("Prompt copied", { variant: "subtle" });
  }, [prompt.text, showToast]);

  /* A prompt with no link is a dead end, so a signed-out tap asks for the
     account instead of opening a card that cannot carry anything. */
  const share = useCallback(() => {
    if (!username) {
      gate("To share a prompt", () => router.push(ROUTES.LOGIN));
      return;
    }
    vibrate("tap");
    setSharing(true);
  }, [gate, username]);

  return (
    <View style={styles.prompt}>
      <View style={styles.promptHead}>
        <View style={styles.promptEyebrow}>
          <Ionicons name="sunny-outline" size={14} color={COLORS.warning} />
          <Text style={styles.promptEyebrowText}>{isToday ? "Today's Whisper" : "Your Prompt"}</Text>
        </View>
        {isToday ? (
          <Text style={styles.promptToday}>{today}</Text>
        ) : (
          <Pressable onPress={backToToday} accessibilityRole="button" accessibilityLabel="Back to today's prompt" style={({ pressed }) => [pressed && styles.pressed]}>
            <Text style={styles.promptBack}>Back to today</Text>
          </Pressable>
        )}
      </View>

      {/* Fixed floor so swapping a one-line prompt for a three-line one does not
          move the buttons under the reader's thumb. */}
      <View style={styles.promptBody}>
        <Text style={styles.promptText}>{prompt.text}</Text>
      </View>

      <View style={styles.promptActions}>
        <Pressable
          onPress={share}
          accessibilityRole="button"
          accessibilityLabel="Share this prompt"
          style={({ pressed }) => [styles.promptPrimary, pressed && styles.pressed]}
        >
          <LinearGradient colors={GRADIENT_COLORS} start={GRADIENT_START} end={GRADIENT_END} style={StyleSheet.absoluteFill} />
          <Ionicons name="share-social-outline" size={15} color={COLORS.contrast} />
          <Text style={styles.promptPrimaryText}>Share</Text>
        </Pressable>
        <Pressable
          onPress={() => void copy()}
          accessibilityRole="button"
          accessibilityLabel="Copy prompt"
          style={({ pressed }) => [styles.promptSecondary, pressed && styles.pressed]}
        >
          <Ionicons name="copy-outline" size={15} color={COLORS.textSoft} />
          <Text style={styles.promptSecondaryText}>Copy</Text>
        </Pressable>
        <Pressable
          onPress={shuffle}
          accessibilityRole="button"
          accessibilityLabel="Generate another prompt"
          style={({ pressed }) => [styles.promptShuffle, pressed && styles.pressed]}
        >
          <Ionicons name="refresh" size={17} color={COLORS.violet} />
        </Pressable>
      </View>

      <View style={styles.generator}>
        <View style={styles.generatorEyebrow}>
          <Ionicons name="sparkles" size={12} color={COLORS.violet} />
          <Text style={styles.generatorEyebrowText}>Generate a prompt</Text>
        </View>
        {/* A horizontal row rather than a wrap: eight chips wrapped to three
            rows and pushed the card's own content off the fold on a phone. */}
        <TabSwipeYield>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          {PROMPT_CATEGORIES.map((entry) => {
            const active = entry.key === category;
            return (
              <Pressable
                key={entry.key}
                onPress={() => pickCategory(entry.key)}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                accessibilityLabel={`Generate a ${entry.label} prompt`}
                style={[styles.chip, active && styles.chipActive]}
              >
                {active ? (
                  <LinearGradient colors={GRADIENT_COLORS} start={GRADIENT_START} end={GRADIENT_END} style={StyleSheet.absoluteFill} />
                ) : null}
                <Ionicons name={entry.icon as never} size={13} color={active ? COLORS.contrast : COLORS.violet} />
                <Text style={[styles.chipText, active && styles.chipTextActive]}>{entry.label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
        </TabSwipeYield>
      </View>

      {/* The prompt leaves as a card, not as a caption: a link on its own asks
          nothing, so the share caption carries the question. */}
      <MotionPresence>{sharing ? (
        <ShareMessageCard
          message={username ? `@${username}` : ""}
          prompt={prompt.text}
          accent={DAILY_ACCENT}
          shareUrl={link}
          shareText={`${prompt.text}\n\nTell me anonymously 👇`}
          onClose={() => setSharing(false)}
        />
      ) : null}</MotionPresence>
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    panel: {
      borderRadius: 18,
      borderWidth: 1,
      borderColor: COLORS.border,
      backgroundColor: COLORS.card,
      overflow: "hidden",
    },
    summary: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      minHeight: 58,
      paddingHorizontal: 16,
      paddingVertical: 14,
    },
    summaryTitle: { flexShrink: 1, color: COLORS.text, fontSize: 15, fontWeight: "800" },
    summaryAction: { flexDirection: "row", alignItems: "center", gap: 5 },
    summaryActionText: { color: COLORS.muted, fontSize: 12.5, fontWeight: "600" },
    body: { paddingHorizontal: 16, paddingBottom: 16 },
    pressed: { opacity: 0.85 },

    note: { color: COLORS.muted, fontSize: 12.5, lineHeight: 18 },
    list: { gap: 12 },
    /* "Latest whispers" + a cyan way through, as the web card runs them. */
    listHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
    listTitle: { color: COLORS.text, fontSize: 15, fontWeight: "800", letterSpacing: -0.2 },
    listAction: { flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 3 },
    listActionText: { color: COLORS.cyan, fontSize: 12.5, fontWeight: "700" },
    empty: { paddingVertical: 24, textAlign: "center", color: COLORS.muted, fontSize: 13 },
    /* A whisper row: one rounded 16px tile of white/5, the message quoted, the
       footer "Anonymous" on the left and the age on the right. */
    whisperRow: { borderRadius: 16, backgroundColor: COLORS.surface, padding: 14 },
    whisperText: { color: COLORS.text, fontSize: 13.5, lineHeight: 20 },
    whisperPhoto: { flexDirection: "row", alignItems: "center", gap: 6 },
    whisperMeta: { marginTop: 8, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    whisperMetaSide: { flexDirection: "row", alignItems: "center", gap: 6 },
    whisperMetaText: { color: COLORS.muted, fontSize: 11.5 },

    prompt: { gap: 12 },
    promptHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
    promptEyebrow: { flexDirection: "row", alignItems: "center", gap: 6 },
    /* The web paints this eyebrow `text-amber-300`, so it keeps its amber
       reading on both themes (dark #F59E0B / light #C2620A). */
    promptEyebrowText: { color: COLORS.warning, fontSize: 10.5, fontWeight: "800", letterSpacing: 1.4, textTransform: "uppercase" },
    promptToday: { color: COLORS.muted, fontSize: 11, fontWeight: "600" },
    promptBack: { color: COLORS.warning, fontSize: 11, fontWeight: "800", textDecorationLine: "underline" },
    promptBody: { minHeight: 88, justifyContent: "flex-start" },
    promptText: { color: COLORS.text, fontSize: 17, fontWeight: "800", lineHeight: 24, letterSpacing: -0.3 },
    promptActions: { flexDirection: "row", alignItems: "center", gap: 10 },
    promptPrimary: {
      flex: 1,
      minHeight: 44,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      borderRadius: 14,
      overflow: "hidden",
    },
    promptPrimaryText: { color: COLORS.contrast, fontSize: 13.5, fontWeight: "800" },
    promptSecondary: {
      minHeight: 44,
      paddingHorizontal: 18,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: COLORS.border,
      backgroundColor: COLORS.card,
    },
    promptSecondaryText: { color: COLORS.textSoft, fontSize: 13.5, fontWeight: "700" },
    promptShuffle: {
      width: 44,
      height: 44,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: COLORS.border,
      backgroundColor: COLORS.surface,
    },
    generator: { marginTop: 6, gap: 8 },
    generatorEyebrow: { flexDirection: "row", alignItems: "center", gap: 6 },
    generatorEyebrowText: { color: COLORS.violet, fontSize: 10.5, fontWeight: "800", letterSpacing: 1.2, textTransform: "uppercase" },
    chips: { gap: 8, paddingVertical: 2 },
    chip: {
      minHeight: 32,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 12,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: COLORS.border,
      backgroundColor: COLORS.surface,
      overflow: "hidden",
    },
    chipActive: { borderColor: "transparent" },
    chipText: { color: COLORS.muted, fontSize: 12, fontWeight: "700" },
    chipTextActive: { color: COLORS.text },
    promptShareText: { color: COLORS.contrast, fontSize: 13.5, fontWeight: "700" },
  });
