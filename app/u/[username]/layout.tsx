import type { Metadata } from "next";

import { publicProfileUrl } from "@/lib/siteUrl";

type Props = {
  params: Promise<{ username: string }>;
  children: React.ReactNode;
};

export async function generateMetadata({
  params,
}: {
  params: Promise<{ username: string }>;
}): Promise<Metadata> {
  const { username: rawUsername } = await params;
  const username = decodeURIComponent(rawUsername);

  const title = `Whisper | @${username}`;
  const description = `Send @${username} an anonymous message on Whisper 👻`;

  /* Canonical https://whi-sper.me/u/<username> (NEXT_PUBLIC_SITE_URL wins when
     it is a valid https origin — see lib/siteUrl.ts). The username is the
     public identifier; it is never rewritten. */
  const profileUrl = publicProfileUrl(username);
  // Use the API-based OG route to avoid filename conflicts with page files
  const ogImage = `${new URL(profileUrl).origin}/api/og/u/${encodeURIComponent(username)}`;

  return {
    referrer: "no-referrer",
    title,
    description,
    alternates: { canonical: profileUrl },
    robots: {
      index: false,
      follow: false,
    },
    openGraph: {
      title,
      description,
      url: profileUrl,
      siteName: "Whisper",
      type: "website",
      images: [
        {
          url: ogImage,
          alt: `Whisper | @${username}`,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [ogImage],
    },
  };
}

export default function ProfileLayout({ children }: Props) {
  // Public profiles follow the viewer's global appearance setting — the same
  // theme contract as every other in-app screen. The cover banner keeps its
  // own fixed artwork, the way a chosen banner photo would.
  return <>{children}</>;
}

