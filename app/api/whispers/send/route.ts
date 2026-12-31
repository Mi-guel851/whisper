import { createHmac, randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { clientIp, consume, rateLimitedResponse } from "@/lib/apiGuard";
import { publicWhisperRecipient } from "@/lib/publicWhisperRecipient";
import { PUBLIC_WHISPER_IMAGE_BYTES, readPublicWhisperForm, uploadPublicWhisperImage } from "@/lib/publicWhisperUpload";
import { destroyCloudinaryUrl } from "@/lib/cloudinary.server";
import { observeWhisper } from "@/lib/whisperObservation";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const noStore = { "Cache-Control": "private, no-store, max-age=0" };
const fail = (message: string, status: number) =>
  NextResponse.json({ error: message }, { status, headers: noStore });

/** Anonymous whispers are still inserted under the CALLER'S anon/JWT role,
 * subject to the EXISTING message RLS and ban/block/media triggers. The service
 * role is used only for the recipient lookup and server-observed metadata;
 * letting a public HTTP handler do the message INSERT as service_role would
 * bypass the policies this product already relies on. */
export async function POST(req: NextRequest) {
  let form: FormData;
  try { form = await readPublicWhisperForm(req); }
  catch { return fail("Use the public message link and choose an image under 1 MB.", 400); }
  // Honeypot: the public form renders a hidden "website" field people never
  // fill. A filled value is a form-filling bot — reject generically, before
  // it can burn rate-limit budget. Absent/empty (older clients) passes.
  const honeypot = form.get("website");
  if (typeof honeypot === "string" && honeypot.trim() !== "") {
    return fail("Couldn't send that whisper. Please try again.", 400);
  }
  const username = form.get("recipientUsername");
  const text = form.get("message");
  const attachment = form.get("image");
  if (typeof username !== "string" || (text !== null && typeof text !== "string")
    || (attachment !== null && (typeof attachment === "string" || attachment.size === 0))) return fail("Invalid message", 400);
  const message = typeof text === "string" ? text.trim() : "";
  const image = attachment instanceof File ? attachment : null;
  if ((!message && !image) || message.length > 5000 || (image && (image.size > PUBLIC_WHISPER_IMAGE_BYTES || !/^image\/(jpeg|png|webp|gif|avif|heic|heif)$/.test(image.type)))) {
    return fail("Write a message up to 5,000 characters or attach an image under 1 MB.", 400);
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

  let recipient;
  try { recipient = await publicWhisperRecipient(username); }
  catch { return fail("Sending unavailable", 503); }
  if (!recipient) return fail("This message link is unavailable", 404);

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
    if (user.id === recipient.id) return fail("You can’t send an anonymous message to your own link.", 400);
  }

  let imageUrl: string | null = null;
  if (image) {
    try { imageUrl = await uploadPublicWhisperImage(image, recipient.id); }
    catch { return fail("Image sending failed. Please try again.", 503); }
  }

  const id = randomUUID();
  const { error } = await senderClient.from("messages").insert({
    id,
    recipient_id: recipient.id,
    message: message || null,
    image_url: imageUrl,
  });
  if (error) {
    if (imageUrl) await destroyCloudinaryUrl(imageUrl);
    // Do not echo database/RLS details, JWTs, profile data, or headers to a guest.
    if (error.code === "23514" || error.code === "22001") return fail("Message or image is not allowed", 400);
    if (error.code === "42501" || error.code === "WH001") return fail("You can't send this whisper", 403);
    console.error("[whispers/send] insert failed:", error.code);
    return fail("Couldn't send that whisper. Please try again.", 500);
  }

  try {
    const observation = observeWhisper(req.headers, undefined);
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


