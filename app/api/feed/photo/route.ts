import { makeFeedThumbnail } from "@/lib/feedThumbnail";
import { NextRequest, NextResponse } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { feedPhotoThumbnailUrl } from "@/lib/feedPhotoVariants";
import { fetchCloudinaryImage } from "@/lib/cloudinary.server";
import { clientIp, consume, consumeLocal, rateLimitedResponse } from "@/lib/apiGuard";
import { feedPhotoSource, getPublicPost, POST_ID } from "@/lib/postPreview";
import { drainCloudinaryDeletionQueueSoon } from "@/lib/serverCloudinarySweep";
import { sweepExpiredFeedPostsSoon } from "@/lib/serverFeedExpirySweep";

export const dynamic = "force-dynamic";
const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
const IMAGE_TYPE = /^image\/(jpeg|jpg|png|webp|gif|avif|heic|heif)$/;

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
 * A normal photo has a stable public proxy address for <img> and social cards,
 * but its bytes are NOT cacheable across requests: moderators can hide a post,
 * authors can delete one, and it expires after a week. Each GET first checks
 * the live post as an anonymous reader under RLS, then privately reads the
 * validated storage path. A view-once photo has no public image address.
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
  imagePath: string,
  authorId: string,
  timeline: boolean | "grid" = false
): Promise<{ bytes: ArrayBuffer; contentType: string } | null> {
  const source = feedPhotoSource(imagePath, authorId);
  if (!source) return null; // no arbitrary URLs, signed URLs or traversal
  if (source === "cloudinary") {
    // fetchCloudinaryImage refuses redirects and bounds streamed downloads.
    const thumbnail = timeline ? feedPhotoThumbnailUrl(imagePath, timeline === "grid" ? "grid" : "feed") : null;
    const rendered = thumbnail ? await fetchCloudinaryImage(thumbnail) : null;
    if (rendered && rendered.bytes.byteLength <= MAX_PHOTO_BYTES && IMAGE_TYPE.test(rendered.contentType)) return rendered;
    const image = await fetchCloudinaryImage(imagePath);
    if (!image || image.bytes.byteLength > MAX_PHOTO_BYTES || !IMAGE_TYPE.test(image.contentType)) return null;
    // A failed delivery transform is resized here, never sent full-size to a timeline.
    return timeline ? makeFeedThumbnail(image.bytes, timeline === "grid" ? "grid" : "feed") : image;
  }

  /* Legacy: only an owned key from the private `feed-photos` bucket. */
  const { data: file, error } = await supabaseAdmin.storage.from("feed-photos")
    .download(imagePath, {}, { signal: AbortSignal.timeout(8_000), cache: "no-store" });
  if (error || !file) return null;
  const contentType = file.type.split(";")[0].toLowerCase();
  if (!IMAGE_TYPE.test(contentType) || file.size > MAX_PHOTO_BYTES) return null;
  const bytes = await file.arrayBuffer();
  return timeline ? makeFeedThumbnail(bytes, timeline === "grid" ? "grid" : "feed") : { bytes, contentType };
}

export async function GET(req: NextRequest) {
  try {
    /* Every feed photo viewed is one more chance to retire the images behind
       posts that expired or were deleted. The sweep first deletes posts past
       their deadline (and queues their pictures), then the drainer destroys
       what is queued. Both are throttled per instance, fire-and-forget, and
       never on the response path — see lib/serverFeedExpirySweep and
       lib/serverCloudinarySweep. */
    sweepExpiredFeedPostsSoon();
    drainCloudinaryDeletionQueueSoon();
    const variant = req.nextUrl.searchParams.get("variant");
    if (variant !== null && variant !== "feed" && variant !== "grid") return NextResponse.json({ error: "Invalid photo variant" }, { status: 400 });
    const postId = req.nextUrl.searchParams.get("post");
    const rawIndex = req.nextUrl.searchParams.get("index");
    const photoIndex = rawIndex === null ? 0 : Number(rawIndex);
    if (!postId || !POST_ID.test(postId)) {
      return NextResponse.json({ error: "Invalid post" }, { status: 400 });
    }
    if (!Number.isInteger(photoIndex) || photoIndex < 0 || photoIndex > 9) {
      return NextResponse.json({ error: "Invalid photo index" }, { status: 400 });
    }
    // Public images have no session to rate-limit by. Bound proxy downloads
    // per IP without making every social crawler request a DB rate-limit write.
    const guard = consumeLocal("feed-photo-public", clientIp(req.headers), 180, 60_000);
    if (guard) return rateLimitedResponse(guard);

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!supabaseUrl || !anonKey || !serviceKey) {
      console.error("[feed/photo] Supabase environment variables are not set.");
      return NextResponse.json({ error: "Server not configured" }, { status: 500 });
    }

    /* Authorization must happen BEFORE the service role reads a path, and
       cannot use the service role's ability to see hidden/expired posts. The
       anonymous RLS read also matches the page's metadata decision. */
    const post = await getPublicPost(postId);
    if (!post || post.is_view_once !== false || !post.image_path) {
      return NextResponse.json({ error: "No public photo" }, { status: 404 });
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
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
    if (!imagePath || !feedPhotoSource(imagePath, post.author_id)) {
      return NextResponse.json({ error: "Photo unavailable" }, { status: 404 });
    }
    // The media lookup may have outlived the post's week-long window.
    if (Date.parse(post.expires_at) <= Date.now()) {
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
        const { data: blocks, error: blockError } = await supabaseAdmin
          .from("blocked_users")
          .select("user_id")
          .or(
            `and(user_id.eq.${user.id},blocked_user_id.eq.${post.author_id}),` +
              `and(user_id.eq.${post.author_id},blocked_user_id.eq.${user.id})`
          )
          .limit(1);

        if (blockError || (blocks && blocks.length > 0)) {
          return NextResponse.json({ error: "Not available" }, { status: 403 });
        }
      }
    }

    const image = await readImageBytes(supabaseAdmin, imagePath, post.author_id, variant === "grid" ? "grid" : variant === "feed");
    if (!image) {
      return NextResponse.json({ error: "Photo unavailable" }, { status: 404 });
    }

    return new NextResponse(image.bytes, {
      status: 200,
      headers: {
        "Content-Type": image.contentType,
        "Content-Length": String(image.bytes.byteLength),
        /* A hidden, deleted or expired post must stop serving its image on the
           next request; the old week-long stale window leaked removed media. */
        "Cache-Control": "no-store",
        "Cross-Origin-Resource-Policy": "cross-origin",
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
    if (typeof postId !== "string" || !POST_ID.test(postId)) {
      return NextResponse.json({ error: "Invalid postId" }, { status: 400 });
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
      .eq("id", postId).eq("hidden", false)
      .maybeSingle();

    const { data: post, error: postError } =
      withMode.error && isMissingColumnError(withMode.error)
        ? await supabaseAdmin
            .from("public_feed_posts")
            .select("id, author_id, image_path, expires_at")
            .eq("id", postId).eq("hidden", false)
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
      const { data: blocks, error: blockError } = await supabaseAdmin
        .from("blocked_users")
        .select("user_id")
        .or(
          `and(user_id.eq.${user.id},blocked_user_id.eq.${post.author_id}),` +
            `and(user_id.eq.${post.author_id},blocked_user_id.eq.${user.id})`
        )
        .limit(1);

      if (blockError || (blocks && blocks.length > 0)) {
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

    const image = await readImageBytes(supabaseAdmin, post.image_path, post.author_id);
    if (!image) return NextResponse.json({ error: "Photo unavailable" }, { status: 404 });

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

    return new NextResponse(image.bytes, {
      status: 200,
      headers: {
        "Content-Type": image.contentType,
        // Even an ordinary photo can be moderated or deleted at any time.
        "Cache-Control": "no-store",
        "Content-Length": String(image.bytes.byteLength),
      },
    });
  } catch (error) {
    console.error("[feed/photo] route error:", error);
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}
