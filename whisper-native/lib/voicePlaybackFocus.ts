/** Keep voice playback exclusive without retaining a native player per row. */
let current: (() => void) | null = null;
export function takeVoicePlayback(stop: () => void) {
  const previous = current;
  current = stop;
  if (previous && previous !== stop) previous();
}
export function releaseVoicePlayback(stop: () => void) {
  if (current === stop) current = null;
}

// Scope lifetime follows one conversation. Recycling a played row, or showing
// its action-menu clone, must not turn its old claimed URL into another play.
const autoPlayed = new WeakMap<object, Set<string>>();
export function consumeVoiceAutoplay(scope: object, uri: string) {
  let played = autoPlayed.get(scope);
  if (!played) { played = new Set(); autoPlayed.set(scope, played); }
  if (played.has(uri)) return false;
  played.add(uri);
  return true;
}

let callAudioActive = false;
export function isVoicePlaybackCallActive() { return callAudioActive; }
export function setVoicePlaybackCallActive(active: boolean) {
  callAudioActive = active;
  if (active) { const stop = current; current = null; stop?.(); }
}
