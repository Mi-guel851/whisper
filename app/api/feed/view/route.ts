import { NextRequest, NextResponse } from "next/server";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

import { clientIp, consumeLocal, rateLimitedResponse } from "@/lib/apiGuard";

/** Shared event recorder for web, native and guest readers. Each qualified
 * exposure has a stable event ID so retries cannot inflate the count. The DB
 * commits the event and counter together; no old ledger trigger is assumed. */
const MAX_IDS = 200;

/** The guest identity cookie. One year, httpOnly, same-site lax. */
const VISITOR_COOKIE = "whisper-visitor-v2";
const VISITOR_MAX_AGE = 60 * 60 * 24 * 365;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Viewer =
  | { kind: "user"; id: string }
  | { kind: "guest"; key: string; isNew: boolean };

/** Verify account tokens server-side; otherwise use a signed guest cookie.
 * The body never supplies trusted viewer identity. */
async function resolveViewer(req: NextRequest): Promise<Viewer> {
  const authHeader = req.headers.get("authorization");
  if (authHeader?.startsWith("Bearer ")) {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (supabaseUrl && anonKey) {
      const supabaseAuth = createClient(supabaseUrl, anonKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const {
        data: { user },
      } = await supabaseAuth.auth.getUser(authHeader.slice("Bearer ".length));
      if (user) return { kind: "user", id: user.id };
    }
    throw new Error("Account view could not be authenticated");
  }

  const existing = req.cookies.get(VISITOR_COOKIE)?.value ?? "";
  const [key, signature] = existing.split(".");
  if (UUID_RE.test(key ?? "") && /^[0-9a-f]{64}$/.test(signature ?? "")) {
    const expected = visitorSignature(key);
    if (timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return { kind: "guest", key, isNew: false };
  }
  return { kind: "guest", key: randomUUID(), isNew: true };
}

function visitorSignature(key: string) {
  return createHmac("sha256", process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").update(`whisper-feed-visitor:${key}`).digest("hex");
}

function withVisitorCookie<T extends Response>(response: T, viewer: Viewer): T {
  if (viewer.kind !== "guest" || !viewer.isNew) return response;
  /* `cookies.set` lives on NextResponse; the plain `Response` the rate limiter
     returns does not carry it. Setting the header directly works for both and
     keeps this helper honest about what it needs. */
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  response.headers.append(
    "Set-Cookie",
    `${VISITOR_COOKIE}=${viewer.key}.${visitorSignature(viewer.key)}; Path=/; Max-Age=${VISITOR_MAX_AGE}; HttpOnly; SameSite=Lax${secure}`
  );
  return response;
}

export async function POST(req: NextRequest) {
  let viewer: Viewer | null = null;
  try {
    const body = await req.json().catch(() => null);
    const bodyRecord = body && typeof body === "object" ? body as Record<string, unknown> : null;
    const raw: unknown[] | null = Array.isArray(bodyRecord?.events) ? bodyRecord.events : Array.isArray(bodyRecord?.postIds)
      ? bodyRecord.postIds.map((postId) => ({ postId, eventId: randomUUID() })) : null;
    if (!raw) return NextResponse.json({ error: "events or postIds must be an array" }, { status: 400 });
    const seen = new Set<string>();
    const events = raw.slice(0, MAX_IDS).flatMap((event) => {
      if (!event || typeof event !== "object") return [];
      const { postId, eventId } = event as { postId?: unknown; eventId?: unknown };
      if (typeof postId !== "string" || typeof eventId !== "string" || !UUID_RE.test(postId) || !UUID_RE.test(eventId)) return [];
      const key = `${postId}:${eventId}`;
      if (seen.has(key)) return []; seen.add(key);
      return [{ postId, eventId }];
    }).slice(0, MAX_IDS);
    if (!events.length) return NextResponse.json({ counts: [], accepted: [] });
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL, service = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !service) return NextResponse.json({ error: "View recording is unavailable" }, { status: 503 });
    viewer = await resolveViewer(req);
    const who = viewer, ip = clientIp(req.headers);
    const guard = consumeLocal("feed-view-ip", ip, 300, 60_000) ??
      consumeLocal("feed-view-actor", who.kind === "user" ? who.id : who.key, 120, 60_000);
    if (guard) return withVisitorCookie(rateLimitedResponse(guard), who);
    const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
    const result = await admin.rpc("record_feed_view_events", {
      p_events: events, p_viewer_id: who.kind === "user" ? who.id : null,
      p_visitor_key: who.kind === "guest" ? who.key : null,
    });
    if (result.error) {
      console.warn("[feed/view] recorder unavailable:", result.error.code ?? "database");
      return withVisitorCookie(NextResponse.json({ error: "View recording is unavailable", code: "view_recording_unavailable",
        migration: "202611010003_reliable_feed_impressions.sql" }, { status: 503 }), who);
    }
    const receipt = result.data;
    if (!receipt || !Array.isArray(receipt.accepted) || !Array.isArray(receipt.counts)) {
      return withVisitorCookie(NextResponse.json({ error: "View recording is unavailable" }, { status: 503 }), who);
    }
    return withVisitorCookie(NextResponse.json({ ...receipt, viewer: who.kind }, { headers: { "Cache-Control": "no-store" } }), who);
  } catch {
    const response = NextResponse.json({ error: "View recording is unavailable" }, { status: 503 });
    return viewer ? withVisitorCookie(response, viewer) : response;
  }
}

/** Read-only deployment check. Empty batches never create view events. */
export async function GET() {
  const checks = { route: "feed-view/4", migration: "202611010003_reliable_feed_impressions.sql",
    serviceRoleConfigured: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY), recorderFunction: false };
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return NextResponse.json({ checks, error: "Server view recorder is not configured" }, { status: 503 });
  try {
    const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const result = await admin.rpc("record_feed_view_events", { p_events: [], p_viewer_id: null, p_visitor_key: randomUUID() });
    checks.recorderFunction = !result.error;
    return NextResponse.json({ checks, ...(result.error ? { error: "Apply the feed impression migration" } : {}) },
      { status: result.error ? 503 : 200, headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ checks, error: "View recording is unavailable" }, { status: 503 });
  }
}
