import React, { useMemo, useRef } from "react";
import { Image, type ImageProps } from "expo-image";

/** Recycle the native drawable instead of remounting it. No JS decode gate,
 * per-image pulse or display callback runs for a rapidly passing timeline row.
 * Capture/view-once reveal surfaces continue to use LoadingImage. */
export const TimelineImage = React.memo(function TimelineImage({ uri, preview, blurhash, onError, onLoad, ...props }: Omit<ImageProps, "source" | "placeholder"> & {
  uri: string;
  preview?: string | null;
  /**
   * A blurhash for this photo, when the device knows one (see
   * `lib/blurhashStore`). It is used only when there is no server thumbnail:
   * a real preview is a sharper placeholder than a colour field, so the
   * thumbnail always wins.
   */
  blurhash?: string | null;
}) {
  const source = useMemo(() => ({ uri }), [uri]);
  const placeholder = useMemo(
    () => (preview && preview !== uri ? { uri: preview } : blurhash ? blurhash : undefined),
    [preview, blurhash, uri]
  );
  const current = useRef({ uri, generation: 0 });
  if (current.current.uri !== uri) current.current = { uri, generation: current.current.generation + 1 };
  const generation = current.current.generation;
  const handleError: ImageProps["onError"] = event => { if (current.current.generation === generation) onError?.(event); };
  const handleLoad: ImageProps["onLoad"] = event => { if (current.current.generation === generation) onLoad?.(event); };
  return <Image {...props} source={source} placeholder={placeholder} recyclingKey={uri}
    contentFit={props.contentFit ?? "cover"} placeholderContentFit={props.contentFit ?? "cover"}
    cachePolicy={props.cachePolicy ?? "disk"} allowDownscaling autoplay={false} transition={0}
    /* Avatars and timeline photos are drawn at a fraction of their source
       size; downscaling is what keeps a 4000px portrait from being decoded
       in full for a 56px circle. */
    onError={onError ? handleError : undefined}
    onLoad={onLoad ? handleLoad : undefined} />;
});
