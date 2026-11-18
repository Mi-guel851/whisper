import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { consumeLocal, clientIp, rateLimitedResponse } from '@/lib/apiGuard';
import { loadWebsitePreview } from '@/lib/websitePreview.server';
export const runtime = 'nodejs';
export async function GET(request: NextRequest) {
  const limited = consumeLocal('link-preview-ip',clientIp(request.headers),20,60000);
  if (limited) return rateLimitedResponse(limited);
  const unavailable = () => NextResponse.json({ error:'Preview unavailable' },{ status:400,headers:{'Cache-Control':'no-store'} });
  try {
    const value = request.nextUrl.searchParams.get('url') ?? '';
    const token = request.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
    if (!token || value.length > 2048 || !value) return unavailable();
    const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,{ auth:{persistSession:false,autoRefreshToken:false},global:{fetch:(input,init)=>fetch(input,{...init,signal:AbortSignal.timeout(3000)})} });
    const { data:{user},error } = await supabase.auth.getUser(token);
    if (error || !user) return unavailable();
    const guarded = consumeLocal('link-preview-user',user.id,10,60000);
    if (guarded) return rateLimitedResponse(guarded);
    const data = await loadWebsitePreview(value,AbortSignal.any([request.signal,AbortSignal.timeout(6000)]));
    return NextResponse.json(data,{ headers:{'Cache-Control':'no-store'} });
  } catch { return unavailable(); }
}
