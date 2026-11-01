import { supabase } from "@/lib/supabase/client";
import { impressionEventId, parseImpressionReceipt, publishViewCounts, type ImpressionEvent } from "../shared/feedImpressions";

/** Every post surface shares this transport and its guest-cookie handshake. */
let chain: Promise<unknown> = Promise.resolve();
export function recordImpressionEvents(events: ImpressionEvent[]) {
  const run = async () => {
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const { data, error } = await Promise.race([
        supabase.auth.getSession(),
        new Promise<never>((_, reject) => controller.signal.addEventListener("abort", () => reject(Error("Session timed out")), { once: true })),
      ]);
      if (error) throw error;
      const token = data.session?.access_token;
      const response = await fetch("/api/feed/view", { method: "POST", credentials: "include", keepalive: true,
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ events }), signal: controller.signal });
      if (!response.ok) return { accepted: [], counts: [] };
      const receipt = parseImpressionReceipt(await response.json(), events);
      publishViewCounts(receipt.counts);
      return receipt;
    } catch { return { accepted: [], counts: [] }; }
    finally { clearTimeout(timer); }
  };
  const next = chain.then(run, run); chain = next.catch(() => {}); return next;
}

const retries = new Map<string, ImpressionEvent>();
/** Compatibility for detail/profile callers; a failed request keeps its IDs. */
export async function recordImpressions(postIds: string[]) {
  const events = [...new Set(postIds)].slice(0, 200).map(postId => {
    const event = retries.get(postId) ?? { postId, eventId: impressionEventId() }; retries.set(postId, event); return event;
  });
  const receipt = await recordImpressionEvents(events), accepted = new Set(receipt.accepted);
  for (const event of events) if (accepted.has(event.eventId) && retries.get(event.postId) === event) retries.delete(event.postId);
  while (retries.size > 1000) retries.delete(retries.keys().next().value!);
  return { failed: events.filter(event => !accepted.has(event.eventId)).map(event => event.postId), counts: receipt.counts };
}
