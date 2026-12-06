const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const load=require('./helpers/load-tsx.cjs');
const {authViewportLayout,authWireGeometry,AUTH_RIM_INSET}=load(path.join(__dirname,'../components/ui/authLayout.ts'),{});
const {borderlessPopupStyle,borderlessPopupStyles}=load(path.join(__dirname,'../lib/popupChrome.tsx'),{});
test('popup chrome drops an INHERITED border but keeps a declared rim and the clip geometry',()=>{
 /* This assertion used to demand that every directional border be forced to
    zero. That is what erased the logout pill's red rim — leaving only the
    interior gradient, the flat rectangular wash in the report — and it also
    removed the border geometry Android needs to clip a rounded view, which
    re-squared every rounded popup. The rule is narrower now:

      - a border the popup did NOT declare is stripped;
      - a border it DID declare (colour + width) is a rim and survives;
      - `outlineWidth` is always zeroed, because an outline is page chrome. */
 const inherited=Object.freeze({borderWidth:1,borderBottomWidth:2,backgroundColor:'white',borderRadius:24});
 assert.equal(borderlessPopupStyle(inherited).outlineWidth,0);
 /* No declared rim, no radius: nothing to clip, so the inherited border is gone. */
 const plain=Object.freeze({borderWidth:1,borderBottomWidth:2,backgroundColor:'white'});
 assert.equal(borderlessPopupStyle(plain).borderWidth,undefined);

 /* A declared rim is kept, and a rounded clip gains the geometry it needs. */
 const rim=Object.freeze({borderWidth:1,borderColor:'rgba(239,68,68,0.28)',borderRadius:12,overflow:'hidden'});
 const kept=borderlessPopupStyle(rim);
 assert.equal(kept.borderWidth,1);
 assert.equal(kept.borderColor,'rgba(239,68,68,0.28)');

 const card=Object.freeze({borderRadius:24,overflow:'hidden',backgroundColor:'white'});
 const clipped=borderlessPopupStyle(card);
 assert.equal(clipped.borderWidth,1,'a rounded clip gets border geometry on Android');
 assert.equal(clipped.borderRadius,24);

 /* Callback styles still resolve, and nothing is mutated. */
 const callback=borderlessPopupStyle(({pressed})=>({...rim,opacity:pressed?.5:1}));
 assert.equal(callback({pressed:true}).opacity,.5);
 const styles=borderlessPopupStyles({card:rim});
 assert.equal(styles.card.borderWidth,1);
 assert.equal(styles.card.borderRadius,12);
});
test('resting phone forms are immovable when they fit, keyboard and accessibility overflow stay reachable',()=>{
 assert.deepEqual(authViewportLayout(720,680,false,1),{scale:1,scrollEnabled:false});
 assert.deepEqual(authViewportLayout(720,780,false,1),{scale:1,scrollEnabled:true});
 assert.equal(authViewportLayout(480,780,false,1).scrollEnabled,true);
 assert.equal(authViewportLayout(720,780,false,1.5).scale,1);
 assert.equal(authViewportLayout(720,680,true,1).scrollEnabled,true);
});
test('rim curves and halos stay outside the form band on phone, tablet and landscape',()=>{
 for(const [w,h] of [[390,760],[360,640],[800,1100],[800,320]]){
  const {top,bottom}=authWireGeometry(w,h);
  const ys=d=>d.match(/-?\d+\.?\d*/g).map(Number).filter((_,i)=>i%2===1);
  assert.ok(Math.max(...ys(top))+4<AUTH_RIM_INSET);
  assert.ok(Math.min(...ys(bottom))-4>h-AUTH_RIM_INSET);
 }
});
test('auth shell locks the resting viewport and restores scrolling on keyboard show without remounting fields',async()=>{
 const React=require('react'),Renderer=require('react-test-renderer');global.IS_REACT_ACT_ENVIRONMENT=true;
 const listeners={};let removed=0;
 const {AuthShell}=load(path.join(__dirname,'../components/ui/AuthShell.tsx'),{
  'react-native':{View:'View',ScrollView:'ScrollView',KeyboardAvoidingView:'KeyboardAvoidingView',Platform:{OS:'android',select:(options)=>options.android??options.default},StyleSheet:{create:x=>x},useWindowDimensions:()=>({width:390,height:844,fontScale:1}),Keyboard:{addListener:(event,fn)=>(listeners[event]=fn,{remove:()=>removed++})}},
  'expo-status-bar':{StatusBar:'StatusBar'},'react-native-safe-area-context':{useSafeAreaInsets:()=>({top:24,bottom:24})},'./AuthBackground':{AuthBackground:'Background'},'./AuthGlass':{AuthGlass:({children})=>children},
 });
 let view;await Renderer.act(async()=>{view=Renderer.create(React.createElement(AuthShell,null,React.createElement('Field')))});
 try{
  await Renderer.act(async()=>{view.root.findByType('ScrollView').props.onLayout({nativeEvent:{layout:{height:844}}});view.root.findByProps({testID:'auth-column'}).props.onLayout({nativeEvent:{layout:{height:700}}});});
  assert.equal(view.root.findByType('ScrollView').props.scrollEnabled,false);
  assert.equal(view.root.findByType('ScrollView').props.overScrollMode,'never');
  assert.equal(view.root.findByType('KeyboardAvoidingView').props.behavior,undefined);
  const field=view.root.findByType('Field');await Renderer.act(async()=>listeners.keyboardDidShow());
  assert.equal(view.root.findByType('ScrollView').props.scrollEnabled,true);assert.equal(view.root.findByType('Field'),field);
  await Renderer.act(async()=>listeners.keyboardDidHide());assert.equal(view.root.findByType('ScrollView').props.scrollEnabled,false);
 }finally{await Renderer.act(async()=>view.unmount())}assert.equal(removed,2);
});
