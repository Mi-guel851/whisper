import { totalMemory } from "expo-device";
/** Resource budgets use reported physical RAM, never vendor/model names.
 * They bound retained metadata and offscreen views, not server pagination. */
export function feedBudget(memory: number | null | undefined) {
 const gib = typeof memory === "number" && Number.isFinite(memory) && memory > 0 ? memory / 1024 ** 3 : null;
 if (gib !== null && gib <= 3.5) return { rows: 600, drawDistance: 350, recyclePool: 8, prefetch: 4 } as const;
 if (gib === null || gib <= 4.5) return { rows: 800, drawDistance: 400, recyclePool: 10, prefetch: 6 } as const;
 return { rows: 1000, drawDistance: 500, recyclePool: 12, prefetch: 12 } as const;
}
export const FEED_BUDGET = feedBudget(totalMemory);
