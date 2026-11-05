type Listener = () => void;
const listeners = new Set<Listener>();
let termsOpen = false;
let introPending = false;
let announcementOpen = false;

export function isTermsPromptOpen(): boolean {
  return termsOpen;
}

export function isIntroPromptPending(): boolean {
  return introPending;
}

export function setTermsPromptOpen(open: boolean): void {
  termsOpen = open;
  for (const listener of [...listeners]) listener();
}

/** The social dialog owns the first-run intro beat; announcements wait behind it. */
export function setIntroPromptPending(pending: boolean): void {
  introPending = pending;
  for (const listener of [...listeners]) listener();
}

export function subscribePromptState(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}


/** Optional membership reminders yield to the existing announcement dialog. */
export function isAnnouncementPromptOpen(): boolean { return announcementOpen; }
export function setAnnouncementPromptOpen(open: boolean): void {
  if (announcementOpen === open) return;
  announcementOpen = open;
  for (const listener of [...listeners]) listener();
}
