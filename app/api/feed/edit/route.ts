import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { consume, rateLimitedResponse } from "@/lib/apiGuard";
import { blockedPublicContentResponse, approvePublicContent, moderatePublicContent, MODERATION_UNAVAILABLE_MESSAGE } from "@/lib/moderation/publicContent";

/** The existing author/window RPC still performs the write. Only moderation
 * moves to the server; calling the RPC directly cannot skip the DB receipt. */
export const maxDuration = 120;

export async function POST(req: NextRequest) {
  const auth = req.headers.get("authorization");
  if (!auth?.startsWith("Bearer ")) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL, anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !anon) return NextResponse.json({ error: "Server not configured" }, { status: 503 });
    const asUser = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: auth } } });
    const { data: { user }, error } = await asUser.auth.getUser(auth.slice(7));
    if (error || !user) return NextResponse.json({ error: "Invalid session" }, { status: 401 });
    const guard = await consume("feed-edit", `u:${user.id}`, 6, 60_000);
    if (guard) return rateLimitedResponse(guard);
    const body = await req.json();
    const text = typeof body?.message === "string" ? body.message.trim() : "";
    if (!/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(body?.postId ?? "") || !text || text.length > 600) return NextResponse.json({ error: "Check the post and keep it under 600 characters." }, { status: 400 });
    const admin = getSupabaseAdmin();
    const banned = await admin.rpc("user_is_banned", { target: user.id });
    if (banned.error) return NextResponse.json({ error: MODERATION_UNAVAILABLE_MESSAGE }, { status: 503 });
    if (banned.data) return NextResponse.json({ error: "Your account has been restricted.", banned: true }, { status: 403 });
    const { data: post, error: readError } = await admin.from("public_feed_posts")
      .select("id,author_id,body,created_at,image_path,image_preview,poll_options").eq("id", body.postId).maybeSingle();
    if (readError) return NextResponse.json({ error: MODERATION_UNAVAILABLE_MESSAGE }, { status: 503 });
    if (!post || post.author_id !== user.id) return NextResponse.json({ error: "That whisper isn't available to edit." }, { status: 404 });
    if (Date.now() - Date.parse(post.created_at) > 10 * 60_000) return NextResponse.json({ error: "The ten-minute edit window has closed." }, { status: 400 });
    const paths = post.image_path ? [post.image_path] : [], previews = post.image_preview ? [post.image_preview] : [];
    const check = await moderatePublicContent(text + (post.poll_options ? "\n" + post.poll_options.join("\n") : ""), paths, previews);
    if (check.verdict === "unavailable") return NextResponse.json({ error: MODERATION_UNAVAILABLE_MESSAGE }, { status: 503 });
    if (check.verdict === "block") return blockedPublicContentResponse(check, { authorId: user.id, text, imagePaths: paths, imagePreviews: previews });
    if (!(await approvePublicContent({ authorId: user.id, text, imagePaths: paths, imagePreviews: previews, pollOptions: post.poll_options }))) return NextResponse.json({ error: MODERATION_UNAVAILABLE_MESSAGE }, { status: 503 });
    const result = await asUser.rpc("edit_own_feed_post", { p_post_id: post.id, p_body: text });
    if (result.error) return NextResponse.json({ error: "Couldn't save that edit." }, { status: 400 });
    const row = Array.isArray(result.data) ? result.data[0] : result.data;
    return NextResponse.json({ success: true, body: row?.body ?? text });
  } catch {
    return NextResponse.json({ error: MODERATION_UNAVAILABLE_MESSAGE }, { status: 503 });
  }
}
