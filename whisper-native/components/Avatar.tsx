import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import React from "react";
import { StyleSheet, Text, View } from "react-native";

import { useAnonName } from "@/lib/identity";
import { generatedAvatarUrl } from "@/lib/identity";
import { COLORS, GRADIENT_COLORS, useStyles } from "@/lib/theme";

/**
 * The identity chip.
 *
 * Whisper identities are generated, not uploaded — except for the signed-in
 * user's own profile, where `profiles.avatar_url` is a real picture they chose.
 * The gradient ring is what makes a column of otherwise similar glyphs
 * scannable, and it is the same accent the rest of the app uses.
 *
 * `official` swaps the generated face for the Whisper ghost. Callers pass it
 * only from a trusted source — `author_role === 'whisper_creator'` on a row the
 * database wrote, or the creator check for the signed-in account. An ordinary
 * user cannot pick this: avatars here are a pure function of the user id and
 * there is no upload path into the feed at all.
 */
export function Avatar({
  authorId,
  size = 40,
  official = false,
  imageUrl,
  ring = true,
}: {
  authorId?: string | null;
  size?: number;
  official?: boolean;
  /** A real avatar (the signed-in user's own profile picture). */
  imageUrl?: string | null;
  ring?: boolean;
}) {
  const styles = useStyles(makeStyles);
  const rounded = size / 2;

  const inner = official ? (
    <View
      style={[
        styles.officialInner,
        { width: size - 4, height: size - 4, borderRadius: rounded },
      ]}
    >
      <Image
        source={require("../assets/ghost-mark.png")}
        style={{ width: size - 10, height: size - 10 }}
        contentFit="contain"
      />
    </View>
  ) : imageUrl ? (
    <Image
      source={{ uri: imageUrl }}
      style={{ width: size - 4, height: size - 4, borderRadius: rounded }}
      contentFit="cover"
      transition={180}
    />
  ) : authorId ? (
    <Image
      source={{ uri: generatedAvatarUrl(authorId) }}
      style={{ width: size - 4, height: size - 4, borderRadius: rounded }}
      contentFit="cover"
      transition={180}
    />
  ) : (
    <View
      style={[
        styles.placeholder,
        { width: size - 4, height: size - 4, borderRadius: rounded },
      ]}
    >
      <Ionicons name="person" size={size * 0.45} color={COLORS.muted} />
    </View>
  );

  if (!ring) {
    /* Centred, not pinned to the top-left: `inner` is `size - 4` wide inside a
       `size` box, and the web's own face (`h-16 w-16` inside a 2px-ringed
       `p-[2px]` wrapper) is centred in it. Callers that draw their own ring —
       `/discover`'s three-stop avatar ring — rely on that gap being even. */
    return <View style={[styles.plain, { width: size, height: size }]}>{inner}</View>;
  }

  return (
    <LinearGradient
      colors={GRADIENT_COLORS}
      start={{ x: 0, y: 0.5 }}
      end={{ x: 1, y: 0.5 }}
      style={[styles.ring, { width: size, height: size, borderRadius: rounded }]}
    >
      {inner}
    </LinearGradient>
  );
}

/**
 * The feed's author chip: avatar plus name, always rendered together.
 *
 * The name resolves synchronously to the deterministic handle and upgrades to
 * the stored one when it lands, so this never renders an empty line while a
 * query is in flight.
 */
export function AuthorRow({
  authorId,
  official = false,
  size = 34,
  trailing,
  compact = false,
}: {
  authorId: string;
  official?: boolean;
  size?: number;
  trailing?: React.ReactNode;
  compact?: boolean;
}) {
  const styles = useStyles(makeStyles);
  const name = useAnonName(authorId);

  return (
    <View style={styles.authorRow}>
      <Avatar authorId={authorId} official={official} size={size} />
      <View style={styles.authorText}>
        <View style={styles.authorLine}>
          <Text style={[styles.authorName, compact && { fontSize: 14 }]} numberOfLines={1}>
            {official ? "Whisper" : name}
          </Text>
          {official && (
            <View style={styles.officialBadge}>
              <Ionicons name="checkmark" size={10} color={COLORS.contrast} />
            </View>
          )}
        </View>
        {trailing}
      </View>
    </View>
  );
}

/** The small "official" tick used beside a creator's name. */
export function OfficialBadge() {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.officialBadge}>
      <Ionicons name="checkmark" size={10} color={COLORS.contrast} />
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  ring: {
    alignItems: "center",
    justifyContent: "center",
    padding: 2,
  },
  /* The ring-less frame: a plain box holding a face four points smaller. */
  plain: {
    alignItems: "center",
    justifyContent: "center",
  },
  officialInner: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.background,
  },
  placeholder: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.surface,
  },
  authorRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  authorText: { flexShrink: 1 },
  authorLine: { flexDirection: "row", alignItems: "center", gap: 5 },
  authorName: { color: COLORS.text, fontSize: 15, fontWeight: "800" },
  officialBadge: {
    width: 15,
    height: 15,
    borderRadius: 8,
    // `.official-badge`: the brand ramp, not a flat cyan disc.
    backgroundColor: COLORS.purple,
    alignItems: "center",
    justifyContent: "center",
  },
});
