/**
 * Feature-level connectivity — the pure rules.
 *
 * Whisper is not "online" or "offline" as an app; each feature decides what
 * it needs. Everything backed by the local database stays available with
 * the radio down; live public content asks for a connection and says so in
 * its own words instead of failing as a generic error. This module is pure
 * (no React, no native imports) so the matrix is unit-testable in Node.
 */

export type ConnectivityState = "online" | "syncing" | "reconnecting" | "offline";

export type FeatureKey =
  | "startup"
  | "inbox"
  | "chat"
  | "chatHistory"
  | "profiles"
  | "profilePictures"
  | "settings"
  | "voiceNotes"
  | "downloads"
  | "search"
  | "outbox"
  | "notifications"
  | "discover"
  | "publicFeed"
  | "games"
  | "uncachedContent"
  | "accountChanges"
  | "verification";

export type FeatureAvailability = {
  /** The feature can be used right now, from local state if necessary. */
  available: boolean;
  /** True when the honest answer is "this needs the internet". */
  requiresConnection: boolean;
  /** Context-specific copy for the connection-required surface. */
  message: string | null;
};

/** Features served entirely from the local database when offline. */
export const LOCAL_FEATURES: ReadonlySet<FeatureKey> = new Set<FeatureKey>([
  "startup",
  "inbox",
  "chat",
  "chatHistory",
  "profiles",
  "profilePictures",
  "settings",
  "voiceNotes",
  "downloads",
  "search",
  "outbox",
  "notifications",
]);

/** Features that are meaningless without live server data. */
export const CONNECTION_REQUIRED_FEATURES: ReadonlySet<FeatureKey> = new Set<FeatureKey>([
  "discover",
  "publicFeed",
  "games",
  "uncachedContent",
  "accountChanges",
  "verification",
]);

const OFFLINE_MESSAGES: Partial<Record<FeatureKey, string>> = {
  discover: "Connect to the internet to explore Discover.",
  publicFeed: "Connect to the internet to load the public feed.",
  games: "Connect to the internet to play Whisper Games.",
  uncachedContent: "This hasn't been downloaded yet. Connect to the internet to load it.",
  accountChanges: "Connect to the internet to save this change to your account.",
  verification: "Connect to the internet to verify your account.",
};

const FEATURE_TITLES: Partial<Record<FeatureKey, string>> = {
  discover: "Discover needs a connection",
  publicFeed: "Public feed needs a connection",
  games: "Games need a connection",
  uncachedContent: "Not downloaded yet",
  accountChanges: "Connection required",
  verification: "Connection required",
};

export function featureTitle(feature: FeatureKey): string {
  return FEATURE_TITLES[feature] ?? "Connection required";
}

export function featureAvailability(
  feature: FeatureKey,
  state: ConnectivityState
): FeatureAvailability {
  const offline = state === "offline";
  if (!offline) return { available: true, requiresConnection: false, message: null };
  if (LOCAL_FEATURES.has(feature))
    return { available: true, requiresConnection: false, message: null };
  return {
    available: false,
    requiresConnection: true,
    message: OFFLINE_MESSAGES[feature] ?? "Connect to the internet to load this content.",
  };
}

export function isFeatureAvailable(feature: FeatureKey, state: ConnectivityState): boolean {
  return featureAvailability(feature, state).available;
}

/**
 * The finer-grained transport picture behind the coarse state, kept separate
 * so "Wi-Fi associated but no internet" and "internet up, backend down" are
 * distinguishable from a dead radio — and from an expired session, which is
 * an auth verdict (`lib/session.tsx`), never a connectivity state.
 */
export type ConnectivityDetail = {
  transport: "offline" | "connected" | "unknown";
  internet: "online" | "offline" | "unknown";
  backend: "reachable" | "unreachable" | "unknown";
};

export type ConnectivityDetailInput = {
  state: ConnectivityState;
  nativeConnected: boolean | null;
  nativeValidated: boolean | null;
  backendReachable: boolean | null;
};

export function deriveConnectivityDetail(input: ConnectivityDetailInput): ConnectivityDetail {
  const { state, nativeConnected, nativeValidated, backendReachable } = input;
  const transport: ConnectivityDetail["transport"] =
    nativeConnected === true
      ? "connected"
      : nativeConnected === false || state === "offline"
        ? "offline"
        : "unknown";
  const internet: ConnectivityDetail["internet"] =
    nativeValidated === true || backendReachable === true
      ? "online"
      : nativeConnected === false || state === "offline"
        ? "offline"
        : "unknown";
  const backend: ConnectivityDetail["backend"] =
    backendReachable === true ? "reachable" : backendReachable === false ? "unreachable" : "unknown";
  return { transport, internet, backend };
}
