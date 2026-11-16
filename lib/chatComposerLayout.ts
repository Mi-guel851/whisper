/** Native CSS sizing where supported; one coalesced fallback measure otherwise.
 * Scroll only when composer height changes, never for an ordinary keystroke. */
export function attachComposerLayout(field: HTMLTextAreaElement | null, onHeightChanged: () => void) {
  if (!field) return () => {};
  let frame = 0, disposed = false, lastHeight = -1;
  const oldHeight = field.style.height, oldSizing = field.style.getPropertyValue('field-sizing');
  const nativeSizing = typeof CSS !== 'undefined' && CSS.supports('field-sizing', 'content');
  const notify = (height: number) => {
    if (height === lastHeight || disposed) return;
    const initial = lastHeight < 0; lastHeight = height;
    if (!initial) onHeightChanged();
  };
  const measure = () => {
    frame = 0;
    if (disposed || !field.isConnected) return;
    if (!nativeSizing) {
      field.style.height = 'auto';
      field.style.height = `${Math.min(field.scrollHeight, 160)}px`;
    }
    notify(field.getBoundingClientRect().height);
  };
  const schedule = () => { if (!frame) frame = requestAnimationFrame(measure); };
  if (nativeSizing) field.style.setProperty('field-sizing', 'content');
  else field.addEventListener('input', schedule, { passive: true });
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(entries => {
    // ResizeObserver runs only when geometry changes, not on every character.
    schedule();
  });
  observer?.observe(field);
  window.addEventListener('resize', schedule, { passive: true });
  measure();
  return () => {
    disposed = true; if (frame) cancelAnimationFrame(frame);
    observer?.disconnect(); field.removeEventListener('input', schedule); window.removeEventListener('resize', schedule);
    field.style.height = oldHeight;
    if (oldSizing) field.style.setProperty('field-sizing',oldSizing); else field.style.removeProperty('field-sizing');
  };
}
