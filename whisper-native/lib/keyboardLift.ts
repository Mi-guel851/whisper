/**
 * Fields tell the page they were focused so a keyboard lift can remeasure
 * without each screen owning its own listener. Password fields call this too —
 * it only moves the page, it does not reveal what was typed.
 */
const listeners = new Set<() => void>();

export function emitInputFocus() {
  listeners.forEach((listener) => listener());
}

export function subscribeInputFocus(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Modal sheets sit in their own window. While one is up, the root lift stays put. */
let modalOwners = 0;

export function claimKeyboardLift() {
  modalOwners += 1;
  return () => {
    modalOwners = Math.max(0, modalOwners - 1);
  };
}

export function keyboardLiftClaimed() {
  return modalOwners > 0;
}
