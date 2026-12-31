import { ImageResponse } from "next/og";

import { siteOrigin } from "@/lib/siteUrl";

export const runtime = "edge";

export const size = {
  width: 1200,
  height: 630,
};

export const contentType = "image/png";

export default async function Image() {
  const imageUrl = new URL("/og-image.png", siteOrigin()).toString();

  return new ImageResponse(
    (
      <img
        src={imageUrl}
        alt="Whisper"
        width="1200"
        height="630"
        style={{
          width: "100%",
          height: "100%",
          objectFit: "cover",
        }}
      />
    ),
    { ...size, headers: { "Cache-Control": "public, max-age=86400, s-maxage=604800, stale-while-revalidate=2592000" } }
  );
}
