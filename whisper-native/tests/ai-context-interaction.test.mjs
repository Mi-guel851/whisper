import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require=createRequire(import.meta.url);
const React=require('react'), Renderer=require('react-test-renderer');
const loadTsx=require('./helpers/load-tsx.cjs');
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const id='11111111-1111-4111-8111-111111111111';
function setup(){
  const calls=[],navigation=[],opened=[],scrollEvents=[],keyboardListeners=new Map();const env={height:844,width:390};let resolve;
  const shared=value=>React.useRef({value}).current;
  const easing={cubic:1,quad:1,out:x=>x,inOut:x=>x};
  const {WhispersAi}=loadTsx(fileURLToPath(new URL('../components/WhispersAi.tsx',import.meta.url)),{
    'expo-router':{router:{push:value=>navigation.push(value)}},
    'react-native':{Keyboard:{metrics:()=>undefined,addListener:(name,fn)=>{keyboardListeners.set(name,fn);return{remove(){if(keyboardListeners.get(name)===fn)keyboardListeners.delete(name)}}}},Platform:{OS:'android'},useWindowDimensions:()=>env,Modal:'Modal',Pressable:'Pressable',Text:'Text',View:'View',StyleSheet:{create:x=>x,absoluteFill:{}}},
    '@shopify/flash-list':{FlashList:React.forwardRef(({data,renderItem,ListEmptyComponent,ListFooterComponent,...props},ref)=>{React.useImperativeHandle(ref,()=>({scrollToEnd:()=>scrollEvents.push('end'),scrollToIndex:args=>{scrollEvents.push(args);return Promise.resolve()}}));return React.createElement('List',props,data.length?data.map((item,index)=>React.createElement(React.Fragment,{key:item.id},renderItem({item,index}))):ListEmptyComponent,ListFooterComponent)})},
    'react-native-reanimated':{__esModule:true,default:{View:'AnimatedView'},Easing:easing,useSharedValue:shared,useAnimatedStyle:fn=>fn(),withTiming:x=>x,withSequence:x=>x,withRepeat:x=>x},
    'react-native-safe-area-context':{useSafeAreaInsets:()=>({top:30,bottom:0})},
    'expo-linear-gradient':{LinearGradient:'Gradient'},
    '@/components/KeyboardShift':{KeyboardShift:'KeyboardShift'},
    '@/components/ui/SparkTextInput':{SparkTextInput:'Input'},
    '@/components/BrandIcon':{BrandIonicons:'Icon'},
    '@/lib/blur':{popupScrim:()=> '#0008'},
    '@/lib/theme':{COLORS:{},FILLS:[],GLASS:{},GRADIENT_COLORS:['blue','purple'],RADIUS:{},useStyles:fn=>fn()},
    '@/components/WhispersAiLauncher':{WhispersAiLauncher:'Launcher'},
    '@/lib/haptics':{vibrate(){}},'@/lib/errors':{safeErrorMessage:(_,fallback)=>fallback},
    '@/lib/whispersAi':{AI_LIMITS:{MAX_QUESTION_CHARS:500},QUICK_QUESTIONS:['How do coins work?'],askWhispersAi:input=>{calls.push(input);return new Promise(done=>{resolve=done})}},
  });
  return {WhispersAi,calls,navigation,opened,env,scrollEvents,keyboardListeners,answer:body=>resolve(body)};
}
test('post chat sends context once, opens wallet/source destinations and removes context',async()=>{
  const h=setup();let removed=0,tree;
  const original=console.error;console.error=()=>{};
  try{
    await Renderer.act(async()=>{tree=Renderer.create(React.createElement(h.WhispersAi,{open:true,showLauncher:false,postContext:{postId:id,excerpt:'Public text'},onRemovePostContext:()=>removed++,onOpenChange:value=>h.opened.push(value)}))});
    const send=tree.root.findByProps({accessibilityLabel:'Send'});
    await Renderer.act(async()=>{send.props.onPress();send.props.onPress()});
    assert.equal(h.calls.length,1);assert.equal(h.calls[0].context.postId,id);
    await Renderer.act(async()=>h.answer({ok:true,reply:'Here’s the idea ✨',actions:[{destination:'coins'}],sources:[{postId:id,excerpt:'Public text',author:'@mfoniso',likes:12,replies:3,rank:1,ranking:'trending'}]}));
    assert.equal(h.scrollEvents.at(-1).index,1);assert.equal(h.scrollEvents.at(-1).viewPosition,0);
    const source=tree.root.findByProps({accessibilityLabel:'Open post by @mfoniso'});
    await Renderer.act(async()=>source.props.onPress());
    assert.deepEqual(h.navigation[0],{pathname:'/whisper-detail',params:{postId:id}});assert.equal(h.opened.at(-1),false);
    const wallet=tree.root.findAllByType('Pressable').find(node=>node.findAllByType('Text').some(text=>React.Children.toArray(text.props.children).join('')==='Open Wallet ↗'));
    assert.ok(wallet);await Renderer.act(async()=>wallet.props.onPress());assert.equal(h.navigation.at(-1),'/coins');
    await Renderer.act(async()=>tree.root.findByProps({accessibilityLabel:'Remove post context'}).props.onPress());assert.equal(removed,1);
  }finally{if(tree)await Renderer.act(async()=>tree.unmount());console.error=original;}
});

test('keyboard-aware AI layout keeps one viewport and explicit message separators',async()=>{
  const h=setup();let tree;const saved=console.error;console.error=()=>{};
  try{
    await Renderer.act(async()=>tree=Renderer.create(React.createElement(h.WhispersAi,{open:true,showLauncher:false})));
    assert.ok(tree.root.findAllByType('Text').some(node=>node.props.children==='Your anonymous companion'));
    const list=tree.root.findByType('List');assert.equal(typeof list.props.ItemSeparatorComponent,'function');assert.equal(list.props.contentContainerStyle.gap,undefined);
    const panel=()=>tree.root.findAllByType('AnimatedView').find(node=>Array.isArray(node.props.style)&&node.props.style.some(style=>style&&typeof style.height==='number'));
    assert.equal(panel().props.style.at(-1).height,680);
    await Renderer.act(async()=>h.keyboardListeners.get('keyboardDidShow')({endCoordinates:{screenY:510,height:334}}));
    assert.equal(panel().props.style.at(-1).height,456);assert.equal(tree.root.findAllByType('KeyboardShift').length,0);
    await Renderer.act(async()=>h.keyboardListeners.get('keyboardDidHide')());assert.equal(panel().props.style.at(-1).height,680);
  }finally{if(tree)await Renderer.act(async()=>tree.unmount());console.error=saved;assert.equal(h.keyboardListeners.size,0)}
});
test('native author cards show three references initially and expand without growing the answer bubble',async()=>{
  const {AiPostSources}=loadTsx(fileURLToPath(new URL('../components/AiPostSources.tsx',import.meta.url)),{
    'react-native':{Pressable:'Pressable',Text:'Text',View:'View',StyleSheet:{create:x=>x,hairlineWidth:1}},
    '@/lib/theme':{COLORS:{},FILLS:[],useStyles:fn=>fn()},
  });
  const sources=Array.from({length:6},(_,i)=>({postId:`11111111-1111-4111-8111-11111111111${i}`,excerpt:'A public post',author:`@author${i}`,rank:i+1,ranking:'trending',likes:10+i}));
  let tree;const saved=console.error;console.error=()=>{};
  try{
    await Renderer.act(async()=>tree=Renderer.create(React.createElement(AiPostSources,{sources,onOpen(){}})));
    assert.equal(tree.root.findAllByType('Pressable').filter(node=>node.props.accessibilityLabel?.startsWith('Open post by')).length,3);
    assert.ok(tree.root.findAllByType('Text').some(node=>node.props.children==='#1 · @author0'));
    const more=tree.root.findAllByType('Pressable').find(node=>node.props.accessibilityState?.expanded===false);
    await Renderer.act(async()=>more.props.onPress());assert.equal(tree.root.findAllByType('Pressable').filter(node=>node.props.accessibilityLabel?.startsWith('Open post by')).length,6);
  }finally{if(tree)await Renderer.act(async()=>tree.unmount());console.error=saved}
});
