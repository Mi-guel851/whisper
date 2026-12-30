type ScreenCrashInput = {
  route?: string;
  error: unknown;
  componentStack?: string | null;
  appVersion?: string | null;
  platform?: string;
  osVersion?: string | number;
  /** Pre-sanitised breadcrumb labels (`stage:app`, `route:feed`, …). Re-checked
   *  against a strict pattern below; anything else is dropped, never copied. */
  breadcrumbs?: readonly string[];
};

const ERROR_NAMES = new Set(["Error", "TypeError", "RangeError", "ReferenceError", "SyntaxError", "URIError", "EvalError", "Invariant Violation"]);
const IDENTIFIER = "[A-Za-z_$][A-Za-z0-9_$]{0,63}";
// React display names and stack function names are not inherently trusted: a
// library can set them dynamically. Share only known structural names.
const SAFE_COMPONENTS = new Set([
  "ConversationScreen", "RouteErrorBoundary", "GlobalWhispersAiProvider", "GlobalWhispersAiScreen", "WhispersAi",
  "ComposerRow", "TranscriptRow", "MessageBubble", "BubbleBody", "FadingPhoto", "CallLogRow", "CallDetailRow",
  "UnreadDivider", "DayDivider", "TypingBubble", "LockedBanner", "DissolveRow", "EmojiPanelSheet", "MediaPicker",
  "EmojiPanel", "EmojiRow", "CategoryTab", "PhotoSendPreview", "DraggableOverlay",
  "View", "Text", "Image", "ImageBackground", "Pressable", "ScrollView", "FlatList", "VirtualizedList",
  "FlashList", "Modal", "KeyboardAvoidingView", "Suspense", "Screen", "ScreenStack", "SceneView", "Freeze",
]);
const SAFE_ROUTES = [
  "conversation", "inbox", "feed", "discover", "dms", "notifications", "profile", "chat", "call", "u", "topic",
  "settings", "appearance", "banned", "analytics", "active", "activity", "app", "blocklist", "blocked", "choose",
  "coin", "coins", "community", "complete", "contact", "create", "creator", "dashboard", "favorites", "feedback",
  "forgot", "friends", "games", "help", "index", "legal", "notification", "official", "picker", "pinned", "premium",
  "privacy", "public", "saved", "setup", "support", "terms", "whisper", "login", "signup", "onboarding",
];

/** Only known structural runtime errors are included; never arbitrary error text. */
function errorSummary(message: unknown): string {
  if (typeof message !== "string") return "Details omitted for privacy";
  let match = message.match(new RegExp(`^Cannot read properties of (undefined|null) \\(reading ['\"](${IDENTIFIER})['\"]\\)`));
  if (match) return `Cannot read a property from ${match[1]}`;
  match = message.match(new RegExp(`^Cannot read property ['\"](${IDENTIFIER})['\"] of (undefined|null)`));
  if (match) return `Cannot read a property from ${match[2]}`;
  match = message.match(new RegExp(`^(${IDENTIFIER}(?:\\.${IDENTIFIER})*) is not a function(?:\\s|$|\\()`));
  if (match) return "A value is not a function";
  if (message.startsWith("Objects are not valid as a React child")) return "Invalid React child";
  if (message.startsWith("Element type is invalid")) return "Invalid React element type";
  if (message.startsWith("Rendered more hooks")) return "Rendered more hooks than before";
  if (message.startsWith("Rendered fewer hooks")) return "Rendered fewer hooks than before";
  if (message.startsWith("Invalid hook call")) return "Invalid hook call";
  if (message.startsWith("Too many re-renders")) return "Too many re-renders";
  if (message.startsWith("Maximum update depth exceeded")) return "Maximum update depth exceeded";
  if (message.startsWith("Text strings must be rendered within a <Text> component")) return "Text outside a Text component";
  return "Details omitted for privacy";
}

/**
 * The shareable report is deliberately lossy. Do not include raw exception
 * messages, props, URLs, paths, route keys/IDs, account data, or chat content.
 * User action is required to copy it; nothing is transmitted automatically.
 */
export function formatScreenCrashReport(input: ScreenCrashInput): string {
  const error = input.error && typeof input.error === "object" ? input.error as Record<string, unknown> : {};
  const name = typeof error.name === "string" && ERROR_NAMES.has(error.name) ? error.name : "Error";
  // Navigation keys append an instance ID and can contain route data. Only
  // copy a known screen family, not arbitrary identifiers in the key.
  const rawRoute = typeof input.route === "string" ? input.route : "";
  const tab = rawRoute.startsWith("tab:");
  const routeKey = tab ? rawRoute.slice(4) : rawRoute;
  const family = SAFE_ROUTES.find((value) => routeKey === value || routeKey.startsWith(`${value}-`));
  const route = family ? `${tab ? "tab:" : ""}${family}` : "unknown";
  const version = typeof input.appVersion === "string" && /^[A-Za-z0-9.]+$/.test(input.appVersion) ? input.appVersion : "unknown";
  const platform = input.platform === "ios" || input.platform === "android" || input.platform === "web" ? input.platform : "unknown";
  const os = String(input.osVersion ?? "");
  const osVersion = /^[0-9.]{1,20}$/.test(os) ? os : "unknown";
  const components = (input.componentStack ?? "").split("\n").flatMap((line) => {
    const match = line.match(/^\s*(?:at|in)\s+([A-Za-z_$][A-Za-z0-9_.$]{0,63})(?:\s|$|\()/);
    return match && SAFE_COMPONENTS.has(match[1]) ? [match[1]] : [];
  }).slice(0, 12);
  const frames = (typeof error.stack === "string" ? error.stack : "").split("\n").slice(1).flatMap((line) => {
    // Keep only a function identifier and bundle line/column, never its URL or path.
    const match = line.match(/^\s*at\s+([A-Za-z_$][A-Za-z0-9_.$]{0,63})\s+\(.*:(\d{1,9}):(\d{1,9})\)\s*$/);
    return match ? [`${SAFE_COMPONENTS.has(match[1]) ? `${match[1]} ` : ""}@ ${match[2]}:${match[3]}`] : [];
  }).slice(0, 8);
  const trail = (input.breadcrumbs ?? [])
    .filter((crumb) => /^(stage|route|app|action):[a-z][a-z0-9/-]{0,47}$/.test(crumb) || /^(stage|route|app|action):[a-z][a-z0-9/-]*\/:id$/.test(crumb))
    .slice(-8);
  return [
    "Whisper screen diagnostic (no message text)",
    `App: ${version}; ${platform} ${osVersion}`,
    `Screen: ${route}`,
    `Error: ${name}; ${errorSummary(error.message)}`,
    `Components: ${components.length ? components.join(" > ") : "unavailable"}`,
    `Frames: ${frames.length ? frames.join(", ") : "unavailable"}`,
    ...(trail.length ? [`Trail: ${trail.join(" > ")}`] : []),
  ].join("\n");
}
