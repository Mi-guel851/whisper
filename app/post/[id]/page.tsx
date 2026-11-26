import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { captionExcerpt, getPublicGalleryIndexes, getPublicPost, hasUsablePhoto, postPreviewVersion, postSocialImage } from "@/lib/postPreview";
import { publicPostUrl } from "@/lib/postUrl";
import PublicFeedPage from "@/app/public-feed/FeedClient";

// Posts expire after 1 week, may be hidden/deleted at any time, and captions
// can be edited. Never serve their HTML/metadata from a shared route cache.
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const post = await getPublicPost(id); // anonymous Supabase client, subject to RLS
  if (!post) {
    return {
      title: "Post unavailable — Whisper",
      description: "This whisper is unavailable or has expired.",
      robots: { index: false, follow: false },
      // Do not include a post-specific URL or image for a hidden/deleted id.
      openGraph: { title: "Post unavailable — Whisper", description: "This whisper is unavailable or has expired.", siteName: "Whisper", type: "website", images: [] },
      twitter: { card: "summary", title: "Post unavailable — Whisper", description: "This whisper is unavailable or has expired.", images: [] },
    };
  }

  const description = captionExcerpt(post.body) || "An anonymous whisper on Whisper.";
  const titleExcerpt = captionExcerpt(post.body, 70);
  const title = titleExcerpt ? `“${titleExcerpt}” — Whisper` : "Photo on Whisper";
  const canonical = publicPostUrl(post.id);
  const image = await postSocialImage(post);

  return {
    title,
    description,
    alternates: { canonical },
    openGraph: {
      type: "article", title, description, url: canonical, siteName: "Whisper",
      images: [image],
    },
    twitter: {
      card: "summary_large_image", title, description,
      images: [{ url: image.url, alt: image.alt }],
    },
  };
}

export default async function SharedPostPage({ params }: Props) {
  const { id } = await params;
  const post = await getPublicPost(id);
  if (!post) notFound();

  const ordinaryPhoto = await hasUsablePhoto(post);
  const photoIndexes = ordinaryPhoto ? await getPublicGalleryIndexes(post.id) : [];
  const photoUrl = `/api/feed/photo?post=${encodeURIComponent(post.id)}&v=${postPreviewVersion(post)}`;
  const caption = captionExcerpt(post.body, 110);

  return (
    <>
      <PublicFeedPage focusId={post.id} />
      {/* No-JS readers and social crawlers still receive the safe server preview.
          JavaScript readers get the complete, interactive conversation above. */}
      <noscript>
        <main className="min-h-screen bg-[#0a0814] px-5 py-14 text-white sm:py-24">
          <article className="mx-auto max-w-2xl rounded-3xl border border-white/10 bg-[#1a1025] p-7 shadow-2xl sm:p-12">
            <Link href="/" className="mb-10 inline-flex items-center gap-2 text-sm font-bold text-white/70 hover:text-white">
              <span aria-hidden>👻</span><span>Whisper</span>
            </Link>
            <p className="mb-4 text-xs font-bold uppercase tracking-[0.22em] text-cyan-300">Anonymous whisper</p>
            <blockquote className="whitespace-pre-wrap break-words text-xl font-semibold leading-relaxed sm:text-3xl">
              {post.body}
            </blockquote>
            {ordinaryPhoto && (
              <div className="mt-7 grid gap-3 sm:grid-cols-2" aria-label={photoIndexes.length ? "Post photo gallery" : "Post photo"}>
                {[0, ...photoIndexes].map((index) => (
                  // The bytes come from the existing public-photo proxy; neither a
                  // Cloudinary owner path nor a private bucket key reaches HTML.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img key={index}
                    src={index === 0 ? photoUrl : `${photoUrl}&index=${index}`}
                    alt={photoIndexes.length ? `Photo ${index + 1} from: ${caption}` : `Photo from: ${caption}`}
                    loading={index === 0 ? "eager" : "lazy"}
                    className="max-h-[440px] w-full rounded-2xl bg-black/30 object-contain"
                  />
                ))}
              </div>
            )}
            {post.image_path && post.is_view_once !== false && (
              <p className="mt-7 rounded-2xl border border-white/10 bg-white/5 p-5 text-sm text-white/75">
                View-once photo · Open the conversation in Whisper to view it. Photos like this are never shared with preview crawlers.
              </p>
            )}
            {post.image_path && post.is_view_once === false && !ordinaryPhoto && (
              <p className="mt-7 text-sm text-white/60">Photo unavailable right now.</p>
            )}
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
      </noscript>
    </>
  );
}
