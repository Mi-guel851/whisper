/**
 * The small pieces of feed state more than one surface needs.
 *
 * Kept out of the components themselves because the type is the contract
 * between a card, its screen and the API call that fills it — and a type that
 * lives inside one component is a type the other two have to guess at.
 *
 * This mirrors `whisper-native/lib/feedState.ts` exactly: the same optimistic
 * arithmetic on both clients, so a vote made on the web and a vote made in the
 * app move the bars by the same step before the server answers.
 */

/**
 * Slides a like count in the direction the viewer just changed it, before the
 * server agrees — and reconciles silently when it does.
 *
 * The optimistic number is what makes a like feel instant on a slow connection.
 * It is also the reason the server's count has to win on refresh: a like that
 * was refused must not leave a permanently inflated number on screen.
 */
export function optimisticLike(
  count: number | null | undefined,
  liked: boolean | null | undefined
): { count: number; liked: boolean } {
  const current = Number(count) || 0;
  const wasLiked = Boolean(liked);
  return {
    liked: !wasLiked,
    count: Math.max(0, current + (wasLiked ? -1 : 1)),
  };
}

/**
 * The same thing for a poll, where one option's vote is the viewer's only one.
 *
 * The viewer's own step is knowable locally with certainty — the previously
 * chosen option loses one, the new one gains one — so the bars move on the tap
 * rather than after the round trip. The RPC's authoritative tallies still land
 * with the response and replace this estimate; if the write is refused the
 * caller restores the exact counts it captured before the tap.
 */
export function optimisticVote(
  counts: number[] | null | undefined,
  previous: number | null | undefined,
  next: number
): number[] {
  const copy = [...(counts ?? [])];
  while (copy.length < next + 1) copy.push(0);

  if (typeof previous === "number" && previous >= 0 && previous < copy.length) {
    copy[previous] = Math.max(0, (Number(copy[previous]) || 0) - 1);
  }
  copy[next] = (Number(copy[next]) || 0) + 1;
  return copy;
}
