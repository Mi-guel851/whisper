import { useEffect, useRef, useState } from "react";
import * as FileSystem from "expo-file-system/legacy";
import { prepareEditorImage } from "./prepareEditorImage";
import type { PreparedEditorImage } from "./prepareEditorImage";

/** All filter tiles share a 256px source, never independent 2048px bitmaps.
 * Prepare only on demand; old/cancelled work owns and releases only its files. */
export function useEditorThumbnail(uri: string | null, width: number | undefined, height: number | undefined, enabled: boolean) {
  const [thumb, setThumb] = useState<{ source: string; generation: number; image: PreparedEditorImage } | null>(null);
  const request = `${uri}|${width}|${height}|${enabled}`;
  const version = useRef({ request, generation: 0 });
  if (version.current.request !== request) version.current = { request, generation: version.current.generation + 1 };
  const generation = version.current.generation;
  useEffect(() => {
    if (!enabled || !uri || !width || !height) return;
    let cancelled = false;
    let owned: string | null = null;
    const discard = (path: string) => { if (path !== uri) void FileSystem.deleteAsync(path, { idempotent: true }).catch(() => {}); };
    void prepareEditorImage(uri, width, height, 256).then(image => {
      if (cancelled) { discard(image.uri); return; }
      owned = image.uri;
      setThumb({ source: uri, generation, image });
    }).catch(() => { if (!cancelled) setThumb(null); });
    return () => { cancelled = true; if (owned) discard(owned); };
  }, [uri, width, height, enabled, generation]);
  return enabled && thumb?.source === uri && thumb.generation === generation ? thumb.image : null;
}
