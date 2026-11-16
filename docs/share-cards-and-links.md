# Share cards carry their owner's link

Whisper Games and Daily Whisper use the common ShareMessageCard on native and web. The native file-share API previously omitted captions, so those shares could contain only the image even though the caller supplied a link.

The shared preview and exported/downloaded image now print the owner's `/u/username` link. The caption contains the question/invitation and the same link. Web Share receives the image file plus that caption; Capacitor receives `files` plus caption. The receiving app controls whether it keeps captions or creates a clickable link. Apps that discard accompanying text still receive an image with the visible anonymous link.

Cards cannot be shared without a valid individual link. The homepage is no longer substituted. Link changes invalidate the pre-rendered web image, preventing a previously cached card without the current link from being shared. Cancelling Web Share does not trigger a download, clipboard copy or another app.

Expo Sharing's native implementation supports a new optional `text` field, which is attached as `Intent.EXTRA_TEXT` alongside `EXTRA_STREAM` on Android and as a second activity item on iOS. Existing FileProvider permissions and share lifecycle remain intact. The small, idempotent patch runs from both postinstall and the config plugin. It fails at build preparation if Expo's source has changed instead of silently producing an image-only build. No new dependency is added.

## Release

Deploy the web app. Build/install native **1.3.4** (Android version code **18**) so the caption extension is compiled. This native change cannot be installed through an OTA to runtime 1.3.3. SQL and Edge Function changes are not needed specifically for sharing; the DM/voice/activity changes elsewhere in this PR still require their documented migration.

## Checks

Behaviour tests render both preview/export frames with the owner's link, inspect native/web share payloads, exercise missing/invalid-link guards and cancellation, and apply the native patch twice to copies of the installed Expo Sharing sources. Source drift must fail. Web/native TypeScript checks pass. An actual Android/iOS release build and target-app share are device acceptance checks; this environment does not compile Android or iOS binaries.
