import { NextResponse } from "next/server";
import { publicWhisperRecipient } from "@/lib/publicWhisperRecipient";
import { isCloudinaryUrl } from "@/lib/cloudinary";
import { readBoundedImage } from "@/lib/boundedImage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Proxy pixels rather than redirecting: stored avatar URLs can contain account IDs. */
export async function GET(_req: Request, { params }: { params: Promise<{ username: string }> }) {
  const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" };
  try {
    const recipient = await publicWhisperRecipient((await params).username);
    const url = recipient?.avatar_url ? new URL(recipient.avatar_url) : null;
    const storageOrigin = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const allowed = url && url.protocol === "https:" && !url.username && !url.password && (
      isCloudinaryUrl(url.href) || (storageOrigin && url.origin === new URL(storageOrigin).origin && url.pathname.startsWith("/storage/v1/object/public/avatars/"))
    );
    if (!allowed || !url) return new NextResponse(null, { status: 404, headers });
    const response = await fetch(url, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10_000) });
    const image = response.ok ? await readBoundedImage(response, 2 * 1024 * 1024) : null;
    if (!image) return new NextResponse(null, { status: 404, headers });
    return new NextResponse(image.bytes, { headers: { ...headers, "Content-Type": image.contentType } });
  } catch { return new NextResponse(null, { status: 404, headers }); }
}
