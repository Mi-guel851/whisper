import { authRequest, supabase } from "./supabase";
import { isOnline, onForeground, onReconnect } from "./net";

/** Server-side recipient checks and coalescing keep receipts monotonic. */
export async function acknowledgeMessages(ids: string[], read: boolean): Promise<boolean> {
  if (!ids.length) return true;
  try {
    for (let offset = 0; offset < ids.length; offset += 200) {
      const batch = ids.slice(offset, offset + 200);
      const { error } = await supabase.rpc("ack_whisper_messages", { p_message_ids: batch, p_read: read });
      if (!error) continue;
      if (!["PGRST202", "42883"].includes(error.code ?? "")) return false;
      // Deploy-order fallback remains constrained to an authenticated recipient.
      const { data } = await authRequest("getSession/message-receipts", () => supabase.auth.getSession());
      const owner = data.session?.user.id; if (!owner) return false;
      const now = new Date().toISOString();
      const result = await supabase.from("direct_messages")
        .update(read ? { read_at: now, delivered_at: now } : { delivered_at: now })
        .in("id", batch).neq("sender_id", owner).is(read ? "read_at" : "delivered_at", null);
      if (result.error) return false;
    }
    return true;
  } catch { return false; }
}
const pending = new Map<string, boolean>();
let timer: ReturnType<typeof setTimeout> | null = null;
let flushing = false;
let epoch = 0;
let failures = 0;
export function queueDelivered(ids: string[]) { for (const id of ids) if (!pending.has(id)) pending.set(id, false); schedule(); }
export function queueRead(ids: string[]) { for (const id of ids) pending.set(id, true); schedule(); }
function schedule(delayMs = 90) {
  if (!timer && !flushing && pending.size && isOnline()) timer = setTimeout(() => { timer = null; void flush(); }, delayMs);
}
async function flush() {
  if (flushing || !isOnline()) return;
  flushing = true;
  const started = epoch;
  let failed = false;
  try {
    const entries = [...pending].slice(0, 200); for (const [id] of entries) pending.delete(id);
    for (const read of [true, false]) {
      const ids = entries.filter(([, value]) => value === read).map(([id]) => id);
      const acknowledged = await acknowledgeMessages(ids, read);
      if (started !== epoch) break;
      if (!acknowledged) {
        failed = true; for (const id of ids) pending.set(id, read || pending.get(id) === true);
      }
    }
  } finally {
    flushing = false;
    if (started !== epoch) schedule();
    else if (!failed) { failures = 0; schedule(); }
    /* A failed flush used to sit in `pending` until the next foreground or
       reconnect — on a phone already foregrounded and online, that could be
       never, and the sender saw one tick for hours. Reschedule with backoff
       (1s doubling to a 30s ceiling); foreground/reconnect still flush
       sooner via schedule() once no timer is armed... they cannot preempt an
       armed backoff timer, which is deliberate: the ceiling bounds the wait. */
    else { failures += 1; schedule(Math.min(30_000, 1_000 * 2 ** Math.min(failures - 1, 5))); }
  }
}
onForeground(() => schedule()); onReconnect(() => schedule());
export function clearMessageReceipts() { epoch++; failures = 0; pending.clear(); if (timer) clearTimeout(timer); timer = null; }
