import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { webLink } from '../shared/textLinks';
import type { WebsitePreview } from '../shared/websitePreview';

export function publicIPv4(ip: string): boolean {
  if (isIP(ip) !== 4) return false;
  const [a,b,c] = ip.split('.').map(Number);
  return !(ip === '168.63.129.16' || a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99))) || (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) || (a === 203 && b === 0 && c === 113));
}
export function previewURL(value: string): URL {
  const safe = webLink(value);
  if (!safe) throw new Error('Unavailable');
  const url = new URL(safe);
  if (isIP(url.hostname) || url.hostname.startsWith('[') || url.port || /\.(?:local|localhost|internal|test|invalid)$/i.test(url.hostname)) throw new Error('Unavailable');
  url.hash = ''; return url;
}
function clean(text: string, max: number) {
  return text.replace(/<[^>]*>/g,' ').replace(/&(#x[\da-f]+|#\d+|amp|quot|apos|lt|gt|nbsp);/gi, (_,code: string) => {
    const names: Record<string,string> = { amp:'&',quot:'"',apos:"'",lt:'<',gt:'>',nbsp:' ' };
    if (code.startsWith('#')) { const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2),16) : parseInt(code.slice(1),10); return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ''; }
    return names[code.toLowerCase()] ?? '';
  }).replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim().slice(0,max);
}
export function previewMetadata(html: string, url: URL): WebsitePreview {
  const meta = new Map<string,string>();
  for (const match of html.matchAll(/<meta\b[^>]{0,8192}>/gi)) {
    const attrs = new Map<string,string>();
    for (const attr of match[0].matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) attrs.set(attr[1].toLowerCase(),attr[2] ?? attr[3] ?? attr[4]);
    const name = attrs.get('property') ?? attrs.get('name');
    if (name && !meta.has(name.toLowerCase())) meta.set(name.toLowerCase(),attrs.get('content') ?? '');
  }
  const title = clean(meta.get('og:title') || /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] || url.hostname,160);
  const description = clean(meta.get('og:description') || meta.get('description') || '',280);
  return { url:url.href, hostname:url.hostname, title, description };
}
/** DNS is resolved once per hop and the validated IPv4 is pinned to the socket.
 * No cookies/auth headers, private/IPv6 addresses, arbitrary ports, images, gzip,
 * automatic redirects, or website-provided executable markup are accepted. */
export async function loadWebsitePreview(value: string, signal: AbortSignal): Promise<WebsitePreview> {
  let url = previewURL(value);
  for (let hop = 0; hop <= 2; hop++) {
    let abortDNS: (() => void) | undefined;
    const addresses = await Promise.race([
      lookup(url.hostname, { family:4, all:true }),
      new Promise<never>((_resolve,reject) => {
        abortDNS = () => reject(new Error('Unavailable'));
        if (signal.aborted) abortDNS(); else signal.addEventListener('abort',abortDNS,{once:true});
      }),
    ]).finally(() => { if (abortDNS) signal.removeEventListener('abort',abortDNS); });
    if (signal.aborted || !addresses.length || addresses.some(a => !publicIPv4(a.address))) throw new Error('Unavailable');
    const result = await new Promise<{ html?: string; redirect?: string }>((resolve,reject) => {
      const req = (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, {
        method:'GET', agent:false, signal,
        headers: { 'User-Agent':'WhisperLinkPreview/1.0', Accept:'text/html,application/xhtml+xml', 'Accept-Encoding':'identity' },
        lookup: (_host, options, callback) => {
          const address = addresses[0].address;
          if (typeof options === 'object' && options.all) callback(null,[{address,family:4}]); else callback(null,address,4);
        },
      }, res => {
        if ([301,302,303,307,308].includes(res.statusCode ?? 0) && res.headers.location) { res.destroy(); resolve({redirect:res.headers.location}); return; }
        if (res.statusCode !== 200 || !/^(?:text\/html|application\/xhtml\+xml)(?:;|$)/i.test(res.headers['content-type'] ?? '') || !['identity',''].includes(String(res.headers['content-encoding'] ?? '')) || Number(res.headers['content-length'] ?? 0) > 262144) { res.destroy(); reject(new Error('Unavailable')); return; }
        const chunks: Buffer[] = []; let size = 0;
        res.on('data', chunk => { size += chunk.length; if (size > 262144) { res.destroy(); reject(new Error('Unavailable')); } else chunks.push(chunk); });
        res.on('end', () => resolve({html:Buffer.concat(chunks).toString('utf8')}));
        res.on('error',reject);
        res.on('aborted',()=>reject(new Error('Unavailable')));
      });
      req.on('error',reject); req.end();
    });
    if (result.html !== undefined) return previewMetadata(result.html,url);
    url = previewURL(new URL(result.redirect!,url).href);
  }
  throw new Error('Unavailable');
}
