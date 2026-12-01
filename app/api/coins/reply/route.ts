import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { checkActionCooldown, rateLimitedJson } from "@/lib/serverRateLimit";
import { errorTextFor } from "@/lib/errorTextFor";
import { feedPostCost } from "@/lib/coins";
import { blockedPublicContentResponse, approvePublicContent, moderatePublicContent, MODERATION_UNAVAILABLE_MESSAGE } from "@/lib/moderation/publicContent";
import { abuseMessage, checkFeedAbuse, logFeedAbuse } from "@/lib/moderation/feedAbuse";
import { detectLanguage } from "@/shared/language";

export const maxDuration = 120;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    /* The table caps a body at 500 characters. Accepting 1000 here meant a long
       reply passed validation, took the coins, and was then rejected by the
       insert — the user paid for a post that never appeared. */
    const text = String(body?.message || "").trim().slice(0, 500);
    if (!text) {
      return NextResponse.json({ error: "Write a reply first" }, { status: 400 });
    }

    const authHeader = req.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    }
    const accessToken = authHeader.replace("Bearer ", "");

    const supabaseAuth = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
    );

    const {
      data: { user },
      error: userError,
    } = await supabaseAuth.auth.getUser(accessToken);

    if (userError || !user) {
      return NextResponse.json({ error: "Invalid session" }, { status: 401 });
    }

    /* Same cooldown as the primary feed route — this one is legacy, but it is
       reachable and it writes to the feed. */
    const cooldown = await checkActionCooldown(user.id, "feed_post");
    if (!cooldown.allowed) return rateLimitedJson(cooldown.retryAfterSeconds);

    const supabaseAdmin = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    );

    /* Structural abuse first: free, no provider, and a refused draft must not
       cost a coin or a strike. Replies are held to tighter mention/link caps. */
    const abuse = await checkFeedAbuse({ userId: user.id, body: text, kind: "reply" });
    if (abuse.verdict === "reject") {
      void logFeedAbuse(abuse, { userId: user.id, contentType: "reply" });
      return NextResponse.json(
        { error: abuseMessage(abuse), code: abuse.rejections[0]?.code ?? "abuse" },
        { status: 422 }
      );
    }
    if (abuse.verdict === "review") void logFeedAbuse(abuse, { userId: user.id, contentType: "reply" });

    // Moderation — server-side, case-insensitive, substring anywhere
    const moderation = await moderatePublicContent(text);
    if (moderation.verdict === "unavailable") {
      return NextResponse.json({ error: MODERATION_UNAVAILABLE_MESSAGE }, { status: 503 });
    }
    if (moderation.verdict === "block") {
      return blockedPublicContentResponse(moderation, { authorId: user.id, text, contentType: "reply" });
    }

    if (!(await approvePublicContent({ authorId: user.id, text }))) {
      return NextResponse.json({ error: MODERATION_UNAVAILABLE_MESSAGE }, { status: 503 });
    }

    /* The legacy reply route, kept so a stale client keeps working through a
       deploy. Its debit used to be a select/JS-subtract/write-back triple, which
       loses one of two concurrent spends; it now rides the same guarded, atomic
       `debit_whisper_coins` as the primary feed route, called under the caller's
       own JWT so the wallet it can touch is this user's and only this user's.

       And it no longer sets its own price. It carried a hard-coded cost of two
       coins of its own, which is precisely how "replies are free" became a lie:
       every screen of both apps said nothing for a reply while a stale build
       pointed at this route paid two coins for one. The number comes from the same helper the
       primary route derives from — this endpoint is text-only, so it resolves to
       `FEED_REPLY_COST`, 0 — and a free reply skips the wallet write entirely
       rather than logging a zero-coin movement, exactly as the primary route
       does. A zero-cost response omits `balance`, again matching the primary
       route: there was no spend, so there is nothing new to report. */
    const COST = feedPostCost(0, true);

    let newBalance: number | null = null;
    if (COST > 0) {
      const asUser = createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        {
          auth: { persistSession: false, autoRefreshToken: false },
          global: { headers: { Authorization: `Bearer ${accessToken}` } },
        }
      );

      const { data: debited, error: debitError } = await asUser.rpc("debit_whisper_coins", {
        p_amount: COST,
        p_description: "Public reply",
      });

      if (debitError) {
        if (/insufficient/i.test(debitError.message)) {
          return NextResponse.json({ error: "Insufficient coins" }, { status: 402 });
        }
        console.error("[coins/reply] debit error:", debitError.message);
        return NextResponse.json({ error: "Failed to update balance" }, { status: 500 });
      }

      newBalance = Number(debited ?? 0);
    }

    /**
     * Create the public feed post.
     *
     * This is the part the user is actually paying for, so a failure here can't
     * be swallowed: it used to log and still return `success: true`, which
     * charged two coins for a reply that never appeared anywhere. Both the
     * balance and the transaction are rolled back before reporting the error.
     */
    async function refund(reason: string) {
      /* Nothing was taken, so there is nothing to give back — and a refund of 0
         would still write a row to the ledger, which is how a free reply starts
         looking like a transaction the user never made. */
      if (COST <= 0) return true;
      const { error: refundError } = await supabaseAdmin.rpc("refund_whisper_coins_for", {
        p_user_id: user!.id,
        p_amount: COST,
        p_description: "Refund: public reply failed",
      });
      if (refundError) {
        console.error("[coins/reply] refund RPC failed:", refundError.message);
        return false;
      }
      console.error("Reply refunded:", reason);
      return true;
    }

    type CreatedPost = {
      id: string;
      author_id: string;
      body: string;
      whisper_link: string | null;
      created_at: string;
      expires_at: string;
      parent_post_id?: string | null;
    };
    type InsertBody = {
      author_id: string;
      body: string;
      whisper_link: string | null;
      parent_post_id?: string;
      detected_language?: string | null;
    };

    let createdPost: CreatedPost | null = null;
    let postFailure = "";
    try {
      // attempt to look up the user's username for whisper_link
      const { data: profile } = await supabaseAdmin.from("profiles").select("username").eq("id", user.id).maybeSingle();
      const whisper_link = profile?.username ? `/u/${profile.username}` : null;

      const detectedLanguage = detectLanguage(text);
      const insertBody: InsertBody = {
        author_id: user.id,
        body: text,
        whisper_link,
        ...(detectedLanguage ? { detected_language: detectedLanguage } : {}),
      };
      // allow optional parent post id for replies
      if (body?.postId) insertBody.parent_post_id = body.postId;

      const BASE = "id,author_id,body,whisper_link,created_at,expires_at";
      const isMissingColumn = (msg: string) => /column .* does not exist|schema cache/i.test(msg || "");

      // Preserve the literal projection so Supabase can infer each returned row.
      type ReplyProjection = typeof BASE | `${typeof BASE},parent_post_id`;
      const tryInsert = async <Projection extends ReplyProjection>(row: InsertBody, select: Projection) =>
        supabaseAdmin.from("public_feed_posts").insert([row]).select(select).single();

      let result = await tryInsert(insertBody, `${BASE},parent_post_id`);

      // Backward-compat: drop detected_language if the column is not deployed yet.
      if (result.error && "detected_language" in insertBody && isMissingColumn(result.error.message)) {
        delete insertBody.detected_language;
        result = await tryInsert(insertBody, `${BASE},parent_post_id`);
      }

      if (!result.error) {
        createdPost = result.data;
      } else if (insertBody.parent_post_id) {
        /* `parent_post_id` is the newest column on this table. If the migration
           hasn't been applied, post the reply unthreaded rather than taking the
           coins and returning nothing — the text still reaches the feed. */
        console.warn("Threaded reply insert failed, retrying flat:", result.error.message);
        delete insertBody.parent_post_id;

        const flat = await tryInsert(insertBody, BASE);

        if (flat.error && "detected_language" in insertBody && isMissingColumn(flat.error.message)) {
          delete insertBody.detected_language;
          const flat2 = await tryInsert(insertBody, BASE);
          if (flat2.error) postFailure = flat2.error.message;
          else createdPost = flat2.data;
        } else if (flat.error) postFailure = flat.error.message;
        else createdPost = flat.data;
      } else {
        postFailure = result.error.message;
      }
    } catch (e) {
      postFailure = e instanceof Error ? e.message : "Public post creation failed";
    }

    if (!createdPost) {
      const refunded = await refund(postFailure || "unknown insert failure");
      if (!refunded) {
        return NextResponse.json(
          { error: "Posting failed and the refund could not be confirmed. Please contact support before retrying." },
          { status: 500 }
        );
      }
      /* Allowlisted admins (verified above via GoTrue) get the real insert
         failure; everyone else gets the one sentence. */
      return NextResponse.json(
        {
          error: errorTextFor(
            user,
            postFailure,
            "Couldn't post your reply. You have not been charged."
          ),
        },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      ...(newBalance === null ? {} : { balance: newBalance }),
      post: createdPost,
    });
  } catch (err) {
    console.error("Reply route error:", err);
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}
