import type { RealtimeChannel } from "@supabase/supabase-js";

/**
 * One broadcast, delivered explicitly.
 *
 * `channel.send()` on a channel that has not finished joining does not
 * fail — realtime-js quietly reroutes it over the REST API and logs
 * "Realtime send() is automatically falling back to REST API … Please use
 * httpSend() explicitly". That fallback is exactly what two of our senders
 * rely on (a call's first offer is broadcast on a channel created a
 * millisecond earlier; a typing signal can race the join), so the choice
 * is made here, in the open, instead of by fallback:
 *
 *   joined     → `send()` over the websocket, the low-latency path;
 *   not joined → `httpSend()`, the documented REST delivery, which needs
 *                no subscription at all.
 *
 * Returns whether the message was accepted. Never throws: broadcast
 * senders include per-ICE-candidate traffic, where a rejection per
 * candidate would flood the console, and every caller already has a
 * timeout or a next keystroke that surfaces a dead channel.
 */
export async function sendBroadcast(
  channel: RealtimeChannel,
  event: string,
  payload: Record<string, unknown>
): Promise<boolean> {
  try {
    if (channel.state === "joined") {
      const response = await channel.send({ type: "broadcast", event, payload });
      return response === "ok";
    }

    if (typeof channel.httpSend === "function") {
      const result = await channel.httpSend(event, payload);
      return result.success === true;
    }

    /* A realtime-js older than the locked 2.116 has no httpSend; send()
       and its implicit fallback are the only path it offers. */
    const response = await channel.send({ type: "broadcast", event, payload });
    return response === "ok";
  } catch {
    return false;
  }
}
