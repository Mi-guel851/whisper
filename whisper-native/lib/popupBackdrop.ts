/** One backdrop lease per visible dialog, one native blur for the app. */
const leases = new Set<object>();
const listeners = new Set<() => void>();
export const hasPopupBackdrop = () => leases.size > 0;
export function subscribePopupBackdrop(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function retainPopupBackdrop() {
  const token = {};
  const wasOpen = hasPopupBackdrop();
  leases.add(token);
  if (!wasOpen) for (const listener of listeners) listener();
  return () => {
    if (!leases.delete(token)) return;
    if (!hasPopupBackdrop()) for (const listener of listeners) listener();
  };
}

/** Avoid the old Android RenderScript path on devices without RenderEffect. */
export function supportsPopupBlur(os: string, version: string | number) {
  return os === "ios" || (os === "android" && Number(version) >= 31);
}
