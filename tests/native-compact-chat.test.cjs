const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
const root=path.resolve(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8');
function compile(source,globals={},imports={}){const module={exports:{}};const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;vm.runInNewContext(`(function(require,module,exports){${js}})`,{console,...globals})(id=>{if(id in imports)return imports[id];throw Error('Unexpected import '+id);},module,module.exports);return module.exports;}
function declaration(file,name){const src=read(file),ast=ts.createSourceFile(file,src,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let result;function visit(n){if((ts.isFunctionDeclaration(n)||ts.isVariableDeclaration(n))&&n.name?.getText(ast)===name)result=ts.isFunctionDeclaration(n)?n.getText(ast):`const ${n.getText(ast)};`;ts.forEachChild(n,visit);}visit(ast);assert.ok(result,name);return result;}
const native='whisper-native/app/conversation.tsx',jsx=(type,props)=>({type,props}),runtime={jsx,jsxs:jsx,Fragment:'Fragment'};
function nodes(n,type){if(!n||typeof n!=='object')return[];return[...(n.type===type?[n]:[]),...[].concat(n.props?.children??[]).flatMap(child=>nodes(child,type))];}
function body(props){const styles=new Proxy({},{get:(_,name)=>name});const render=compile(declaration(native,'BubbleBody')+'\nmodule.exports=BubbleBody;',{useStyles:()=>styles,makeStyles:()=>({}),useMediaScale:()=>1,COLORS:{text:'#eeeeee',contrast:'#000000'},Text:'Text',View:'View',Pressable:'Pressable',EmojiPulse:'EmojiPulse',Ionicons:'Icon',ViewOnceMark:'Once',VoiceNotePlayer:'Player',VoiceNotePreview:'Preview',FadingPhoto:'Photo'}, {'react/jsx-runtime':runtime});return render({message:{id:'m',content:null,is_view_once:false},mine:true,foreground:'#FFFFFF',hasPhoto:false,hasVoice:false,isSticker:false,viewed:false,claiming:false,audioConsumed:false,viewOnce:false,onClaim(){},onOpenPhoto(){},onAudioConsumed(){},...props});}
test('short and long native text keep their receipt in native Text flow with no JS measurement loop',()=>{
 for(const content of ['Hi','A lengthy message with words and emoji 😂. '.repeat(30),'Line one\nLine two']){
  const tree=body({message:{id:'m',content},inlineMeta:jsx('Receipt',{children:'2:07 PM ✓✓'})});
  const text=nodes(tree,'Text').find(n=>n.props.children?.[0]===content);assert.ok(text);const inline=nodes(text,'Receipt');assert.equal(inline.length,1);assert.equal(nodes(tree,'View').length,0);assert.equal(text.props.style[1].color,'#FFFFFF');
 }
 const src=declaration(native,'BubbleBody');assert.doesNotMatch(src,/onTextLayout|onLayout|requestAnimationFrame|setInterval/);
});
test('protected photo stays a compact placeholder before and after viewing; bytes never enter the transcript',()=>{
 for(const opened of [false,true]){
  const tree=body({message:{id:'m',content:null,is_view_once:true,image_viewed_at:opened?'now':null},hasPhoto:true,viewOnce:true,viewed:opened,photoUri:'file:///private/claimed.jpg'});
  assert.equal(nodes(tree,'Photo').length,0);assert.equal(nodes(tree,'Once').length,1);assert.equal(nodes(tree,'Text')[0].props.children,opened?'Opened':'Photo');
 }
});
test('normal voice previews show a waveform component without mounting a player; view-once claims stay gated',()=>{
 const normal=body({message:{id:'m',content:null,audio_duration_ms:3000,audio_waveform:[10,20]},hasVoice:true});assert.equal(nodes(normal,'Preview').length,1);assert.equal(nodes(normal,'Player').length,0);
 const protectedNote=body({hasVoice:true,viewOnce:true});assert.equal(nodes(protectedNote,'Preview').length,0);assert.equal(nodes(protectedNote,'Player').length,0);assert.equal(nodes(protectedNote,'Once').length,1);
 const playable=body({hasVoice:true,viewOnce:true,audioUri:'file:///private/claimed.m4a'});assert.equal(nodes(playable,'Player')[0].props.viewOnce,true);assert.equal(nodes(playable,'Player')[0].props.foreground,'#FFFFFF');
});
test('compact media and its receipt share a row; captions and quotes retain their own content flow',()=>{
 const source=declaration(native,'compactMedia')+'\nmodule.exports=compactMedia;';
 for(const hasVoice of [false,true]){
  const common={hasQuote:false,message:{content:null},hasPhoto:!hasVoice,photoVisible:false,hasVoice};assert.equal(compile(source,common),true);assert.equal(compile(source,{...common,message:{content:'caption'}}),false);assert.equal(compile(source,{...common,hasQuote:true}),false);
 }
 assert.equal(compile(source,{hasQuote:false,message:{content:null},hasPhoto:true,photoVisible:true,hasVoice:false}),false);
});
const contrast=compile(read('whisper-native/lib/bubbleContrast.ts')),catalogue=compile(read('whisper-native/lib/bubbleStyleCore.ts'));
const rgb=hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
test('all selected bubble gradients keep AA text across dark, light and black chat themes',()=>{
 for(const canvas of ['#000000','#06060E','#EDE7F6'])for(const style of catalogue.BUBBLE_STYLES){
  const result=contrast.readableBubble(style.colors,canvas),ink=rgb(result.ink),stops=result.colors.map(rgb);assert.ok(result.colors.every(c=>/^#[0-9a-f]{6}$/i.test(c)));
  for(let i=0;i<=256;i++){const stop=stops[0].map((v,n)=>v+(stops[1][n]-v)*i/256);assert.ok(contrast.contrastRatio(stop,ink)>=4.49,`${style.key} ${canvas} sample ${i}`);}
 }
 const midnight=catalogue.BUBBLE_STYLES.find(s=>s.key==='midnight');assert.equal(contrast.readableBubble(midnight.colors,'#000000').ink,'#FFFFFF');
});
const header=compile(read('whisper-native/lib/feedHeaderMotion.ts'));
test('feed chrome hides on content-down, reveals on reverse and clamps bounce at either edge',()=>{
 let current=header.nextHeaderOffset(0,25,0,120,1000);assert.equal(current.hidden,25);current=header.nextHeaderOffset(current.y,180,current.hidden,120,1000);assert.equal(current.hidden,120);current=header.nextHeaderOffset(current.y,160,current.hidden,120,1000);assert.equal(current.hidden,100);
 assert.equal(header.nextHeaderOffset(990,1400,10,120,1000).hidden,20);assert.equal(header.nextHeaderOffset(1000,1000,20,120,1000).hidden,20);
 assert.equal(header.nextHeaderOffset(20,-40,50,120,1000).hidden,0);assert.equal(header.nextHeaderOffset(0,100,0,120,-20).hidden,0);assert.equal(header.nextHeaderOffset(100,200,60,120,1000,true).hidden,0);
});
test('long feed scroll work stays bounded and the actual scroll handler never enters React/JS state',()=>{
 let y=0,hidden=0;for(let i=0;i<100000;i++){const next=header.nextHeaderOffset(y,(i%300)*10,hidden,132,3000);y=next.y;hidden=next.hidden;assert.ok(hidden>=0&&hidden<=132);}
 const source=read('whisper-native/screens/feed/PublicFeedScreen.tsx'),handler=declaration('whisper-native/screens/feed/PublicFeedScreen.tsx','onFeedScroll');assert.match(handler,/useAnimatedScrollHandler/);assert.doesNotMatch(handler,/setState|setFeedHeaderHeight|runOnJS|requestAnimationFrame/);assert.match(source,/onScroll=\{onFeedScroll\}/);assert.match(source,/Animated\.createAnimatedComponent\(FlashList<FeedPost>\)/);assert.match(source,/collapsingHeaderStyle/);
});
test('voice waveforms render two native paths rather than dozens of React bar views',()=>{
 const styles={canvas:{}},theme={COLORS:{cyan:'#fff'},GLASS:{tint:'dark'},useStyles:()=>styles};
 const {Waveform}=compile(read('whisper-native/components/Waveform.tsx'),{}, {'react':{useMemo:fn=>fn()},'react-native':{StyleSheet:{create:s=>s}},'react-native-svg':{__esModule:true,default:'Svg',Path:'Path'},'@/lib/theme':theme,'react/jsx-runtime':runtime});
 const tree=Waveform({peaks:[10,50,100,NaN],bars:30,height:20,progress:.5});assert.equal(nodes(tree,'Path').length,2);assert.equal(nodes(tree,'View').length,0);assert.ok(nodes(tree,'Path').every(n=>!n.props.d.includes('NaN')));assert.equal(nodes(tree,'Path').reduce((n,p)=>n+(p.props.d.match(/M/g)?.length??0),0),30);
 assert.equal(nodes(Waveform({peaks:[],bars:100000,height:20}),'Path').reduce((n,p)=>n+(p.props.d.match(/M/g)?.length??0),0),80);
});
test('inline receipt clock, AM/PM and edited label use nonbreaking spaces',()=>{
 const render=compile(declaration(native,'metaContent')+'\nmodule.exports=metaContent;',{
  styles:{meta:{}},CHAT:{meta:'#808080'},pinned:false,mine:true,bubblePaint:{ink:'#FFFFFF'},COLORS:{},message:{edited_at:'now',created_at:'now'},clockTime:()=> '2:07 PM',pending:false,sendFailed:false,
  Text:'Text',Ionicons:'Icon',Pressable:'Pressable',
 },{'react/jsx-runtime':runtime});
 const time=nodes(render(false),'Text')[0].props.children.join('');assert.equal(time,'Edited\u00a0·\u00a02:07\u00a0PM');assert.ok(!time.includes(' '));
});
test('unread marker is a content-width pill that grows with system text size',()=>{
 const source=read(native),ast=ts.createSourceFile(native,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let literal;
 function visit(n){if(ts.isPropertyAssignment(n)&&n.name.getText(ast)==='unreadDivider')literal=n.initializer.getText(ast);ts.forEachChild(n,visit);}visit(ast);
 const style=compile('module.exports='+literal,{CHAT:{field:'#fff'}});assert.equal(style.alignSelf,'center');assert.equal(style.borderRadius,999);assert.equal(style.width,undefined);assert.equal(style.height,undefined);assert.ok(style.paddingHorizontal>=12);assert.doesNotMatch(declaration(native,'UnreadDivider'),/allowFontScaling=\{false\}/);
});
test('recycled messages share a bounded contrast paint cache',()=>{
 const colors=['#2563EB','#16233F'],first=contrast.readableBubble(colors,'#000000');assert.equal(contrast.readableBubble([...colors],'#000000'),first);
 for(let i=0;i<100;i++)contrast.readableBubble(['#'+i.toString(16).padStart(6,'0'),'#16233F'],'#000000');assert.notEqual(contrast.readableBubble(colors,'#000000'),first);
});
test('Glass in light mode paints a visible opaque material with dark AA ink',()=>{
 const glass=catalogue.BUBBLE_STYLES.find(s=>s.key==='glass'),canvas='#EDE7F6',paint=contrast.readableBubble(glass.colors,canvas);
 assert.equal(paint.ink,'#000000');assert.ok(paint.rim);assert.ok(paint.colors.every(c=>/^#[0-9a-f]{6}$/i.test(c)));assert.notDeepEqual(Array.from(paint.colors),['#f5f1fa','#f0ebf7']);
 for(const stop of paint.colors){assert.ok(contrast.contrastRatio(rgb(stop),rgb(canvas))>1.1,'surface must separate from the white-theme wallpaper');assert.ok(contrast.contrastRatio(rgb(stop),rgb(paint.ink))>=4.5);}
 assert.doesNotMatch(read(native),/bubblePaint\.rim && \{ borderWidth: 1/);
 assert.match(read(native),/bubbleTheirs: \{\s*borderWidth: 0,/);
 const picker=read('whisper-native/components/chat/MessageActionMenu.tsx');assert.match(picker,/readableBubble\(bubbleStyleForTheme\(entry.key, GLASS.paletteId\).colors, CHAT.canvas\)/);assert.match(picker,/backgroundColor: surface.colors\[0\]/);
});
test('Glass switches ink with the theme, while opaque coloured styles do not acquire a rim',()=>{
 const glass=catalogue.BUBBLE_STYLES.find(s=>s.key==='glass');for(const canvas of ['#06060E','#000000']){const paint=contrast.readableBubble(glass.colors,canvas);assert.equal(paint.ink,'#FFFFFF');assert.ok(paint.rim);for(const stop of paint.colors)assert.ok(contrast.contrastRatio(rgb(stop),rgb(paint.ink))>=4.5);}
 for(const style of catalogue.BUBBLE_STYLES.filter(s=>s.key!=='glass'))assert.equal(contrast.readableBubble(style.colors,'#EDE7F6').rim,undefined);
});
