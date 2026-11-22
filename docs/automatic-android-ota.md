# Automatic Android OTA

After this PR is merged, native/shared changes merged into `main` run **Native Android OTA** in GitHub Actions. Compatible JavaScript, UI and bundled UI-asset changes publish to Expo's Android **production** update channel. Web-only changes do not publish an Android update. Pull requests validate without receiving the Expo token or publishing.

## One-time requirements

- The existing Expo access token must be named **EXPO_TOKEN**, available to Actions as a repository/organization secret or a secret in the GitHub **production** environment. The token's account needs access to this Expo project, production environment variables, builds and updates. Never commit the token or put it in an issue/comment.
- Expo's **production** environment must contain the app's required `EXPO_PUBLIC_*` values. The workflow pulls them into the temporary runner, validates them and uses that environment when publishing. Secret-visibility variables are not available for an update bundle; public client configuration must use suitable plaintext/sensitive visibility. Native credential files remain private.
- A successful production-channel Android EAS build must exist for the current `expo.version` runtime, with its source commit pushed to GitHub. Build from clean, committed source. The repository currently uses the `appVersion` policy (1.3.6 when this workflow was written).
- GitHub Actions must be enabled. Existing protection/approval rules on the GitHub production environment still apply; approval can be handled from a phone.

## Automatic checks

The workflow installs the locked native dependencies, runs TypeScript, the existing OTA readiness check and compatibility tests. Publication runs only on `main`, is serialized and skips superseded commits before accessing production credentials.

Before publishing, it reads recent successful production Android builds from EAS, selects the latest matching runtime and compares tracked native inputs against that build's Git commit: native plugins/modules/platform projects, package files, Expo/EAS configuration, native dependency patches, bundled sounds and asset paths referenced by Expo configuration. A native change, missing build/commit, missing environment variable or failed bundle stops publication.

This is a source comparison, not an attestation of an APK built from uncommitted local files. Maintain clean builds and bump `expo.version` whenever native compatibility changes. Do not reuse one runtime for incompatible APKs. Changes to remote native credentials/build settings also require a binary release; a Git comparison cannot detect those.

If native inputs change, build the new APK with a new app/runtime version and commit that configuration before returning to automatic OTA. This workflow does not automatically build or distribute APKs. Never disable the guard merely to publish a native change as JavaScript.

## From your phone

1. Merge the reviewed PR into `main`.
2. Open the repository's **Actions → Native Android OTA** run to check the result or any production approval requirement.
3. A successful **Publish Android production OTA** step means Expo accepted the update. Failed or blocked runs leave the existing release in place.

To retry a failed release after correcting Expo environment/secrets, use **Run workflow** on `main`. Running against another branch cannot publish production. The secret is checked by name without printing its value.

The APK already checks for updates on launch, with immediate cached startup. Compatible updates download online and normally apply on a subsequent full launch. This setup does not force-reload an active conversation, recording or call. Users do not need a PC to receive updates.

The first GitHub run is the end-to-end authentication/environment/build-metadata check. Preparing this workflow cannot confirm the secret value or Expo permissions from the editor.
