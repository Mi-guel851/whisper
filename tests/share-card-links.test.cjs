const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),vm=require('node:vm');
const ts=require('typescript'),React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
const root=path.resolve(__dirname,'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
function compile(source,bindings={}){
 const mod={exports:{}};const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 vm.runInNewContext(`(function(require,module,exports){${js}\n})`,{URL,Error,File,...bindings})(bindings.require ?? require,mod,mod.exports);return mod.exports;
}
function declaration(file,name){const source=read(file),ast=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let result;function visit(node){if((ts.isFunctionDeclaration(node)||ts.isVariableDeclaration(node))&&node.name?.getText(ast)===name)result=ts.isFunctionDeclaration(node)?node.getText(ast):`const ${node.getText(ast)};`;ts.forEachChild(node,visit);}visit(ast);assert.ok(result,name);return result;}
const payload=compile(read('shared/sharePayload.ts'));
const url='https://whi-sper.me/u/mfoniso';
test('shares require an individual link and exclude credentials, search tokens and fragments',()=>{
 assert.equal(payload.userShareUrl(url+'?token=private#secret'),url);
 for(const value of ['',undefined,'https://whi-sper.me','javascript:alert(1)','https://user:password@example.com/u/name','https://example.com/dashboard'])assert.equal(payload.userShareUrl(value),null);
 assert.equal(payload.cardShareCaption('Question',url),'Question\n\n'+url);
 assert.equal(payload.cardShareCaption('Question\n\n'+url,url),'Question\n\n'+url);
 assert.throws(()=>payload.cardShareCaption('Question',''),/link is not ready/);
});
test('web preview and rasterized export keep the user link outside the artwork',()=>{
 const file='components/ShareMessageCard.tsx';const names=['withAlpha','messageSize','StoryFrame'];
 const source=names.map(n=>declaration(file,n)).join('\n')+'\nmodule.exports=StoryFrame;';
 const Frame=compile(source,{CANVAS_W:1080,CANVAS_H:1920,CANVAS_PAD_X:108,GHOST_SRC:'/ghost.png',WORDMARK_SRC:'/share-wordmark-dark.png',WORDMARK_LIGHT_SRC:'/share-wordmark-light.png',WORDMARK_BOX_H:128,WORDMARK_SIDE_TRIM:.23});
 for(const light of [true,false])for(const variant of ['preview','export'])for(const prompt of ['Who knows me best?','What made you smile today?']){
  const html=renderToStaticMarkup(React.createElement(Frame,{message:'@mfoniso',width:270,prompt,accent:['#22d3ee','#a855f7'],light,variant,destination:url}));
  assert.ok(!html.includes(url),variant);assert.ok(html.includes(prompt));
  if(variant==='export'){
   assert.equal((html.match(/<img /g)||[]).length,1,'the footer has only the wordmark, no ghost tile');
   assert.ok(html.includes(light?'/share-wordmark-light.png':'/share-wordmark-dark.png'));
   assert.ok(html.includes('justify-content:center'));
   assert.ok(!html.includes('>whisper<'),'no duplicate text under the logotype');
   assert.ok(html.includes(light?'#edf0f8':'#050507'),'the entire story canvas follows the theme');
  }
 }
});
test('native preview and captured export leave the link to the share caption',()=>{
 const element=({children})=>React.createElement('div',null,children);
 const Frame=compile(declaration('whisper-native/components/ShareMessageCard.tsx','ShareFrame')+'\nmodule.exports=ShareFrame;',{
  require:name=>name.startsWith("../assets/")?0:require(name),
  useStyles:()=>new Proxy({},{get:()=>({})}),makeStyles:()=>({}),useState:React.useState,useEffect:React.useEffect,
  STORY_WIDTH:1080,CANVAS_PAD_X:108,View:element,Text:element,LinearGradient:element,Image:element,LoadingImage:element,StyleSheet:{absoluteFill:{}},
 });
 for(const exportMode of [false,true]){
  const html=renderToStaticMarkup(React.createElement(Frame,{message:'@mfoniso',prompt:'Tell me a secret',colors:['#22d3ee','#3b82f6','#a855f7'],dark:false,exportMode,layoutWidth:280,onImageLoad(){},destination:url}));
  assert.ok(!html.includes(url));
 }
});
test('native OS share receives both the captured image URI and full caption',async()=>{
 let result;const options={releaseCapture(){},SOCIAL_LABELS:{whatsapp:"WhatsApp"},busy:false,setBusy(){},setStatus(){},destination:url,caption:payload.cardShareCaption('A daily question',url),cardFrame:async()=>'file:///private/card.jpg',Sharing:{isAvailableAsync:async()=>true,shareAsync:async(...args)=>{result=args;}},aliveRef:{current:true}};
 const share=compile(declaration('whisper-native/components/ShareMessageCard.tsx','handlePlatformShare')+'\nmodule.exports=handlePlatformShare;',options);
 await share('whatsapp');assert.equal(result[0],'file:///private/card.jpg');assert.equal(result[1].mimeType,'image/jpeg');assert.ok(result[1].text.endsWith(url));assert.equal(result[1].targetApp,'whatsapp');
});
test('web sharing retains image plus link caption and distinguishes cancellation',async()=>{
 let result;const options={shareDestination:url,shareCaption:payload.cardShareCaption('A game question',url),EXPORT_NAME:'card.jpg',EXPORT_MIME:'image/jpeg',navigator:{canShare:()=>true,share:async value=>{result=value;}}};
 const make=()=>compile(declaration('components/ShareMessageCard.tsx','shareViaSheet')+'\nmodule.exports=shareViaSheet;',options);
 assert.equal(await make()(new Blob(['image'])),'shared');assert.equal(result.files.length,1);assert.ok(result.text.endsWith(url));
 options.navigator.share=async()=>{const error=new Error('cancelled');error.name='AbortError';throw error;};assert.equal(await make()(new Blob(['image'])),'cancelled');
 options.shareDestination=null;assert.equal(await make()(new Blob(['image'])),'unavailable');
});
test('native dependency patch is idempotent on installed sources and fails closed on upstream changes',()=>{
 const {patchSharing,patchSource,PATCHES}=require('../whisper-native/plugins/withWhisperShareCaption.js');
 const installed=path.dirname(require.resolve('../whisper-native/node_modules/expo-sharing/package.json'));
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'whisper-share-caption-'));
 try{
  for(const platform of ['android','ios']){
   for(const [file] of PATCHES[platform]){const target=path.join(temp,file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(path.join(installed,file),target);}
   patchSharing(temp,platform);
   for(const [file,,after]of PATCHES[platform])assert.ok(fs.readFileSync(path.join(temp,file),'utf8').includes(after));
   const first=PATCHES[platform].map(([file])=>fs.readFileSync(path.join(temp,file),'utf8'));
   patchSharing(temp,platform);assert.deepEqual(PATCHES[platform].map(([file])=>fs.readFileSync(path.join(temp,file),'utf8')),first);
  }
  const android=fs.readFileSync(path.join(temp,'android/src/main/java/expo/modules/sharing/SharingModule.kt'),'utf8');
  assert.match(android,/Intent.EXTRA_STREAM/);assert.match(android,/Intent.EXTRA_TEXT/);assert.match(android,/FLAG_GRANT_READ_URI_PERMISSION/);
  assert.match(android,/shareIntent\.setPackage\(targetPackage\)/);
  assert.match(android,/if \(targetPackage != null\) shareIntent else Intent\.createChooser/);
  for(const app of ['com.instagram.android','com.snapchat.android','com.whatsapp','com.whatsapp.w4b','com.twitter.android','com.zhiliaoapp.musically','com.ss.android.ugc.trill']) assert.ok(android.includes(app));
  assert.throws(()=>patchSource('upstream changed','expected anchor','replacement'),/source changed/);
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
});
test('the profile invitation has the selected portrait, three arrows and Whisper footer without the URL',()=>{
 const Story=compile(read('components/ProfileShareStory.tsx')).default;
 const markup=renderToStaticMarkup(React.createElement(Story,{width:270,portrait:'data:image/jpeg;base64,cG9ydHJhaXQ=',background:'data:image/jpeg;base64,YmFja2dyb3VuZA=='}));
 assert.ok(markup.includes('Your selected profile photo'));assert.ok(markup.includes('send me'));assert.ok(markup.includes('anonymous'));assert.ok(markup.includes('messages!'));assert.ok(markup.includes('whisper'));
 assert.equal((markup.match(/<svg /g)||[]).length,3);assert.ok(!markup.includes(url));assert.ok(!markup.includes('q&amp;a'));
});
test('the profile story retains the DOM capture ref, so the new template can actually export',()=>{
 const Frame=compile(declaration('components/ShareMessageCard.tsx','StoryFrame')+'\nmodule.exports=StoryFrame;', {ProfileShareStory:()=>null});
 const ref={current:null};const tree=Frame({width:270,frameRef:ref,template:'profile'});
 assert.equal(tree.props.ref,ref);assert.equal(tree.props.style.height,480);
});
test('Android can resolve only the named social apps without requesting broad app visibility',()=>{
 const {addShareQueries,TARGET_PACKAGES}=require('../whisper-native/plugins/withWhisperShareCaption.js');
 const existing={$:{'android:name':'com.instagram.android'}}, manifest={queries:[{intent:[{action:[{$:{'android:name':'android.intent.action.VIEW'}}]}]},{package:[existing]}]};
 addShareQueries(manifest);addShareQueries(manifest);
 const names=manifest.queries.flatMap(q=>q.package??[]).map(p=>p.$['android:name']);
 assert.equal(names.length,TARGET_PACKAGES.length);assert.deepEqual(new Set(names),new Set(TARGET_PACKAGES));assert.equal(manifest.queries[0].intent.length,1);
 assert.equal(addShareQueries({queries:[]}).queries[0].package.length,TARGET_PACKAGES.length);
});

test('native captured card signs with just the centered wordmark and changes canvas pixels with theme',()=>{
 const View=({children,style})=>React.createElement('div',{'data-style':JSON.stringify(style)},children);
 const Image=({source})=>React.createElement('img',{src:source,alt:'Whisper'});
 const LinearGradient=({colors})=>React.createElement('span',{'data-colors':JSON.stringify(colors)});
 const Frame=compile(declaration('whisper-native/components/ShareMessageCard.tsx','ShareFrame')+'\nmodule.exports=ShareFrame;',{
  require:name=>name.startsWith('../assets/')?name:require(name),
  useStyles:()=>({}),makeStyles:()=>({}),useState:React.useState,useEffect:React.useEffect,
  STORY_WIDTH:1080,CANVAS_PAD_X:108,COLORS:{surfaceSolid:'#0B0B10'},View,Text:View,LinearGradient,Image,LoadingImage:Image,StyleSheet:{absoluteFill:{}},
 });
 for(const dark of [false,true]){
  const html=renderToStaticMarkup(React.createElement(Frame,{message:'A real message',prompt:'Tell me a secret',colors:['#22d3ee','#3b82f6','#a855f7'],dark,exportMode:true,layoutWidth:270,onImageLoad(){}}));
  assert.equal((html.match(/<img /g)||[]).length,1);
  assert.ok(html.includes(dark?'share-wordmark-dark.png':'share-wordmark-light.png'));
  assert.ok(html.includes(dark?'#15161b':'#edf0f8'));
  assert.ok(!html.includes('>whisper<'));assert.ok(!html.includes('share-card-ghost'));
 }
});
test('theme toggles invalidate web captures and use the matching opaque JPEG matte',()=>{
 const source=read('components/ShareMessageCard.tsx');
 assert.match(source,/backgroundColor: light \? "#ffffff" : "#000000"/);
 const capture=source.slice(source.indexOf('const getImageBlob ='),source.indexOf('The pre-warmed export.'));
 assert.match(capture,/\}, \[light\]\);/);
 assert.match(source,/const exportKey = .*light \? "light" : "dark"/);
});
test('both clients ship identical cropped wordmark pixels for each theme',()=>{
 for(const theme of ['light','dark']){
  const web=fs.readFileSync(path.join(root,`public/share-wordmark-${theme}.png`));
  const native=fs.readFileSync(path.join(root,`whisper-native/assets/share-wordmark-${theme}.png`));
  assert.deepEqual(web,native);
  assert.equal(web.readUInt32BE(16),708);
  assert.equal(web.readUInt32BE(20),210);
 }
});
