import { localAccount } from "@/lib/localFirst/account";
import { localMedia,resolveMedia,avatarCacheAllowed } from "@/lib/localFirst/media";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import React, {useEffect,useState} from "react";
import { StyleSheet, Text, View } from "react-native";

import { VerifiedBadge } from "@/components/VerifiedBadge";
import { TimelineImage } from "@/components/TimelineImage";
import { useAnonName } from "@/lib/identity";
import { generatedAvatarUrl } from "@/lib/identity";
import { useNetworkState } from "@/lib/net";
import { COLORS, useStyles } from "@/lib/theme";

/**
 * The identity chip.
 *
 * Whisper identities are generated, not uploaded — except for the signed-in
 * user's own profile, where `profiles.avatar_url` is a real picture they chose.
 *
 * NO GRADIENT RING (2026-12-28). Every avatar used to sit inside a cyan→violet
 * ring. It stopped earning its place: it made a column of faces read as one
 * decorated object, it fought the mark above it, and it spends the app's one
 * accent on decoration instead of on actions. Faces are plain now — the same
 * decision as the web's `.avatar-ring` / `.feed-avatar-ring` — and the ring is
 * left unspent for a story ring, which is the only thing that should ever
 * light up around an avatar.
 *
 * There is no special face for any account: the official account's picture is
 * ordinary profile data (`imageUrl` when the post is non-anonymous), exactly
 * like everyone else's, and an anonymous author keeps the generated face.
 */
export function Avatar({
  authorId,
  size = 40,
  imageUrl,
  ring = true,
  persistent = false,
  timeline = false,
}: {
  authorId?: string | null;
  size?: number;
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
  /* TIMELINE ROWS DO NO PER-RECYCLE ASYNC WORK. A feed/inbox row is recycled
     constantly while flinging; the full path below runs a SQLite localMedia()
     query, a network-state subscription and a setState re-render for EVERY
     avatar that scrolls into view — JS-thread and bridge work in the middle
     of the scroll, for a 34-46dp face expo-image already disk-caches by URL.
     Timeline avatars therefore render the remote URL straight through
     TimelineImage (recyclingKey + memory-disk cache + downscaling); the
     persistent-file/offline-placeholder behaviour stays for profile, chat
     headers and other non-recycled surfaces. */
  const lean = timeline && !persistent;
  const network = useNetworkState(!lean);
  const [offlineAvatar,setOfflineAvatar]=useState<{key:string;uri:string|null}|null>(null);
  const avatarKey = authorId ? `${authorId}:${imageUrl?imageUrl.split("?")[0]:generatedAvatarUrl(authorId)}` : "";
  useEffect(()=>{if(lean)return;let alive=true;const owner=localAccount();if(owner&&authorId)void(async()=>{const reference=imageUrl?imageUrl.split("?")[0]:generatedAvatarUrl(authorId);const id=imageUrl?`avatar:${authorId}:${reference}`:`avatar:${authorId}`;let uri=await localMedia(owner,id);if(!uri&&reference&&(persistent||authorId===owner)&&await avatarCacheAllowed(owner))uri=await resolveMedia({owner,id,kind:"avatar",source:async()=>imageUrl??generatedAvatarUrl(authorId),extension:"png"});if(alive)setOfflineAvatar({key:avatarKey,uri})})().catch(()=>{});return()=>{alive=false}},[authorId,imageUrl,persistent,avatarKey,lean]);
  /* The persistent file, when this identity has one, is the only uri the
     offline branch may render. Without it the remote URL would go to the
     HTTP image cache and come back as a broken placeholder — a deliberate
     neutral face is the honest offline state for a never-downloaded avatar. */
  const localUri = !lean && offlineAvatar?.key===avatarKey ? offlineAvatar.uri : null;
  const offlineWithoutFile = !lean && network==="offline" && !localUri;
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

  const inner = imageUrl ? (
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
      uri={localUri??generatedAvatarUrl(authorId, size)}
      preview={generatedAvatarUrl(authorId, size)}
      style={{ width: size - 4, height: size - 4, borderRadius: rounded }}
      contentFit="cover"
      transition={0}
      cachePolicy="memory-disk"
    />
    )
  ) : placeholder;

  /* Both branches are a plain, centred box of the same size: the old ring was a
     2px gradient padding, so keeping the padding and dropping the gradient
     repaints whole timelines (feed, inbox, rails, profile) without moving a
     single pixel of any face. `ring` therefore now means "keep the 2px inset",
     not "paint a ring". */
  return (
    <View style={[ring ? styles.ring : styles.plain, { width: size, height: size }]}>
      {inner}
    </View>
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
  size = 34,
  trailing,
  compact = false,
}: {
  authorId: string;
  size?: number;
  trailing?: React.ReactNode;
  compact?: boolean;
}) {
  const styles = useStyles(makeStyles);
  const name = useAnonName(authorId);

  return (
    <View style={styles.authorRow}>
      <Avatar authorId={authorId} size={size} />
      <View style={styles.authorText}>
        <View style={styles.authorLine}>
          <Text style={[styles.authorName, compact && { fontSize: 14 }]} numberOfLines={1}>
            {name}
          </Text>
          <VerifiedBadge size={14} userId={authorId} />
        </View>
        {trailing}
      </View>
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
