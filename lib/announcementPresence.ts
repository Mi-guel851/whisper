"use client";

/** Lets optional reminders yield to the existing announcement queue without
 * creating a second announcement subscription or changing its dismissal state. */
let present = false;
const listeners = new Set<() => void>();
export function setAnnouncementPresent(value: boolean) {
  if (present === value) return;
  present = value;
  for (const listener of listeners) listener();
}
export function isAnnouncementPresent() { return present; }
export function subscribeAnnouncementPresence(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
