const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const React=require('react'),Renderer=require('react-test-renderer'),load=require('./helpers/load-tsx.cjs');
global.IS_REACT_ACT_ENVIRONMENT=true;
const root=path.resolve(__dirname,'../..');
const settle=async()=>{for(let i=0;i<20;i++)await Promise.resolve()};
test('web people search aborts old queries, keeps page results on errors and deduplicates retries',async()=>{
 const calls=[];
 const Component=load(path.join(root,'components/feed/FeedSearchExplore.tsx'),{
  'react':React,
  'next/link':{__esModule:true,default:'a'},'lucide-react':{Clock3:'Clock',Search:'Search',X:'X'},
  './FeedAvatar':{__esModule:true,default:'Avatar'},'@/components/verification/VerifiedBadge':{__esModule:true,default:'VerifiedBadge'},'./FeedSearchExplore.module.css':{__esModule:true,default:new Proxy({},{get:(_,key)=>String(key)})},
  '@/lib/feed':{authorProfileHref:(_,id)=>'/u/'+id,FEED_TOPICS:[]},
  '@/lib/feedSearchFilters':{parseSearchQuery:text=>({text})},
  '@/lib/swrCache':{peekSwr:()=>null,writeSwr(){},swrFresh:()=>false,swrKey:(...parts)=>parts.join(':')},
  '@/lib/searchRecents':{useSearchRecents:()=>[],saveSearchRecents(){},rememberSearch(){}},
  '@/lib/supabase/client':{supabase:{rpc:(name,args)=>({abortSignal:signal=>new Promise(resolve=>calls.push({name,args,signal,resolve}))})}},
 }).default;
 let view;const props={viewerId:'owner',sort:'new',onSort(){},onSearch(){},onTopic(){}};
 try{
  await Renderer.act(async()=>{view=Renderer.create(React.createElement(Component,{...props,query:'coffee'}));await settle()});
  await Renderer.act(async()=>{view.update(React.createElement(Component,{...props,query:'tea'}));await settle()});
  assert.equal(calls[0].signal.aborted,true);assert.equal(calls.length,2);
  await Renderer.act(async()=>{calls[0].resolve({data:{rows:[{id:'old',name:'Old result'}]},error:null});calls[1].resolve({data:{rows:[{id:'tea',name:'Tea Person'}],has_more:true,cursor:{id:'tea'}},error:null});await settle()});
  assert.doesNotMatch(JSON.stringify(view.toJSON()),/Old result/);assert.match(JSON.stringify(view.toJSON()),/Tea Person/);
  const more=view.root.findAllByType('button').find(n=>n.children.includes('Show more people'));
  await Renderer.act(async()=>{more.props.onClick();more.props.onClick();await settle()});assert.equal(calls.length,3);
  await Renderer.act(async()=>{calls[2].resolve({data:null,error:{code:'network'}});await settle()});
  assert.match(JSON.stringify(view.toJSON()),/Tea Person/);
  const retry=view.root.findAllByType('button').find(n=>n.children.includes('Couldn’t load people. Retry'));
  await Renderer.act(async()=>{retry.props.onClick();await settle()});assert.equal(calls[3].args.p_cursor.id,'tea');
  await Renderer.act(async()=>{calls[3].resolve({data:{rows:[{id:'tea',name:'Tea Person'},{id:'next',name:'Next Person'}],has_more:false},error:null});await settle()});
  assert.equal(view.root.findAllByType('Avatar').length,2);
 }finally{if(view)await Renderer.act(async()=>view.unmount())}
});
