import { kvGet, kvGetAsync, kvSetAsync } from "./storage";
import { isBubbleStyleKey, type BubbleStyleKey } from "./bubbleStyleCore";
export type BubbleGrant = { current: BubbleStyleKey | null; owned: Set<BubbleStyleKey>; included: boolean; expiresAt: string | null };
const key = (owner: string) => `bubble-grant:v1:${owner}`;
export const pendingStyleKey = (owner: string) => `bubble-pending:v1:${owner}`;
function parse(raw: string | null): BubbleGrant | null {
 try {
  const value = JSON.parse(raw ?? "null");
  if (!value || !Array.isArray(value.styles) || !Number.isFinite(value.at)) return null;
  const expired = value.included === true && (!value.expiresAt || !(Date.parse(value.expiresAt) > Date.now()));
  const owned = new Set<BubbleStyleKey>(["aurora"]);
  if (!expired) for (const style of value.styles) if (isBubbleStyleKey(style)) owned.add(style);
  // A missing plan expiry cannot establish indefinite access to new styles.
  if (value.included === true && !value.expiresAt && isBubbleStyleKey(value.current)) owned.add(value.current);
  return { current: isBubbleStyleKey(value.current) && owned.has(value.current) ? value.current : "aurora", owned,
   included: !expired && value.included === true, expiresAt: typeof value.expiresAt === "string" ? value.expiresAt : null };
 } catch { return null; }
}
export function peekBubbleGrant(owner: string): BubbleGrant | null { return parse(kvGet(key(owner))); }
export async function readBubbleGrant(owner: string): Promise<BubbleGrant | null> { return parse(await kvGetAsync(key(owner))); }
export async function saveBubbleGrant(owner: string, grant: BubbleGrant) {
 await kvSetAsync(key(owner), JSON.stringify({ current: grant.current, styles: [...grant.owned], included: grant.included, expiresAt: grant.expiresAt, at: Date.now() }));
}
export async function pendingBubbleStyle(owner: string): Promise<BubbleStyleKey | null> {
 try { const value = JSON.parse(await kvGetAsync(pendingStyleKey(owner)) ?? "null"); return isBubbleStyleKey(value?.style) ? value.style : null; } catch { return null; }
}
const pendingWrites = new Map<string, Promise<unknown>>();
function serialize<T>(owner: string, task: () => Promise<T>): Promise<T> {
 const next = (pendingWrites.get(owner) ?? Promise.resolve()).catch(() => {}).then(task);
 pendingWrites.set(owner, next);
 void next.finally(() => { if (pendingWrites.get(owner) === next) pendingWrites.delete(owner); }).catch(() => {});
 return next;
}
export function queuePendingBubbleStyle(owner: string, style: BubbleStyleKey) {
 return serialize(owner, () => kvSetAsync(pendingStyleKey(owner), JSON.stringify({ style })));
}
export function clearPendingBubbleStyle(owner: string, expected: BubbleStyleKey) {
 return serialize(owner, async () => {
  if (await pendingBubbleStyle(owner) !== expected) return false;
  await kvSetAsync(pendingStyleKey(owner), "null"); return true;
 });
}
