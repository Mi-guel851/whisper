# Pending chat recovery

The reconnect state is marked usable before notifying subscribers. Failed health
probes always schedule another probe after the in-flight flag clears, and wrapped
PostgREST network failures no longer report a healthy connection.

The root outbox sends every queued text message in creation order using its stable
client ID. It drains on reconnect, account activation, sender registration, app
resume and a deferred cold start. While there are eligible pending messages, it
checks/retries every two seconds in the foreground instead of waiting for the idle
network backoff. No pending queue means no retry timer. Background/inactive state
pauses the timer; resume checks immediately. Android may suspend/kill JavaScript
while the app is backgrounded, so this does not promise sending while force-stopped
or from a terminated process.

Hydration is shared, drain calls are serialized and persisted writes retain their
order. Transport failures and thrown sends keep pending rows; actual server
refusals keep a visible Not sent/Retry state and do not retry forever. Only the
active account can send its own entries. Committed rows update the inbox through
the existing live-message bridge, even with the conversation closed.

Pending bubbles show a clock only, without a Queued/Sending label or queued toast.
After an initial transport failure, the durable queue owns the bubble so refusal,
retry and confirmation state cannot be hidden behind a second local copy. Confirmed
client IDs suppress duplicates and successful sends retire the local pending row.
Existing media upload flows are unchanged; this repairs the durable text outbox.

Verify on Android with airplane mode, Wi-Fi/mobile switching, a stalled connection,
app resume and restart. Test with the thread open and with the inbox/discover page
open. Confirm order, no duplicate delivery and clock-to-tick transition. Rejected
messages must retain Retry rather than disappear or promise automatic delivery.
