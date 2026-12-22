"use client";
// Start blocked until TermsGate resolves the restored login's durable marker.
let termsOpen = true;
const listeners = new Set<() => void>();
export function isTermsPromptOpen() { return termsOpen; }
export function setTermsPromptOpen(value: boolean) {
  if (termsOpen === value) return;
  termsOpen = value;
  for (const listener of listeners) listener();
}
export function subscribePromptState(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

let followOpen = false;
export function setFollowPromptOpen(value: boolean) {
  if (followOpen === value) return;
  followOpen = value;
  for (const listener of listeners) listener();
}
export function isBlockingIntroOpen() { return termsOpen || followOpen; }
