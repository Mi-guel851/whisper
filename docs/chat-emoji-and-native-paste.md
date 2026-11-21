# Chat emoji and standard image Paste

Web and native DM text now render one standalone keyboard emoji at 52px without
an enclosing message bubble. Joined families, skin tones, keycaps and flags count
as one. Two or three emoji retain their bubble and use 32px text. Text mixed with
emoji, stickers and image/audio captions keep their existing rendering. Reply,
edit, selection, timestamps, receipts and reactions remain available.

Reaction pills use a chat-theme canvas rim and bubble surface. Their measured
flow layout reserves the full chip height, including accessibility text scaling.
On bare stickers and single emoji, the reaction attaches to the visual message
and the timestamp/read-receipt chip occupies a separate lane below it. Ordinary
bubble reactions overlap only the bottom rim, keeping the in-bubble footer clear.
The finite emoji/reaction pulse remains enabled on both clients.

One to three emoji and reaction chips receive a brief 680ms transform pulse on
entering view or a reaction changing. Native uses Reanimated UI-thread timing;
web uses compositor transforms through WAAPI and one shared IntersectionObserver.
A shared budget allows three simultaneous pulses, skips excess work rather than
queuing it, has a 12-second replay cooldown and retains at most 512 keys. Motion
stops when hidden/backgrounded/unmounted and is skipped for reduced motion and
native context-menu previews. There are no perpetual emoji loops, per-frame JS
callbacks or transcript state updates on scroll.

The native DM composer no longer has a Paste icon. On Android the app-owned
WhisperComposerPaste module opts the focused ReactEditText into AppCompat's
receive-content API. The OS Paste menu and compatible keyboards can supply image
URIs; ordinary pasted text follows the original native path. An `image/gif`
commit (Gboard's GIF insert) is left unconsumed and never reaches the photo
editor, because that path sends view-once and GIF send is not supported yet.
Still photos are unchanged. Only the DM composer
is opted in. A single worker copies at most 16 MiB to private cache, retains the
IME URI grant while copying and releases it afterward. Existing WhisperPhotoPrep
bounds the decoded image to 2048px before the editor. No image base64 crosses JS.
Focus/lifecycle listeners detach outside the chat, and a stale paste cannot open
a different screen's editor. Raw copy files are removed after preparation;
prepared paste files are released on cancel or successful upload.

On iOS the existing app-owned caret module intercepts RCTUITextView's standard
image Paste only for the composer (Paper nativeID and Fabric nativeId). Other
inputs/actions call the original implementation. It reads the clipboard only
for an explicit paste, creates an orientation-correct 2048px ImageIO thumbnail on
a worker queue and opens the same photo editor. Images over the 16 MiB input
budget fail with a normal retry message. Native paste does not send immediately:
the existing editor, membership/coin checks and view-once send path still apply.
Web preserves its clipboard image validation and editor flow.

No React Native dependency source is patched, and no new dependency is added.
Build/install **1.3.5, Android version code 19** after merging PR #302. The
appVersion runtime policy prevents an OTA intended for this binary reaching an
older binary without native Paste. Deploy the web app to receive its emoji
changes. This follow-up adds no SQL or Edge Function deployment; the earlier DM
migration in this PR is still required for text edits and normal voice notes.

Validation: Unicode classification, media exclusions, concurrent animation
limits, cooldown/history bounds, changed-ID visibility notifications, web
observer/background/reduced-motion cleanup, native finite timing/cleanup and
inactive-row suppression, generated Android registration/idempotence, iOS
integration, and executable image-paste handlers. Both TypeScript checks and all
131 selected DM/media/call/performance regression checks pass. No Android SDK, Xcode
or physical-device build ran in this environment.

Release acceptance: test a single emoji, family/flag/skin-tone emoji, two/three
emoji, mixed text, replies and reaction changes. Scroll them into/out of view,
background/return, enable reduced motion, and chat for 20–30 minutes. Copy an
actual image (not a link), long-press the native composer and choose Paste; check
compatible keyboard image insertion, ordinary text paste, cancel/retry, blocked
chats and navigating away during preparation. Clipboard image availability and
keyboard UI depend on the OS, keyboard and source app.
