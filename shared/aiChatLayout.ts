/** One keyboard-aware viewport, no minimum height that can exceed the window. */
export function aiChatViewport(height: number, safeTop: number, safeBottom: number, keyboardTop: number | null) {
  const top = Math.max(0, safeTop) + 12;
  const bottomEdge = keyboardTop !== null && Number.isFinite(keyboardTop) && keyboardTop > 0 ? Math.min(height, keyboardTop) : height - Math.max(0, safeBottom);
  const bottom = Math.max(12, height - bottomEdge + 12);
  return { paddingTop: top, paddingBottom: bottom, panelHeight: Math.max(0, Math.min(680, height - top - bottom)) };
}
