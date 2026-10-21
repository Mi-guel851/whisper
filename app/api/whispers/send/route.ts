import { createHmac, randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { clientIp, consume, rateLimitedResponse } from "@/lib/apiGuard";
import { CLOUDINARY_FOLDERS, cloudinaryPublicId } from "@/lib/cloudinary";
import { observeWhisper } from "@/lib/whisperObservation";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const noStore = { "Cache-Control": "private, no-store, max-age=0" };
const fail = (message: string, status: number) =>
  NextResponse.json({ error: message }, { status, headers: noStore });

/** Anonymous whispers are still inserted under the CALLER'S anon/JWT role,
 * subject to the EXISTING message RLS and ban/block/media triggers. The service
 * role is used ONLY to attach the server-observed metadata to the inserted id;
 * letting a public HTTP handler do the message INSERT as service_role would
 * bypass the policies this product already relies on. */
export async function POST(req: NextRequest) {
  let input: { recipientId?: unknown; message?: unknown; imageUrl?: unknown; nativePlatform?: unknown };
  try { input = await req.json(); }
  catch { return fail("Invalid message", 400); }
  if (!input || typeof input.recipientId !== "string" || !UUID.test(input.recipientId)
    || (input.message != null && typeof input.message !== "string")
    || (input.imageUrl != null && typeof input.imageUrl !== "string")) {
    return fail("Invalid message", 400);
  }
  const message = typeof input.message === "string" ? input.message.trim() : "";
  const imageUrl = typeof input.imageUrl === "string" ? input.imageUrl : null;
  if ((!message && !imageUrl) || message.length > 5000
    || (imageUrl && (imageUrl.length > 2000 || !/^https:\/\//.test(imageUrl)))) {
    return fail("Write a message or attach a valid photo (up to 5,000 characters).", 400);
  }
  if (imageUrl) {
    // Never let a public send API plant a third-party/private asset reference.
    // Both composers upload to this recipient's folder in our cloud.
    const publicId = cloudinaryPublicId(imageUrl);
    if (!publicId?.startsWith(`${CLOUDINARY_FOLDERS.messageImages}/${input.recipientId}/`)) {
      return fail("That photo isn't a Whisper upload for this recipient.", 400);
    }
    const parsed = new URL(imageUrl); // cloudinaryPublicId already parsed and validated it
    if (parsed.search || parsed.hash) {
      return fail("That photo isn't a Whisper upload for this recipient.", 400);
    }
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key || !process.env.SUPABASE_SERVICE_ROLE_KEY) return fail("Sending unavailable", 503);

  // The existing durable rate-limit RPC stores bucket keys. HMAC the IP BEFORE
  // handing it to that layer so no raw sender address is persisted or logged.
  // This is abuse control, never a location or sender-identity observation.
  const ipBucket = createHmac("sha256", process.env.SUPABASE_SERVICE_ROLE_KEY)
    .update(clientIp(req.headers)).digest("hex");
  const limited = await consume("whisper-send", `ip:${ipBucket}`, 30, 10 * 60_000);
  if (limited) return rateLimitedResponse(limited);

  const bearer = req.headers.get("authorization");
  if (bearer && !/^Bearer [^\s]+$/i.test(bearer)) return fail("Invalid session", 401);
  const token = bearer?.slice(7);
  const senderClient = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    ...(token ? { global: { headers: { Authorization: `Bearer ${token}` } } } : {}),
  });
  if (token) {
    // PostgREST validates this too; check early to reject self-sends and a bad
    // session before it can result in an apparently successful guest message.
    const { data: { user }, error } = await senderClient.auth.getUser(token);
    if (error || !user) return fail("Invalid session", 401);
    if (user.id === input.recipientId) return fail("Whispers are for other people", 400);
  }

  const id = randomUUID();
  const { error } = await senderClient.from("messages").insert({
    id,
    recipient_id: input.recipientId,
    message: message || null,
    image_url: imageUrl,
  });
  if (error) {
    // Do not echo database/RLS details, JWTs, profile data, or headers to a guest.
    if (error.code === "23514" || error.code === "22001") return fail("Message or image is not allowed", 400);
    if (error.code === "42501" || error.code === "WH001") return fail("You can't send this whisper", 403);
    console.error("[whispers/send] insert failed:", error.code);
    return fail("Couldn't send that whisper. Please try again.", 500);
  }

  try {
    const observation = observeWhisper(req.headers, input.nativePlatform);
    const admin = getSupabaseAdmin();
    const { error: hintError } = await admin.from("anonymous_hint_metadata").insert({
      message_id: id,
      ...observation,
    });
    // The whisper has already been delivered. Do NOT repeat the insert or
    // claim that send failed (a retry would deliver a duplicate). If metadata
    // could not be saved, the SQL purchase gate will decline to charge for it.
    if (hintError) console.error("[whispers/send] hint unavailable:", hintError.code);
  } catch {
    console.error("[whispers/send] hint unavailable");
  }
  return NextResponse.json({ ok: true }, { headers: noStore });
}
