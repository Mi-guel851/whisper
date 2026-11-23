import { NextResponse } from "next/server";

/** This page offers navigation only. Callback parameters never prove payment. */
export async function GET() {
  return new NextResponse(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Return to Whisper</title></head><body style="margin:0;background:#0b0b14;color:#fff;font:16px system-ui;min-height:100vh;display:grid;place-items:center"><main style="max-width:360px;padding:28px;text-align:center"><h1>Back to Whisper</h1><p style="color:#c8c6db;line-height:1.6">Your payment status is checked securely before coins are added. Return to your wallet to see the result.</p><a href="whisper://coins" style="display:block;padding:16px;border-radius:24px;color:white;text-decoration:none;background:linear-gradient(100deg,#12a5fd,#7656fa)">Return to Whisper</a><p><a href="/coins" style="color:#c8c6db">Use the website</a></p></main></body></html>`, {
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'" },
  });
}
