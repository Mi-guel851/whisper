import { NextRequest, NextResponse } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { isCloudinaryUrl } from "@/lib/cloudinary";
import { fetchCloudinaryImage } from "@/lib/cloudinary.server";
import { consume, rateLimitedResponse } from "@/lib/apiGuard";

/**
 * Serves a feed photo, once per viewer.
 *
 * Why this route exists at all: the photo's real address is never given to a
 * browser. `public_feed_page` returns `has_image`, not `image_path`, so every
 * photo in the feed comes through here — which makes this the single place that
 * can decide whether this particular person still has a look left.
 *
 * How "once" differs from chat's view-once. A direct message has one recipient,
 * so `/api/photos/view` can destroy the image on first open and be done. A feed
 * post has thousands of viewers — destroying it for the first would break it for
 * everyone else. So the receipt is per viewer: a row in
 * `public_feed_post_image_views`, keyed `(post_id, viewer_id)`, and the image
 * outlives every individual view.
 *
 * Storage: `image_path` holds a Cloudinary delivery URL for posts written since
 * the migration and a `feed-photos` object key for older ones. Both are read.
 * Note what changed in the threat model — the old bucket was private, so no URL
 * existed at all; a Cloudinary URL is fetchable by anyone who obtains it, and
 * what keeps it unobtainable is that it stays server-side. That is why the bytes
 * are proxied here rather than redirected to.
 *
 * Ordering matters and mirrors the chat route deliberately: **read first,
 * record second.** A network failure fetching the bytes must not spend the
 * viewer's only look. And the response is only sent once the receipt is written,
 * so the reverse — a look that was never recorded — cannot happen either.
 *
 * ---------------------------------------------------------------------------
 * GET — THE ORDINARY PHOTO
 *
 * A post whose author chose a **normal** photo is not a one-look whisper, so it
 * is not served by the machinery above at all: `GET ?post=<id>` streams it with
 * a public, cacheable address. That is what lets the picture appear in a feed
 * `<img>`, in a link preview, and in the card a user shares to WhatsApp — none
 * of which can carry a session or spend a look.
 *
 * Two rules keep that honest:
 *
 *   1. **The mode is the server's, not the client's.** The route re-reads
 *      `is_view_once` from the row on every request. A view-once photo has no
 *      public address at all — asking for it is a 404, not a leak.
 *   2. **A signed-in viewer is still filtered.** Anonymous fetches are the
 *      preview bots and the crawlers, which have no relationship to the author
 *      to leak; a request that does carry a session is checked against
 *      `blocked_users` in both directions, exactly like the feed query, so a
 *      blocked viewer cannot fetch the picture either.
 */

/** Reads a post's image bytes, from Cloudinary or from the legacy bucket. */
async function readImageBytes(
  supabaseAdmin: SupabaseClient,
  imagePath: string
): Promise<{ bytes: ArrayBuffer; contentType: string } | null> {
  if (isCloudinaryUrl(imagePath)) {
    const image = await fetchCloudinaryImage(imagePath);
    return image ? { bytes: image.bytes, contentType: image.contentType } : null;
  }

  /* Legacy: a `feed-photos` object key from before the migration. */
  const { data: file, error } = await supabaseAdmin.storage.from("feed-photos").download(imagePath);
  if (error || !file) {
    console.error("[feed/photo] download failed:", error?.message);
    return null;
  }
  return { bytes: await file.arrayBuffer(), contentType: file.type || "image/jpeg" };
}

export async function GET(req: NextRequest) {
  try {
    const postId = req.nextUrl.searchParams.get("post");
    const rawIndex = req.nextUrl.searchParams.get("index");
    const photoIndex = rawIndex === null ? 0 : Number(rawIndex);
    if (!postId) {
      return NextResponse.json({ error: "Missing post" }, { status: 400 });
    }
    if (!Number.isInteger(photoIndex) || photoIndex < 0 || photoIndex > 3) {
      return NextResponse.json({ error: "Invalid photo index" }, { status: 400 });
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!supabaseUrl || !anonKey || !serviceKey) {
      console.error("[feed/photo] Supabase environment variables are not set.");
      return NextResponse.json({ error: "Server not configured" }, { status: 500 });
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    /* `is_view_once` is read here rather than trusted from anything the caller
       sent: an ordinary photo is the only thing this route will ever serve. A
       pre-migration database has no such column, and then nothing is ordinary —
       every photo keeps the one-look route it has today. */
    const { data: post, error: postError } = await supabaseAdmin
      .from("public_feed_posts")
      .select("id, author_id, image_path, expires_at, is_view_once")
      .eq("id", postId)
      .maybeSingle();

    if (postError) {
      /* A missing column means this deployment has not applied the photo-mode
         migration, so no photo is public yet. That is a 404, not a 500. */
      if (isMissingColumnError(postError)) {
        return NextResponse.json({ error: "No public photo" }, { status: 404 });
      }
      console.error("[feed/photo] lookup failed:", postError.message);
      return NextResponse.json({ error: "Server error" }, { status: 500 });
    }
    if (!post) {
      return NextResponse.json({ error: "Post not found" }, { status: 404 });
    }
    if (post.is_view_once !== false) {
      return NextResponse.json({ error: "No public photo" }, { status: 404 });
    }

    let imagePath: string | null = photoIndex === 0 ? post.image_path : null;
    if (photoIndex > 0) {
      const { data: extra, error: extraError } = await supabaseAdmin
        .from("public_feed_post_photos")
        .select("image_path")
        .eq("post_id", postId)
        .eq("image_index", photoIndex)
        .maybeSingle();
      if (extraError) {
        if (isMissingColumnError(extraError) || extraError.code === "42P01" || extraError.code === "PGRST205") {
          return NextResponse.json({ error: "No public photo" }, { status: 404 });
        }
        console.error("[feed/photo] extra photo lookup failed:", extraError.message);
        return NextResponse.json({ error: "Server error" }, { status: 500 });
      }
      imagePath = extra?.image_path ?? null;
    }
    if (!imagePath) return NextResponse.json({ error: "Post not found" }, { status: 404 });

    if (new Date(post.expires_at).getTime() <= Date.now()) {
      return NextResponse.json({ error: "This whisper has expired" }, { status: 410 });
    }

    /* A viewer who identifies themselves gets the feed's own block filter; an
       anonymous fetch (a preview bot, a crawler, an <img>) gets the bytes. */
    const authHeader = req.headers.get("authorization");
    if (authHeader?.startsWith("Bearer ")) {
      const supabaseAuth = createClient(supabaseUrl, anonKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const {
        data: { user },
      } = await supabaseAuth.auth.getUser(authHeader.slice("Bearer ".length));

      if (user && user.id !== post.author_id) {
        const { data: blocks } = await supabaseAdmin
          .from("blocked_users")
          .select("user_id")
          .or(
            `and(user_id.eq.${user.id},blocked_user_id.eq.${post.author_id}),` +
              `and(user_id.eq.${post.author_id},blocked_user_id.eq.${user.id})`
          )
          .limit(1);

        if (blocks && blocks.length > 0) {
          return NextResponse.json({ error: "Not available" }, { status: 403 });
        }
      }
    }

    const image = await readImageBytes(supabaseAdmin, imagePath);
    if (!image) {
      return NextResponse.json({ error: "Photo unavailable" }, { status: 404 });
    }

    return new NextResponse(image.bytes, {
      status: 200,
      headers: {
        "Content-Type": image.contentType,
        "Content-Length": String(image.bytes.byteLength),
        /* The opposite of the view-once route, deliberately: an ordinary photo
           is meant to be seen many times, so it is cached hard. One day at the
           edge, a week of stale-while-revalidate, so a shared link stays cheap
           even when it is opened by a crowd. */
        "Cache-Control": "public, max-age=300, s-maxage=86400, stale-while-revalidate=604800",
      },
    });
  } catch (error) {
    console.error("[feed/photo] GET route error:", error);
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}

/** Whether a PostgREST error is "this column does not exist yet". */
function isMissingColumnError(error: { code?: string; message?: string }) {
  if (error.code === "PGRST204" || error.code === "42703") return true;
  return /column .* does not exist|could not find the .* column/i.test(error.message ?? "");
}

export async function POST(req: NextRequest) {
  try {
    const { postId } = await req.json();
    if (!postId || typeof postId !== "string") {
      return NextResponse.json({ error: "Missing postId" }, { status: 400 });
    }

    const authHeader = req.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    }
    const accessToken = authHeader.slice("Bearer ".length);

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!supabaseUrl || !anonKey || !serviceKey) {
      console.error("[feed/photo] Supabase environment variables are not set.");
      return NextResponse.json({ error: "Server not configured" }, { status: 500 });
    }

    const supabaseAuth = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const {
      data: { user },
      error: userError,
    } = await supabaseAuth.auth.getUser(accessToken);

    if (userError || !user) {
      return NextResponse.json({ error: "Invalid session" }, { status: 401 });
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    /* One download per view is the whole design, so pace the endpoint itself:
       a script cycling messageIds could otherwise pull the proxy through
       every photo the account can see. Durable bucket, per user. */
    const photoGuard = await consume("feed-photo-view", `u:${user.id}`, 60, 60_000);
    if (photoGuard) return rateLimitedResponse(photoGuard);

    /* The mode is asked for, and gracefully not-asked-for: a database without
       the photo-mode migration answers with a missing-column error, and the
       original select is retried so this route keeps working exactly as it does
       today there. */
    const withMode = await supabaseAdmin
      .from("public_feed_posts")
      .select("id, author_id, image_path, expires_at, is_view_once")
      .eq("id", postId)
      .maybeSingle();

    const { data: post, error: postError } =
      withMode.error && isMissingColumnError(withMode.error)
        ? await supabaseAdmin
            .from("public_feed_posts")
            .select("id, author_id, image_path, expires_at")
            .eq("id", postId)
            .maybeSingle()
        : withMode;

    if (postError || !post) {
      return NextResponse.json({ error: "Post not found" }, { status: 404 });
    }
    if (!post.image_path) {
      return NextResponse.json({ error: "No photo on this whisper" }, { status: 404 });
    }
    if (new Date(post.expires_at).getTime() <= Date.now()) {
      return NextResponse.json({ error: "This whisper has expired" }, { status: 410 });
    }

    /* AN ORDINARY PHOTO IS NOT A CLAIM.
       A client that still opens every photo through this route — the web app as
       deployed today — must not spend a look on a photo whose author chose to
       post it normally, and must not be told "already viewed" the second time.
       So the bytes are served here, record-free, and the public address above is
       the one the feed should be using. */
    const isOrdinaryPhoto = (post as { is_view_once?: boolean }).is_view_once === false;

    const isAuthor = post.author_id === user.id;

    /* This route is directly callable, so the feed's blocking filter has to be
       enforced here too rather than only in the query that hides the post. Both
       directions, same as `public_feed_page`. */
    if (!isAuthor) {
      const { data: blocks } = await supabaseAdmin
        .from("blocked_users")
        .select("user_id")
        .or(
          `and(user_id.eq.${user.id},blocked_user_id.eq.${post.author_id}),` +
            `and(user_id.eq.${post.author_id},blocked_user_id.eq.${user.id})`
        )
        .limit(1);

      if (blocks && blocks.length > 0) {
        return NextResponse.json({ error: "Not available" }, { status: 403 });
      }

      /* Cheap pre-check so a spent photo costs one small query instead of a full
         download. The authoritative check is the insert below — this one can race,
         that one cannot. */
      const { data: existing } = isOrdinaryPhoto
        ? { data: null }
        : await supabaseAdmin
            .from("public_feed_post_image_views")
            .select("post_id")
            .eq("post_id", postId)
            .eq("viewer_id", user.id)
            .maybeSingle();

      if (existing) {
        return NextResponse.json({ error: "You've already viewed this photo" }, { status: 410 });
      }
    }

    /* One shape either way: the bytes and the type the response will carry. */
    let bytes: ArrayBuffer;
    let contentType: string;

    if (isCloudinaryUrl(post.image_path)) {
      const image = await fetchCloudinaryImage(post.image_path);
      if (!image) {
        return NextResponse.json({ error: "Photo unavailable" }, { status: 404 });
      }
      bytes = image.bytes;
      contentType = image.contentType;
    } else {
      /* Legacy: a `feed-photos` object key from before the migration. */
      const { data: file, error: downloadError } = await supabaseAdmin.storage
        .from("feed-photos")
        .download(post.image_path);

      if (downloadError || !file) {
        console.error("[feed/photo] download failed:", downloadError?.message);
        return NextResponse.json({ error: "Photo unavailable" }, { status: 404 });
      }
      bytes = await file.arrayBuffer();
      contentType = file.type || "image/jpeg";
    }

    /**
     * Spend the view.
     *
     * A plain insert rather than an upsert-and-ignore, because the unique
     * violation is the answer: if two taps race, exactly one writes the receipt
     * and the other is told the photo is spent. An `ignoreDuplicates` upsert would
     * let both through, which is a second look however narrow the window.
     *
     * Authors are exempt and get no receipt written. Burning an author's single
     * view on their own post would mean they could never check what they posted,
     * and a receipt for the author is not a fact anyone needs.
     */
    if (!isAuthor && !isOrdinaryPhoto) {
      const { error: viewError } = await supabaseAdmin
        .from("public_feed_post_image_views")
        .insert({ post_id: postId, viewer_id: user.id });

      if (viewError) {
        if (viewError.code === "23505") {
          return NextResponse.json({ error: "You've already viewed this photo" }, { status: 410 });
        }
        /* Serving without a receipt would make the photo permanently re-viewable,
           so this fails closed. */
        console.error("[feed/photo] could not record the view:", viewError.message);
        return NextResponse.json({ error: "Couldn't open that photo" }, { status: 500 });
      }
    }

    return new NextResponse(bytes, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        /* No caching for a view-once photo: a cached response is a second view
           that never reaches this route. An ordinary photo is the opposite — it
           is not a look to spend, so it is cached exactly like the public GET. */
        "Cache-Control": isOrdinaryPhoto
          ? "public, max-age=300, s-maxage=86400, stale-while-revalidate=604800"
          : "no-store, no-cache, must-revalidate",
        "Content-Length": String(bytes.byteLength),
      },
    });
  } catch (error) {
    console.error("[feed/photo] route error:", error);
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}
