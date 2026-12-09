# Native chat parity audit

Scope: web `app/chat/[conversationId]/page.tsx` and `components/chat`, versus native `app/conversation.tsx` and `components/chat`. Source review and automated tests do not establish visual or performance equivalence on a device.

| Flow | Native implementation / outcome |
| --- | --- |
| Header, anonymous identity, profile, verification, search, pins and jump-to-message | Present; search covers the loaded transcript, as on web. Native has additional local-page navigation. |
| Text, reactions, replies, message editing, copying, deletion and pinning | Present; reply composer shows author and highlighted quote inside the field. Native adds forward and delete-for-me actions. |
| Emoji, stickers and created stickers | Present; native prewarms the picker after chat loading and retains its state while closed. |
| Photo and voice selection, editing/preview and view-once playback | Present; permissions, decoding and view-once behavior require end-to-end verification on real devices. |
| Call availability, history cards and call details | Present; native loads call logs independently, caches an account-scoped snapshot and pages beyond the former recent-history limit. Failed partial scans retain the prior offline snapshot. |
| Incoming friend request | Native now presents accept/decline actions and holds the composer for an incoming request, using the existing native friend-request API. |
| Blocks, unlock gate and outgoing delivery | Present; server remains authoritative, with the existing native local-first outbox and retry. |
| Offline message history | Previously fetched messages are account-scoped locally with paged retrieval and reconciliation; unseen server messages cannot be available offline. Call history requires at least one completed online sync to populate the full offline snapshot. |
| Motion, blur, keyboard, audio, calls, screen reader and interaction latency | Implementations exist, but visual equivalence, touch responsiveness, actual call delivery and accessibility have not been verified on Android or iOS hardware. |

This inventories major flows, not every visual detail or edge case. Offline behavior is bounded by what has been fetched and retained locally, server authorization, account/device storage, and view-once privacy rules.
