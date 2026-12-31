"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Clock3, Search, X } from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { peekSwr, writeSwr, swrFresh, swrKey } from "@/lib/swrCache";
import { authorProfileHref, FEED_TOPICS, type FeedSort } from "@/lib/feed";
import { parseSearchQuery } from "@/lib/feedSearchFilters";
import FeedAvatar from "./FeedAvatar";
import VerifiedBadge from "@/components/verification/VerifiedBadge";
import { useSearchRecents, saveSearchRecents, rememberSearch } from "@/lib/searchRecents";
import styles from "./FeedSearchExplore.module.css";

type Person = { id: string; name: string; friend?: boolean };
type PeopleState = { key: string; rows: Person[]; more: boolean; cursor: Record<string, unknown> | null; error: boolean; busy: boolean };
const emptyPeople = (key: string): PeopleState => ({ key, rows: [], more: false, cursor: null, error: false, busy: false });
/** Discovery uses the same authorized anonymous-identity index as native search. */
export default function FeedSearchExplore({ query, viewerId, sort, onSort, onSearch, onTopic }: {
 query: string; viewerId: string; sort: FeedSort; onSort: (sort: FeedSort) => void;
 onSearch: (query: string) => void; onTopic: (topic: string) => void;
}) {
 const text = parseSearchQuery(query).text.trim();
 const key = JSON.stringify([viewerId, text]);
 const recent = useSearchRecents(viewerId);
 const saveRecent = (values: string[]) => saveSearchRecents(viewerId, values);
 useEffect(() => { rememberSearch(viewerId, query); }, [viewerId, query]);
 const topics = useMemo(() => FEED_TOPICS.filter(t => !text || `${t.label} ${t.key}`.toLowerCase().includes(text.toLowerCase())), [text]);
 return <section className={styles.explore} aria-label="Search discovery">
  <div className={styles.sort} role="group" aria-label="Order search results">
   <button type="button" aria-pressed={sort !== "new"} onClick={() => onSort("trending")}>Top</button>
   <button type="button" aria-pressed={sort === "new"} onClick={() => onSort("new")}>Latest</button>
  </div>
  {!query && <div className={styles.intro}><Search size={22} aria-hidden/><div><h2>Find your next conversation</h2><p>Search whispers, people and topics. Use the filters to narrow things down.</p></div></div>}
  {!query && recent.length > 0 && <div><div className={styles.heading}><h3>Recent searches</h3><button type="button" onClick={() => saveRecent([])}>Clear all</button></div>
   <div className={styles.recent}>{recent.map(value => <div key={value}><button type="button" onClick={() => onSearch(value)}><Clock3 size={15}/><span>{value}</span></button><button type="button" aria-label={`Remove ${value} from recent searches`} onClick={() => saveRecent(recent.filter(v => v !== value))}><X size={15}/></button></div>)}</div></div>}
  {topics.length > 0 && <div><h3>Explore topics</h3><div className={styles.topics}>{topics.map(t => <button type="button" key={t.key} onClick={() => onTopic(t.key)}>{t.emoji} {t.label}</button>)}</div></div>}
  {text && viewerId && <PeopleResults key={key} viewerId={viewerId} text={text} />}
  {query && <h3>Whispers</h3>}
 </section>;
}

function PeopleResults({ viewerId, text }: { viewerId: string; text: string }) {
 const key = JSON.stringify([viewerId, text]);
 const cacheKey = swrKey(viewerId || null, "search-people", text.toLowerCase());
 const [seed] = useState(() => peekSwr<PeopleState>(cacheKey));
 const [people, setPeople] = useState<PeopleState>(() => seed ? { ...seed.value, busy: false } : { ...emptyPeople(key), busy: true });
 const state = people;
 const controller = useRef<AbortController | null>(null);
 const requestId = useRef(0);
 const busy = useRef(false);
 const deadlineRef = useRef<ReturnType<typeof setTimeout> | null>(null);
 const load = (append: boolean) => {
  if (!viewerId || !text || busy.current) return;
  const id = ++requestId.current;
  busy.current = true; controller.current?.abort(); const abort = new AbortController(); controller.current = abort;
  const deadline = setTimeout(() => abort.abort(), 12_000); deadlineRef.current = deadline;
  return Promise.resolve().then(() => supabase.rpc("search_whisper_people", { p_query: text.slice(0, 100), p_handle: null,
    p_cursor: append ? state.cursor : null, p_limit: append ? 20 : 4 }).abortSignal(abort.signal)).then(({ data, error }) => {
   if (id !== requestId.current) return;
   if (error) throw error;
   const page = data as { rows?: Person[]; has_more?: boolean; cursor?: Record<string, unknown> | null } | null;
   const rows = Array.isArray(page?.rows) ? page.rows.filter(p => typeof p.id === "string" && typeof p.name === "string") : [];
   setPeople(previous => { const base = append && previous.key === key ? previous.rows : []; const known = new Set(base.map(p => p.id));
    const next = { key, rows: [...base, ...rows.filter(p => !known.has(p.id))].slice(-200), cursor: page?.cursor ?? null, more: page?.has_more === true && Boolean(page?.cursor), busy: false, error: false };
    writeSwr(cacheKey, next);
    return next; });
  }).catch(() => {
   if (id === requestId.current) setPeople(previous => ({ ...previous, busy: false, error: true }));
  }).finally(() => { clearTimeout(deadline); if (deadlineRef.current === deadline) deadlineRef.current = null; if (id === requestId.current) busy.current = false; });
 };
 const invalidate = () => { requestId.current++; controller.current?.abort(); if (deadlineRef.current !== null) clearTimeout(deadlineRef.current); deadlineRef.current = null; busy.current = false; };
 const requestPage = (append: boolean) => {
  if (busy.current) return;
  setPeople(previous => ({ ...previous, busy: true, error: false }));
  void load(append);
 };
 useEffect(() => {
  /* Backspacing to a previous query replays from cache inside the slow
     TTL instead of re-asking the RPC. */
  if (!(seed && swrFresh(seed, "slow"))) void load(false);
  return invalidate;
  // This child remounts for every account/query; retry explicitly starts a fresh request.
  // eslint-disable-next-line react-hooks/exhaustive-deps
 }, []);
 return (<div aria-busy={state.busy}><h3>People</h3>
   {state.rows.map(person => <Link className={styles.person} href={authorProfileHref(null, person.id) ?? "/discover"} key={person.id}><FeedAvatar authorId={person.id} size={36}/><span><strong>{person.name}</strong> <VerifiedBadge size="compact" userId={person.id} /><small>{person.friend ? "Friend" : "Anonymous profile"}</small></span></Link>)}
   {state.busy && (
     <div role="status" aria-label="Finding people">
       <span className="sr-only">Finding people…</span>
       <div aria-hidden="true">
         {[0, 1].map((row) => (
           <div key={row} className={styles.person}>
             <span className="skeleton shrink-0 rounded-full" style={{ width: 36, height: 36 }} />
             <span>
               <span className="skeleton block h-3 rounded-full" style={{ width: row === 0 ? 120 : 92 }} />
               <span className="skeleton mt-1.5 block h-2.5 rounded-full" style={{ width: row === 0 ? 84 : 104 }} />
             </span>
           </div>
         ))}
       </div>
     </div>
   )}
   {!state.busy && !state.error && !state.rows.length && <p className={styles.note}>No people match this search. Try their anonymous name.</p>}
   {state.error ? <button className={styles.more} type="button" onClick={() => requestPage(state.rows.length > 0)}>Couldn’t load people. Retry</button> : state.more && <button className={styles.more} type="button" disabled={state.busy} onClick={() => requestPage(true)}>Show more people</button>}
  </div>);
}
