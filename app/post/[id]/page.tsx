import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { getSupabaseAdmin } from "@/lib/supabase/admin";

export const revalidate = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const siteUrl = () => (process.env.NEXT_PUBLIC_SITE_URL || "https://whisper-anonymous.vercel.app").replace(/\/$/, "");

type SharedPost = { id: string; body: string | null; created_at: string; expires_at: string | null };

async function getSharedPost(id: string): Promise<SharedPost | null> {
  if (!UUID.test(id)) return null;
  try {
    const { data, error } = await getSupabaseAdmin()
      .from("public_feed_posts")
      .select("id,body,created_at,expires_at")
      .eq("id", id)
      .maybeSingle();
    if (error || !data) return null;
    if (data.expires_at && new Date(data.expires_at).getTime() <= Date.now()) return null;
    return data as SharedPost;
  } catch {
    return null;
  }
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const post = await getSharedPost(id);
  const excerpt = (post?.body ?? "An anonymous whisper").replace(/\s+/g, " ").trim().slice(0, 140);
  const title = post?.body
    ? `“${post.body.replace(/\s+/g, " ").trim().slice(0, 70)}${post.body.length > 70 ? "…" : ""}” — Whisper`
    : "An anonymous whisper — Whisper";
  const canonical = `${siteUrl()}/post/${encodeURIComponent(id)}`;
  const image = `${siteUrl()}/api/og/post/${encodeURIComponent(id)}`;

  return {
    title,
    description: "Someone whispered this anonymously. Read the post and join the conversation on Whisper.",
    alternates: { canonical },
    openGraph: {
      type: "article",
      title,
      description: excerpt,
      url: canonical,
      siteName: "Whisper",
      images: [{ url: image, width: 1200, height: 630, alt: "An anonymous Whisper post" }],
    },
    twitter: { card: "summary_large_image", title, description: excerpt, images: [image] },
  };
}

export default async function SharedPostPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const post = await getSharedPost(id);
  if (!post) notFound();

  return (
    <main className="min-h-screen bg-[#0a0814] px-5 py-14 text-white sm:py-24">
      <article className="mx-auto max-w-2xl rounded-3xl border border-white/10 bg-[#1a1025] p-7 shadow-2xl sm:p-12">
        <Link href="/" className="mb-10 inline-flex items-center gap-2 text-sm font-bold text-white/70 hover:text-white">
          <span aria-hidden>👻</span><span>Whisper</span>
        </Link>
        <p className="mb-4 text-xs font-bold uppercase tracking-[0.22em] text-cyan-300">Anonymous whisper</p>
        <blockquote className="whitespace-pre-wrap break-words text-xl font-semibold leading-relaxed sm:text-3xl">
          {post.body}
        </blockquote>
        <p className="mt-7 text-sm text-white/45">
          Posted {new Date(post.created_at).toLocaleDateString("en", { month: "long", day: "numeric" })}
        </p>
        <div className="mt-9 flex flex-wrap gap-3">
          <Link
            href={`/public-feed?post=${encodeURIComponent(post.id)}`}
            className="rounded-xl bg-gradient-to-r from-cyan-400 to-purple-500 px-5 py-3 text-sm font-extrabold text-[#0a0814]"
          >
            Open the conversation
          </Link>
          <Link href="/" className="rounded-xl border border-white/15 px-5 py-3 text-sm font-bold text-white/80">
            Join Whisper
          </Link>
        </div>
      </article>
    </main>
  );
}
