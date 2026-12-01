import { NextRequest, NextResponse } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { feedPostCost } from "@/lib/coins";
import { CLOUDINARY_FOLDERS, cloudinaryPublicId } from "@/lib/cloudinary";
import { cloudinaryImageExists, destroyCloudinaryUrl } from "@/lib/cloudinary.server";
import { errorTextFor } from "@/lib/errorTextFor";
import { BANNED_MESSAGE } from "@/lib/admin/auth";
import { checkActionCooldown, rateLimitedJson } from "@/lib/serverRateLimit";
import { moderateText } from "@/lib/moderation/engine";
import { abuseMessage, checkFeedAbuse, logFeedAbuse } from "@/lib/moderation/feedAbuse";
import { blockedPublicContentResponse, approvePublicContent, moderatePublicContent, MODERATION_UNAVAILABLE_MESSAGE } from "@/lib/moderation/publicContent";
import { detectLanguage } from "@/shared/language";

/**
 * Creating something on the Public Feed.
 *
 * Membership pricing: **text is free; photos are included but count-limited per post** (Free 1, Premium 10, Gold 10). A
 * root post used to cost 5 and a reply nothing, which charged new accounts (0
 * coins — nothing in the schema provisions a wallet at signup) for typing at all
 * and made the feed look locked rather than priced. The shape here is the honest
 * version of the same intent: the words are the conversation and carry no price,
 * and the attachment is the heavy, reusable, somebody-else's-face asset and pays
 * once per post at any photo count.
 *
 * THE PIPELINE (order matters):
 *
 *   session check → sanitize → rate-limit cooldown → ban check → moderation
 *   → length (Free 650; Premium/Gold unlimited, server-enforced) → attachments →
 *   coin debit (photos only) → insert → refund-on-failure.
 *
 * Moderation and the cooldown run BEFORE anything is charged, so a blocked or
 * cooling-down post never touches the wallet. Moderation is server-side only:
 * the client sees one safe sentence, the detail goes to moderation_events.
 *
 * Verified privileges enforced here: the `featured` flag, derived from the
 * database's own live verification check, never from anything the body claims.
 * Character ceilings are the MEMBERSHIP's: Free 650, Premium and Gold none —
 * read from `membership_feed_text_limit`, with the legacy badge ceilings kept
 * only as the fallback for a database without that function.
 */

/** Must mirror `public_feed_posts_topic_check`. */
const TOPICS = new Set([
  "confession",
  "advice",
  "love",
  "vent",
  "funny",
  "deep",
  "question",
  "random",
]);

const MAX_POLL_OPTIONS = 4;
const MAX_POLL_OPTION_CHARS = 60;
const MAX_PREVIEW_CHARS = 4000;
const MAX_FEED_PHOTOS = 10;

/** Character limits. Replies stay 280 for everyone; root posts are sized by
 *  membership (Free 650, Premium/Gold unlimited) and only fall back to the
 *  legacy badge ceilings when the membership RPC is unavailable. */
const STANDARD_POST_LIMIT = 280;
const VERIFIED_POST_LIMIT = 600;
const FREE_POST_LIMIT = 650;
const REPLY_LIMIT = 280;

/**
 * Whether an insert failed because the schema is missing a column, as opposed to
 * the row being invalid.
 */
function isMissingColumn(error: { code?: string; message?: string }) {
  if (error.code === "PGRST204" || error.code === "42703") return true;
  return /column .* does not exist|could not find the .* column/i.test(error.message ?? "");
}

/**
 * Server-side sanitization of the post body: markup stripped, control
 * characters removed, whitespace trimmed at the edges. Rendering never uses
 * raw HTML, but the stored text should not carry tags in the first place.
 */
function sanitizePostText(raw: string): string {
  return String(raw ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/\s+\n/g, "\n")
    .trim();
}

/** Shape of the row we insert. Loose because the optional columns depend on
 *  which migrations have been applied. */
type InsertBody = {
  author_id: string;
  body: string;
  whisper_link: string | null;
  parent_post_id?: string;
  topic?: string;
  image_path?: string;
  image_preview?: string;
  /**
   * Whether this photo is a one-look whisper. Absent until the photo-mode
   * migration is applied; see `wantsViewOnce` below for how the two cases are
   * told apart from "the client did not say".
   */
  is_view_once?: boolean;
  poll_options?: string[];
  featured?: boolean;
  quote_post_id?: string;
  is_anonymous: boolean;
  /** BCP-47 primary language tag detected from post body. Soft ranking/translation signal. */
  detected_language?: string | null;
};

const BASE = "id,author_id,body,whisper_link,created_at,expires_at";
/** What the client is allowed to read back. `image_path` is never returned — the
 *  key embeds the author's id, and correlating two anonymous posts to one author
 *  is the leak that matters in this feed. `featured` is only requested when the
 *  row carries it, so a pre-migration database never sees the unknown column. */
const RETURN_COLUMNS = `${BASE},parent_post_id,view_count,topic,image_preview,poll_options,is_anonymous`;

async function logModeration(
  admin: SupabaseClient,
  event: {
    content_id: string | null;
    content_type: "post" | "reply";
    user_id: string;
    action: "allowed" | "blocked" | "flagged";
    category: string | null;
    confidence: number | null;
    reason: string | null;
  }
) {
  try {
    const { error } = await admin.from("moderation_events").insert({
      content_id: event.content_id,
      content_type: event.content_type,
      user_id: event.user_id,
      action: event.action,
      category: event.category,
      confidence: event.confidence,
      reason: event.reason ? event.reason.slice(0, 300) : null,
    });
    if (error) console.error("[coins/feed-post] moderation log failed:", error.message);
  } catch (err) {
    console.error("[coins/feed-post] moderation log error:", err);
  }
}

export const maxDuration = 120;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();

    const text = sanitizePostText(String(body?.message || ""));

    /* `postId` is the legacy name the old reply route used; `parentPostId` is the
       clearer one. Both accepted so a stale client keeps working through a
       deploy. */
    const parentPostId = body?.parentPostId ?? body?.postId;
    const isAnonymous = typeof body?.isAnonymous === "boolean" ? body.isAnonymous : true;
    const isReply = typeof parentPostId === "string" && parentPostId.length > 0;

    /* A quote is a root post that embeds another post. Replies can't carry one:
       a reply already has a parent, and two parents is a thread the tree can't
       draw. Quotes cost the same as any root post — the reach is the product. */
    const quotePostId =
      !isReply && typeof body?.quotePostId === "string" && body.quotePostId.length > 0
        ? body.quotePostId
        : null;

    if (!text) {
      return NextResponse.json(
        { error: isReply ? "Write a reply first" : "Write something first" },
        { status: 400 }
      );
    }

    /* ------------------------------------------------------------------
       Attachments (validated before anything moves)
       ------------------------------------------------------------------ */

    const topic = typeof body?.topic === "string" && body.topic ? body.topic : null;
    if (topic && !TOPICS.has(topic)) {
      return NextResponse.json({ error: "That topic doesn't exist." }, { status: 400 });
    }

    /**
     * PHOTO MODE — the author's choice, and what happens when the server cannot
     * honour it.
     *
     * `null` means the client did not say, which is every client before this
     * release: the photo is a view-once whisper, exactly as before, and the
     * column's own default says so. `false` is a claim that this photo is an
     * ordinary, public one — and that claim is never downgraded silently. If the
     * column is missing the insert is retried without it *only* for `true` (a
     * no-op); a `false` that cannot be stored fails the post with the refund
     * intact, because publishing a photo as ordinary when it is stored as
     * view-once is the one outcome that would break the author's promise.
     */
    const requestedViewOnce =
      body?.isViewOnce === true ? true : body?.isViewOnce === false ? false : null;
    /* `body` is `any` (it comes straight from `req.json()`), and TypeScript does
       not narrow through an optional chain: `Array.isArray(body?.imagePaths)`
       leaves the consequent as `any`, so `imagePaths` was `any` too and every
       callback below it lost its parameter type — six implicit-`any` errors that
       fail `next build` (and with it the Vercel deploy). Reading the fields into
       `unknown` first lets `Array.isArray` narrow properly; the explicit
       `string[]` annotations then hold the type all the way down. */
    const rawImagePaths: unknown = body?.imagePaths;
    const rawImagePreviews: unknown = body?.imagePreviews;
    const legacyImagePath = typeof body?.imagePath === "string" && body.imagePath ? body.imagePath : null;
    const legacyImagePreview = typeof body?.imagePreview === "string" && body.imagePreview ? body.imagePreview : null;

    const imagePaths: string[] = Array.isArray(rawImagePaths)
      ? rawImagePaths.filter((path): path is string => typeof path === "string" && Boolean(path.trim()))
      : legacyImagePath ? [legacyImagePath] : [];
    const imagePreviews: string[] = Array.isArray(rawImagePreviews)
      ? rawImagePreviews.filter((preview): preview is string => typeof preview === "string" && Boolean(preview.trim()))
      : legacyImagePreview ? [legacyImagePreview] : [];
    const imagePath = imagePaths[0] ?? null;
    const imagePreview = imagePreviews[0] ?? null;

    if (Array.isArray(rawImagePaths) && rawImagePaths.some((path: unknown) => typeof path !== "string" || !path.trim())) {
      return NextResponse.json({ error: "One of those photos couldn't be prepared." }, { status: 400 });
    }
    if (Array.isArray(rawImagePreviews) && rawImagePreviews.some((preview: unknown) => typeof preview !== "string" || !preview.trim())) {
      return NextResponse.json({ error: "One of those photo previews couldn't be prepared." }, { status: 400 });
    }
    if (imagePaths.length > MAX_FEED_PHOTOS) {
      return NextResponse.json({ error: `Choose up to ${MAX_FEED_PHOTOS} photos per post.` }, { status: 400 });
    }
    /* Keep the legacy single-photo error specific when an older composer sends
       an uploaded path before it has a preview; gallery requests use the
       parallel-array mismatch below. */
    if (!Array.isArray(rawImagePaths) && legacyImagePath && !legacyImagePreview) {
      return NextResponse.json({ error: "That photo couldn't be prepared. Please pick it again." }, { status: 400 });
    }
    if (imagePaths.length !== imagePreviews.length) {
      return NextResponse.json({ error: "Each photo needs a preview. Please pick them again." }, { status: 400 });
    }
    if (!Array.isArray(rawImagePreviews) && legacyImagePreview && legacyImagePreview.length > MAX_PREVIEW_CHARS) {
      return NextResponse.json({ error: "That photo preview is too large." }, { status: 400 });
    }
    if (imagePreviews.some((preview) => preview.length > MAX_PREVIEW_CHARS)) {
      return NextResponse.json({ error: "One of those photo previews is too large." }, { status: 400 });
    }
    if (imagePath && !imagePreview) {
      return NextResponse.json({ error: "That photo couldn't be prepared. Please pick it again." }, { status: 400 });
    }
    if (isReply && requestedViewOnce !== null && !imagePath) {
      return NextResponse.json({ error: "Attach a photo first." }, { status: 400 });
    }
    if (imagePaths.length > 1 && (isReply || requestedViewOnce === true)) {
      return NextResponse.json({ error: "Multiple photos are available on normal posts only." }, { status: 400 });
    }
    /* A multi-photo gallery is ordinary by definition. Do not let an omitted
       mode from an older/tampered client fall through to the table's view-once
       default. */
    // Photo mode applies to an attached image (or is validated for replies); a
    // root text-only post may still receive the composer's default mode value.
    const wantsViewOnce = imagePaths.length > 1
      ? false
      : imagePath !== null || isReply
        ? requestedViewOnce
        : null;

    const rawPollOptions = Array.isArray(body?.pollOptions) ? body.pollOptions : null;
    let pollOptions: string[] | null = null;

    if (rawPollOptions) {
      const cleaned = rawPollOptions
        .map((option: unknown) => sanitizePostText(String(option ?? "")).slice(0, MAX_POLL_OPTION_CHARS))
        .filter((option: string) => option.length > 0)
        .slice(0, MAX_POLL_OPTIONS);

      if (cleaned.length < 2) {
        return NextResponse.json({ error: "A poll needs at least two choices." }, { status: 400 });
      }
      if (cleaned.some((option: string) => option.length > MAX_POLL_OPTION_CHARS)) {
        return NextResponse.json(
          { error: `Keep each choice under ${MAX_POLL_OPTION_CHARS} characters.` },
          { status: 400 }
        );
      }
      pollOptions = cleaned;
    }

    if (pollOptions && isReply) {
      return NextResponse.json({ error: "Polls can't be added to a reply." }, { status: 400 });
    }
    if (pollOptions && imagePath) {
      return NextResponse.json(
        { error: "Add a photo or a poll, not both." },
        { status: 400 }
      );
    }

    /* ------------------------------------------------------------------
       Session
       ------------------------------------------------------------------ */

    const authHeader = req.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    }
    const accessToken = authHeader.slice("Bearer ".length);

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!supabaseUrl || !anonKey || !serviceKey) {
      console.error("[coins/feed-post] Supabase environment variables are not set.");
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

    /* ------------------------------------------------------------------
       Rate limit: the 2-minute cooldown for rapid posting. State is in
       public.rate_limits; the server returns the honest remaining seconds.
       ------------------------------------------------------------------ */
    const cooldown = await checkActionCooldown(user.id, "feed_post");
    if (!cooldown.allowed) {
      return rateLimitedJson(cooldown.retryAfterSeconds);
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    /* Banned accounts are refused before anything else runs. The before-insert
       trigger (202609080001 §B2) still covers any path that skips this route. */
    const { data: banned, error: banError } = await supabaseAdmin.rpc("user_is_banned", {
      target: user.id,
    });
    if (banError) {
      console.error("[coins/feed-post] ban check unavailable:", banError.message);
    } else if (banned) {
      return NextResponse.json({ error: BANNED_MESSAGE, banned: true }, { status: 403 });
    }

    /* ------------------------------------------------------------------
       Structural abuse — cost-free, provider-free, and before anything is
       charged. Counts, repetition, hidden characters and this account's own
       recent posts. A refusal here is fixable in seconds, so it never costs a
       strike (see lib/moderation/feedAbuse.ts). Verified users are not exempt.
       ------------------------------------------------------------------ */
    const abuse = await checkFeedAbuse({
      userId: user.id,
      body: text,
      kind: isReply ? "reply" : quotePostId ? "quote" : "post",
    });
    if (abuse.verdict === "reject") {
      void logFeedAbuse(abuse, { userId: user.id, contentType: isReply ? "reply" : "post" });
      return NextResponse.json(
        { error: abuseMessage(abuse), code: abuse.rejections[0]?.code ?? "abuse" },
        { status: 422 }
      );
    }
    if (abuse.verdict === "review") {
      void logFeedAbuse(abuse, { userId: user.id, contentType: isReply ? "reply" : "post" });
    }

    /* ------------------------------------------------------------------
       Moderation — server-side, before anything is charged. Verified users
       are NOT exempt: this runs regardless of badge, coins or account age.
       ------------------------------------------------------------------ */
    const moderation = await moderateText(text + (pollOptions ? "\n" + pollOptions.join("\n") : ""));

    if (moderation.verdict === "block") {
      return blockedPublicContentResponse(moderation, { authorId: user.id,
        text: text + (pollOptions ? "\n" + pollOptions.join("\n") : ""), imagePaths, imagePreviews, contentType: isReply ? "reply" : "post" });
    }

    /* ------------------------------------------------------------------
       Length limits — 280 standard, 600 verified (root posts). Replies stay
       280. Verification is answered by the database, never the body.
       ------------------------------------------------------------------ */
    // The cached profile boolean is not authoritative: a paid period can end
    // before the maintenance sweep. This existing RPC also checks the Blue
    // approval's uninterrupted subscription chain. Fail closed on RPC errors.
    const [{ data: authorProfile }, { data: liveVerified, error: verifiedError }] = await Promise.all([
      supabaseAdmin.from("profiles").select("username, avatar_url").eq("id", user.id).maybeSingle(),
      supabaseAdmin.rpc("user_is_verified", { target: user.id }),
    ]);
    const authorVerified = !verifiedError && liveVerified === true;

    /* Membership, not verification, decides gallery size (2026-11-18): Free
       posts one photo, Premium and Gold ten. The database trigger is the
       authority; this pre-check only gives a kind error before moderation and
       upload work, and a missing RPC degrades to the Free answer. */
    const { data: photoLimit, error: photoLimitError } = await supabaseAdmin.rpc("membership_feed_photo_limit", { p_user: user.id });
    const allowedPhotos = photoLimitError ? 1 : Math.max(1, Math.min(MAX_FEED_PHOTOS, Number(photoLimit ?? 1)));
    if (imagePaths.length > allowedPhotos) {
      return NextResponse.json({ error: `Your plan allows ${allowedPhotos} photo${allowedPhotos === 1 ? "" : "s"} per post. Upgrade membership for a larger gallery.` }, { status: 403 });
    }

    /* Root-post ceiling from the membership, not the badge. `null` means the
       plan has no ceiling (Premium and Gold). A missing RPC — an older
       database — falls back to the badge limits this route shipped with. */
    let limit: number | null;
    if (isReply) {
      limit = REPLY_LIMIT;
    } else {
      const { data: textLimit, error: textLimitError } = await supabaseAdmin.rpc(
        "membership_feed_text_limit",
        { p_user: user.id },
      );
      if (textLimitError) {
        limit = authorVerified ? VERIFIED_POST_LIMIT : STANDARD_POST_LIMIT;
      } else {
        const ceiling = textLimit === null || textLimit === undefined ? null : Number(textLimit);
        limit = ceiling !== null && Number.isFinite(ceiling) ? ceiling : FREE_POST_LIMIT;
      }
    }
    if (limit !== null && text.length > limit) {
      return NextResponse.json(
        {
          error: isReply
            ? `Keep replies under ${REPLY_LIMIT} characters.`
            : `Free posts hold up to ${FREE_POST_LIMIT} characters. Premium and Gold write without a limit.`,
        },
        { status: 400 }
      );
    }

    /* The featured flag is a verified-only privilege, and only for root posts.
       The body claiming it means nothing without the live verification check. */
    const wantsFeatured = body?.featured === true && !isReply && authorVerified;

    /* The quoted post must exist and be visible — quoting a deleted post, or an
       hidden/expired post, or an id that was never public, would embed a
       dead card. Check visibility *before* payment; a quote cannot silently
       turn into an unquoted post on an older database. */
    let quoteSnapshot: { id: string; author_id: string; body: string } | null = null;
    if (quotePostId) {
      const { data: quoted, error: quoteError } = await supabaseAdmin
        .from("public_feed_posts")
        .select("id,author_id,body")
        .eq("id", quotePostId)
        .eq("hidden", false)
        .gt("expires_at", new Date().toISOString())
        .maybeSingle();
      if (quoteError || !quoted) {
        return NextResponse.json(
          { error: "That whisper is gone, so it can't be quoted." },
          { status: 404 }
        );
      }
      // The service role read above deliberately bypasses RLS; apply the
      // viewer-specific ranked-feed exclusions before spending any coins or
      // persisting a quote of a post they have blocked or reported.
      const [blocked, reported] = await Promise.all([
        supabaseAdmin.from("blocked_users").select("user_id")
          .or(`and(user_id.eq.${user.id},blocked_user_id.eq.${quoted.author_id}),` +
            `and(user_id.eq.${quoted.author_id},blocked_user_id.eq.${user.id})`).limit(1),
        supabaseAdmin.from("public_feed_reports").select("post_id")
          .eq("reporter_id", user.id).eq("post_id", quotePostId).limit(1),
      ]);
      if (blocked.error || reported.error) {
        return NextResponse.json({ error: "Could not check that whisper right now." }, { status: 503 });
      }
      if (blocked.data?.length || reported.data?.length) {
        return NextResponse.json({ error: "That whisper isn't available to quote." }, { status: 404 });
      }
      quoteSnapshot = quoted as { id: string; author_id: string; body: string };
    }

    /* ------------------------------------------------------------------
       Photo ownership + existence
       ------------------------------------------------------------------ */
    const legacySinglePhotoRequest = !Array.isArray(rawImagePaths);
    for (const path of imagePaths) {
      const publicId = cloudinaryPublicId(path);
      const expectedFolder = `${CLOUDINARY_FOLDERS.feedPhotos}/${user.id}/`;

      if (!publicId || !publicId.startsWith(expectedFolder) || publicId === expectedFolder) {
        return NextResponse.json(
          { error: legacySinglePhotoRequest ? "That photo isn't yours." : "One of those photos isn't yours." },
          { status: 403 }
        );
      }

      if (!(await cloudinaryImageExists(path))) {
        return NextResponse.json(
          {
            error: legacySinglePhotoRequest
              ? "That photo didn't finish uploading. Try again."
              : "One of those photos didn't finish uploading. Try again.",
          },
          { status: 400 }
        );
      }
    }

    const aiCheck = await moderatePublicContent(text + (pollOptions ? "\n" + pollOptions.join("\n") : ""), imagePaths, imagePreviews);
    if (aiCheck.verdict === "unavailable") {
      return NextResponse.json({ error: MODERATION_UNAVAILABLE_MESSAGE }, { status: 503 });
    }
    if (aiCheck.verdict === "block") {
      return blockedPublicContentResponse(aiCheck, { authorId: user.id,
        text: text + (pollOptions ? "\n" + pollOptions.join("\n") : ""), imagePaths, imagePreviews, contentType: isReply ? "reply" : "post" });
    }
    if (!(await approvePublicContent({ authorId: user.id, text, imagePaths, imagePreviews, pollOptions }))) {
      return NextResponse.json({ error: MODERATION_UNAVAILABLE_MESSAGE }, { status: 503 });
    }

    /* ------------------------------------------------------------------
       The price: the picture, not the words.

       Text is free on this feed — root post or reply — and the only thing that
       costs is publishing with photos attached. `cost` is therefore derived from
       `imagePaths`, not from `isReply`, and everything below (the debit, the
       refund, the 402 wording) reads this one number, so the ledger, the refusal
       and the composer's label cannot drift apart. Both clients come through
       here: `app/chat`-shaped direct inserts do not exist for the feed, and
       whisper-native posts through this same route.
       ------------------------------------------------------------------ */
    const hasPhotos = imagePaths.length > 0;
    const cost = feedPostCost(imagePaths.length, isReply);
    const ledgerDescription = hasPhotos ? "Public feed photos" : "Public feed post";
    let balanceAfter = 0;

    const asUser = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
    });

    if (cost > 0) {
      const { data: debited, error: debitError } = await asUser.rpc("debit_whisper_coins", {
        p_amount: cost,
        p_description: ledgerDescription,
      });

      if (debitError) {
        if (/insufficient/i.test(debitError.message)) {
          return NextResponse.json(
            {
              error: `Photos cost ${cost} coins a post and that's more than you have. Top up in the Coin Store — or publish the text on its own, which is free.`,
              needs: cost,
              freeWithoutPhotos: true,
            },
            { status: 402 }
          );
        }
        console.error("[coins/feed-post] debit error:", debitError.message);
        const missing =
          debitError.code === "42883" ||
          debitError.code === "P0001" ||
          /does not exist/i.test(debitError.message ?? "");
        if (missing) {
          return NextResponse.json(
            { error: "The coin wallet update is not available on this server yet." },
            { status: 503 }
          );
        }
        return NextResponse.json({ error: "Failed to update balance" }, { status: 500 });
      }

      balanceAfter = Number(debited ?? 0);
    }

    async function refund(reason: string) {
      if (cost <= 0) return true;
      const { error: refundError } = await supabaseAdmin.rpc("refund_whisper_coins_for", {
        p_user_id: user!.id,
        p_amount: cost,
        p_description: `Refund: ${ledgerDescription.toLowerCase()} failed`,
      });
      if (refundError) {
        console.error("[coins/feed-post] refund RPC failed:", refundError.message);
        return false;
      }
      console.error("[coins/feed-post] refunded:", reason);
      return true;
    }

    let createdPost: unknown = null;
    let postFailure = "";
    let attachmentUnsupported = false;
    let photoModeUnsupported = false;
    let quoteUnsupported = false;

    try {
      const detectedLanguage = detectLanguage(text);
      const insertBody: InsertBody = {
        author_id: user.id,
        body: text,
        whisper_link: authorProfile?.username ? `/u/${authorProfile.username}` : null,
        is_anonymous: isAnonymous,
        ...(detectedLanguage ? { detected_language: detectedLanguage } : {}),
      };
      if (isReply) insertBody.parent_post_id = parentPostId;
      if (topic) insertBody.topic = topic;
      if (imagePath && imagePreview) {
        insertBody.image_path = imagePath;
        insertBody.image_preview = imagePreview;
        /* Written only when the author chose, so a client that says nothing
           leaves the column's default — and the pre-migration database — alone. */
        if (wantsViewOnce !== null) insertBody.is_view_once = wantsViewOnce;
      }
      if (pollOptions) insertBody.poll_options = pollOptions;
      if (wantsFeatured) insertBody.featured = true;
      if (quoteSnapshot) insertBody.quote_post_id = quoteSnapshot.id;

      const hasAttachment = Boolean(imagePath || pollOptions);

      const rowWithout = (
        ...keys: Array<
          | "topic"
          | "parent_post_id"
          | "image_path"
          | "image_preview"
          | "is_view_once"
          | "poll_options"
          | "featured"
          | "quote_post_id"
          | "detected_language"
        >
      ) => {
        const copy: InsertBody = { ...insertBody };
        for (const key of keys) delete copy[key];
        return copy;
      };

      const wantsQuote = Boolean(quoteSnapshot);

      /* `is_view_once` is deliberately NOT selected — on a database without the
         migration that name does not exist, and asking for it would fail an
         insert that is otherwise fine. The mode is added to the response below,
         where it is known without reading anything back. */
      const fullSelect = wantsFeatured && wantsQuote
        ? `${RETURN_COLUMNS},featured,quote_post_id`
        : wantsFeatured
          ? `${RETURN_COLUMNS},featured`
          : wantsQuote
            ? `${RETURN_COLUMNS},quote_post_id`
            : RETURN_COLUMNS;
      const attempts: Array<{ row: InsertBody; select: string; note: string }> = [
        { row: insertBody, select: fullSelect, note: "full" },
      ];

      /* An author who chose the DEFAULT (view-once) on a database without the
         column lands exactly as they asked — the default is the behaviour the
         table already has. So the insert is retried without the field. */
      if (wantsViewOnce === true) {
        attempts.push({
          row: rowWithout("is_view_once"),
          select: fullSelect,
          note: "mode default",
        });
      }

      /* A featured flag on a database without the column degrades to the same
         post without the flag — never to a refund. */
      if (wantsFeatured) {
        attempts.push({
          row: rowWithout("featured"),
          select: wantsQuote ? `${RETURN_COLUMNS},quote_post_id` : RETURN_COLUMNS,
          note: "unfeatured",
        });
      }


      if (!hasAttachment) {
        if (insertBody.topic && !wantsQuote) {
          attempts.push({
            row: rowWithout("topic", "image_path", "image_preview", "poll_options", "featured", "quote_post_id"),
            select: `${BASE},parent_post_id`,
            note: "without topic",
          });
        }
        if (isReply) {
          attempts.push({
            row: rowWithout("topic", "parent_post_id", "image_path", "image_preview", "poll_options", "featured", "quote_post_id"),
            select: BASE,
            note: "flat",
          });
        }
      }

      for (const attempt of attempts) {
        const run = async (row: InsertBody) =>
          supabaseAdmin.from("public_feed_posts").insert([row]).select(attempt.select).single();

        let result = await run(attempt.row);

        // Backward-compat: if detected_language column is missing on an older DB, retry once without it.
        if (result.error && isMissingColumn(result.error) && "detected_language" in attempt.row) {
          result = await run(rowWithout("detected_language"));
        }

        if (!result.error) {
          createdPost = result.data;
          break;
        }

        postFailure = result.error.message;
        if (wantsQuote && isMissingColumn(result.error)) quoteUnsupported = true;
        if (hasAttachment && isMissingColumn(result.error)) attachmentUnsupported = true;
        /* A NORMAL photo on a database that cannot store the mode is never
           quietly stored as a view-once one — the loop below the retry stops and
           the post is refused with the refund intact. */
        if (wantsViewOnce === false && isMissingColumn(result.error)) {
          photoModeUnsupported = true;
          break;
        }
        console.warn(`[coins/feed-post] insert (${attempt.note}) failed:`, result.error.message);
      }
    } catch (cause) {
      postFailure = cause instanceof Error ? cause.message : "Feed post creation failed";
    }

    if (!createdPost) {
      const refunded = await refund(postFailure || "unknown insert failure");
      if (!refunded) {
        return NextResponse.json(
          { error: "Posting failed and the refund could not be confirmed. Please contact support before retrying." },
          { status: 500 }
        );
      }

      await Promise.all(imagePaths.map(async (path) => {
        const cleanup = await destroyCloudinaryUrl(path);
        if (!cleanup.ok) console.error("[coins/feed-post] orphan photo cleanup failed:", cleanup.reason);
      }));

      if (quoteUnsupported) {
        return NextResponse.json(
          { error: "Quotes aren't available on this server yet. You have not been charged." },
          { status: 503 }
        );
      }

      if (photoModeUnsupported) {
        return NextResponse.json(
          {
            error:
              "Normal photos aren't available on this server yet. You have not been charged.",
          },
          { status: 503 }
        );
      }

      if (attachmentUnsupported) {
        return NextResponse.json(
          {
            error: pollOptions
              ? "Polls aren't available on this server yet. You have not been charged."
              : "Photo whispers aren't available on this server yet. You have not been charged.",
          },
          { status: 503 }
        );
      }

      return NextResponse.json(
        {
          error: errorTextFor(
            user,
            postFailure,
            isReply
              ? "Couldn't post your reply. Please try again."
              : "Couldn't post that. You have not been charged."
          ),
        },
        { status: 500 }
      );
    }

    let savedAdditionalPreviews: string[] = [];
    let galleryWarning: string | null = null;
    if (imagePaths.length > 1) {
      const postId = (createdPost as { id?: string }).id;
      const extraRows = imagePaths.slice(1).map((path, index) => ({
        post_id: postId,
        image_index: index + 1,
        image_path: path,
        image_preview: imagePreviews[index + 1],
      }));
      const { error: galleryError } = await supabaseAdmin
        .from("public_feed_post_photos")
        .insert(extraRows);

      if (!galleryError) {
        savedAdditionalPreviews = imagePreviews.slice(1);
      } else {
        postFailure = galleryError.message;
        const { error: rollbackError } = await supabaseAdmin
          .from("public_feed_posts")
          .delete()
          .eq("id", postId);

        if (!rollbackError) {
          const refunded = await refund(`additional photo insert failed: ${galleryError.message}`);
          await Promise.all(imagePaths.map(async (path) => {
            const cleanup = await destroyCloudinaryUrl(path);
            if (!cleanup.ok) console.error("[coins/feed-post] gallery rollback cleanup failed:", cleanup.reason);
          }));
          if (!refunded) {
            return NextResponse.json(
              { error: "Posting failed and the refund could not be confirmed. Please contact support before retrying." },
              { status: 500 }
            );
          }
          const missingGallerySchema = galleryError.code === "42P01" || galleryError.code === "PGRST205" || /relation .*public_feed_post_photos.* does not exist|could not find the table/i.test(galleryError.message);
          return NextResponse.json(
            {
              error: missingGallerySchema
                ? "Multi-photo posts aren't available on this server yet. You have not been charged."
                : "Couldn't save all of those photos. You have not been charged.",
            },
            { status: missingGallerySchema ? 503 : 500 }
          );
        }

        /* Extremely rare service-role rollback failure: preserve the live root
           photo and its charge rather than returning an error that would make the
           client delete a file the published row still points to. */
        console.error("[coins/feed-post] gallery rollback failed:", rollbackError.message);
        await Promise.all(imagePaths.slice(1).map(async (path) => {
          const cleanup = await destroyCloudinaryUrl(path);
          if (!cleanup.ok) console.error("[coins/feed-post] extra photo cleanup failed:", cleanup.reason);
        }));
        galleryWarning = "The post was published with its first photo; the extra photos couldn't be added.";
      }
    }

    /* Post landed: close the moderation loop with the real content id. A
       review-level verdict publishes but leaves a flag for human eyes. */
    await logModeration(supabaseAdmin, {
      content_id: (createdPost as { id?: string })?.id ?? null,
      content_type: isReply ? "reply" : "post",
      user_id: user.id,
      action: moderation.verdict === "review" ? "flagged" : "allowed",
      category: moderation.category,
      confidence: moderation.confidence,
      reason: moderation.reason,
    });

    const postRow = createdPost as Record<string, unknown>;
    const post = {
      ...postRow,
      /* THE PHOTO'S MODE, under the name every reader and every client uses:
         `photo_view_once` — true is one look, false is an ordinary photo.

         Computed rather than selected back, and that is the point: naming
         `is_view_once` in the insert's return list would fail the whole insert on
         a database that has not run the migration, which is exactly the database
         where the field must simply be absent. It is also not a guess —
         `wantsViewOnce` is the value this request wrote, and a request that
         stated none left the column at its default, which is `true`. So the
         answer is knowable without a round trip and identical on both
         databases. */
      ...(imagePath ? { photo_view_once: wantsViewOnce ?? true } : {}),
      ...(savedAdditionalPreviews.length ? { additional_image_previews: savedAdditionalPreviews } : {}),
      is_anonymous: isAnonymous,
      author_verified: authorVerified,
      ...(isAnonymous ? {} : {
        author_username: authorProfile?.username ?? null,
        author_avatar_url: authorProfile?.avatar_url ?? null,
      }),
    };

    return NextResponse.json({
      success: true,
      charged: cost,
      ...(cost > 0 ? { balance: balanceAfter } : {}),
      ...(galleryWarning ? { warning: galleryWarning } : {}),
      post,
    });
  } catch (err) {
    console.error("[coins/feed-post] route error:", err);
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}
