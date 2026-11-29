import { useEffect, useState } from "react";
import { Text, View, type StyleProp, type ImageStyle } from "react-native";
import { LoadingImage } from "./LoadingImage";
import { useSession } from "@/lib/session";
import { useNetworkState } from "@/lib/net";
import {
  localMedia,
  resolveMedia,
  autoDownloadAllowed,
} from "@/lib/localFirst/media";
import { COLORS } from "@/lib/theme";
import type { Whisper } from "@/lib/types";
/** Anonymous Whisper images are reusable in the existing viewer contract.
 * DM view-once images never use this component or the persistent manager. */
export function LocalWhisperImage({
  whisper,
  style,
  manual = false,
}: {
  whisper: Whisper;
  style: StyleProp<ImageStyle>;
  manual?: boolean;
}) {
  const { userId } = useSession(),
    network = useNetworkState();
  const [saved, setSaved] = useState<{ id: string; uri: string } | null>(null);
  useEffect(() => {
    let alive = true;
    if (!userId || !whisper.image_url) return;
    const owner = userId,
      id = `whisper-image:${whisper.id}`;
    void (async () => {
      let uri = await localMedia(owner, id);
      if (!uri && (manual || (await autoDownloadAllowed(owner))))
        uri = await resolveMedia({
          owner,
          id,
          kind: "image",
          messageId: whisper.id,
          source: async () => whisper.image_url!,
          extension: "jpg",
        });
      if (alive && uri) setSaved({ id: whisper.id, uri });
    })().catch(() => {});
    return () => {
      alive = false;
    };
  }, [userId, whisper.id, whisper.image_url, manual, network]);
  const uri = saved?.id === whisper.id ? saved.uri : null;
  if (!uri && network === "offline")
    return (
      <View style={[style, { justifyContent: "center", alignItems: "center" }]}>
        <Text style={{ color: COLORS.muted, fontSize: 13 }}>
          Download when connected
        </Text>
      </View>
    );
  return (
    <LoadingImage
      uri={uri ?? whisper.image_url ?? ""}
      style={style}
      contentFit="cover"
      cachePolicy="memory-disk"
    />
  );
}
