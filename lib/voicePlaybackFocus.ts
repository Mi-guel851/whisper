/** Reserve before async preparation: a late response must not steal playback. */
let revision = 0;
let owner: (() => void) | null = null;
export function takeVoicePlayback(stop: () => void): number {
  const previous = owner;
  owner = stop;
  const ticket = ++revision;
  if (previous && previous !== stop) previous();
  return ticket;
}
export function ownsVoicePlayback(stop: () => void, ticket: number): boolean {
  return owner === stop && revision === ticket;
}
export function releaseVoicePlayback(stop: () => void): void {
  if (owner === stop) { owner = null; revision++; }
}
