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
  const calls=[],navigation=[],opened=[];let resolve;
  const shared=value=>React.useRef({value}).current;
  const easing={cubic:1,quad:1,out:x=>x,inOut:x=>x};
  const {WhispersAi}=loadTsx(fileURLToPath(new URL('../components/WhispersAi.tsx',import.meta.url)),{
    'expo-router':{router:{push:value=>navigation.push(value)}},
    'react-native':{KeyboardAvoidingView:'Avoider',Modal:'Modal',Pressable:'Pressable',Text:'Text',View:'View',StyleSheet:{create:x=>x,absoluteFill:{}}},
    '@shopify/flash-list':{FlashList:({data,renderItem,ListEmptyComponent,ListFooterComponent})=>React.createElement('List',null,data.length?data.map((item,index)=>React.createElement(React.Fragment,{key:item.id},renderItem({item,index}))):ListEmptyComponent,ListFooterComponent)},
    'react-native-reanimated':{__esModule:true,default:{View:'AnimatedView'},Easing:easing,useSharedValue:shared,useAnimatedStyle:fn=>fn(),withTiming:x=>x,withSequence:x=>x,withRepeat:x=>x},
    'react-native-safe-area-context':{useSafeAreaInsets:()=>({bottom:0})},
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
  return {WhispersAi,calls,navigation,opened,answer:body=>resolve(body)};
}
test('post chat sends context once, opens wallet/source destinations and removes context',async()=>{
  const h=setup();let removed=0,tree;
  const original=console.error;console.error=()=>{};
  try{
    await Renderer.act(async()=>{tree=Renderer.create(React.createElement(h.WhispersAi,{open:true,showLauncher:false,postContext:{postId:id,excerpt:'Public text'},onRemovePostContext:()=>removed++,onOpenChange:value=>h.opened.push(value)}))});
    const send=tree.root.findByProps({accessibilityLabel:'Send'});
    await Renderer.act(async()=>{send.props.onPress();send.props.onPress()});
    assert.equal(h.calls.length,1);assert.equal(h.calls[0].context.postId,id);
    await Renderer.act(async()=>h.answer({ok:true,reply:'Here’s the idea ✨',actions:[{destination:'coins'}],sources:[{postId:id,excerpt:'Public text'}]}));
    const source=tree.root.findByProps({accessibilityLabel:'View source post 1'});
    await Renderer.act(async()=>source.props.onPress());
    assert.deepEqual(h.navigation[0],{pathname:'/whisper-detail',params:{postId:id}});assert.equal(h.opened.at(-1),false);
    const wallet=tree.root.findAllByType('Pressable').find(node=>node.findAllByType('Text').some(text=>React.Children.toArray(text.props.children).join('')==='Open Wallet ↗'));
    assert.ok(wallet);await Renderer.act(async()=>wallet.props.onPress());assert.equal(h.navigation.at(-1),'/coins');
    await Renderer.act(async()=>tree.root.findByProps({accessibilityLabel:'Remove post context'}).props.onPress());assert.equal(removed,1);
  }finally{if(tree)await Renderer.act(async()=>tree.unmount());console.error=original;}
});
