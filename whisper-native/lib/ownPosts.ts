import type { FeedPost } from "./types";

type Listener = (post: FeedPost) => void;
const listeners = new Set<Listener>();

/**
 * Whispers the signed-in user has just published, for the feed to put at the
 * top of its timeline.
 *
 * On the web the composer is a sheet over the feed, and the post is on screen
 * — first in the timeline — the moment the sheet closes. Here the composer is
 * its own screen, so it announces the confirmed row on the way back and the
 * feed underneath takes it: the author lands on their post, as on the web,
 * and anything derived from the loaded posts (the drawer button's
 * answered-today dot) sees it too.
 */
export function subscribeOwnPosts(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function emitOwnPost(post: FeedPost): void {
  for (const listener of [...listeners]) listener(post);
}
