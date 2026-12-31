const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const React=require('react'),Renderer=require('react-test-renderer'),load=require('./helpers/load-tsx.cjs');
global.IS_REACT_ACT_ENVIRONMENT=true;
const file=p=>path.join(__dirname,'..',p);
function platform(reduced=false){
 const springs=[],timings=[],stops=[],delays=[];
 const native={Platform:{OS:'android'},AppState:{currentState:'active',addEventListener:()=>({remove(){}})},View:'View',Modal:'Modal',Pressable:'Pressable',ScrollView:'ScrollView',Text:'Text',StyleSheet:{create:x=>x,absoluteFill:{},flatten:style=>Array.isArray(style)?Object.assign({},...style.filter(Boolean).map(native.StyleSheet.flatten)):style??{}},useWindowDimensions:()=>({width:390,height:844})};
 const animated={createAnimatedComponent:Component=>React.forwardRef((props,ref)=>React.createElement(Component,{...props,style:props.style===undefined?undefined:[props.style].flat(Infinity),ref},props.children)),View:'AnimatedView'};
 const reanimated={__esModule:true,default:animated,ReduceMotion:{System:'system'},cancelAnimation:v=>stops.push(v),interpolateColor:(value,_input,output)=>output[value>=1?1:0],useSharedValue:value=>React.useRef({value}).current,useAnimatedStyle:fn=>fn(),withSpring:(value,config,complete)=>{springs.push({value,config,complete});return value},withTiming:(value,config,complete)=>{timings.push({value,config,complete});return value},withDelay:(delay,value)=>{delays.push(delay);return value},withSequence:(...values)=>values.at(-1),runOnUI:fn=>(...args)=>fn(...args),runOnJS:fn=>fn,measure:()=>({pageX:12,pageY:28,width:44,height:44}),useAnimatedRef:()=>React.useRef(Object.assign(()=>{},{current:null})).current};
 const motion=load(file('lib/motion.ts'),{'react-native-reanimated':reanimated,'./reducedMotion':{useReducedMotion:()=>reduced}});
 const {MOTION,MOTION_TIMING,MOTION_DISTANCE,MOTION_OPACITY_MS}=motion;
 const {SPRINGS}=load(file('lib/springs.ts'),{'./motion':motion});
 const origin={value:null};
 const mocks={'react-native':native,'react-native-reanimated':reanimated,'@/lib/springs':{SPRINGS,MOTION_DISTANCE,MOTION_OPACITY_MS},'@/lib/motion':motion,'@/lib/reducedMotion':{useReducedMotion:()=>reduced,getReducedMotion:()=>reduced},'@/lib/motionOrigin':{pressedOrigin:origin}};
 return{native,reanimated,mocks,springs,timings,stops,delays,origin,SPRINGS,MOTION,MOTION_TIMING};
}
async function mount(node){let view;await Renderer.act(async()=>{view=Renderer.create(node)});return view}
async function unmount(view){await Renderer.act(async()=>view.unmount())}
test('presets are the Material 3 Expressive scheme and native accessibility policy',()=>{
 const h=platform();
 for(const [kind,speed,damping,stiffness]of[['spatial','fast',33.94,800],['spatial','default',31.18,380],['spatial','slow',22.63,200],['effects','fast',123.29,3800],['effects','default',80,1600],['effects','slow',56.57,800]]){const s=h.MOTION[kind][speed];assert.equal(s.damping,damping);assert.equal(s.stiffness,stiffness);assert.equal(s.mass,1);assert.equal(s.overshootClamping,false);assert.equal(s.reduceMotion,'system')}
 assert.equal(h.SPRINGS.snappy,h.MOTION.spatial.fast,'legacy names map onto the scheme');
 assert.equal(h.SPRINGS.sheet,h.MOTION.spatial.default);
 assert.equal(h.MOTION_TIMING.reduced.duration,70);
});
test('presses preserve styles, long holds and callback order without another layout wrapper',async()=>{
 const h=platform(),calls=[];const {SpringPressable}=load(file('components/SpringPressable.tsx'),h.mocks);
 const view=await mount(React.createElement(SpringPressable,{style:({pressed})=>({opacity:pressed?.8:1,transform:[{translateX:4}]}),onPressIn:()=>calls.push('in'),onLongPress:()=>calls.push('hold'),onPressOut:()=>calls.push('out'),onPress:()=>calls.push('press')},'Send'));
 try{const host=view.root.findByType('Pressable');host.props.onPressIn({});host.props.onLongPress({});host.props.onPressOut({});host.props.onPress({});assert.deepEqual(calls,['in','hold','out','press']);assert.ok(h.springs.some(x=>x.value===.94&&x.config===h.MOTION.spatial.fast));assert.equal(h.origin.value,null,'a default press must not measure a pressedOrigin nobody consumes');assert.equal(view.root.findAllByType('AnimatedView').length,0);assert.equal(host.props.style({pressed:true})[0].opacity,.8)}finally{await unmount(view)}assert.ok(h.stops.length>=2);
});
test('disabled and reduce-motion buttons neither spring nor invoke disabled actions',async()=>{
 const h=platform(true);let calls=0;const {SpringPressable}=load(file('components/SpringPressable.tsx'),h.mocks);
 const view=await mount(React.createElement(SpringPressable,{disabled:true,onPress:()=>calls++}));try{const host=view.root.findByType('Pressable');host.props.onPressIn({});host.props.onPress({});assert.equal(calls,0);assert.equal(h.springs.length,0)}finally{await unmount(view)}
});
test('modal exit keeps its window until completion and immediately removes accessibility',async()=>{
 const h=platform();const {SpringModal}=load(file('components/SpringModal.tsx'),h.mocks);const view=await mount(React.createElement(SpringModal,{visible:true,transparent:true},React.createElement('Content')));
 try{await Renderer.act(async()=>view.update(React.createElement(SpringModal,{visible:false,transparent:true},React.createElement('Content'))));assert.equal(view.root.findAllByType('Modal').length,1);assert.equal(view.root.findByType('AnimatedView').props.importantForAccessibility,'no-hide-descendants');const close=h.springs.findLast(x=>x.value===0);await Renderer.act(async()=>close.complete(true));assert.equal(view.root.findAllByType('Modal').length,0)}finally{await unmount(view)}
});
test('an old close completion cannot dismiss a rapidly reopened modal',async()=>{
 const h=platform();const {SpringModal}=load(file('components/SpringModal.tsx'),h.mocks);const view=await mount(React.createElement(SpringModal,{visible:true}));
 try{await Renderer.act(async()=>view.update(React.createElement(SpringModal,{visible:false})));const stale=h.springs.findLast(x=>x.value===0);await Renderer.act(async()=>view.update(React.createElement(SpringModal,{visible:true})));await Renderer.act(async()=>stale.complete(true));assert.equal(view.root.findAllByType('Modal').length,1)}finally{await unmount(view)}
});
test('modal reduce-motion uses opacity without scale or travel',async()=>{
 const h=platform(true);const {SpringModal}=load(file('components/SpringModal.tsx'),h.mocks);const view=await mount(React.createElement(SpringModal,{visible:true}));try{assert.equal(h.springs.length,0);assert.equal(h.timings[0].config.duration,70);assert.deepEqual(h.mocks['react-native'].StyleSheet.flatten(view.root.findByType('AnimatedView').props.style).transform,[])}finally{await unmount(view)}
});
test('native morph exit transitions down at full scale instead of shrinking to source',async()=>{
 const h=platform(),NativeView=React.forwardRef((props,ref)=>{React.useImperativeHandle(ref,()=>({measureInWindow:callback=>callback(50,100,100,100)}));return React.createElement('View',props,props.children)});
 let originMeasurements=0;const originRef={current:{measureInWindow:callback=>{originMeasurements++;callback(10,20,2,2)}}};
 const mocks={...h.mocks,'react-native':{...h.native,View:NativeView}};
 const {MorphSheet}=load(file('components/MorphSheet.tsx'),mocks);
 const view=await mount(React.createElement(MorphSheet,{visible:true,originRef},'Popup'));
 try{
  const host=view.root.findAllByType('View').find(node=>typeof node.props.onLayout==='function');
  await Renderer.act(async()=>host.props.onLayout({}));
  await Renderer.act(async()=>view.update(React.createElement(MorphSheet,{visible:true,originRef},'Popup')));
  await Renderer.act(async()=>view.update(React.createElement(MorphSheet,{visible:false,originRef},'Popup')));
  await Renderer.act(async()=>view.update(React.createElement(MorphSheet,{visible:false,originRef},'Popup')));
  const animated=view.root.findAllByType('AnimatedView').find(node=>h.native.StyleSheet.flatten(node.props.style).transform);
  const style=h.native.StyleSheet.flatten(animated.props.style),transform=style.transform;
  assert.equal(transform.find(item=>'scaleX'in item).scaleX,1,JSON.stringify({transform,springs:h.springs,originMeasurements}));
  assert.equal(transform.find(item=>'scaleY'in item).scaleY,1);
  assert.equal(transform.find(item=>'translateX'in item).translateX,0);
  assert.ok(transform.find(item=>'translateY'in item).translateY>=96,'exit travels down');
 }finally{await unmount(view)}
});
test('a modal layout seats the morph panel even when window measurement returns zero',async()=>{
 const h=platform(),NativeView=React.forwardRef((props,ref)=>{React.useImperativeHandle(ref,()=>({measureInWindow:callback=>callback(0,0,0,0)}));return React.createElement('View',props,props.children)});
 const mocks={...h.mocks,'react-native':{...h.native,View:NativeView}};
 const {MorphSheet}=load(file('components/MorphSheet.tsx'),mocks);
 const view=await mount(React.createElement(MorphSheet,{visible:true},'Popup'));
 try{
  const host=view.root.findAllByType('View').find(node=>typeof node.props.onLayout==='function');
  await Renderer.act(async()=>host.props.onLayout({nativeEvent:{layout:{width:320,height:480}}}));
  assert.ok(h.springs.some(item=>item.value===1),'a real layout size starts the entrance spring');
  assert.ok(view.root.findAllByType('AnimatedView').some(node=>String(node.props.children).includes('Popup')),'the panel content is present');
 }finally{await unmount(view)}
});
test('one accessibility listener serves many consumers and cleans up after the last',async()=>{
 let added=0,removed=0,queried=0,change;const {useReducedMotion}=load(file('lib/reducedMotion.ts'),{'react-native':{AccessibilityInfo:{addEventListener:(_name,fn)=>{added++;change=fn;return{remove:()=>removed++}},isReduceMotionEnabled:async()=>{queried++;return false}}}});
 function Consumer(){return React.createElement('Preference',{reduced:useReducedMotion()})}
 const view=await mount(React.createElement(React.Fragment,null,...Array.from({length:24},(_,i)=>React.createElement(Consumer,{key:i}))));try{assert.equal(added,1);assert.equal(queried,1);assert.ok(view.root.findAllByType('Preference').every(x=>x.props.reduced===false));await Renderer.act(async()=>change(true));assert.ok(view.root.findAllByType('Preference').every(x=>x.props.reduced===true))}finally{await unmount(view)}assert.equal(removed,1);
});
test('recycled feed rows do not replay off-page or refreshed entrances',async()=>{
 const h=platform();const {useFirstFeedEntrance}=load(file('components/FirstFeedEntrance.tsx'),h.mocks);const scope={first:null,played:new Set()},ids=Array.from({length:8},(_,i)=>String(i));function Row({id}){return React.createElement('Row',{style:useFirstFeedEntrance(id,scope,ids)})}
 const view=await mount(React.createElement(Row,{id:'0'}));try{assert.equal(h.delays.length,1);await Renderer.act(async()=>view.update(React.createElement(Row,{id:'40'})));assert.equal(h.delays.length,1);await Renderer.act(async()=>view.update(React.createElement(Row,{id:'0'})));assert.equal(h.delays.length,1);await Renderer.act(async()=>view.update(React.createElement(Row,{id:'1'})));assert.equal(h.delays.length,2);assert.equal(h.delays[1],55)}finally{await unmount(view)}
});
test('conditionally removed modals retain their exit through nested presence boundaries',async()=>{
 const h=platform();const {SpringModal,MotionPresence}=load(file('components/SpringModal.tsx'),h.mocks);
 function Host({open}){return React.createElement(MotionPresence,null,open&&React.createElement(MotionPresence,null,React.createElement(SpringModal,{visible:true})))}
 const view=await mount(React.createElement(Host,{open:true}));try{await Renderer.act(async()=>view.update(React.createElement(Host,{open:false})));assert.equal(view.root.findAllByType('Modal').length,1);const close=h.springs.findLast(x=>x.value===0);await Renderer.act(async()=>close.complete(true));assert.equal(view.root.findAllByType('Modal').length,0)}finally{await unmount(view)}
});
test('bottom sheets travel on one shared spring and finish their exit from it',async()=>{
 const h=platform();let seated=0,closed=0,closes=0,height=0;
 const {Sheet}=load(file('components/Sheet.tsx'),{...h.mocks,'@/components/PopupBackdrop':{PopupBackdrop:'PopupBackdrop'},'./TypingSparks':{__esModule:true,default:'Sparks'},'@/components/BrandIcon':{BrandIonicons:'Icon'},'@/components/SpringPressable':{SpringPressable:'Pressable'},'@/components/SpringModal':{usePresentation:()=>null},'@/components/MorphSheet':{MorphSheet:'Morph'},'@/components/NativeSheet':{NativeSheet:React.forwardRef((props,ref)=>{React.useImperativeHandle(ref,()=>({seat:()=>{height=1;props.onSeated?.()},close:()=>props.onClosed()}));const{onSeated,onClosed,onClose,...rest}=props;global.__sheet={onSeated,onClosed,onClose,props:rest};return React.createElement('NativeSheet',rest,rest.children)})},'react-native-gesture-handler':{GestureHandlerRootView:'GestureRoot',Pressable:'Pressable'},'react-native-safe-area-context':{useSafeAreaInsets:()=>({top:24,bottom:16})},'@/components/KeyboardShift':{KeyboardShift:'KeyboardShift'},'@/lib/reducedMotion':{useReducedMotion:()=>false},'@/lib/theme':{COLORS:{surfaceSolid:'#111',muted:'#999'},GLASS:{},RADIUS:{},popupShadow:()=>({}),useStyles:()=>({})}});
 const view=await mount(React.createElement(Sheet,{visible:true,scroll:true,onClose:()=>closes++,onDismiss:()=>closed++},'Transfer'));
 try{
  /* The panel is present, the content is mounted and the scroll body exists
     before any motion: opening is a style change, not a mount. */
  assert.equal(view.root.findAllByType('NativeSheet').length,1);
  assert.equal(view.root.findAllByType('ScrollView').length>=1,true,'the scroll body is a real scroll view');
  assert.equal(global.__sheet.props.dismissable,true);
  assert.equal(global.__sheet.props.backdropOpacity,undefined,'sheet uses the single scrim token default, no stacked dim');
  /* Closing keeps the panel and its content until the surface reports done. */
  await Renderer.act(async()=>view.update(React.createElement(Sheet,{visible:false,onClose:()=>closes++,onDismiss:()=>closed++},null)));
  assert.equal(view.root.findAllByType('NativeSheet').length,1,'retained through the exit');
  const flat=(node)=>{const out=[];const walk=n=>{if(n==null)return;if(typeof n==='string'||typeof n==='number'){out.push(n);return}if(Array.isArray(n)){n.forEach(walk);return}if(typeof n==='object')walk(n.props?.children)};walk(node);return out.join('|')};
  assert.match(flat(view.root.findAllByType('NativeSheet')[0].props.children),/Transfer/,'the frame survives the slide out');
  assert.equal(closed,0,'nothing has finished yet');
  await Renderer.act(async()=>global.__sheet.onClosed());
  assert.equal(closed,1,'the surface finish is the dismissal callback');
  assert.equal(view.root.findAllByType('NativeSheet').length,0,'and only then is the panel unmounted');
  /* Reopening after a completed exit seats a fresh panel. */
  await Renderer.act(async()=>view.update(React.createElement(Sheet,{visible:true,onClose:()=>closes++},'Reopened')));
  assert.equal(view.root.findAllByType('NativeSheet').length,1);
 }finally{await unmount(view)}
});
test('like confirmation springs to 1.3 with rotation only on the false-to-true edge',async()=>{
 const h=platform();const {SpringPressable}=load(file('components/SpringPressable.tsx'),h.mocks);const view=await mount(React.createElement(SpringPressable,{springLike:false,accessibilityLabel:'Like'}));
 try{assert.equal(h.springs.length,0);await Renderer.act(async()=>view.update(React.createElement(SpringPressable,{springLike:true,accessibilityLabel:'Remove like'})));assert.ok(h.springs.some(x=>x.value===1.3));assert.ok(h.springs.some(x=>x.value===8));const count=h.springs.length;await Renderer.act(async()=>view.update(React.createElement(SpringPressable,{springLike:true,accessibilityLabel:'Remove like'})));assert.equal(h.springs.length,count)}finally{await unmount(view)}
});

test('every public-feed AI action has visible sparkle geometry',async()=>{
 const {PostActionIcon}=load(file('components/feed/PostActionIcon.tsx'),{'react-native-svg':{__esModule:true,default:'Svg',Path:'Path',Circle:'Circle',Line:'Line'}});
 const view=await mount(React.createElement(PostActionIcon,{name:'sparkles-outline',color:'#8b5cf6'}));
 try{assert.ok(view.root.findAllByType('Path').length>0,'the action must not be an empty SVG')}finally{await unmount(view)}
});


test('Android tabs give native touch feedback without measuring a popup origin',async()=>{
 const h=platform();const {SpringPressable}=load(file('components/SpringPressable.tsx'),h.mocks);
 const view=await mount(React.createElement(SpringPressable,{accessibilityRole:'tab',onPress:()=>{}},'Inbox'));
 try{const target=view.root.findByType('Pressable');assert.equal(target.props.android_ripple.foreground,true);
 target.props.onPressIn({});assert.equal(h.origin.value,null);assert.ok(h.springs.length>0);
 }finally{await unmount(view)}
});

test('a modal mounted closed rewinds before its first presentation spring', async () => {
 const h=platform(),fs=require('node:fs');
 const source=fs.readFileSync(path.join(__dirname,'..','components/SpringModal.tsx'),'utf8');
 assert.match(source,/if \(shown && !everShown\.current\) \{ everShown\.current = true; progress\.value = 0; \}/);
 assert.match(source,/motion === "page" \? MOTION\.spatial\.slow : MOTION\.spatial\.default/);
 const {SpringModal}=load(file('components/SpringModal.tsx'),h.mocks);
 const view=await mount(React.createElement(SpringModal,{visible:false},React.createElement('Content')));
 try{
  await Renderer.act(async()=>view.update(React.createElement(SpringModal,{visible:true},React.createElement('Content'))));
  const open=h.springs.findLast(x=>x.value===1);
  assert.ok(open,'the first open must animate to 1');
  assert.equal(open.config,h.MOTION.spatial.default);
 }finally{await unmount(view)}
});

test('morph, sheet and fade popups enter on default spatial, exit on fast spatial', () => {
 const fs=require('node:fs'),source=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
 assert.match(source('components/MorphSheet.tsx'),/withSpring\(visible \? 1 : 0, visible \? MOTION\.spatial\.default : MOTION\.spatial\.fast, done\)/);
 assert.match(source('lib/popupAnim.ts'),/withSpring\(visible \? 1 : 0, visible \? MOTION\.spatial\.default : MOTION\.spatial\.fast, done\)/);
 assert.match(source('components/NativeSheet.tsx'),/withSpring\(open \? 0 : 1, open \? MOTION\.spatial\.default : MOTION\.spatial\.fast, \(done\) =>/);
});

test('recordOrigin opt-in measures the pressed origin on press-in',async()=>{
 const h=platform(),calls=[];const {SpringPressable}=load(file('components/SpringPressable.tsx'),h.mocks);
 const view=await mount(React.createElement(SpringPressable,{recordOrigin:true,onPress:()=>calls.push('press')},'Open'));
 try{const host=view.root.findByType('Pressable');host.props.onPressIn({});assert.equal(h.origin.value.x,12);assert.equal(h.origin.value.y,28);host.props.onPress({});assert.deepEqual(calls,['press'])}finally{await unmount(view)}
});
