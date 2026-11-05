import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { createHash } from "node:crypto";
import { cloudinaryPublicId, isCloudinaryUrl } from "@/lib/cloudinary";
import { fetchCloudinaryImage } from "@/lib/cloudinary.server";
import { moderateText, MODERATION_BLOCK_MESSAGE, type ModerationVerdict } from "./engine";

export const MODERATION_UNAVAILABLE_MESSAGE = "We couldn't check this post right now. Please try again. You haven't been charged.";
export type PublicContentCheck = ModerationVerdict | { verdict: "unavailable"; category: null; reason: string; confidence: 0 };

const MAX_MODERATION_IMAGES = 10;
const DATA_URI_PREVIEW_RE = /^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;
type ModerationInputItem =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

function sameCloudinaryAsset(originalUrl: string, previewUrl: string): boolean {
  if (!isCloudinaryUrl(originalUrl) || !isCloudinaryUrl(previewUrl)) return false;
  const originalId = cloudinaryPublicId(originalUrl);
  const previewId = cloudinaryPublicId(previewUrl);
  return Boolean(originalId && previewId && originalId === previewId);
}

async function runModerationBatch(
  key: string,
  input: ModerationInputItem[]
): Promise<{ kind: "allow" } | { kind: "block"; verdict: ModerationVerdict } | { kind: "unavailable"; reason: string }> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch("https://api.openai.com/v1/moderations", {
        method: "POST",
        cache: "no-store",
        redirect: "error",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model: "omni-moderation-latest", input }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) {
        const transient = response.status === 429 || response.status >= 500;
        if (transient && attempt === 0) {
          await new Promise((resolve) => setTimeout(resolve, 150));
          continue;
        }
        return { kind: "unavailable", reason: `http_${response.status}` };
      }
      const payload = await response.json();
      const results = payload?.results;
      if (
        !Array.isArray(results) ||
        results.length !== 1 ||
        typeof results[0]?.flagged !== "boolean" ||
        !results[0].categories ||
        typeof results[0].categories !== "object" ||
        Array.isArray(results[0].categories) ||
        !Object.keys(results[0].categories).length ||
        Object.values(results[0].categories).some((value) => typeof value !== "boolean")
      ) {
        return { kind: "unavailable", reason: "invalid_response" };
      }
      const result = results[0];
      if (result.flagged) {
        const category = Object.entries(result.categories).find(([, value]) => value === true)?.[0] ?? "policy";
        const score = result.category_scores?.[category];
        return {
          kind: "block",
          verdict: {
            verdict: "block",
            category: `openai:${category}`,
            reason: "OpenAI public-content policy flag",
            confidence: typeof score === "number" && Number.isFinite(score) ? Math.max(0, Math.min(1, score)) : 1,
          },
        };
      }
      return { kind: "allow" };
    } catch {
      if (attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 150));
        continue;
      }
      // Never log prompts, images, response bodies, keys or bearer tokens.
      return { kind: "unavailable", reason: "request_failed" };
    }
  }
  return { kind: "unavailable", reason: "request_failed" };
}

/** Server only. The caller authenticates, rate limits and checks asset ownership
 * first. Never trust a client preview or send DMs/private inbox messages here. */
export async function moderatePublicContent(text: string, imagePaths: string[] = [], imagePreviews: string[] = []): Promise<PublicContentCheck> {
  const local = await moderateText(text);
  if (local.verdict === "block") return local;
  // Explicit emergency rollback retains the existing keyword layer. Default is
  // fail closed: forgetting a key must not silently disable the requested AI.
  if (process.env.OPENAI_MODERATION_ENABLED === "false") return local;
  const key = process.env.OPENAI_API_KEY;
  if (!key) return unavailable("missing_key");
  if (imagePaths.length > MAX_MODERATION_IMAGES) return unavailable("too_many_images");

  const imageDataUrls: string[] = [];
  for (const [index, path] of imagePaths.entries()) {
    const preview = imagePreviews[index];
    if (preview) {
      if (preview.length > 4000) return unavailable("invalid_preview");
      const validDataUri = DATA_URI_PREVIEW_RE.test(preview);
      const validSameAssetUrl = !validDataUri && sameCloudinaryAsset(path, preview);
      if (!validDataUri && !validSameAssetUrl) return unavailable("invalid_preview");
    }

    // Read the actual pinned-host asset, never the caller's data-URI thumbnail.
    const image = await fetchCloudinaryImage(path);
    if (!image || image.bytes.byteLength > 8 * 1024 * 1024 || !/^image\/(jpeg|png|webp|gif)$/.test(image.contentType)) {
      return unavailable("image_unavailable");
    }
    imageDataUrls.push(`data:${image.contentType};base64,${Buffer.from(image.bytes).toString("base64")}`);
    if (preview && DATA_URI_PREVIEW_RE.test(preview)) {
      imageDataUrls.push(preview);
    }
  }

  /* OpenAI `/v1/moderations` (`omni-moderation-latest`) accepts at most ONE
     `image_url` item per request; sending multiple `image_url` entries in a
     single `input` array fails with HTTP 400. Check text + first image in one
     request, and run each additional image or client data-URI preview in its
     own single-image request with bounded concurrency. */
  const batches: ModerationInputItem[][] =
    imageDataUrls.length === 0
      ? [[{ type: "text", text }]]
      : [
          [{ type: "text", text }, { type: "image_url", image_url: { url: imageDataUrls[0] } }],
          ...imageDataUrls.slice(1).map((url): ModerationInputItem[] => [{ type: "image_url", image_url: { url } }]),
        ];

  const concurrency = Math.min(3, batches.length);
  let cursor = 0;
  let outcome: PublicContentCheck | null = null;

  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (outcome === null) {
        const index = cursor++;
        if (index >= batches.length) return;
        const res = await runModerationBatch(key, batches[index]);
        if (res.kind === "block") {
          outcome = res.verdict;
          return;
        }
        if (res.kind === "unavailable" && outcome === null) {
          outcome = unavailable(res.reason);
          return;
        }
      }
    })
  );

  return outcome ?? local;
}

function unavailable(reason: string): PublicContentCheck {
  console.warn("[public-moderation] unavailable:", reason);
  return { verdict: "unavailable", category: null, reason, confidence: 0 };
}

/** Issue a short-lived DB receipt for this exact checked body, poll and assets.
 * The trigger refuses direct REST/RPC writes that skip the server's check. */
export async function approvePublicContent(input: {
  authorId: string; text: string; imagePaths?: string[]; imagePreviews?: string[]; pollOptions?: string[] | null;
}): Promise<boolean> {
  try {
    const { error } = await getSupabaseAdmin().rpc("approve_feed_content", {
      p_author_id: input.authorId, p_body: input.text,
      p_image_paths: input.imagePaths ?? [], p_poll_options: input.pollOptions ?? null,
      p_image_previews: input.imagePreviews ?? [],
    });
    if (error) { console.warn("[public-moderation] approval unavailable:", error.code ?? "database"); return false; }
    return true;
  } catch { return false; }
}

/** Persist an actual blocked submission, not a timeout/429/model error. The
 * transaction owns counting and the permanent ban; auth suspension is extra. */
export async function blockedPublicContentResponse(check: ModerationVerdict, input: {
  authorId: string; text: string; imagePaths?: string[]; imagePreviews?: string[]; contentType?: "post" | "reply";
}): Promise<Response> {
  try {
    const admin = getSupabaseAdmin();
    const hash = createHash("sha256").update(JSON.stringify([input.text, input.imagePaths ?? [], input.imagePreviews ?? []])).digest("hex");
    const { data, error } = await admin.rpc("record_public_moderation_violation", {
      p_user_id: input.authorId, p_attempt_hash: hash, p_category: check.category ?? "policy", p_content_type: input.contentType ?? "post",
    });
    if (error || !data || typeof data.strikes !== "number" || typeof data.banned !== "boolean") {
      return Response.json({ error: MODERATION_UNAVAILABLE_MESSAGE }, { status: 503 });
    }
    if (data.banned && data.ban_id && data.strikes >= 3) {
      // The DB ban already stops writes, even if GoTrue is temporarily down.
      try {
        const result = await admin.auth.admin.updateUserById(input.authorId, { ban_duration: "876000h" });
        if (!result.error) await admin.rpc("admin_mark_sessions_revoked", { p_ban_id: data.ban_id });
      } catch { console.warn("[public-moderation] account restricted; auth suspension could not be confirmed"); }
      return Response.json({ error: "Your account has been restricted after three public publishing violations. Contact the Whisper Team for review.", banned: true, strikes: 3 }, { status: 403 });
    }
    if (data.banned) return Response.json({ error: "Your account has been restricted. Contact the Whisper Team for review.", banned: true, strikes: data.strikes }, { status: 403 });
    return Response.json({ error: `${MODERATION_BLOCK_MESSAGE} Warning ${data.strikes} of 3; three violations restrict your account.`, strikes: data.strikes, remaining: Math.max(0, 3 - data.strikes) }, { status: 400 });
  } catch {
    return Response.json({ error: MODERATION_UNAVAILABLE_MESSAGE }, { status: 503 });
  }
}
