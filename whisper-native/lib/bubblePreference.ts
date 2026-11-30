import AsyncStorage from "@react-native-async-storage/async-storage";
import { kvGet, kvSet } from "./storage";
import { isBubbleStyleKey, type BubbleStyleKey } from "./bubbleStyleCore";

const key = (owner: string) => `whisper:bubble-choice:v2:${owner}`;
type Choice = { style: BubbleStyleKey; at: number };
const memory = new Map<string, Choice>();
const listeners = new Map<string, Set<() => void>>();
const revisions = new Map<string, number>();
const writes = new Map<string, Promise<void>>();
export const bubblePreferenceRevision = (owner: string) => revisions.get(owner) ?? 0;
function choice(raw: string | null): Choice | null {
  if (isBubbleStyleKey(raw)) return { style: raw, at: 0 };
  try { const value = JSON.parse(raw ?? "null"); return isBubbleStyleKey(value?.style) && Number.isFinite(value.at) ? value : null; }
  catch { return null; }
}
function legacyStyle(raw: string | null): BubbleStyleKey | null {
  try { const value = JSON.parse(raw ?? "null"); return value?.v === 2 && isBubbleStyleKey(value.data) ? value.data : null; }
  catch { return null; }
}
function canonical(owner: string): Choice | null {
  if (memory.has(owner)) return memory.get(owner)!;
  try { return choice(kvGet(key(owner))); } catch { return null; }
}
export function readBubblePreferenceSync(owner: string | null): BubbleStyleKey | null {
  if (!owner) return null;
  const saved = canonical(owner); if (saved) return saved.style;
  try { return legacyStyle(kvGet(`whisper-cache:bubble-style:${owner}`)); } catch { return null; }
}
export function subscribeBubblePreference(owner: string | null, listener: () => void): () => void {
  if (!owner) return () => {};
  const set = listeners.get(owner) ?? new Set<() => void>();
  listeners.set(owner, set); set.add(listener);
  return () => { set.delete(listener); if (!set.size) listeners.delete(owner); };
}
function publish(owner: string, value: Choice) {
  const previous = readBubblePreferenceSync(owner);
  memory.delete(owner); memory.set(owner, value);
  for (const id of memory.keys()) {
    if (memory.size <= 32) break;
    if (id !== owner && !listeners.has(id) && !writes.has(id)) { memory.delete(id); revisions.delete(id); }
  }
  try { kvSet(key(owner), JSON.stringify(value)); } catch { /* Memory still preserves the confirmed choice. */ }
  if (previous !== value.style) for (const listener of listeners.get(owner) ?? []) listener();
}
function persist(owner: string, value: Choice): Promise<void> {
  const next = (writes.get(owner) ?? Promise.resolve()).catch(() => {}).then(() => AsyncStorage.setItem(key(owner), JSON.stringify(value)));
  writes.set(owner, next);
  void next.finally(() => { if (writes.get(owner) === next) writes.delete(owner); }).catch(() => {});
  return next;
}
/** A missing durable value is unknown; hydration never counts as a new user choice. */
export async function hydrateBubblePreference(owner: string): Promise<BubbleStyleKey | null> {
  const version = bubblePreferenceRevision(owner);
  try {
    const stored = choice(await AsyncStorage.getItem(key(owner)));
    if (bubblePreferenceRevision(owner) !== version) return readBubblePreferenceSync(owner);
    const cached = canonical(owner);
    const selected = cached && (!stored || cached.at > stored.at) ? cached : stored;
    if (selected) { publish(owner, selected); if (!stored || selected.at > stored.at) await persist(owner, selected); return selected.style; }
    const legacy = readBubblePreferenceSync(owner) ?? legacyStyle(await AsyncStorage.getItem(`whisper-cache:bubble-style:${owner}`));
    if (bubblePreferenceRevision(owner) !== version) return readBubblePreferenceSync(owner);
    if (legacy) { const migrated = { style: legacy, at: 0 }; publish(owner, migrated); await persist(owner, migrated); return legacy; }
  } catch {}
  return readBubblePreferenceSync(owner);
}
/** A server-confirmed selection or a choice covered by a saved account grant. */
export function saveBubblePreference(owner: string, style: BubbleStyleKey): Promise<void> {
  if (!owner || !isBubbleStyleKey(style)) return Promise.resolve();
  revisions.set(owner, bubblePreferenceRevision(owner) + 1);
  const value = { style, at: Math.max(Date.now(), (canonical(owner)?.at ?? 0) + 1) };
  publish(owner, value);
  return persist(owner, value);
}
