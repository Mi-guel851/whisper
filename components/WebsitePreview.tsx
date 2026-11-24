"use client";
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { firstTextLink, webLink } from '../shared/textLinks';
import { requestWebsitePreview, type WebsitePreview as Preview } from '../shared/websitePreview';
import { supabase } from '@/lib/supabase/client';
export default memo(function WebsitePreview({text}:{text:string}) {
  const url = useMemo(()=>firstTextLink(text),[text]);
  return url ? <PreviewButton key={url} url={url} /> : null;
});
function PreviewButton({url}:{url:string}) {
  const controller = useRef<AbortController | null>(null);
  const timeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [state,setState] = useState<'idle'|'loading'|'ready'|'failed'>('idle');
  const [data,setData] = useState<Preview | null>(null);
  useEffect(()=>()=>{const abort=controller.current;controller.current=null;abort?.abort();if(timeout.current)clearTimeout(timeout.current);},[]);
  async function load() {
    controller.current?.abort();if(timeout.current)clearTimeout(timeout.current);const abort = new AbortController();controller.current=abort;
    const timer=setTimeout(()=>{abort.abort();if(controller.current===abort)setState('failed');},12000);timeout.current=timer;setState('loading');
    try {
      const {data:{session}}=await supabase.auth.getSession();
      const result=await requestWebsitePreview(url!, '/api/link-preview',session?.access_token ?? '',abort.signal);
      if (!abort.signal.aborted) {setData(result);setState(result?'ready':'failed');}
    } catch { if (!abort.signal.aborted) setState('failed'); }
    finally { clearTimeout(timer);if(abort.signal.aborted && controller.current===abort)setState('failed'); }
  }
  return <div data-spring-press onClick={event=>event.stopPropagation()} className="my-1 text-xs" style={{overflowWrap:'anywhere'}}>
    {state==='ready' && data && webLink(data.url) ? <a href={data.url} target="_blank" rel="noopener noreferrer" className="block rounded-xl border border-current/20 p-2" style={{color:'inherit',textDecoration:'none'}}>
      <span className="block opacity-70">{data.hostname}</span><strong className="block text-sm">{data.title}</strong>{data.description ? <span className="block opacity-80">{data.description}</span>:null}
    </a> : <button type="button" disabled={state==='loading'} onClick={()=>void load()} className="underline disabled:no-underline" aria-label={`Preview link to ${new URL(url).hostname}`}>{state==='loading'?'Loading preview…':state==='failed'?'Preview unavailable · Retry':'Preview link'}</button>}
  </div>;
}
