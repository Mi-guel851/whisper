import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { CLOUDINARY_CLOUD_NAME, CLOUDINARY_FOLDERS, cloudinaryPublicId, isCloudinaryUrl } from "@/lib/cloudinary";
import { consume, rateLimitedResponse } from "@/lib/apiGuard";

export const runtime = "nodejs";

/**
 * Checks the asynchronous Cloudinary AI cutout job for a sticker owned by the
 * authenticated user. Cloudinary's upload response is deliberately pending;
 * the Admin API secret stays on the server while the native maker waits for the
 * final transparent PNG delivery URL.
 */
export async function POST(req: NextRequest) {
  try {
    const authorization = req.headers.get("authorization");
    if (!authorization?.startsWith("Bearer ")) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    }
    const accessToken = authorization.slice("Bearer ".length);

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!supabaseUrl || !anonKey) {
      return NextResponse.json({ error: "Server not configured" }, { status: 500 });
    }
    const auth = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: { user }, error } = await auth.auth.getUser(accessToken);
    if (error || !user) return NextResponse.json({ error: "Invalid session" }, { status: 401 });

    const guard = await consume("cloudinary-bg-status", `u:${user.id}`, 120, 60_000);
    if (guard) return rateLimitedResponse(guard);

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Malformed request" }, { status: 400 });
    }
    const publicId = (body as { publicId?: unknown } | null)?.publicId;
    if (typeof publicId !== "string" || publicId.length > 240) {
      return NextResponse.json({ error: "Invalid sticker asset" }, { status: 400 });
    }

    const ownerPrefix = `${CLOUDINARY_FOLDERS.stickers}/${user.id}/`;
    const assetName = publicId.startsWith(ownerPrefix) ? publicId.slice(ownerPrefix.length) : "";
    if (!/^[A-Za-z0-9_-]{1,160}$/.test(assetName)) {
      return NextResponse.json({ error: "That sticker isn't yours." }, { status: 403 });
    }

    const apiKey = process.env.CLOUDINARY_API_KEY;
    const apiSecret = process.env.CLOUDINARY_API_SECRET;
    if (!apiKey || !apiSecret) {
      return NextResponse.json({ error: "BACKGROUND_REMOVAL_UNAVAILABLE" }, { status: 503 });
    }

    const encodedPublicId = publicId.split("/").map(encodeURIComponent).join("/");
    const resourceUrl = new URL(
      `https://api.cloudinary.com/v1_1/${encodeURIComponent(CLOUDINARY_CLOUD_NAME)}/resources/image/upload/${encodedPublicId}`
    );
    resourceUrl.searchParams.set("fields", "info,secure_url");

    const cloudinaryResponse = await fetch(resourceUrl, {
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
      headers: {
        Authorization: `Basic ${Buffer.from(`${apiKey}:${apiSecret}`).toString("base64")}`,
      },
    });
    if (!cloudinaryResponse.ok) {
      console.error("[cloudinary/background-removal-status] Admin API returned", cloudinaryResponse.status);
      return NextResponse.json({ error: "Couldn't check background removal." }, { status: 502 });
    }

    const resource = await cloudinaryResponse.json() as {
      info?: { background_removal?: { cloudinary_ai?: { status?: unknown } } };
      secure_url?: unknown;
    };
    const status = resource.info?.background_removal?.cloudinary_ai?.status;
    if (status === "pending" || status === "processing") {
      return NextResponse.json({ status: "pending" }, { headers: { "Cache-Control": "no-store" } });
    }
    if (status !== "complete") {
      return NextResponse.json({ error: "Background removal did not complete." }, { status: 502 });
    }

    const url = resource.secure_url;
    if (typeof url !== "string" || !isCloudinaryUrl(url) || cloudinaryPublicId(url) !== publicId) {
      console.error("[cloudinary/background-removal-status] Completed asset URL failed ownership validation.");
      return NextResponse.json({ error: "Couldn't verify the processed sticker." }, { status: 502 });
    }
    return NextResponse.json({ status: "complete", url }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[cloudinary/background-removal-status] route error:", error);
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}
