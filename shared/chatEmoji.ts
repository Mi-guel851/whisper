// Canonical keyboard emoji sequences: flags, keycaps, modifiers, ZWJ families
// and subdivision flags count as one. Text, captions and text-presentation
// selectors never acquire the emoji-only treatment.
const fallbackBase = "[\\u{1F000}-\\u{1F3FA}\\u{1F400}-\\u{1FAFF}\\u2600-\\u27BF\\u2300-\\u23FF]";
let pictograph = fallbackBase;
let modifierBase = fallbackBase;
try {
  new RegExp("\\p{Extended_Pictographic}", "u");
  new RegExp("\\p{Emoji_Modifier_Base}", "u");
  pictograph = "\\p{Extended_Pictographic}";
  modifierBase = "\\p{Emoji_Modifier_Base}";
} catch { /* Older JS engines keep the bounded fallback. */ }
const unit = `(?:${modifierBase}\\uFE0F?[\\u{1F3FB}-\\u{1F3FF}]|${pictograph}\\uFE0F?)`;
const sequence = new RegExp(`(?:\\u{1F3F4}[\\u{E0061}-\\u{E007A}]{2,8}\\u{E007F}|[\\u{1F1E6}-\\u{1F1FF}]{2}|[0-9#*]\\uFE0F?\\u20E3|${unit}(?:\\u200D${unit})*)`, "gu");
export function chatEmojiCount(value: string | null | undefined): number {
  if (!value || value.length > 256) return 0;
  const compact = value.replace(/\s/g, "");
  const matches = compact.match(sequence);
  return matches && matches.join("") === compact && matches.length <= 3 ? matches.length : 0;
}
export function messageEmojiCount(message: { content?: string | null; is_view_once?: boolean | null; image_path?: string | null; image_viewed_at?: string | null; audio_path?: string | null; audio_viewed_at?: string | null; media_url?: string | null; media_kind?: string | null }): number {
  if (message.is_view_once || message.image_path || message.image_viewed_at || message.audio_path || message.audio_viewed_at || message.media_url || message.media_kind) return 0;
  return chatEmojiCount(message.content);
}
/** No queue: excess animations remain static. Work is finite and IDs are bounded. */
export function createEmojiMotionBudget(maxActive = 3, cooldownMs = 12000, historyLimit = 512) {
  const history = new Map<string, number>(); let active = 0;
  return (key: string, now = Date.now()): (() => void) | null => {
    if (active >= maxActive || now - (history.get(key) ?? -Infinity) < cooldownMs) return null;
    history.delete(key); history.set(key, now);
    while (history.size > historyLimit) history.delete(history.keys().next().value!);
    active++; let released = false;
    return () => { if (!released) { released = true; active--; } };
  };
}
export function createMessageVisibility() {
  let visible = new Set<string>(); const listeners = new Map<string, Set<() => void>>();
  return {
    has: (id: string) => visible.has(id),
    subscribe(id: string, listener: () => void) {
      const group = listeners.get(id) ?? new Set(); group.add(listener); listeners.set(id, group);
      return () => { group.delete(listener); if (!group.size) listeners.delete(id); };
    },
    update(ids: Iterable<string>) {
      const next = new Set(ids), changed = new Set([...visible, ...next]);
      const previous = visible; visible = next;
      for (const id of changed) if (previous.has(id) !== next.has(id)) for (const listener of listeners.get(id) ?? []) listener();
    },
  };
}

export function chatEmojiSequences(value: string | null | undefined): string[] {
  return chatEmojiCount(value) ? value!.replace(/\s/g, "").match(sequence)! : [];
}
