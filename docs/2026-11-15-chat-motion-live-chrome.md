# Native chat motion, minimized calls and live chrome

## Changes
- Add a single-pass Skia grain-erode/drift shader for deletion of eligible plain-text rows. The renderer initializes on the first eligible deletion, not when opening a chat or typing.
- Keep at most one capture/effect active. Limit capture dimensions/density to one million pixels; validate actual bitmap size too. A 100ms acceptance deadline and finite 680ms effect/760ms removal deadline prevent delayed capture from blocking removal.
- Never capture view-once content, images, audio, stickers, quoted replies or other media. These use the simpler fade/collapse. Snapshots are native in-memory images; nothing is written to disk, encoded into a data URL or added to chat history.
- Release late/unmounted snapshots, cancel progress on blur/background/unmount, and respect reduced motion. Tall or oversized text and renderer failures fall back to the simple effect.
- Add short UI-thread message arrivals and reaction-update transforms. Initial history/recycled rows do not replay arrivals; at most three arrivals animate per second. Existing swipe-to-reply remains available.
- Replace the minimized call pill's screen-height spring with a 12dp, 440ms ease-out glide and a 240ms exit. Keep its native host mounted for the exit and pause its clock updates while backgrounded.
- Restore live native bottom-nav blur with a stable active-scene target. Use Android API31+ RenderEffect only, solid older Android, and native iOS glass/frost with accessibility fallback. Existing immediate press feedback/work gating remains.
- Make the public-feed header a fixed overlay sampling a separate scrolling-list target. Its measured inset changes on layout, not scroll. The dashboard welcome hero is unchanged.
- Apply 14px theme-aware CSS backdrop blur to web top/bottom navigation and public-feed chrome. Keep one filter per bar and an opaque safe-area strip, with opaque unsupported/reduced-transparency/forced-colors fallbacks. No scroll-driven JS or animated filter radii are added.

## Validation and limits
Motion/privacy/resource tests and the existing client/error/editor/hint/call tests were run, along with full native and web TypeScript checks. The APK checker now requires nonempty librnskia.so for every packaged ABI when Skia is a dependency.

No Gradle/Xcode build, runtime shader compilation, browser visual comparison or physical-device frame/memory profiling has been completed here. The first eligible deletion may use the fallback if renderer initialization exceeds its deadline. Native image capture has a one-off UI cost; the limits reduce that cost rather than eliminate it. No guarantee of X/Telegram performance across devices is made.

## Release
Skia 2.6.2 is the version listed by the installed Expo SDK57 compatibility table. Native app/runtime is bumped to 1.3.3. Install from the updated native package lock and create a clean native rebuild with cleared EAS cache; an OTA alone cannot add Skia. Do not skip dependency install scripts: Skia's postinstall copies its platform libraries. Inspect the resulting APK with the existing verifier; do not bypass the new renderer check.

Web changes deploy normally. No SQL migration or Edge Function change is needed.

Test a release APK on Android16 and a less capable Android phone: text deletion (local/remote/simultaneous), media deletion without snapshots, rapid sends/reactions, navigation while scrolling image-heavy feeds, header search/refresh insets, call minimize/expand/end, reduced motion/transparency, background/resume and a 30-minute chat/feed session. Check actual frame pacing, memory and thermal behaviour before claiming stable long-session performance.
