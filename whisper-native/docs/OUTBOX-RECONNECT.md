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

## Inbox, typing and reaction follow-up

The account's live message channel now repairs failed topics independently, so a
healthy database-change fallback stays active. Reconnect and app resume request
catch-up even when a stale channel still reports joined. Indexed refreshes and
secondary preview/unread reads preserve live inserts, edits, receipts and deletes
that arrived during the request. Event deduplication is bounded and allows an
edited message to return to an earlier value.

Web and native typing use the same authenticated `set_whisper_typing` RPC and
private peer inbox topic. Native rows share one typing receiver per account;
recycled rows reset their typing state immediately. Stop events, expiry and
account cleanup clear stale indicators. Ensure the existing
`202610310003_private_chat_live_events.sql` migration is applied: it supplies the
private broadcast policy, message trigger, typing RPC and receipts. This follow-up
does not change authentication or add a migration.

Reaction badges attach to the bubble's lower corner with a chat-background rim,
and the row reserves enough space for the next message. They stay with their
message during swipe-to-reply and use the active light/dark chat palette.

Verify on Android with airplane mode, Wi-Fi/mobile switching, a stalled connection,
app resume and restart. Test with the thread open and with the inbox/discover page
open. Confirm order, no duplicate delivery and clock-to-tick transition. Rejected
messages must retain Retry rather than disappear or promise automatic delivery.
