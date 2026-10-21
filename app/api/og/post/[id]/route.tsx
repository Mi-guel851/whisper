import { ImageResponse } from "next/og";
import { clientIp, consumeLocal, rateLimitedResponse } from "@/lib/apiGuard";
import { captionExcerpt, getPublicPost } from "@/lib/postPreview";
import { siteOrigin } from "@/lib/postUrl";

// This is a caption card, never an image of a view-once attachment. The
// ordinary-photo proxy is the og:image for posts with a shareable photo.
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = consumeLocal("post-caption-card", clientIp(request.headers), 120, 60_000);
  if (guard) return rateLimitedResponse(guard);
  const { id } = await params;
  const post = await getPublicPost(id);
  if (!post) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });

  const excerpt = captionExcerpt(post.body, 190) || "An anonymous whisper";
  const domain = new URL(siteOrigin()).hostname;

  // React/Satori escapes the caption as text. Never generate SVG/XML with
  // unescaped user input, and never include storage paths in this response.
  return new ImageResponse(
    (
      <div style={{
        width: "100%", height: "100%", display: "flex", flexDirection: "column",
        padding: "56px 72px", color: "#f8f7ff", fontFamily: "Arial, sans-serif",
        background: "linear-gradient(120deg, #0b0b1b 0%, #1e143c 62%, #142534 100%)",
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "center",
            height: 56, width: 56, borderRadius: 18,
            background: "linear-gradient(135deg, #32d7e8, #aa7aff)", color: "#101126",
            fontSize: 37, fontWeight: 800 }}>w</div>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <span style={{ fontSize: 26, fontWeight: 800, letterSpacing: -1 }}>Whisper</span>
            <span style={{ fontSize: 15, color: "#9fc8dc", letterSpacing: 2 }}>A THOUGHT, OUT LOUD</span>
          </div>
        </div>
        <div style={{ display: "flex", flex: 1, alignItems: "center", padding: "24px 0" }}>
          <div style={{ display: "flex", flexDirection: "column", maxWidth: 1040 }}>
            <span style={{ fontSize: 58, lineHeight: 1, color: "#54dbe7" }}>“</span>
            <span style={{ fontSize: excerpt.length > 135 ? 38 : 46, fontWeight: 700,
              lineHeight: 1.24, overflowWrap: "break-word" }}>
              {excerpt}
            </span>
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between",
          paddingTop: 22, borderTop: "1px solid #3a3858", color: "#bdb9d9", fontSize: 19 }}>
          <span>Anonymous, but never alone.</span><span>{domain}</span>
        </div>
      </div>
    ),
    { width: 1200, height: 630, headers: {
      "Cache-Control": "no-store", "Cross-Origin-Resource-Policy": "cross-origin",
    } }
  );
}
