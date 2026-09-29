import { ImageResponse } from "next/og";

export const runtime = "edge";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let excerpt = "Someone whispered this anonymously on Whisper.";
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (UUID.test(id) && supabaseUrl && serviceKey) {
    try {
      const url = new URL(`${supabaseUrl.replace(/\/$/, "")}/rest/v1/public_feed_posts`);
      url.searchParams.set("id", `eq.${id}`);
      url.searchParams.set("select", "body,expires_at");
      url.searchParams.set("limit", "1");
      const response = await fetch(url, {
        headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
        cache: "no-store",
      });
      if (response.ok) {
        const rows = (await response.json()) as { body?: string | null; expires_at?: string | null }[];
        const row = rows[0];
        if (row?.body && (!row.expires_at || new Date(row.expires_at).getTime() > Date.now())) {
          excerpt = row.body.replace(/\s+/g, " ").trim().slice(0, 150);
        } else if (row) {
          excerpt = "This whisper has expired.";
        }
      }
    } catch {
      // A generic branded preview is safer than failing social crawlers.
    }
  }

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          padding: 64,
          color: "#ffffff",
          background: "linear-gradient(135deg, #0a0814 0%, #1a0a3e 100%)",
          fontFamily: "Arial, sans-serif",
        }}
      >
        <div style={{ fontSize: 56, marginBottom: 24 }}>👻</div>
        <div style={{ fontSize: 18, fontWeight: 700, letterSpacing: 5, color: "#22d3ee", marginBottom: 24 }}>
          ANONYMOUS WHISPER
        </div>
        <div style={{ fontSize: 42, fontWeight: 800, lineHeight: 1.25, textAlign: "center", maxWidth: 1000 }}>
          {`“${excerpt}”`}
        </div>
        <div style={{ fontSize: 22, fontWeight: 700, marginTop: 42, color: "#c084fc" }}>
          whisper-anonymous.vercel.app
        </div>
      </div>
    ),
    { width: 1200, height: 630 }
  );
}
