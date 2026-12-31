import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createRequire} from 'node:module';
import path from 'node:path';
const require=createRequire(import.meta.url),React=require('react'),Renderer=require('react-test-renderer'),load=require('./helpers/load-tsx.cjs');
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const ROOT=path.resolve(import.meta.dirname,'..');
const native={StyleSheet:{create:x=>x,absoluteFill:{}},View:'View',Text:'Text',TextInput:'TextInput',Pressable:'Pressable',Keyboard:{dismiss:()=>{}},Platform:{select:x=>x.android}};
const {AUTH}=load(path.join(ROOT,'components/ui/tokens.ts'),{'react-native':native});
const passwords=load(path.join(ROOT,'lib/passwordStrength.ts'),{});
const forced=load(path.join(ROOT,'lib/forcedPasswordChange.ts'),{'@/lib/passwordStrength':passwords});
const hostNames=['AuthShell','AuthBrand','AuthButton','AuthHeading','GlowInput','AuthBackButton','AuthSteps','AuthLinkPreview','AuthBanner','AuthSwap','TermsLine'];
function harness(route,{signedIn=true,passwordFailure=false,loginResult=null,googleResult=null,destinationFailure=false}={}){
 const calls=[],routes=[],toasts=[];let view,queryColumns='',selectedUsername;
 const router={push:dest=>routes.push(['push',dest]),replace:dest=>routes.push(['replace',dest]),back:()=>routes.push(['back']),canGoBack:()=>true};
 const query={select(cols){queryColumns=cols;return this},eq(){return this},neq(){return this},async maybeSingle(){return{data:queryColumns.includes('country_code')?{username:'',country_code:'NG',profile_completed:false}:null}},async single(){return{data:{}}},update(data){calls.push(['update',data]);return this},async upsert(data){selectedUsername=data.username;calls.push(['upsert',data]);return{error:null}},then(resolve){return Promise.resolve({error:null}).then(resolve)}};
 const supabase={from:()=>query,auth:{signInWithPassword:async data=>{calls.push(['login',data]);return loginResult ?? {error:null}},updateUser:async data=>{calls.push(['password',data]);if(passwordFailure)throw Error('network');return{error:null}},getUser:async()=>({data:{user:{id:'member'}}}),signUp:async data=>{calls.push(['signup',data]);return{data:{session:null,user:{id:'member'}},error:null}}}};
 const mocks={
  'react-native':native,'expo-router':{router,useRouter:()=>router,Redirect:'Redirect'},'expo-linear-gradient':{LinearGradient:'Gradient'},
  '@/components/ui':{...Object.fromEntries(hostNames.map(n=>[n,n])),AUTH},'@/components/ui/AuthIcons':{AuthIcon:'Icon'},'@/components/ui/CountryPickerSheet':{CountryPickerSheet:'CountryPicker'},'@/components/GoogleButton':{GoogleButton:'GoogleButton'},'@/components/Spinner':{Spinner:'Spinner'},'@/components/skeleton/primitives':{SkeletonBox:'SkeletonBox',SkeletonPulseProvider:({children})=>children},'@/components/auth/PasswordStrength':{PasswordStrength:'Strength'},
  '@/lib/theme':{useStyles:factory=>factory()},'@/lib/toast':{useToast:()=>({showToast:(...args)=>toasts.push(args)})},'@/lib/haptics':{vibrate:()=>{}},'@/lib/useObserveScreenReady':{useObserveScreenReady:()=>{}},
  '@/lib/session':{useSession:()=>({userId:signedIn?'member':null,session:signedIn?{access_token:'token'}:null,loading:false,signOut:async()=>calls.push(['logout'])})},
  '@/lib/supabase':{supabase,hasSupabaseConfig:true,withAuthTimeout:(_,fn)=>fn()},'@/lib/googleAuth':{destinationAfterAuth:async()=>{if(destinationFailure)throw Error('profile unavailable');return '/complete-profile'},signInWithGoogle:async()=>{calls.push(['google']);return googleResult ?? {status:'failed',failure:'cancelled'}}},
  '@/lib/errors':{safeErrorMessage:(_,message='Something went wrong')=>message,rawErrorText:()=>'',isMissingSchema:()=>false},
  '@/lib/feed':{apiBase:()=> 'https://api.test'},'@/lib/passwordStrength':passwords,'@/lib/forcedPasswordChange':forced,
  '@/lib/consent':{hasCurrentConsent:async()=>false,grantConsent:async()=>{calls.push(['consent']);return true}},
  '@/lib/profile':{rememberProfileComplete:async(_id,complete)=>calls.push(['completed',complete]),validateUsername:value=>value.length<3?'Choose at least 3 characters':null,fetchProfile:async()=>({username:'chosen'}),completeProfile:async()=>{}},
  '@/components/UsernameAvailability':{UsernameAvailability:'UsernameAvailability'},'@/lib/usernameAvailability':{useUsernameAvailability:()=>({status:'idle',username:'',message:null,suggestions:[]}),usernameBlocksSubmit:()=>false},'@/lib/countries':{COUNTRIES:[{code:'NG',name:'Nigeria',dialCode:'+234'}],countryNameFromCode:()=> 'Nigeria',flagFromCode:()=> '🇳🇬'},'@/lib/firstRun':{markOnboarded:async()=>{}},
 };
 const Component=load(path.join(ROOT,'app',route),mocks).default;
 return{calls,routes,toasts,get view(){return view},get username(){return selectedUsername},async mount(){await Renderer.act(async()=>{view=Renderer.create(React.createElement(Component))})},async close(){await Renderer.act(async()=>view.unmount())},async press(node){await Renderer.act(async()=>{node.props.onPress()})},async input(label,value){await Renderer.act(async()=>{view.root.findAllByType('GlowInput').find(n=>n.props.label===label).props.onChangeText(value)})},button(label){return view.root.findAllByType('AuthButton').find(n=>n.props.label===label)},link(label){return view.root.findAllByType('Pressable').find(n=>n.props.accessibilityLabel===label||n.findAllByType('Text').some(t=>t.props.children===label))}};
}
test('login email action and all secondary navigation keep their actual handlers',async()=>{
 const h=harness('(auth)/login.tsx');await h.mount();try{
  await h.press(h.link('Forgot password?'));await h.press(h.button('Recovery Key'));await h.press(h.link('Create one'));
  assert.deepEqual(h.routes,[['push','/forgot-password'],['push','/forgot-password'],['push','/(auth)/signup']]);
  await h.input('Email',' TEST@example.com ');await h.input('Password','secret123');await h.press(h.button('Sign In'));assert.deepEqual(h.calls[0],['login',{email:'test@example.com',password:'secret123'}]);
 }finally{await h.close()}
});
test('signup consent gates Google and legal/back/login buttons keep their destinations',async()=>{
 const h=harness('(auth)/signup.tsx');await h.mount();try{
  assert.equal(h.button('Continue with Google').props.disabled,true);await h.press(h.button('Continue with Google'));assert.equal(h.calls.length,0);
  await h.press(h.view.root.findByProps({accessibilityRole:'checkbox'}));assert.equal(h.button('Continue with Google').props.disabled,false);await h.press(h.button('Continue with Google'));assert.equal(h.calls[0][0],'google');
  await h.press(h.view.root.findByType('AuthBackButton'));assert.deepEqual(h.routes.at(-1),['replace','/(auth)/login']);
  const privacy=h.view.root.findAllByType('Text').find(n=>n.props.children==='Privacy Policy');await Renderer.act(async()=>privacy.props.onPress());assert.deepEqual(h.routes.at(-1),['push','/privacy']);
 }finally{await h.close()}
});
test('reset fields submit the existing recovery request and Back returns to login rather than arbitrary history',async()=>{
 const h=harness('forgot-password.tsx'),original=globalThis.fetch,requests=[];globalThis.fetch=async(url,options)=>{requests.push({url,body:JSON.parse(options.body)});return new Response('{}',{status:200})};await h.mount();
 try{await h.press(h.view.root.findByType('AuthBackButton'));assert.deepEqual(h.routes[0],['replace','/(auth)/login']);await h.press(h.link('Contact Support'));assert.deepEqual(h.routes.at(-1),['push','/contact-support']);
  await h.input('Username',' Person ');await h.input('Recovery phrase',' saved recovery phrase ');await h.input('New password','secret123');await h.input('Confirm new password','secret123');await h.press(h.button('Reset Password'));assert.deepEqual(requests[0],{url:'https://api.test/api/reset-with-phrase',body:{username:'person',phrase:'saved recovery phrase',newPassword:'secret123'}});assert.deepEqual(h.routes.at(-1),['replace','/(auth)/login']);
 }finally{globalThis.fetch=original;await h.close()}
});
test('both complete-profile steps retain consent, country selection, recovery acknowledgement and finish routing',async()=>{
 const h=harness('complete-profile.tsx'),original=globalThis.fetch,requests=[];globalThis.fetch=async(url,options)=>{requests.push({url,body:JSON.parse(options.body)});return new Response('{}',{status:200})};await h.mount();
 try{
  assert.equal(Boolean(h.button('Continue').props.disabled),false);await h.input('Username','person');await h.input('Password','secret123');await h.input('Confirm password','secret123');
  await h.press(h.button('Continue')); await Renderer.act(async()=>h.view.root.findByType('TextInput').props.onChangeText('8012345678'));await h.press(h.view.root.findByProps({accessibilityRole:'checkbox'}));assert.equal(h.button('Continue').props.disabled,false);await h.press(h.button('Continue'));assert.equal(h.view.root.findByType('AuthHeading').props.title,'Set a recovery phrase');
  await h.input('Recovery phrase','safe-recovery-phrase');await h.press(h.button('Finish Setup'));assert.equal(requests.length,0,'acknowledgement remains required');await h.press(h.view.root.findByProps({accessibilityRole:'checkbox'}));await h.press(h.button('Finish Setup'));assert.equal(requests[0].body.phrase,'safe-recovery-phrase');assert.ok(h.calls.some(c=>c[0]==='consent'));assert.deepEqual(h.routes.at(-1),['replace','/(tabs)/feed']);assert.ok(h.calls.some(c=>c[0]==='completed'&&c[1]===true));
 }finally{globalThis.fetch=original;await h.close()}
});
test('forced password page keeps support/sign-out escape routes and its stronger password rule',async()=>{
 const h=harness('change-password.tsx');await h.mount();try{
  await h.press(h.link('Contact support'));assert.deepEqual(h.routes.at(-1),['push','/contact-support']);await h.input('New password','Secret123!');await h.input('Confirm new password','Secret123!');await h.press(h.button('Update Password'));assert.ok(h.calls.some(c=>c[0]==='password'));await h.press(h.link('Sign out'));assert.ok(h.calls.some(c=>c[0]==='logout'));assert.deepEqual(h.routes.at(-1),['replace','/(auth)/login']);
 }finally{await h.close()}
});
test('username setup ports the web form without skipping required profile completion',async()=>{
 const h=harness('setup.tsx');await h.mount();try{assert.equal(h.view.root.findByType('AuthHeading').props.title,'Choose Username');await h.input('Username',' Person ');await h.press(h.button('Continue'));assert.equal(h.username,'person');assert.deepEqual(h.routes.at(-1),['replace','/complete-profile'])}finally{await h.close()}
});
test('native email fallback remains operable, including confirmation notice and legal links',async()=>{
 const h=harness('(auth)/signup-email.tsx');await h.mount();try{await h.input('Email','person@example.com');await h.input('Username','person');await h.input('Password','secret123');await h.press(h.button('Sign Up'));assert.ok(h.calls.some(c=>c[0]==='signup'));assert.ok(h.view.root.findAllByType('AuthBanner').some(n=>n.props.tone==='info'));await Renderer.act(async()=>h.view.root.findByType('TermsLine').props.onTerms());assert.deepEqual(h.routes.at(-1),['push',{pathname:'/legal',params:{slug:'terms'}}])}finally{await h.close()}
});

test('a failed password update releases the action and stays on the form for retry',async()=>{
 const h=harness('change-password.tsx',{passwordFailure:true});await h.mount();try{await h.input('New password','Secret123!');await h.input('Confirm new password','Secret123!');await h.press(h.button('Update Password'));assert.equal(h.button('Update Password').props.loading,false);assert.equal(h.routes.length,0);assert.ok(h.view.root.findAllByType('Text').some(n=>n.props.accessibilityRole==='alert'))}finally{await h.close()}
});

test('login serializes rapid password submissions and competing Google actions before a render',async()=>{
 let finish;const loginResult=new Promise(resolve=>{finish=resolve});
 const h=harness('(auth)/login.tsx',{loginResult});await h.mount();
 try{
  await h.input('Email','person@example.com');await h.input('Password','secret123');
  const password=h.button('Sign In').props.onPress,google=h.view.root.findByType('GoogleButton').props.onPress;
  await Renderer.act(async()=>{password();password();google()});
  assert.equal(h.calls.filter(call=>call[0]==='login').length,1);assert.equal(h.calls.filter(call=>call[0]==='google').length,0);
  await Renderer.act(async()=>finish({error:null}));assert.equal(h.button('Sign In').props.loading,false);
 }finally{await h.close()}
});
test('Google post-auth routing failures produce feedback and release login for retry',async()=>{
 const h=harness('(auth)/login.tsx',{googleResult:{status:'authenticated',userId:'member'},destinationFailure:true});await h.mount();
 try{await h.press(h.view.root.findByType('GoogleButton'));assert.equal(h.view.root.findByType('GoogleButton').props.loading,false);assert.ok(h.toasts.some(([,options])=>options.variant==='error'));assert.equal(h.routes.length,0)}finally{await h.close()}
});
