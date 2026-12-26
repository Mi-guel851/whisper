import { MotionPresence } from "@/components/SpringModal";
import Ionicons from "@expo/vector-icons/Ionicons";
import * as Clipboard from "expo-clipboard";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { BlurView } from "@/lib/safeBlur";
import { scheduleIdleTask } from "@/lib/idleTask";
import { BLUR_METHOD } from "@/lib/blur";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import Animated, { FadeInDown } from "react-native-reanimated";

import { GradientButton } from "@/components/GradientButton";
import ShareMessageCard from "@/components/ShareMessageCard";
import { BackButton } from "@/components/ui/BackButton";
import { Screen } from "@/components/Screen";
import { supabase } from "@/lib/supabase";
import { WHISPER_GAMES, type WhisperGame } from "@/lib/games";
import { vibrate } from "@/lib/haptics";
import { peekProfileCache, readCachedProfile, whisperLink } from "@/lib/profile";
import { isOnline, useNetworkState } from "@/lib/net";
import { ConnectionRequired } from "@/components/ConnectionRequired";
import { useSession } from "@/lib/session";
import { useToast } from "@/lib/toast";
import { CARD_SHADOW, COLORS, GLASS, RADIUS, useStyles } from "@/lib/theme";
import { GamesSkeleton } from "@/components/skeleton/presets";

/**
 * Whisper Games — minimal back arrow, no card
 */
export default function Games() {
  const styles = useStyles(makeStyles);
  const router = useRouter();
  const { userId } = useSession();
  const { showToast } = useToast();

  const network = useNetworkState();
  const [username, setUsername] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [shareGame, setShareGame] = useState<WhisperGame | null>(null);

  /* Deferred to the first idle slot so the push transition owns the thread;
     the `cancelled` guard below is unchanged. */
  useEffect(() => {
    let cancelled = false;

    async function load() {
      if (!userId) {
        setLoading(false);
        return;
      }
      /* Local username first: offline, the cached profile is the only
         honest source, and a failed fetch must not read as "no username". */
      const cached = peekProfileCache(userId) ?? (await readCachedProfile(userId).catch(() => null));
      if (cancelled) return;
      if (cached?.username) {
        setUsername(cached.username);
        setLoading(false);
        if (!isOnline()) return;
      }
      const { data } = await supabase
        .from("profiles")
        .select("username")
        .eq("id", userId)
        .maybeSingle();
      if (cancelled) return;
      setUsername((current) => (data as { username: string | null } | null)?.username ?? current);
      setLoading(false);
    }

    const task = scheduleIdleTask(() => {
      void load();
    });
    return () => {
      cancelled = true;
      task.cancel();
    };
  }, [userId]);

  const link = username ? whisperLink(username) : null;

  const composeMessage = useCallback(
    (prompt: string) => `${prompt}\n\nTell me anonymously 👇\n${link ?? whisperLink(null)}`,
    [link]
  );

  const handleShare = useCallback(
    (game: WhisperGame) => {
      vibrate();
      setShareGame(game);
    },
    []
  );

  const handleCopy = useCallback(
    async (game: WhisperGame) => {
      try {
        await Clipboard.setStringAsync(composeMessage(game.prompt));
      } catch {
        showToast("Couldn't copy — try sharing instead.", { variant: "warning" });
        return;
      }
      vibrate();
      setCopiedId(game.id);
      showToast("Prompt and link copied", { variant: "subtle" });
      setTimeout(() => {
        setCopiedId((current) => (current === game.id ? null : current));
      }, 1600);
    },
    [composeMessage, showToast]
  );

  return (
    <Screen edges={["top", "left", "right"]}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <BackButton onPress={() => ((router.canGoBack && router.canGoBack()) ? router.back() : router.replace("/(tabs)/feed"))} />
        <View style={styles.header}>
          <Ionicons name="game-controller-outline" size={22} color={COLORS.purple} />
          <Text style={styles.eyebrow}>Whisper Games</Text>
        </View>
        <Text style={styles.title}>Pick one. Send it. See what happens.</Text>
        <Text style={styles.subtitle}>
          Every game is a question people can answer anonymously. Share one and your Whisper link
          goes with it.
        </Text>

        <ConnectionRequired feature="games" />
        {loading ? (
          <GamesSkeleton />
        ) : null}
        {network !== "offline" && !link && !loading ? (
          <View style={styles.notice}>
            <Ionicons name="information-circle-outline" size={16} color={COLORS.warning} />
            <Text style={styles.noticeText}>
              Set a username on your profile first — that&apos;s what creates the link these games
              are shared with.
            </Text>
            <GradientButton
              label="Set a username"
              icon="person-outline"
              size="sm"
              onPress={() => router.push("/settings")}
              style={styles.noticeCta}
            />
          </View>
        ) : null}

        {WHISPER_GAMES.map((game, index) => (
          <Animated.View key={game.id} entering={FadeInDown.delay(index * 55).springify().damping(16)}>
            <View style={styles.card}>
              <BlurView intensity={GLASS.blurIntensity} tint={GLASS.tint} blurMethod={BLUR_METHOD} style={StyleSheet.absoluteFill} />
              <View style={styles.cardTop}>
                <View style={[styles.tile, { backgroundColor: game.gradient[1] }]}>
                  <View
                    style={[
                      styles.tileInner,
                      { backgroundColor: game.gradient[0] },
                    ]}
                  />
                  <Ionicons
                    name={game.icon as keyof typeof Ionicons.glyphMap}
                    size={26}
                    color={COLORS.contrast}
                  />
                </View>
                <View style={styles.cardHeading}>
                  <Text style={styles.cardTitle}>{game.title}</Text>
                  <Text style={styles.cardTagline}>{game.tagline}</Text>
                </View>
              </View>

              <Text style={styles.cardPrompt}>“{game.prompt}”</Text>

              <View style={styles.cardActions}>
                <GradientButton
                  label="Share"
                  icon="share-social-outline"
                  size="sm"
                  onPress={() => void handleShare(game)}
                  style={styles.shareBtn}
                />
                <Pressable
                  accessibilityLabel={`Copy the ${game.title} prompt`}
                  onPress={() => void handleCopy(game)}
                  style={({ pressed }) => [styles.copyBtn, pressed && styles.copyBtnPressed]}
                >
                  <Ionicons
                    name={copiedId === game.id ? "checkmark" : "copy-outline"}
                    size={17}
                    color={copiedId === game.id ? COLORS.teal300 : COLORS.subtle}
                  />
                </Pressable>
              </View>
            </View>
          </Animated.View>
        ))}
      </ScrollView>

      <MotionPresence>{shareGame ? (
        <ShareMessageCard
          prompt={shareGame.prompt}
          accent={shareGame.gradient}
          message={username ? `@${username}` : ""}
          shareUrl={link ?? undefined}
          shareText={`${shareGame.prompt}\n\nTell me anonymously 👇`}
          onClose={() => setShareGame(null)}
        />
      ) : null}</MotionPresence>
    </Screen>
  );
}

const makeStyles = () => StyleSheet.create({
  scroll: { padding: 18, paddingBottom: 48, gap: 14 },

  header: { flexDirection: "row", alignItems: "center", gap: 7 },
  eyebrow: { color: COLORS.purple, fontSize: 12, fontWeight: "900", letterSpacing: 1.2, textTransform: "uppercase" },
  title: { color: COLORS.text, fontSize: 24, fontWeight: "900", lineHeight: 30 },
  subtitle: { color: COLORS.muted, fontSize: 13.5, lineHeight: 20, marginTop: -6 },

  notice: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8,
    padding: 12,
    borderRadius: RADIUS.md,
    backgroundColor: "rgba(245,158,11,0.10)",
    borderWidth: 1,
    borderColor: "rgba(245,158,11,0.32)",
  },
  noticeText: { flex: 1, color: COLORS.warning, fontSize: 12, lineHeight: 17 },
  noticeCta: { width: "100%", marginTop: 2 },

  card: {
    padding: 14,
    gap: 10,
    borderRadius: RADIUS.xl,
    backgroundColor: GLASS.background,
    borderWidth: 1,
    borderColor: GLASS.border,
    overflow: "hidden",
    ...CARD_SHADOW,
  },
  cardTop: { flexDirection: "row", alignItems: "center", gap: 12 },
  tile: {
    width: 46,
    height: 46,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  tileInner: { ...StyleSheet.absoluteFill, opacity: 0.55 },
  cardHeading: { flex: 1, gap: 2 },
  cardTitle: { color: COLORS.text, fontSize: 15, fontWeight: "900" },
  cardTagline: { color: COLORS.subtle, fontSize: 12, lineHeight: 16 },
  cardPrompt: { color: COLORS.muted, fontSize: 13, lineHeight: 19, fontStyle: "italic" },

  cardActions: { flexDirection: "row", alignItems: "center", gap: 8 },
  shareBtn: { flex: 1 },
  copyBtn: {
    width: 40,
    height: 40,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: GLASS.buttonSecondary.bg,
    borderWidth: 1,
    borderColor: GLASS.border,
  },
  copyBtnPressed: { transform: [{ scale: 0.92 }], backgroundColor: "rgba(34,211,238,0.10)" },
});
