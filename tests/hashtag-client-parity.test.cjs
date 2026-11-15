const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
function parser(){const module={exports:{}};const code=ts.transpileModule(fs.readFileSync(path.join(__dirname,'../shared/hashtags.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;vm.runInNewContext('(function(module,exports){'+code+'})') (module,module.exports);return module.exports;}
test('Unicode hashtags preserve body, normalize and deduplicate',()=>{const p=parser(),body='Hi #Whisper #whisper #café #你好!';const parts=p.parsePostBody(body);assert.equal(parts.map(x=>x.text).join(''),body);assert.deepEqual(Array.from(p.extractHashtags(body)),['whisper','café','你好']);});
test('URLs, overlong tags and embedded fragments remain plain text',()=>{const p=parser();for(const body of ['https://site.test/#tag','https://site.test/?q=#tag','word#tag','#'+'a'.repeat(65)])assert.equal(p.parsePostBody(body).some(x=>x.kind==='hashtag'),false,body);});
function component(file, mocks) {
  const module={exports:{}};
  const React=require('react'), hooks={...React,memo:x=>x,useMemo:f=>f(),useEffect(){},useRef:x=>({current:x}),useState:x=>[typeof x==='function'?x():x,()=>{}]};
  const noOp=()=>null, generic=new Proxy({__esModule:true,default:noOp},{get:(o,k)=>k in o?o[k]:noOp});
  const req=id=>id==='react'?{__esModule:true,default:hooks,...hooks}:id==='react/jsx-runtime'?require(id):mocks[id]??generic;
  const code=ts.transpileModule(fs.readFileSync(path.join(__dirname,'..',file),'utf8'),{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
  vm.runInNewContext('(function(require,module,exports){'+code+'})',{console,Map,Set,Date})(req,module,module.exports);return module.exports;
}
function elements(value,result=[]){if(!value)return result;if(Array.isArray(value)){value.forEach(v=>elements(v,result));return result;}if(typeof value==='object'&&value.props){result.push(value);elements(value.props.children,result);}return result;}
test('web hashtag tap filters the feed and prevents opening the parent post',()=>{
  let selected=null,stopped=false;const exports=component('components/feed/FeedBody.tsx',{'@/lib/feed':{parseFeedBody:parser().parsePostBody},'@/lib/feedTranslate':{translateTargetLang:()=> 'en',translationWorthwhile:()=>false}});
  const tree=exports.default({postId:'p',body:'Hello #Whisper',translateNonce:0,onHashtag:tag=>selected=tag});const button=elements(tree).find(e=>e.type==='button');button.props.onClick({stopPropagation(){stopped=true}});assert.equal(selected,'whisper');assert.equal(stopped,true);
});
test('native hashtag tap routes to matching search and prevents opening the parent post',()=>{
  let destination=null,stopped=false;const theme={COLORS:{text:'#111',subtle:'#666',purple:'#8246ee'},FILLS:{},GLASS:{tint:'light'},GRADIENT_COLORS:[],SPRINGS:{},RADIUS:{},useStyles:()=>({})};
  const card=component('whisper-native/components/feed/FeedCard.tsx',{
    '../../../shared/hashtags':parser(),'expo-router':{router:{push:value=>destination=value}},'react-native':{Text:'Text',View:'View',Pressable:'Pressable',StyleSheet:{create:x=>x,hairlineWidth:1,absoluteFill:{}}},
    'react-native-reanimated':{__esModule:true,default:{View:'AnimatedView'},useSharedValue:x=>({value:x}),useReducedMotion:()=>true,useAnimatedStyle:()=>({})},
    '@/lib/theme':theme,'@/lib/identity':{useAnonName:()=> 'Anonymous'},'@/lib/useFeedImpressions':{usePostViewCount:()=>0},'@/lib/feed':{isCreatorPost:()=>false,topicMeta:()=>null},'@/lib/format':{formatCount:String,timeAgo:()=> 'now'},
  }).FeedCard;
  const tree=card({post:{id:'p',author_id:'a',body:'Hello #Whisper',created_at:new Date().toISOString()},myId:'b',liked:false,likeCount:0,replyCount:0});
  const link=elements(tree).find(e=>e.props.accessibilityRole==='link');assert.ok(link);link.props.onPress({stopPropagation(){stopped=true}});assert.equal(destination.pathname,'/feed-search');assert.equal(destination.params.q,'#whisper');assert.equal(stopped,true);
});
