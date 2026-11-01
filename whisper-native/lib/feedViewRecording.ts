import { authRequest, supabase } from "./supabase";
import { impressionEventId, parseImpressionReceipt, publishViewCounts, type ImpressionEvent } from "../../shared/feedImpressions";

let chain: Promise<unknown> = Promise.resolve();
export function recordImpressionEvents(events: ImpressionEvent[]) {
  const run = async () => {
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const { data, error } = await authRequest("getSession/feed-views", () => supabase.auth.getSession());
      if (error) throw error;
      const token = data.session?.access_token;
      const base = (process.env.EXPO_PUBLIC_API_BASE_URL || process.env.EXPO_PUBLIC_API_URL || "https://whisper-anonymous.vercel.app").replace(/\/$/, "");
      const response = await fetch(`${base}/api/feed/view`, { method: "POST", credentials: "include",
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
export async function recordFeedImpressions(postIds: string[]) {
  const events = [...new Set(postIds)].slice(0, 200).map(postId => {
    const event = retries.get(postId) ?? { postId, eventId: impressionEventId() }; retries.set(postId, event); return event;
  });
  const receipt = await recordImpressionEvents(events), accepted = new Set(receipt.accepted);
  for (const event of events) if (accepted.has(event.eventId) && retries.get(event.postId) === event) retries.delete(event.postId);
  while (retries.size > 1000) retries.delete(retries.keys().next().value!);
  return { failed: events.filter(event => !accepted.has(event.eventId)).map(event => event.postId), counts: receipt.counts };
}
