import { localAccount } from "@/lib/localFirst/account";
import { localMedia,resolveMedia,autoDownloadAllowed } from "@/lib/localFirst/media";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import React, {useEffect,useState} from "react";
import { StyleSheet, Text, View } from "react-native";

import OfficialBadge from "@/components/OfficialBadge";
import { TimelineImage } from "@/components/TimelineImage";
import { useAnonName } from "@/lib/identity";
import { generatedAvatarUrl } from "@/lib/identity";
import { useNetworkState } from "@/lib/net";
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
  persistent = false,
}: {
  authorId?: string | null;
  size?: number;
  official?: boolean;
  /** A real avatar (the signed-in user's own profile picture). */
  imageUrl?: string | null;
  ring?: boolean;
  persistent?: boolean;
  /** Lean native recycling for dense timelines; capture surfaces keep their decode gate. */
  timeline?: boolean;
}) {
  const styles = useStyles(makeStyles);
  const rounded = size / 2;
  const ImageView = TimelineImage;
  const network = useNetworkState();
  const [offlineAvatar,setOfflineAvatar]=useState<{key:string;uri:string|null}|null>(null);
  const avatarKey = authorId ? `${authorId}:${imageUrl?imageUrl.split("?")[0]:generatedAvatarUrl(authorId)}` : "";
  useEffect(()=>{let alive=true;const owner=localAccount();if(owner&&authorId)void(async()=>{const reference=imageUrl?imageUrl.split("?")[0]:generatedAvatarUrl(authorId);const id=imageUrl?`avatar:${authorId}:${reference}`:`avatar:${authorId}`;let uri=await localMedia(owner,id);if(!uri&&reference&&(persistent||authorId===owner)&&await autoDownloadAllowed(owner))uri=await resolveMedia({owner,id,kind:"avatar",source:async()=>imageUrl??generatedAvatarUrl(authorId),extension:"png"});if(alive)setOfflineAvatar({key:avatarKey,uri})})().catch(()=>{});return()=>{alive=false}},[authorId,imageUrl,persistent,avatarKey]);
  /* The persistent file, when this identity has one, is the only uri the
     offline branch may render. Without it the remote URL would go to the
     HTTP image cache and come back as a broken placeholder — a deliberate
     neutral face is the honest offline state for a never-downloaded avatar. */
  const localUri = offlineAvatar?.key===avatarKey ? offlineAvatar.uri : null;
  const offlineWithoutFile = network==="offline" && !localUri;
  const placeholder = (
    <View
      style={[
        styles.placeholder,
        { width: size - 4, height: size - 4, borderRadius: rounded },
      ]}
    >
      <Ionicons name="person" size={size * 0.45} color={COLORS.muted} />
    </View>
  );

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
    offlineWithoutFile ? placeholder : (
    <ImageView
      uri={localUri??imageUrl}
      preview={imageUrl}
      style={{ width: size - 4, height: size - 4, borderRadius: rounded }}
      contentFit="cover"
      transition={0}
      cachePolicy="memory-disk"
    />
    )
  ) : authorId ? (
    offlineWithoutFile ? placeholder : (
    <ImageView
      uri={localUri??generatedAvatarUrl(authorId)}
      preview={generatedAvatarUrl(authorId)}
      style={{ width: size - 4, height: size - 4, borderRadius: rounded }}
      contentFit="cover"
      transition={0}
      cachePolicy="memory-disk"
    />
    )
  ) : placeholder;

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
          {official ? <OfficialBadge size="compact" /> : null}
        </View>
        {trailing}
      </View>
    </View>
  );
}

export { OfficialBadge } from "@/components/OfficialBadge";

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
});
