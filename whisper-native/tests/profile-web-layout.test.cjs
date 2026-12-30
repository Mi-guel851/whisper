const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const React=require('react'),Renderer=require('react-test-renderer'),load=require('./helpers/load-tsx.cjs');
global.IS_REACT_ACT_ENVIRONMENT=true;
const flatten=s=>Object.assign({},...[s].flat(Infinity).filter(Boolean));
const colors=new Proxy({surfaceSolid:'#fff'},{get:(o,k)=>o[k]||'#111111'});
const components=load(path.resolve(__dirname,'../components/profile/ProfileTabBar.tsx'),{
 '@/lib/localePreferences':{useLocalePreferences:()=>({locale:'en',translationLanguage:'en'})},
 'expo-linear-gradient':{LinearGradient:'Gradient'},
 '@/components/LinkifiedText':{__esModule:true,default:'LinkedText'},
 '@/lib/useFeedImpressions':{usePostViewCount:(_,n)=>n},
 '@/components/BrandIcon':{BrandIonicons:'Icon'},
 '@/components/feed/LikeBurst':{LikeBurst:'Burst',LikeBurstLayer:'BurstLayer',LikeBurstProvider:({children})=>children},
 '@/components/feed/PostActionIcon':{PostActionIcon:'ActionIcon'},
 '@/components/feed/PhotoWhisper':{PhotoWhisper:'Photo'},
 '@/components/Avatar':{Avatar:'Avatar'},'@/components/VerifiedBadge':{VerifiedBadge:'Badge'},'@/components/TimelineImage':{TimelineImage:'Image'},
 'react-native':{Platform:{OS:'android',Version:35},View:'View',Text:'Text',Pressable:'Pressable',StyleSheet:{create:x=>x,absoluteFill:{},hairlineWidth:0.5}},
 'react-native-reanimated':{__esModule:true,default:{View:'AnimatedView'},useAnimatedStyle:fn=>fn(),useSharedValue:x=>React.useRef({value:x}).current,withSpring:x=>x},
 '@/components/glass/FrostPanel':{FrostPanel:'Frost'},
 '@/lib/format':{formatCount:String,timeAgo:()=> '1h'},'@/lib/haptics':{vibrate:()=>{}},
 '@/lib/theme':{GLASS:{tint:'light'},COLORS:colors,GRADIENT_COLORS:['#0ff','#80f'],SPRINGS:{snappy:{}},useStyles:make=>make()},
 '@/lib/identity':{useAnonName:id=>id||'Anonymous'},'@/lib/session':{useSession:()=>({userId:'me'})},
 '@/lib/feed':{publicFeedPhotoUrl:id=>'/photo/'+id},'@/lib/feedTranslation':{translatePublicPost:async()=> 'Translated'},
});
test('own profile tabs use a filled active pill without a second coloured stroke',async()=>{
 let view;try{await Renderer.act(async()=>{view=Renderer.create(React.createElement(components.ProfileTabBar,{active:'whispers',appearance:'own',onChange:()=>{}}))});
 assert.equal(view.root.findAllByType('Frost').length,0);
 for(const tab of view.root.findAllByType('Pressable'))assert.equal((flatten(typeof tab.props.style === "function" ? tab.props.style({pressed:false}) : tab.props.style).borderWidth ?? 0),0);
 assert.equal(view.root.findAllByType('Gradient').length,1);
 }finally{if(view)await Renderer.act(async()=>view.unmount())}
});
test('profile posts keep avatar gutter, shared action icons, media and immediate like action',async()=>{
 let view,likes=0;try{await Renderer.act(async()=>{view=Renderer.create(React.createElement(components.ProfilePostRow,{postId:'post',authorId:'me',body:'Hello world',created_at:new Date().toISOString(),hasMedia:true,mediaPreview:'data:image/jpeg;base64,AAAA',onPress:()=>{},onLike:()=>likes++,onRepost:()=>{},onBookmark:()=>{},onShare:()=>{},liked:false,likeCount:2,replyCount:0,repostCount:0,viewCount:1,saved:false}))});
 const avatar=view.root.findByType('Avatar');assert.equal(avatar.props.size,42);assert.equal(avatar.props.ring,true);
 const body=view.root.findAllByType('Text').find(n=>flatten(n.props.style).marginLeft===54);assert.equal(flatten(body.props.style).marginLeft,54);
 assert.equal(view.root.findAllByType('ActionIcon').length,7);
 assert.equal(view.root.findByType('Photo').props.preview,'data:image/jpeg;base64,AAAA');
 await Renderer.act(async()=>view.root.findByProps({accessibilityLabel:'Like'}).props.onPress());assert.equal(likes,1);
 }finally{if(view)await Renderer.act(async()=>view.unmount())}
});


test('every native post-action name maps to visible web-style SVG geometry',async()=>{
 const {PostActionIcon}=load(path.resolve(__dirname,'../components/feed/PostActionIcon.tsx'),{'react-native-svg':{__esModule:true,default:'Svg',Path:'Path',Circle:'Circle',Line:'Line'}});
 for(const name of ['heart','heart-outline','chatbubble-outline','repeat','repeat-outline','bar-chart-outline','stats-chart-outline','bookmark','bookmark-outline','share-social-outline']){
  let view;try{await Renderer.act(async()=>{view=Renderer.create(React.createElement(PostActionIcon,{name,color:'#1264aa'}))});assert.ok(view.root.findAllByType('Path').length+view.root.findAllByType('Circle').length>0,name);assert.equal(view.root.findByType('Svg').props.stroke,'#1264aa')}finally{if(view)await Renderer.act(async()=>view.unmount())}
 }
});
