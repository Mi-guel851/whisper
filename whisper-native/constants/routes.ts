// Expo Router paths that exist in this app. Keep aliases mapped to the actual
// filesystem routes; do not navigate to the web-only paths used in old mocks.
export const ROUTES = {
  HOME: '/(tabs)/feed',
  DISCOVER: '/(tabs)/discover',
  INBOX: '/(tabs)/dms',
  WHISPERS: '/(tabs)/notifications',
  PROFILE: '/(tabs)/profile',
  COINS: '/coins',
  /** The full ledger — `app/coin-history.tsx`. */
  COIN_HISTORY: '/coin-history',
  CHAT: '/conversation',
  FRIENDS: '/friends',
  /** Saved posts — `app/saved.tsx`, the drawer's canonical saved route. */
  SAVED: '/saved',
  /** Creator announcements — `app/creator.tsx` (entitlement-gated). */
  CREATOR: '/creator',
  /** The games hub — `app/games.tsx`. */
  GAMES: '/games',
  /** The unified Coins + Membership screen — the home's upgrade card. */
  PREMIUM: '/coins',
  SETTINGS: '/settings',
  CHANGE_PASSWORD: '/change-password',
  APPEARANCE: '/appearance',
  NOTIFICATION_SOUNDS: '/notification-sounds',
  FEED_SEARCH: '/feed-search',
  ANALYTICS: '/analytics',
  VERIFICATION: '/verification',
  PRIVACY: '/privacy',
  NOTIFICATIONS_SETTINGS: '/settings',
  FEEDBACK: '/feedback',
  SUPPORT: '/contact-support',
  GUIDELINES: '/community-guidelines',
  PRIVACY_POLICY: '/privacy',
  TOS: '/terms',
  COIN_STORE: '/coins',
  EDIT_PROFILE: '/profile',
  POST_DETAIL: '/whisper-detail',
  /**
   * One topic's page — `app/topic/[topic].tsx`. The dynamic segment must be in
   * the pathname: the bare prefix alone names no file, so a push of it lands on
   * the not-found screen even with a `topic` param beside it.
   */
  TOPIC: '/topic/[topic]',
  USER_PROFILE: '/u',
  PUBLIC_FEED: '/public-feed',
  SIGNUP: '/(auth)/signup',
  LOGIN: '/(auth)/login',
  ONBOARDING: '/(auth)/onboarding',
} as const;

export type AppRoute = typeof ROUTES[keyof typeof ROUTES];

/** Reject an unregistered static destination instead of pushing an arbitrary URL. */
export function isAppRoute(target: string): target is AppRoute {
  return (Object.values(ROUTES) as readonly string[]).includes(target);
}

