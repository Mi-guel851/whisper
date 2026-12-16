import { Image } from "expo-image";

/* A long feed session leaves every viewed bitmap in expo-image's process-wide
   memory cache. The disk cache is the durable one; this releases only the
   decoded copies at safe points, which is what keeps a later composer mount
   from being the allocation that pushes an already-large process over the
   native memory limit. */
let pending: Promise<boolean> | null = null;

export function trimImageMemory(): void {
  if (pending) return;
  pending = Image.clearMemoryCache().catch(() => false).finally(() => { pending = null; });
}
