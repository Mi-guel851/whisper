"use client";
import { useCallback, useSyncExternalStore } from "react";
const EMPTY: string[] = [];
const cache = new Map<string, { raw: string; values: string[] }>();
const listeners = new Set<() => void>();
const volatile = new Set<string>();
function trimCache() { while (cache.size > 8) { const key = cache.keys().next().value!; cache.delete(key); volatile.delete(key); } }
const keyFor = (owner: string) => `whisper:web-search-recent:v1:${owner || "guest"}`;
function read(owner: string) {
 if (typeof localStorage === "undefined") return EMPTY;
 const key = keyFor(owner);
 if (volatile.has(key)) return cache.get(key)?.values ?? EMPTY;
 try {
  const raw = localStorage.getItem(key) ?? "[]", previous = cache.get(key);
  if (previous?.raw === raw) return previous.values;
  const parsed: unknown = JSON.parse(raw);
  const values = Array.isArray(parsed) ? [...new Set(parsed.filter((v): v is string => typeof v === "string" && v.length > 0 && v.length <= 250))].slice(0, 8) : EMPTY;
  cache.set(key, { raw, values });
  trimCache();
  return values;
 } catch { return cache.get(key)?.values ?? EMPTY; }
}
function notify() { for (const fn of listeners) fn(); }
function subscribe(fn: () => void) {
 if (!listeners.size && typeof window !== "undefined") window.addEventListener("storage", notify);
 listeners.add(fn);
 return () => { listeners.delete(fn); if (!listeners.size && typeof window !== "undefined") window.removeEventListener("storage", notify); };
}
export function saveSearchRecents(owner: string, values: string[]) {
 const clean = [...new Set(values.filter(v => v.length > 0 && v.length <= 250))].slice(0, 8);
 const raw = JSON.stringify(clean), key = keyFor(owner);
 try { localStorage.setItem(key, raw); volatile.delete(key); } catch { volatile.add(key); }
 cache.set(key, { raw, values: clean }); trimCache(); notify();
}
export function rememberSearch(owner: string, query: string) {
 const value = query.trim().slice(0, 250);
 if (value) saveSearchRecents(owner, [value, ...read(owner).filter(v => v !== value)]);
}
export function useSearchRecents(owner: string) {
 return useSyncExternalStore(subscribe, useCallback(() => read(owner), [owner]), () => EMPTY);
}
