/** One playback lease covers loading, seeking and playing, across all chats. */
let current: (() => void) | null = null;
let revision = 0;
export function takeVoicePlayback(stop: () => void): number {
  const ticket = ++revision;
  const previous = current;
  current = stop;
  if (previous && previous !== stop) previous();
  return ticket;
}
export function ownsVoicePlayback(stop: () => void, ticket: number): boolean {
  return !callAudioActive && current === stop && revision === ticket;
}
export function releaseVoicePlayback(stop: () => void) {
  if (current === stop) { current = null; revision++; }
}

// Scope lifetime follows one conversation. Recycling a played row, or showing
// its action-menu clone, must not turn its old claimed URL into another play.
const autoPlayed = new WeakMap<object, Set<string>>();
const claims = new Map<string, number>();
/** Reserve intent before the network claim, not after its bytes arrive. */
export function beginVoiceClaim(): number {
  if (callAudioActive) return -1;
  const ticket = ++revision;
  const stop = current; current = null; stop?.();
  return ticket;
}
export function rememberVoiceClaim(uri: string, ticket: number): void {
  claims.delete(uri); claims.set(uri, ticket);
  while (claims.size > 128) claims.delete(claims.keys().next().value!);
}
export function consumeVoiceAutoplay(scope: object, uri: string) {
  let played = autoPlayed.get(scope);
  if (!played) { played = new Set(); autoPlayed.set(scope, played); }
  if (played.has(uri)) return false;
  played.add(uri);
  const ticket = claims.get(uri); claims.delete(uri);
  return ticket !== undefined && ticket === revision && !callAudioActive;
}

let callAudioActive = false;
export function isVoicePlaybackCallActive() { return callAudioActive; }
export function setVoicePlaybackCallActive(active: boolean) {
  callAudioActive = active;
  if (active) { revision++; const stop = current; current = null; stop?.(); }
}
