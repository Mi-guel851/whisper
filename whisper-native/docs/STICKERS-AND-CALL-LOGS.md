# Native stickers and call-history rollout

## Database migrations

Apply these migrations in filename order before shipping the native features:

1. `supabase/migrations/202610020001_native_sticker_management.sql`
2. `supabase/migrations/202610020002_log_busy_call_attempts.sql`

The first adds a personal favorites flag and an optional source-message dedupe key to `user_stickers`, expands the allowed received-sticker MIME types, and keeps copied stickers when their source message is deleted. Existing owner-only RLS remains the access boundary. The second replaces `start_call_log` so a server-confirmed busy attempt is written as a terminal `busy` call-log row without creating an incoming-call notification.

Run `npm run test:sql` to execute the migration checks with PGlite. PGlite is an optional local test dependency (`npm i --no-save --no-package-lock @electric-sql/pglite`); it is not an app dependency.

## Cloudinary AI background removal

The sticker maker can request a transparent subject cutout. This requires the Cloudinary AI Background Removal add-on to be active on the Whisper Cloudinary account. Configure these on the **server deployment** (for example, Vercel), never in Expo or an `EXPO_PUBLIC_*` variable:

- `CLOUDINARY_BACKGROUND_REMOVAL_ENABLED=true`
- `CLOUDINARY_API_KEY`
- `CLOUDINARY_API_SECRET`
- The existing Cloudinary cloud name configuration must match the native app's `EXPO_PUBLIC_CLOUDINARY_CLOUD_NAME`.

The signed-upload route allows the add-on parameter only in the caller's own sticker folder. Cloudinary processes removal asynchronously; the native app polls the authenticated status route and saves only the verified completed delivery URL. The server keeps the Cloudinary API secret. If the add-on or credentials are not enabled, sticker creation remains available without removal and the optional cutout reports that it is unavailable.

## Android call-alert limits

Incoming call notifications request Android's call category and full-screen intent. Android 14+ may require the user to grant full-screen notification access. The Settings screen links to Whisper's app settings and explains the optional **Unrestricted** battery setting. Neither the app nor the notification service can silently bypass those system controls, guarantee delivery under every OEM's power manager, or keep running forever without user consent.
