/**
 * ONE DEFINITION OF "A CORRECT NATIVE GOOGLE SIGN-IN CONFIGURATION".
 *
 * Three call sites need to answer the same question — is `webClientId` a Web
 * OAuth client from the project that owns this Android app, and is the app's
 * signing certificate registered? — and they must not drift:
 *
 *   npm run check:env              scripts/check-env.mjs
 *   every prebuild (incl. EAS)     plugins/withWhisperAndroid.js
 *   the tests                      tests/google-signin.test.mjs
 *
 * CommonJS on purpose: an Expo config plugin is loaded by plain Node during
 * `expo prebuild`, with no TypeScript/Babel transform, so the plugin can
 * `require()` this file; `check-env.mjs` imports it from ESM. Keeping the rules
 * here rather than in either caller is what makes "the local build and the EAS
 * build are validated the same way" true instead of aspirational.
 */

/**
 * The Web (server) OAuth client used as the ID-token audience when no
 * `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` is supplied.
 *
 * Keep identical to `WEB_CLIENT_ID_FALLBACK` in `lib/googleAuth.ts`
 * (tests/google-signin.test.mjs fails if the two drift). It must be a
 * `client_type: 3` Web client: an Android client (`client_type: 1`) cannot be an
 * ID-token audience, and asking for one is the classic DEVELOPER_ERROR (10).
 */
const DEFAULT_GOOGLE_WEB_CLIENT_ID =
  "843868218772-25vfin4sglvbo1b2092j09vut1a7d3kk.apps.googleusercontent.com";

const CLIENT_ID_PATTERN = /^\d+-[a-z0-9-]+\.apps\.googleusercontent\.com$/i;
const SHA1_PATTERN = /^[0-9a-f]{40}$/i;

/**
 * Validates a parsed `google-services.json` against what the app will ask for.
 *
 * @param {object} input
 * @param {any} input.googleServices  Parsed google-services.json (or `null` when absent).
 * @param {string|null} input.expectedPackage  `expo.android.package` from app.json.
 * @param {string} [input.webClientId]  `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`, if set.
 * @returns {{problems: string[], warnings: string[], webClientId: string}}
 */
function inspectGoogleOAuth({ googleServices, expectedPackage, webClientId }) {
  const problems = [];
  const warnings = [];

  const config = googleServices ?? {};
  const projectNumber = config?.project_info?.project_number ? String(config.project_info.project_number) : null;
  const clients = Array.isArray(config?.client) ? config.client : [];
  const client =
    clients.find((entry) => entry?.client_info?.android_client_info?.package_name === expectedPackage) ??
    clients[0] ??
    null;
  const actualPackage = client?.client_info?.android_client_info?.package_name ?? null;
  const packageName = expectedPackage ?? actualPackage;
  const oauthClients = Array.isArray(client?.oauth_client) ? client.oauth_client : [];

  if (!projectNumber) {
    problems.push("google-services.json has no project_info.project_number.");
  }
  if (!client) {
    problems.push(`google-services.json has no Android app entry for package ${packageName ?? "<unknown>"}.`);
  } else if (expectedPackage && actualPackage !== expectedPackage) {
    problems.push(
      `google-services.json names package ${actualPackage ?? "<missing>"}, but app.json builds ${expectedPackage}.`
    );
  }

  const androidClients = oauthClients.filter((entry) => entry?.client_type === 1);
  if (androidClients.length === 0) {
    problems.push(
      `google-services.json has no Android OAuth client (client_type: 1) for package ${packageName ?? "<package>"}. ` +
        "Create an Android OAuth client with this package and its signing SHA-1 fingerprint(s), then re-download " +
        "the file to whisper-native/google-services.json."
    );
  } else {
    const packageClients = androidClients.filter((entry) => entry?.android_info?.package_name === packageName);
    if (packageClients.length === 0) {
      problems.push(
        `The Android OAuth client does not name package ${packageName ?? "<package>"}; match the android.package in app.json.`
      );
    } else {
      const sameProjectClients = packageClients.filter(
        (entry) => String(entry?.client_id ?? "").split("-")[0] === projectNumber
      );
      if (projectNumber && sameProjectClients.length === 0) {
        problems.push(
          `The Android OAuth client for ${packageName} does not belong to Firebase project ${projectNumber}. Create it in the same Google Cloud project and re-download google-services.json.`
        );
      }
      const hasSha1 = sameProjectClients.some((entry) =>
        SHA1_PATTERN.test(String(entry?.android_info?.certificate_hash ?? ""))
      );
      if (!hasSha1) {
        problems.push(
          `The Android OAuth client for ${packageName} has no valid 40-character SHA-1 certificate_hash in Firebase project ${projectNumber ?? "<unknown>"}. ` +
            "Register the debug, release/EAS, and Play App Signing fingerprints in Firebase/Google Cloud and re-download google-services.json."
        );
      }
    }
  }

  const override = (webClientId ?? "").trim();
  const clientId = override || DEFAULT_GOOGLE_WEB_CLIENT_ID;
  const source = override ? "EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID" : "the built-in Web client default";
  const clientProject = clientId.split("-")[0];
  if (!CLIENT_ID_PATTERN.test(clientId)) {
    problems.push(`${source} is not a valid Google Web OAuth client ID (${clientId || "<empty>"}).`);
  }
  if (projectNumber && clientProject && projectNumber !== clientProject) {
    problems.push(
      `Google project mismatch: google-services.json is project ${projectNumber}, but ${source} belongs to project ${clientProject}. Use the Web client from the same Google Cloud project.`
    );
  }

  /* THE ORIGINAL DEVELOPER_ERROR: an Android client id in `webClientId`.
   *
   * `client_type: 1` entries are Android OAuth clients — their identity is the
   * package + signing certificate, not a callable audience. Asking the picker
   * for an ID token addressed to one of them is not a valid Google Sign-In
   * configuration; it fails with DEVELOPER_ERROR (10) at the account picker.
   * `client_type: 3` is the Web application client the ID token must be minted
   * for. The file lists every OAuth client in the Firebase project, so this
   * comparison is exact — no guessing from the id's shape. */
  const webClients = oauthClients.filter((entry) => entry?.client_type === 3);
  const androidClientIds = new Set(
    oauthClients.filter((entry) => entry?.client_type === 1).map((entry) => String(entry?.client_id ?? ""))
  );
  if (clientId && androidClientIds.has(clientId)) {
    problems.push(
      `${source} is the Android OAuth client ${clientId} (client_type: 1). \`webClientId\` must be a Web ` +
        "application client (client_type: 3) — Google would mint the ID token for an Android client and the " +
        "native picker fails with DEVELOPER_ERROR (10). Use the Web client from the same project " +
        `(${DEFAULT_GOOGLE_WEB_CLIENT_ID}).`
    );
  } else if (clientId && !webClients.some((entry) => String(entry?.client_id ?? "") === clientId)) {
    problems.push(
      `${source} (${clientId}) is not listed as a Web OAuth client (client_type: 3) in google-services.json ` +
        `(project ${projectNumber ?? "<unknown>"}). A Web client must exist in the same Google Cloud project and ` +
        "be exported into this file; re-download google-services.json from Firebase after creating/verifying it."
    );
  }

  return { problems, warnings, webClientId: clientId };
}

module.exports = { DEFAULT_GOOGLE_WEB_CLIENT_ID, inspectGoogleOAuth };
