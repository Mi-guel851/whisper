/** Navigation is owned by the app, never by model-generated URLs. */
export const AI_DESTINATIONS = {
  coins: { label: "Open Wallet", web: "/coins", native: "/coins" },
  support: { label: "Contact Support", web: "/contact-support", native: "/contact-support" },
  help: { label: "Help Center", web: "/help-center", native: "/help-center" },
  appearance: { label: "Open Appearance", web: "/appearance", native: "/appearance" },
  settings: { label: "Open Settings", web: "/settings", native: "/settings" },
  friends: { label: "Find Friends", web: "/friends", native: "/friends" },
  profile: { label: "Open Profile", web: "/profile", native: "/(tabs)/profile" },
  feed: { label: "Open Public Feed", web: "/public-feed", native: "/public-feed" },
} as const;
export type AiDestination = keyof typeof AI_DESTINATIONS;
export type AiAction = { destination: AiDestination };
export type AiSource = { postId: string; excerpt: string };
export type AiPostContext = AiSource;
export const isPostId = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

export function readAiExtras(body: { actions?: unknown; sources?: unknown }) {
  const actions: AiAction[] = [];
  const sources: AiSource[] = [];
  if (Array.isArray(body.actions)) for (const item of body.actions.slice(0, 3)) {
    if (item && typeof item.destination === "string" && Object.prototype.hasOwnProperty.call(AI_DESTINATIONS, item.destination)
      && !actions.some(action => action.destination === item.destination)) actions.push({ destination: item.destination });
  }
  if (Array.isArray(body.sources)) for (const item of body.sources.slice(0, 6)) {
    if (item && isPostId(item.postId) && typeof item.excerpt === "string") sources.push({ postId: item.postId, excerpt: item.excerpt.slice(0, 180) });
  }
  return { actions, sources };
}

/** Session-only event bus. No storage, network requests or post data on scroll. */
const listeners = new Set<(post: AiPostContext) => void>();
export function openAiForPost(postId: string, excerpt: string) {
  if (!isPostId(postId)) return;
  for (const listener of listeners) listener({ postId, excerpt: excerpt.slice(0, 180) });
}
export function subscribeAiPost(listener: (post: AiPostContext) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function helpActions(question: string): AiAction[] {
  const destinations: AiDestination[] = [];
  if (/\b(coins?|wallet|transfer|payment|paystack|balance|buy|purchase|receipt)\b/i.test(question)) destinations.push("coins");
  if (/\b(support|contact|failed|charged|refund|payment|problem|bug)\b/i.test(question)) destinations.push("support");
  if (/\b(theme|appearance|dark|light)\b/i.test(question)) destinations.push("appearance");
  if (/\b(settings?|notification|privacy)\b/i.test(question)) destinations.push("settings");
  if (/\b(friends?|requests?)\b/i.test(question)) destinations.push("friends");
  if (/\b(profile|avatar|username|bio)\b/i.test(question)) destinations.push("profile");
  if (!destinations.length && /\b(help|how.*whisper)\b/i.test(question)) destinations.push("help");
  return destinations.slice(0, 3).map(destination => ({ destination }));
}
