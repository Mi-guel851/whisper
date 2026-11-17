# Native chat density, Discover scaling and feed chrome

Native messages used a separate timestamp row even for a short word. Extra
padding on the message, locked-media control and voice wrapper added together.
Some dark themes also define their button contrast as black, which was being
reused on a dark outgoing chat gradient.

- Text and captions use an inline native Text receipt at the end of their last
  line. AM/PM and the edited label use nonbreaking spaces; the time/ticks move
  down only when the available width requires it. This uses native text layout,
  with no JS text measurement or per-message sizing state.
- Native bubble padding is 10dp horizontally and 6dp vertically, with a 20dp
  base text line height. Quotes have less internal padding. System font scaling
  remains enabled, so exact heights depend on device text settings.
- Unopened/opened view-once media and normal voice notes without captions share
  a compact row with their receipt. Rows can wrap at narrow widths or large
  fonts. Claimed view-once audio has compact playback controls; consumed audio
  stays a small played marker. Normal audio has a static waveform preview and a
  smaller player. Nothing claims/downloads audio just to draw its waveform.
- Waveforms use two native SVG paths in place of one View per bar. Sampling is
  memoized, bar counts are bounded and playback ownership/cleanup is unchanged.
- Foreground colours follow the actual outgoing gradient rather than the app's
  button colour. Both ends and intermediate samples are checked against white
  and black; mixed bright/dark ramps receive darkening when needed for 4.5:1
  text contrast. Transparent ramps become the exact composited paint used by
  the calculation. Quote text, timestamps, playback duration and waveform ink
  use the same foreground. A 64-entry shared cache avoids repeated work across
  recycled bubbles.
- The unread divider is a centered, content-width pill with no fixed text height.
- Discover no longer applies the phone-only 2/3 scale to fonts and dimensions.
  Window dp already reflects Android display size. Native text follows system
  font scaling; rails grow for larger fonts, the title/badge can stack, and Add
  buttons can grow instead of clipping. Existing gradients and native routes
  are retained.
- The public-feed header slides away as content scrolls down and returns when
  the direction reverses. Reanimated handles the scroll and transform on the UI
  thread. It clamps overscroll, keeps list padding stable, retains safe-area
  protection, and reveals/locks the header for refresh, search, the drawer,
  reduced motion or a screen reader. No React state update or runOnJS occurs in
  its scroll handler. Existing blur and list recycling are retained.

Protected image/audio claims, view-once consumption, private file cleanup and
server permissions are unchanged. No database migration, Edge Function, native
module or new dependency is added. Merge/deploy this PR, then publish an OTA to
an installed binary with the matching runtime (currently 1.3.5), or include it
in the next APK. An OTA cannot upgrade an older binary's runtime or install the
native Paste integration from the previous PR.

Validation: 142 selected regressions/behaviour checks and the native TypeScript
check pass. Added checks cover actual BubbleBody receipt/media rendering,
contrast across every catalogue ramp and chat palette, bounded paint reuse,
unread sizing, static SVG waveforms, and 100,000 header scroll transitions.
Discover tests now assert normal dp sizing with larger-font growth.

No Android device/SDK build ran here. Release acceptance should cover short,
wrapped, multiline and quoted text; pending/failed/edited receipts; each bubble
colour in light/dark/black themes; protected media before/after consumption;
normal audio playback; reactions beside receipts; narrow display sizes and
large system fonts. Test feed direction changes, refresh, top/bottom bounce,
rotation, drawer and accessibility modes, followed by a sustained chat/feed
session. Automated checks do not prove physical-device frame pacing.
