const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const React=require('react'),Renderer=require('react-test-renderer'),load=require('./helpers/load-tsx.cjs');
global.IS_REACT_ACT_ENVIRONMENT=true;const file=p=>path.join(__dirname,'..',p),root=path.resolve(__dirname,'../..');
async function mount(node){let view;await Renderer.act(async()=>{view=Renderer.create(node)});return view}const unmount=view=>Renderer.act(async()=>view.unmount());
const geometry=load(file('lib/messageMenuLayout.ts'),{});
test('context menus reserve disjoint safe-area bands across phone sizes and long messages',()=>{
 for(const width of [280,320,390,430,768])for(const height of [260,480,640,844,1200])for(const messageHeight of [32,80,240,800,1800])for(const y of [-20,40,height/2,height-40])for(const mine of [false,true]){
  const layout=geometry.calculateMessageMenuLayout({screenWidth:width,screenHeight:height,safeTop:32,safeBottom:24,anchor:{x:mine?width-240:12,y,width:220,height:messageHeight},mine,cardContentHeight:480});assert.ok(layout);
  for(const f of [layout.clone,layout.pill,layout.card]){assert.ok(f.left>=12);assert.ok(f.left+f.width<=width-12+.01);assert.ok(f.top>=38);assert.ok(f.top+f.height<=height-32+.01);assert.ok(f.height>0)}
  assert.ok(layout.pill.top+layout.pill.height<=layout.clone.top);assert.ok(layout.clone.top+layout.clone.height<=layout.card.top);
  assert.equal(layout.cloneScrollable,messageHeight>layout.clone.height+.5);
 }
 assert.equal(geometry.calculateMessageMenuLayout({screenWidth:390,screenHeight:844,safeTop:24,safeBottom:24,anchor:{x:NaN,y:10,width:100,height:30},mine:true,cardContentHeight:400}),null);
});
test('dismissal retains the selected bubble and its frame instead of switching to the bottom fallback',async()=>{
 let height=844,closed=0,exit;const progress={value:1};
 const {MessageActionMenu}=load(file('components/chat/MessageActionMenu.tsx'),{
  'react-native':{View:'View',Text:'Text',ScrollView:'ScrollView',Platform:{OS:'android'},BackHandler:{addEventListener:()=>({remove(){}})},StyleSheet:{create:x=>x,absoluteFill:{}},useWindowDimensions:()=>({width:390,height})},
  'react-native-reanimated':{__esModule:true,default:{View:'AnimatedView'},useAnimatedStyle:fn=>fn(),useSharedValue:value=>React.useRef({value}).current,withSpring:value=>value,withTiming:value=>value},'react-native-safe-area-context':{useSafeAreaInsets:()=>({top:24,bottom:20})},
  '@/lib/popupAnim':{usePopupFade:(_visible,_wait,callback)=>(exit=callback,{mounted:true,progress})},'@/lib/reducedMotion':{useReducedMotion:()=>false},'@/lib/springs':{MOTION_DISTANCE:{modal:.86}},'@/lib/bubbleContrast':{readableBubble:()=>({colors:['white']})},'@/lib/bubbleStyleCore':{bubbleStyleForTheme:()=>({colors:['white']})},'@/components/BrandIcon':{BrandIonicons:'Icon'},'@/lib/safeBlur':{BlurView:'Blur'},'@/lib/blur':{BLUR_METHOD:'none',BLUR_REDUCTION:4},'@/components/SpringPressable':{SpringPressable:'Pressable'},'@/lib/haptics':{vibrate(){}},'@/components/chat/AnimatedEmoji':{__esModule:true,default:'Emoji'},'expo-image':{Image:{prefetch:async()=>[]}},'@/lib/theme':{CHAT:{canvas:'white'},COLORS:{text:'#111',muted:'#777',surfaceSolid:'white'},FILLS:[],GLASS:{tint:'light'},RADIUS:{pill:999},useStyles:fn=>fn()},'@/lib/bubbleStyle':{BUBBLE_STYLES:[]},
 });
 const props={visible:true,mine:true,pinned:false,canDelete:true,canSaveSticker:false,bubbleStyleId:'aurora',anchor:{x:120,y:350,width:240,height:90},clone:React.createElement('SelectedClone',null,'The complete selected message'),onClose:()=>closed++,onExitComplete(){},onReact(){},onReply(){},onForward(){},onCopy(){},onPin(){},onBubbleStyle(){},onDeleteForMe(){},onDeleteForEveryone(){},onSaveSticker(){}};
 const view=await mount(React.createElement(MessageActionMenu,props));const frame=()=>view.root.findAllByType('AnimatedView').find(n=>n.props.testID==='message-menu-preview').props.style[1];
 try{const original={...frame()};height=480;await Renderer.act(async()=>view.update(React.createElement(MessageActionMenu,{...props,visible:false,anchor:null,clone:null})));assert.equal(view.root.findAllByType('SelectedClone').length,1);assert.deepEqual(frame(),original);assert.equal(view.root.findByProps({testID:'message-action-menu'}).props.pointerEvents,'none');assert.equal(typeof exit,'function');assert.equal(closed,0)}finally{await unmount(view)}
});
test('popup completion fires once and cannot close a rapidly reopened presentation',async()=>{
 const animations=[];let completed=0;const {usePopupFade}=load(file('lib/popupAnim.ts'),{'react-native':{AppState:{addEventListener:()=>({remove(){}})}},'react-native-reanimated':{cancelAnimation(){},runOnJS:fn=>fn,useAnimatedStyle:fn=>fn(),useSharedValue:value=>React.useRef({value}).current,withSpring:(value,_config,done)=>(animations.push({value,done}),value),withTiming:(value,_config,done)=>(animations.push({value,done}),value)},'./springs':{SPRINGS:{sheet:{}},MOTION_DISTANCE:{modal:.86},MOTION_OPACITY_MS:70},'./reducedMotion':{useReducedMotion:()=>false}});
 function Probe({open}){return React.createElement('Probe',{state:usePopupFade(open,false,()=>completed++)})}const view=await mount(React.createElement(Probe,{open:true}));
 try{await Renderer.act(async()=>view.update(React.createElement(Probe,{open:false})));const stale=animations.at(-1);await Renderer.act(async()=>view.update(React.createElement(Probe,{open:true})));await Renderer.act(async()=>stale.done(true));assert.equal(completed,0);assert.equal(view.root.findByType('Probe').props.state.mounted,true);await Renderer.act(async()=>view.update(React.createElement(Probe,{open:false})));const end=animations.at(-1);await Renderer.act(async()=>{end.done(true);end.done(true)});assert.equal(completed,1);assert.equal(view.root.findByType('Probe').props.state.mounted,false)}finally{await unmount(view)}
});
const search=load(path.join(root,'shared/settingsSearch.ts'),{});
test('settings search is case/accent insensitive and covers moved appearance, privacy and language controls',()=>{assert.ok(search.settingsSectionMatch('DARK','Appearance'));assert.ok(search.settingsSectionMatch('thème','Appearance'));assert.ok(search.settingsSectionMatch('translation country','Language & region'));assert.ok(search.settingsSectionMatch('privacy policy','Help & legal'));assert.ok(search.settingsSectionMatch('password','Account'));assert.equal(search.settingsSectionMatch('not a setting','Appearance'),false)});
test('compact profile panels preserve credentials and defer all writes until the contact panel is submitted',async()=>{
 const writes=[];let consent=0;const router={replace(){},push(){}};
 const client={from(){let unique=false;return {select(){return this},eq(){return this},neq(){unique=true;return this},maybeSingle:async()=>({data:unique?null:{username:'member',country_code:'NG',profile_completed:false}}),update(value){writes.push(value);return {eq:async()=>({error:null})}}}},auth:{updateUser:async value=>(writes.push(value),{error:null})}};
 const Screen=load(file('app/complete-profile.tsx'),{
 'expo-linear-gradient':{LinearGradient:'Gradient'},'expo-router':{useRouter:()=>router},'react-native':{Keyboard:{dismiss(){}},StyleSheet:{create:x=>x},View:'View',Text:'Text',TextInput:'TextInput'},
 '@/components/auth/PasswordStrength':{PasswordStrength:'Strength'},'@/lib/passwordStrength':{checkPassword:value=>({valid:value.length>=8})},'@/components/SpringPressable':{SpringPressable:'Pressable'},'@/components/Spinner':{Spinner:'Spinner'},'@/components/skeleton/primitives':{SkeletonBox:'SkeletonBox',SkeletonPulseProvider:({children})=>children},'@/components/ui/CountryPickerSheet':{CountryPickerSheet:()=>null},'@/components/ui':{AUTH:{},AuthShell:({children})=>children,AuthBrand:'Brand',AuthButton:'Button',AuthHeading:'Heading',GlowInput:'Input',AuthLinkPreview:'LinkPreview'},'@/components/ui/AuthIcons':{AuthIcon:'Icon'},'@/lib/countries':{COUNTRIES:[{code:'NG',name:'Nigeria',dialCode:'+234'}],countryNameFromCode:()=> 'Nigeria',flagFromCode:()=> 'NG'},'@/lib/consent':{hasCurrentConsent:async()=>false,grantConsent:async()=>(consent++,true)},'@/lib/feed':{apiBase:()=>''},'@/lib/profile':{validateUsername:()=>null,rememberProfileComplete:async()=>{}},'@/lib/supabase':{supabase:client},'@/lib/session':{useSession:()=>({userId:'me',session:{access_token:'test'}})},'@/lib/toast':{useToast:()=>({showToast(){}})},'@/lib/theme':{useStyles:fn=>fn()},'@/lib/errors':{safeErrorMessage:(_e,f)=>f,rawErrorText:()=>''},'@/components/UsernameAvailability':{UsernameAvailability:()=>null},'@/lib/usernameAvailability':{useUsernameAvailability:()=>({status:'idle',username:'',message:null,suggestions:[]}),usernameBlocksSubmit:()=>false},
 }).default;
 const view=await mount(React.createElement(Screen));
 try{
  const input=label=>view.root.findAllByType('Input').find(n=>n.props.label===label);
  await Renderer.act(async()=>{input('Password').props.onChangeText('strong123');input('Confirm password').props.onChangeText('strong123')});
  await Renderer.act(async()=>view.root.findByType('Button').props.onPress());assert.equal(writes.length,0);assert.equal(view.root.findAllByType('Input').length,0);
  await Renderer.act(async()=>view.root.findByProps({accessibilityLabel:'Back to username and password'}).props.onPress());assert.equal(input('Password').props.value,'strong123');assert.equal(input('Username').props.value,'member');
  await Renderer.act(async()=>view.root.findByType('Button').props.onPress());
  await Renderer.act(async()=>view.root.findByType('TextInput').props.onChangeText('8104139916'));
  const check=view.root.findAllByType('Pressable').find(n=>n.props.accessibilityRole==='checkbox');assert.ok(check);await Renderer.act(async()=>check.props.onPress());
  await Renderer.act(async()=>view.root.findByType('Button').props.onPress());assert.equal(writes.length,2);assert.equal(consent,1);assert.equal(view.root.findByType('Heading').props.title,'Set a recovery phrase');
 }finally{await unmount(view)}
});
