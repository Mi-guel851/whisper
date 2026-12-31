import { ImageResponse } from "next/og";

export const runtime = "edge";

/**
 * Premium all-dark OG card for a public whisper link. No avatar fetch (the
 * avatar endpoint is identity-adjacent and a crawler must never wait on it):
 * a gradient initial disc carries the identity instead. The username is
 * validated to the public-link alphabet before it is painted.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ username?: string }> }) {
  const { username: rawUsername } = await params;
  let decoded = "";
  try { decoded = decodeURIComponent(rawUsername ?? ""); } catch { decoded = ""; }
  const clean = decoded.trim().replace(/^@/, "").toLowerCase();
  const username = /^[a-z0-9_.]{3,24}$/.test(clean) ? clean : "whisper";
  const initial = (username[0] || "W").toUpperCase();

  return new ImageResponse(
    (
      <div
        style={{
          width: 1200,
          height: 630,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: "#050508",
          backgroundImage:
            "radial-gradient(60% 50% at 0% 0%, rgba(14,116,144,0.35), transparent 70%), radial-gradient(60% 50% at 100% 100%, rgba(126,34,206,0.32), transparent 70%)",
          color: "#ffffff",
          fontFamily: 'Inter, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial',
          padding: 64,
        }}
      >
        <div style={{ display: "flex", fontSize: 30, fontWeight: 800, letterSpacing: 6, color: "#b3b3c0" }}>
          WHISPER
        </div>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            width: 132,
            height: 132,
            borderRadius: 999,
            marginTop: 36,
            fontSize: 58,
            fontWeight: 800,
            color: "#05050a",
            backgroundImage: "linear-gradient(135deg, #22d3ee, #3b82f6, #a855f7)",
          }}
        >
          {initial}
        </div>
        <div style={{ display: "flex", fontSize: 64, fontWeight: 800, letterSpacing: -1, marginTop: 28 }}>
          @{username}
        </div>
        <div style={{ display: "flex", fontSize: 38, marginTop: 12, color: "#e7e9ea" }}>
          send me anonymous messages!
        </div>
        <div
          style={{
            display: "flex",
            marginTop: 34,
            padding: "14px 30px",
            borderRadius: 999,
            fontSize: 26,
            fontWeight: 700,
            color: "#05050a",
            backgroundImage: "linear-gradient(135deg, #22d3ee, #3b82f6, #a855f7)",
          }}
        >
          Send anonymously
        </div>
        <div style={{ display: "flex", fontSize: 24, marginTop: 30, color: "#8a8a9a" }}>
          Anonymous — your name and account aren’t shared · whi-sper.me/u/{username}
        </div>
      </div>
    ),
    { width: 1200, height: 630, headers: {
      // Pure function of the username — safe to cache hard at the CDN.
      "Cache-Control": "public, max-age=86400, s-maxage=2592000, stale-while-revalidate=604800",
      "Cross-Origin-Resource-Policy": "cross-origin",
    } }
  );
}
