const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),{EventEmitter}=require('node:events'),{createRequire}=require('node:module');
const root=path.resolve(__dirname,'..'),nativeRequire=createRequire(path.join(root,'whisper-native/package.json'));
const load=nativeRequire('./tests/helpers/load-tsx.cjs');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
const links=load(path.join(root,'shared/textLinks.ts'),{});
const server=(mocks={})=>load(path.join(root,'lib/websitePreview.server.ts'),mocks);
test('explicit HTTP/HTTPS and www links preserve visible text, punctuation and balanced parentheses',()=>{
 const text='Go https://example.com/path(a)?q=1#topic). Then www.whisper.com, now.';
 const parts=links.textLinks(text);assert.equal(parts.map(p=>p.text).join(''),text);
 assert.deepEqual(parts.filter(p=>p.href).map(p=>p.text),['https://example.com/path(a)?q=1#topic','www.whisper.com']);
 assert.equal(parts.filter(p=>p.href)[1].href,'https://www.whisper.com/');
 assert.equal(links.firstTextLink('a https://example.com b https://second.com'),'https://example.com/');
});
test('schemes, credentials, word fragments, HTML and oversized candidates never become executable links',()=>{
 for(const value of ['javascript:alert(1)','data:text/html,<svg>','file:///etc/passwd','https://user:secret@example.com','https://example.com\\@evil.com','https://example.com/\nfoo'])assert.equal(links.webLink(value),null,value);
 assert.equal(links.textLinks('xhttps://example.com me@www.example.com').filter(p=>p.href).length,0);
 const body='https://example.com/'+')'.repeat(100000);assert.equal(links.textLinks(body).filter(p=>p.href).length,0);
});
test('preview URLs reject numeric/IPv6 IPs, alternative ports, local hosts, and nonweb schemes',()=>{
 const s=server();for(const url of ['http://127.0.0.1','http://2130706433','http://[::1]','https://example.local','https://example.com:8080','ftp://example.com'])assert.throws(()=>s.previewURL(url));
 for(const ip of ['0.0.0.0','10.0.0.1','100.64.0.1','127.1.1.1','169.254.169.254','172.16.0.1','192.168.1.1','192.0.2.1','198.19.1.1','198.51.100.1','203.0.113.1','224.0.0.1','::ffff:127.0.0.1'])assert.equal(s.publicIPv4(ip),false,ip);
 assert.equal(s.publicIPv4('8.8.8.8'),true);assert.equal(s.previewURL('https://example.com/path#hello').href,'https://example.com/path');
});
test('metadata is bounded text, decodes entities, and ignores image/script metadata',()=>{
 const s=server(),p=s.previewMetadata('<title>Fallback</title><meta content="Title &amp; more" property="og:title"><meta name="description" content="'+ 'x'.repeat(500)+'"><meta property="og:image" content="http://127.0.0.1/secret">',new URL('https://example.com'));
 assert.equal(p.title,'Title & more');assert.equal(p.description.length,280);assert.equal(p.image,undefined);assert.equal(p.hostname,'example.com');
});
function transport(html,redirect){
 const seen=[];
 function request(url,opts,callback){
  seen.push({url:url.href,opts});const req=new EventEmitter();req.end=()=>queueMicrotask(()=>{
   const res=new EventEmitter();res.statusCode=redirect?302:200;res.headers=redirect?{location:redirect}:{'content-type':'text/html'};res.destroy=()=>{};callback(res);
   if(!redirect){res.emit('data',Buffer.from(html));res.emit('end');}
  });return req;
 }
 return{seen,request};
}
test('preview sockets use validated DNS answers rather than performing a second lookup',async()=>{
 const t=transport('<title>Safe</title>');let lookups=0;
 const s=server({'node:dns/promises':{lookup:async()=>{lookups++;return[{address:'8.8.8.8',family:4}]}},'node:https':{request:t.request}});
 assert.equal((await s.loadWebsitePreview('https://example.com',new AbortController().signal)).title,'Safe');assert.equal(lookups,1);
 const option=t.seen[0].opts;assert.equal(option.agent,false);assert.equal(option.headers.Authorization,undefined);
 option.lookup('example.com',{all:false},(error,address,family)=>{assert.equal(error,null);assert.equal(address,'8.8.8.8');assert.equal(family,4)});
});
test('redirects resolving to private addresses are rejected before opening another socket',async()=>{
 const t=transport('', 'https://private.example.com');let lookups=0;
 const s=server({'node:dns/promises':{lookup:async()=>[{address:++lookups===1?'8.8.8.8':'127.0.0.1',family:4}]},'node:https':{request:t.request}});
 await assert.rejects(s.loadWebsitePreview('https://example.com',new AbortController().signal));assert.equal(t.seen.length,1);
});
test('all four text surfaces use link renderers and previews are behind explicit user actions',()=>{
 for(const file of ['app/chat/[conversationId]/page.tsx','components/feed/FeedBody.tsx','whisper-native/app/conversation.tsx','whisper-native/components/feed/FeedCard.tsx']){
  const text=read(file);assert.match(text,/<LinkifiedText/);assert.match(text,/<WebsitePreview/);
 }
 for(const file of ['components/WebsitePreview.tsx','whisper-native/components/WebsitePreview.tsx']){
  const text=read(file);assert.match(text,/function load\(/);assert.match(text,/void load\(\)/);assert.match(text,/key=\{url\}/);assert.match(text,/controller.current=null/);
 }
 assert.doesNotMatch(read('components/dashboard/PublicFeedPreview.tsx'),/<Link href=\{`\/post\/\$\{encodeURIComponent\(post.id\)\}`} className="block">\s*<p>/);
});
const React=nativeRequire('react'),Renderer=nativeRequire('react-test-renderer');
global.IS_REACT_ACT_ENVIRONMENT=true;
const reactMocks={'react':React,'react/jsx-runtime':nativeRequire('react/jsx-runtime')};
test('web and native link taps preserve the destination and stop parent navigation',async()=>{
 let opened='',stopped=0,pushed='';
 for(const native of [false,true]){
  const Component=load(path.join(root,native?'whisper-native/components/LinkifiedText.tsx':'components/LinkifiedText.tsx'),{...reactMocks,'react-native':{Text:'Text',Linking:{openURL:async url=>{opened=url}},Alert:{alert(){}}},'@/lib/theme':{GLASS:{tint:'light'}},'./SearchHighlight':{SearchHighlight:()=>null},'expo-router':{router:{push:r=>{pushed=r}}},'../../shared/appLinkRouting':{nativeRouteForWhisperUrl:u=>u.startsWith('https://whi-sper.me/u/')?'/u?username='+u.split('/u/')[1].replace(/\/$/,''):null}}).default;
  let tree;await Renderer.act(async()=>{tree=Renderer.create(React.createElement(Component,{text:'See https://example.com?q=hi.'}))});
  const node=native?tree.root.findByProps({accessibilityRole:'link'}):tree.root.findByType('a');
  await Renderer.act(async()=>{(native?node.props.onPress:node.props.onClick)({stopPropagation(){stopped++}})});
  if(native)assert.equal(opened,'https://example.com/?q=hi');else{assert.equal(node.props.href,'https://example.com/?q=hi');assert.equal(node.props.rel,'noopener noreferrer');}
  await Renderer.act(async()=>tree.unmount());
 }
 assert.equal(stopped,2);
 /* A whi-sper.me link inside the native app routes internally, never to the OS. */
 opened='';pushed='';
 const Native=load(path.join(root,'whisper-native/components/LinkifiedText.tsx'),{...reactMocks,'react-native':{Text:'Text',Linking:{openURL:async url=>{opened=url}},Alert:{alert(){}}},'./SearchHighlight':{SearchHighlight:()=>null},'expo-router':{router:{push:r=>{pushed=r}}},'../../shared/appLinkRouting':{nativeRouteForWhisperUrl:u=>u.startsWith('https://whi-sper.me/u/')?'/u?username='+u.split('/u/')[1].replace(/\/$/,''):null}}).default;
 let tree2;await Renderer.act(async()=>{tree2=Renderer.create(React.createElement(Native,{text:'See https://whi-sper.me/u/some.name'}))});
 const node2=tree2.root.findByProps({accessibilityRole:'link'});
 await Renderer.act(async()=>node2.props.onPress({stopPropagation(){}}));
 assert.equal(pushed,'/u?username=some.name');
 assert.equal(opened,'');
 await Renderer.act(async()=>tree2.unmount());
});
test('preview UI does no work on mount; one tap loads metadata and recycling drops the previous card',async()=>{
 let requests=0;
 const Component=load(path.join(root,'components/WebsitePreview.tsx'),{...reactMocks,'@/lib/supabase/client':{supabase:{auth:{getSession:async()=>({data:{session:{access_token:'test-token'}}})}}},'../shared/websitePreview':{requestWebsitePreview:async url=>{requests++;return{url,hostname:'example.com',title:'Example title',description:'Summary'}}}}).default;
 let tree;await Renderer.act(async()=>{tree=Renderer.create(React.createElement(Component,{text:'https://example.com'}))});
 assert.equal(requests,0);assert.equal(tree.root.findAllByType('a').length,0);
 await Renderer.act(async()=>tree.root.findByType('button').props.onClick());
 assert.equal(requests,1);assert.equal(tree.root.findByType('a').props.href,'https://example.com/');
 await Renderer.act(async()=>tree.update(React.createElement(Component,{text:'https://different.com'})));
 assert.equal(tree.root.findAllByType('a').length,0);assert.equal(requests,1);
 await Renderer.act(async()=>tree.unmount());
});
test('an aborted DNS lookup cannot hold the preview operation open',async()=>{
 const s=server({'node:dns/promises':{lookup:()=>new Promise(()=>{})}});
 const controller=new AbortController();const result=s.loadWebsitePreview('https://example.com',controller.signal);controller.abort();
 await assert.rejects(result);
});
test('preview client caps concurrent fetches and reuses successful metadata',async()=>{
 const previous=global.fetch;const pending=[];let calls=0;
 global.fetch=async target=>{calls++;return new Promise(resolve=>pending.push(()=>resolve({ok:true,json:async()=>({url:new URL(target,'https://whisper.example').searchParams.get('url'),hostname:'example.com',title:'Cached',description:''})})))};
 try{
  const client=load(path.join(root,'shared/websitePreview.ts'),{}),signal=new AbortController().signal;
  const a=client.requestWebsitePreview('https://example.com/a','/api/link-preview','test',signal);
  const b=client.requestWebsitePreview('https://example.com/b','/api/link-preview','test',signal);
  assert.equal(await client.requestWebsitePreview('https://example.com/c','/api/link-preview','test',signal),null);assert.equal(calls,2);
  pending.forEach(resolve=>resolve());await Promise.all([a,b]);
  assert.equal((await client.requestWebsitePreview('https://example.com/a','/api/link-preview','test',signal)).title,'Cached');assert.equal(calls,2);
 }finally{global.fetch=previous;}
});
