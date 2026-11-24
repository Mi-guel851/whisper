"use client";
import { createContext, useContext, useState, type ReactNode } from "react";
import { SPRING_VARIANTS, MOTION_DISTANCE } from "@/lib/springs";
import { useSafeReducedMotion } from "@/lib/useSafeReducedMotion";
type Plan = { play: boolean; index: number };
type Scope = { plan: (id: string, ids?: string[]) => Plan };
function createScope(): Scope {
 let first: string[] | null = null;
 const played = new Set<string>();
 return { plan(id, ids) {
  if (!first && ids?.length) first = ids.slice(0, 8);
  const index = first?.indexOf(id) ?? -1;
  const play = index >= 0 && !played.has(id);
  played.add(id); return { play, index };
 } };
}
const Context = createContext<Scope | null>(null);
export function FeedEntranceScope({ children }: { children: ReactNode }) {
 const [scope] = useState(createScope);
 return <Context.Provider value={scope}>{children}</Context.Provider>;
}
export function useFirstFeedEntrance(id: string, firstIds?: string[]) {
 const scope = useContext(Context), reduced = useSafeReducedMotion();
 const [plan] = useState(() => scope?.plan(id, firstIds) ?? { play: false, index: -1 });
 return { initial: plan.play ? reduced ? { opacity: .01 } : { opacity: .01, y: MOTION_DISTANCE.rise } : false as const,
  animate: { opacity: 1, y: 0 }, transition: { ...SPRING_VARIANTS.gentle, delay: plan.play && !reduced ? plan.index * MOTION_DISTANCE.stagger : 0 } };
}
