import { NextResponse } from "next/server";

// Historical endpoint returned geolocation to the client, which then wrote
// forgeable sender_* fields on messages. It must not be used for paid hints.
// Current clients send through /api/whispers/send; the server observes the SAME
// send request and writes only authorized metadata to the private table.
export const dynamic = "force-dynamic";
export function GET() {
  return NextResponse.json({ error: "Sender context is collected on send" }, {
    status: 410, headers: { "Cache-Control": "no-store" },
  });
}
