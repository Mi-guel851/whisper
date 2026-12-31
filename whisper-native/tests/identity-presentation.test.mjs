import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {loadStrippedSource} from './helpers/load-stripped.mjs';
const require=createRequire(import.meta.url);
const React=require('react'),Renderer=require('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const load=require('./helpers/load-tsx.cjs');
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
test('a reused identity row never renders the previous user badge, even before effects',async()=>{
 const source=read('../lib/verified.ts').split('export function useVerifiedBadgeType(')[1];
 const records=new Map([['a','white'],['c','blue']]),paints=[];
 const {useVerifiedBadgeType}=loadStrippedSource('export function useVerifiedBadgeType('+source,{},['useVerifiedBadgeType'],{
  useState:React.useState,useEffect:React.useEffect,verifiedBadgeType:id=>records.get(id)??null,
  watchVerified:()=>()=>{},ensureVerified:async()=>{},
 });
 function Row({id}){const type=useVerifiedBadgeType(id);paints.push([id,type]);return React.createElement('Badge',{type})}
 let view;await Renderer.act(async()=>{view=Renderer.create(React.createElement(Row,{id:'a'}))});
 try{
  await Renderer.act(async()=>view.update(React.createElement(Row,{id:'b'})));
  await Renderer.act(async()=>view.update(React.createElement(Row,{id:'c'})));
  assert.ok(paints.filter(([id])=>id==='b').every(([,type])=>type===null));
  assert.ok(paints.filter(([id])=>id==='c').every(([,type])=>type==='blue'));
 }finally{await Renderer.act(async()=>view.unmount())}
});
test('public identity avatars reuse cached drawables without loading pulses or fade transitions',async()=>{
 const {Avatar}=load(new URL('../components/Avatar.tsx',import.meta.url).pathname,{
  '@/lib/localFirst/account':{localAccount:()=>null},'@/lib/localFirst/media':{localMedia:async()=>null,autoDownloadAllowed:async()=>false,resolveMedia:async()=>null},'@/components/BrandIcon':{BrandIonicons:'Icon'},'expo-image':{Image:'Image'},'expo-linear-gradient':{LinearGradient:'Gradient'},
  'react-native':{StyleSheet:{create:x=>x},Text:'Text',View:'View'},'@/components/VerifiedBadge':{VerifiedBadge:'VerifiedBadge'},
  '@/components/TimelineImage':{TimelineImage:'TimelineImage'},'@/lib/identity':{useAnonName:()=> 'Anon',generatedAvatarUrl:id=>'https://avatar/'+id},
  '@/lib/theme':{COLORS:{},GRADIENT_COLORS:['a','b'],useStyles:fn=>fn()},
 });
 let view;await Renderer.act(async()=>{view=Renderer.create(React.createElement(Avatar,{authorId:'a'}))});
 try{let image=view.root.findByType('TimelineImage');assert.equal(image.props.transition,0);assert.equal(image.props.cachePolicy,'memory-disk');
 await Renderer.act(async()=>view.update(React.createElement(Avatar,{authorId:'a',imageUrl:'https://photo'})));
 image=view.root.findByType('TimelineImage');assert.equal(image.props.uri,'https://photo');assert.equal(image.props.transition,0);
 }finally{await Renderer.act(async()=>view.unmount())}
});
