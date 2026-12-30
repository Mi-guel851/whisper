import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createRequire} from 'node:module';
import path from 'node:path';
import {readFileSync} from 'node:fs';
const require=createRequire(import.meta.url),React=require('react'),Renderer=require('react-test-renderer'),load=require('./helpers/load-tsx.cjs');
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const file=name=>path.resolve(import.meta.dirname,'../components/ui/'+name);
const flatten=style=>Object.assign({},...[style].flat(Infinity).filter(x=>x&&typeof x==='object'));
let width=390;
class Value{constructor(value){this.value=value}interpolate(config){return config}setValue(v){this.value=v}}
const native={Keyboard:{addListener:()=>({remove(){}})},View:'View',Text:'Text',Pressable:'Pressable',ScrollView:'ScrollView',KeyboardAvoidingView:'KeyboardAvoidingView',useWindowDimensions:()=>({width,height:844}),StyleSheet:{create:s=>s,absoluteFill:{position:'absolute',top:0,left:0,right:0,bottom:0}},Platform:{select:x=>x.android},Animated:{View:'AnimatedView',Value,timing:()=>({start(){},stop(){}})},Easing:{out:x=>x,cubic:()=>{},quad:()=>{}}};
const {AUTH}=load(file('tokens.ts'),{'react-native':native});
const {authWireGeometry,authLayoutForWidth,AUTH_LAYOUT}=load(file('authLayout.ts'),{});
const theme={useStyles:make=>make(),COLORS:{text:'#fff',textSoft:'#fff',contrast:'#fff',border:'#fff'},GLASS:{tint:'dark'},GLASS_LEVELS:{},RADIUS:{md:12},GRADIENT_COLORS:['#22d3ee','#3b82f6','#a855f7'],GRADIENT_START:{x:0,y:0},GRADIENT_END:{x:1,y:1},FLAT_CONTROL:{},FLAT_TEXT:{},authPillShadow:()=>({})};
const darkChrome={solid:true,isLight:false,backgroundTop:'#050508',ctaColors:['#06b6d4','#8b5cf6'],ctaText:'#ffffff',accentColors:['#22d3ee','#a855f7'],cornerGlowTop:'rgba(14,116,144,0.28)',cornerGlowBottom:'rgba(126,34,206,0.24)',googleBackground:'#ffffff',googleText:'#111116',secondaryBorder:'rgba(255,255,255,0.22)'};
const lightChrome={...darkChrome,solid:false,isLight:true,backgroundTop:'#f7f8fc'};
async function mount(element){let view;await Renderer.act(async()=>{view=Renderer.create(element)});return view}
test('native column mirrors the redesign column: 24pt padding, 440 cap, 34 title at every width',()=>{
 const css=readFileSync(new URL('../../app/globals.css',import.meta.url),'utf8');
 assert.match(css,/--text-3xl:\s*1\.875rem/);assert.match(css,/--text-4xl:\s*2\.25rem/);
 assert.match(css,/@media \(max-width: 480px\) \{\s*\.auth-card-inner \{ padding: 1\.75rem 1\.25rem; \}\s*\.auth-title \{ font-size: var\(--text-3xl\); \}/);
 for(const size of [320,390,480,481,768,1024]){const layout=authLayoutForWidth(size);assert.equal(layout.columnPaddingX,24);assert.equal(layout.columnPaddingY,0);assert.equal(layout.titleSize,34)}
 assert.equal(AUTH_LAYOUT.columnMaxWidth,440);assert.equal(AUTH_LAYOUT.shellPaddingX,0);assert.equal(AUTH_LAYOUT.shellPaddingY,24);
});
test('shell keeps keyboard-safe scrolling, desktop column cap, safe insets and a dark status bar',async()=>{
 const {AuthShell}=load(file('AuthShell.tsx'),{'react-native':native,'expo-status-bar':{StatusBar:'StatusBar'},'react-native-safe-area-context':{useSafeAreaInsets:()=>({top:48,bottom:24})},'./AuthBackground':{AuthBackground:'Background'},'./AuthGlass':{AuthGlass:({children})=>children},'@/lib/useAuthChrome':{useAuthChrome:()=>darkChrome}});
 const view=await mount(React.createElement(AuthShell,null,React.createElement('Field')));
 try{const column=flatten(view.root.findByProps({testID:'auth-column'}).props.style);assert.equal(column.maxWidth,440);assert.equal(column.paddingHorizontal,24);const scroll=view.root.findByType('ScrollView');assert.equal(flatten(scroll.props.contentContainerStyle).paddingVertical,4);assert.equal(flatten(scroll.props.contentContainerStyle).justifyContent,'flex-start');const safe=flatten(view.root.findByType('KeyboardAvoidingView').props.style);assert.equal(safe.paddingTop,72);assert.equal(safe.paddingBottom,48);assert.equal(scroll.props.bounces,false);assert.equal(scroll.props.keyboardShouldPersistTaps,'handled');assert.equal(view.root.findByType('StatusBar').props.style,'light');assert.equal(view.root.findAllByType('Field').length,1)}finally{await Renderer.act(async()=>view.unmount())}
});
test('native title follows the web responsive scale and preserves readable line heights',async()=>{
 const {AuthHeading}=load(file('AuthParts.tsx'),{'react-native':native,'@/lib/theme':theme,'@/components/BrandIcon':{BrandIonicons:'Icon'},'./AuthIcons':{AuthIcon:'Icon'},'./AuthGlass':{useOnAuthSurface:()=>true},'@/lib/useAuthChrome':{useAuthChrome:()=>darkChrome},'expo-linear-gradient':{LinearGradient:'Gradient'}});
 const view=await mount(React.createElement(AuthHeading,{title:'Reset Password',subtitle:'Recovery text',size:AUTH.titleSizeLarge,align:'center'}));
 try{let title=view.root.findByProps({accessibilityRole:'header'});assert.equal(flatten(title.props.style).fontSize,34);assert.ok(Math.abs(flatten(title.props.style).lineHeight-36.72)<0.01);width=768;await Renderer.act(async()=>view.update(React.createElement(AuthHeading,{title:'Reset Password',size:AUTH.titleSizeLarge,align:'center'})));title=view.root.findByProps({accessibilityRole:'header'});assert.equal(flatten(title.props.style).fontSize,34)}finally{width=390;await Renderer.act(async()=>view.unmount())}
});
test('primary label precedes its arrow, loading labels remain visible, disabled taps are blocked and height can grow',async()=>{
 const {AuthButton}=load(file('AuthButton.tsx'),{'react-native':native,'@/lib/theme':theme,'@/lib/haptics':{vibrate:()=>{}},'@/components/BrandIcon':{BrandIonicons:'Icon'},'./AuthIcons':{AuthIcon:'AuthIcon',authIconForIon:()=> 'arrow-right'},'./GoogleMark':{GoogleMark:'GoogleMark'},'./useReducedMotion':{useReducedMotion:()=>true},'expo-linear-gradient':{LinearGradient:'Gradient'},'@/components/Spinner':{Spinner:'Spinner'},'@/lib/useAuthChrome':{useAuthChrome:()=>darkChrome}});
 let taps=0;const props={label:'Sign In',icon:'arrow-forward',onPress:()=>taps++};const view=await mount(React.createElement(AuthButton,props));
 try{const gradient=view.root.findByType('Gradient');assert.deepEqual(gradient.props.colors,['#06b6d4','#8b5cf6']);assert.deepEqual(gradient.props.start,{x:0,y:0.5});assert.deepEqual(gradient.props.end,{x:1,y:0.5});assert.deepEqual(gradient.children.filter(x=>typeof x!=='string').map(x=>x.type).slice(0,2),['Text','AuthIcon']);assert.equal(flatten(gradient.props.style).minHeight,56);assert.equal(flatten(gradient.props.style).height,undefined);view.root.findByType('Pressable').props.onPress();assert.equal(taps,1);await Renderer.act(async()=>view.update(React.createElement(AuthButton,{...props,loading:true,loadingLabel:'Signing in...'})));assert.equal(view.root.findByType('Pressable').props.disabled,true);assert.ok(view.root.findAllByType('Text').some(x=>x.props.children==='Signing in...'));assert.equal(view.root.findAllByType('AuthIcon').length,0)}finally{await Renderer.act(async()=>view.unmount())}
});
test('light chrome keeps both SVG rims in the measured content area; dark has no rims',async()=>{
 const timings=[],stops=[],effects=[];
 const svg={__esModule:true,default:'Svg',Defs:'Defs',LinearGradient:'SvgGradient',Path:'Path',RadialGradient:'RadialGradient',Rect:'Rect',Stop:'Stop'};
 const animated={createAnimatedComponent:c=>'Animated'+c};
 const {AuthBackground}=load(file('AuthBackground.tsx'),{'react-native':native,'expo-linear-gradient':{LinearGradient:'Gradient'},'react-native-safe-area-context':{useSafeAreaInsets:()=>({top:48,bottom:24})},'react-native-svg':svg,'react-native-reanimated':{__esModule:true,default:animated,Easing:{linear:'linear'},useSharedValue:value=>React.useRef({value}).current,useAnimatedProps:fn=>fn(),withTiming:(value,opts)=>{timings.push(opts.duration);return value},withRepeat:value=>value,cancelAnimation:value=>stops.push(value)},'@/lib/useFocusedAnimation':{useFocusedAnimation:(start,stop)=>React.useEffect(()=>{effects.push({start,stop});start();return stop},[start,stop])},'@/lib/useAuthChrome':{useAuthChrome:()=>lightChrome}});
 const view=await mount(React.createElement(AuthBackground));
 try{const background=view.root.findByProps({testID:'auth-rim-viewport'});const style=flatten(background.props.style);assert.equal(style.top,48);assert.equal(style.bottom,24);assert.equal(style.overflow,'hidden');await Renderer.act(async()=>background.props.onLayout({nativeEvent:{layout:{width:390,height:772}}}));const rim=view.root.findAllByType('Svg').find(x=>x.props.viewBox);assert.equal(rim.props.viewBox,'0 0 390 772');assert.equal(flatten(rim.props.style).top,0);const geometry=authWireGeometry(390,772);const wires= view.root.findAllByType('AnimatedPath');assert.deepEqual(wires.map(x=>x.props.d),[geometry.top,geometry.bottom]);assert.ok(timings.includes(6400)&&timings.includes(8200));assert.equal(style.position,'absolute');for(const effect of effects)effect.stop();assert.ok(stops.length>=2)}finally{await Renderer.act(async()=>view.unmount())}
});
test('password reveal preserves the web field inset/type and never enables secret-field caret effects',async()=>{
 let sparks=0;
 const {GlowInput}=load(file('GlowInput.tsx'),{'react-native':{...native,TextInput:'TextInput'},'@/components/BrandIcon':{BrandIonicons:'Icon'},'./AuthIcons':{AuthIcon:'AuthIcon',authIconForIon:()=> 'lock'},'@/lib/safeBlur':{BlurView:'BlurView'},'@/lib/blur':{BLUR_METHOD:'none'},'@/lib/theme':theme,'@/lib/emojiFit':{emojiSafeLineHeight:size=>size*1.4},'./AuthGlass':{useAuthControlBlurMethod:()=> 'none',useAuthFieldFill:()=>({dark:AUTH.inputRest,light:AUTH.inputRest})},'@/lib/keyboardLift':{emitInputFocus:()=>{}},'@/lib/typingCaret':{emitSparkAtCaret:()=>sparks++},'./useReducedMotion':{useReducedMotion:()=>false},'@/lib/useAuthChrome':{useAuthChrome:()=>darkChrome}});
 const view=await mount(React.createElement(GlowInput,{label:'Password',icon:'lock-closed-outline',hideLabel:true,value:'secret',secureTextEntry:true,onChangeText:()=>{}}));
 try{let input=view.root.findByType('TextInput');assert.equal(input.props.accessibilityLabel,'Password');assert.equal(input.props.numberOfLines,1);assert.equal(input.props.textAlignVertical,'center');assert.equal(flatten(input.props.style).lineHeight,24);assert.ok(view.root.findAllByType('Text').some(x=>x.props.children==='Password'));assert.equal(input.props.secureTextEntry,true);assert.equal(flatten(input.props.style).fontSize,16);await Renderer.act(async()=>view.root.findByProps({accessibilityLabel:'Show password'}).props.onPress());input=view.root.findByType('TextInput');assert.equal(input.props.secureTextEntry,false);input.props.onChangeText('new-secret');assert.equal(sparks,0);assert.equal(view.root.findAllByType('Pressable').filter(node=>node.props.accessibilityLabel==='Hide password').length,1)}finally{await Renderer.act(async()=>view.unmount())}
});

test('the full rim control-point hull stays below the status bar and above navigation',()=>{
 for(const [width,height] of [[320,600],[390,772],[720,280],[1,1],[768,1000]]){
  const geometry=authWireGeometry(width,height);
  for(const path of [geometry.top,geometry.bottom]){
   const numbers=path.match(/-?[0-9]+(?:\.[0-9]+)?/g).map(Number);
   for(let i=1;i<numbers.length;i+=2){assert.ok(numbers[i]>=0&&numbers[i]<=height,`${path} leaves ${height}px viewport`)}
  }
 }
});

test('dark background is flat #050508 with only static corner glows',async()=>{
 const svg={__esModule:true,default:'Svg',Defs:'Defs',LinearGradient:'SvgGradient',Path:'Path',RadialGradient:'RadialGradient',Rect:'Rect',Stop:'Stop'};
 const animated={createAnimatedComponent:c=>'Animated'+c};
 const {AuthBackground}=load(file('AuthBackground.tsx'),{'react-native':native,'expo-linear-gradient':{LinearGradient:'Gradient'},'react-native-safe-area-context':{useSafeAreaInsets:()=>({top:48,bottom:24})},'react-native-svg':svg,'react-native-reanimated':{__esModule:true,default:animated,Easing:{linear:'linear'},useSharedValue:value=>React.useRef({value}).current,useAnimatedProps:fn=>fn(),withTiming:value=>value,withRepeat:value=>value,cancelAnimation:()=>{}},'@/lib/useFocusedAnimation':{useFocusedAnimation:()=>{}},'@/lib/useAuthChrome':{useAuthChrome:()=>darkChrome}});
 const view=await mount(React.createElement(AuthBackground));
 try{
  const root=view.root.findByProps({testID:'auth-background'});
  assert.equal(flatten(root.props.style).backgroundColor,'#050508');
  assert.equal(view.root.findAllByProps({testID:'auth-rim-viewport'}).length,0,'no waves on dark');
  assert.equal(view.root.findAllByType('Gradient').length,0,'no wash on dark');
  const stops=view.root.findAllByType('Stop');
  assert.ok(stops.some(x=>x.props.stopColor==='#0e7490'&&x.props.stopOpacity===0.28),'cyan corner glow');
  assert.ok(stops.some(x=>x.props.stopColor==='#7e22ce'&&x.props.stopOpacity===0.24),'purple corner glow');
 }finally{await Renderer.act(async()=>view.unmount())}
});
