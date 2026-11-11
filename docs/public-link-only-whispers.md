# Public links and direct messaging

Anonymous text and image composition now lives only at the public website URL `/u/<registered-username>`. It is separate from an in-app profile. Both signed-in and guest link visitors see the registered username and uploaded picture, without biography, verification, anonymous handle, profile IDs, posts, statistics, friends, presence, or profile navigation.

The server passes only username and avatar availability to the link's client component. The avatar endpoint proxies validated, bounded image bytes instead of redirecting to a storage URL that can contain an account ID. The multipart send endpoint resolves the recipient server-side and uploads images server-side; the public client never needs a recipient ID or storage path. Message insertion still uses the caller's anon/JWT Supabase client so existing RLS, blocks and moderation apply. It does not insert messages with the service role.

Internal profiles use `/people/<profile-id>` on web and the existing native `/u?userId=...` route. Their Message button opens the existing DM flow. Feed messaging actions do the same. Opening a native shared-link route opens the HTTPS website in the phone's browser. The old native composer route redirects to a DM, and the old JSON send API contract is refused with an instruction to use the public link. Existing friendship, pending-request, free-text and paid-unlock gates remain authoritative; pressing Message does not grant friendship or an unlock.

The obsolete public-name visibility switch is replaced with an explanation of the link's fixed username/photo presentation. Sharing another anonymous user's in-app profile shares the app profile URL, rather than exposing their anonymous-message link. The account providers, realtime notification UI, calls, assistant and account prompts are not mounted on public-link routes. Public link pages are marked noindex/nofollow and no-referrer.

## Rollout

1. Deploy the web application from this PR, including the new anonymous avatar endpoint and updated send endpoint.
2. Verify the existing server environment has `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `CLOUDINARY_API_KEY` and `CLOUDINARY_API_SECRET`. Use the same Cloudinary cloud configuration as existing uploads. Secrets stay server-side.
3. Publish a native OTA update to a compatible runtime/channel, or install an APK built from the same changes. No new native module, SQL migration or Edge Function deployment is required.
4. Test a real shared link while signed out and signed in: inspect username/photo, send text, send an image under 1 MB, and confirm neither state exposes profile or activity controls. Confirm receipts in the recipient's Whispers inbox.
5. Test native/web Message buttons with an existing friend, a pending request, a blocked user, a self-profile and rapid taps. Existing chat eligibility restrictions must still apply.

The targeted tests exercise rendering and route/API behavior with mocked device, Supabase and Cloudinary boundaries. Live delivery, physical Android/browser behavior and complete production builds still require deployment/device verification. This UI/API separation does not make a publicly shown username or picture unrecognizable, and does not claim to remove identity correlations elsewhere in legacy database APIs.
