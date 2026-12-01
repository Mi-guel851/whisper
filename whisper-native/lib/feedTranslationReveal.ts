/**
 * "Translate" from the post menu, delivered to the post's own translation row.
 *
 * The overflow menu and the inline "Translate post" control must run the same
 * authenticated request through the same cache — the menu once called a public
 * translation service with the post text and an English-only target, which both
 * leaked the text to a third party and refused every ASCII-language post
 * ("This whisper is already in English"). The menu therefore does not translate
 * anything itself: it asks the mounted row to do it, exactly as the web feed
 * does with its `translateNonce`.
 */
type Listener = () => void;
const listeners = new Map<string, Set<Listener>>();

export function requestFeedTranslation(postId: string) {
  for (const listener of listeners.get(postId) ?? []) listener();
}

export function subscribeFeedTranslation(postId: string, listener: Listener): () => void {
  const set = listeners.get(postId) ?? new Set<Listener>();
  set.add(listener);
  listeners.set(postId, set);
  return () => {
    set.delete(listener);
    if (set.size === 0 && listeners.get(postId) === set) listeners.delete(postId);
  };
}
