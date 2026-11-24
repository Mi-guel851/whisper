"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { aiSourceMeta, aiSourceTitle, type AiSource } from "@/shared/aiContext";

export default function AiPostSources({ sources, onOpen }: { sources: AiSource[]; onOpen: () => void }) {
  const [expanded, setExpanded] = useState(false);
  const cards = useMemo(() => sources.map(source => ({ source, title: aiSourceTitle(source), meta: aiSourceMeta(source) })), [sources]);
  if (!sources.length) return null;
  return <div className="mt-3 grid gap-2">
    {(expanded ? cards : cards.slice(0, 3)).map(({ source, title, meta }) => <Link key={source.postId} href={`/post/${source.postId}`} prefetch={false} onClick={onOpen}
      aria-label={`Open post by ${source.author || "Anonymous user"}`}
      className="block rounded-xl px-3 py-2.5 text-xs transition-opacity hover:opacity-80"
      style={{ background: "var(--theme-card)", border: "1px solid var(--theme-glass-border)" }}>
      <span className="flex items-center justify-between gap-2"><span className="truncate font-bold">{title}</span><span aria-hidden="true">↗</span></span>
      <span className="mt-1 line-clamp-2 block leading-relaxed opacity-85">{source.excerpt}</span>
      {meta ? <span className="mt-1 block text-[10px] leading-relaxed" style={{ color: "var(--theme-text-muted)" }}>{meta}</span> : null}
    </Link>)}
    {sources.length > 3 ? <button type="button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)} className="min-h-9 text-left text-xs font-semibold" style={{ color: "var(--theme-accent-purple)" }}>{expanded ? "Show fewer posts" : `Show ${sources.length - 3} more posts`}</button> : null}
  </div>;
}
