import { getLocalValue, setLocalValue } from "./localFirst/database";
import type { VerifiedBadgeRecord } from "./verification";
const KEY = "verified-badges:v1";
export async function loadVerifiedSnapshot(owner: string): Promise<Map<string, VerifiedBadgeRecord>> {
 const rows = await getLocalValue<unknown>(owner, KEY, []);
 const records = new Map<string, VerifiedBadgeRecord>();
 if (!Array.isArray(rows)) return records;
 for (const row of rows.slice(-4096)) {
  if (Array.isArray(row) && typeof row[0] === "string" && (row[1]?.type === "blue" || row[1]?.type === "white" || row[1]?.type === "official") && Date.parse(row[1]?.expiresAt) > Date.now()) records.set(row[0], row[1]);
 }
 return records;
}
export function saveVerifiedSnapshot(owner: string, records: ReadonlyMap<string, VerifiedBadgeRecord>) {
 return setLocalValue(owner, KEY, [...records].filter(([, r]) => Date.parse(r.expiresAt) > Date.now()).slice(-4096));
}
