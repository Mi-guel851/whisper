import React, { useMemo, useRef } from "react";
import { Image, type ImageProps } from "expo-image";

/** Recycle the native drawable instead of remounting it. No JS decode gate,
 * per-image pulse or display callback runs for a rapidly passing timeline row.
 * Capture/view-once reveal surfaces continue to use LoadingImage. */
export const TimelineImage = React.memo(function TimelineImage({ uri, preview, onError, onLoad, ...props }: Omit<ImageProps, "source" | "placeholder"> & {
  uri: string; preview?: string | null;
}) {
  const source = useMemo(() => ({ uri }), [uri]);
  const placeholder = useMemo(() => preview ? { uri: preview } : undefined, [preview]);
  const current = useRef({ uri, generation: 0 });
  if (current.current.uri !== uri) current.current = { uri, generation: current.current.generation + 1 };
  const generation = current.current.generation;
  const handleError: ImageProps["onError"] = event => { if (current.current.generation === generation) onError?.(event); };
  const handleLoad: ImageProps["onLoad"] = event => { if (current.current.generation === generation) onLoad?.(event); };
  return <Image {...props} source={source} placeholder={placeholder} recyclingKey={uri}
    contentFit={props.contentFit ?? "cover"} placeholderContentFit={props.contentFit ?? "cover"}
    cachePolicy={props.cachePolicy ?? "memory-disk"} allowDownscaling autoplay={false} transition={0}
    onError={onError ? handleError : undefined}
    onLoad={onLoad ? handleLoad : undefined} />;
});
