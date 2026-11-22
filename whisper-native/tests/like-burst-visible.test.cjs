const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const React=require('react'),Renderer=require('react-test-renderer'),load=require('./helpers/load-tsx.cjs');
global.IS_REACT_ACT_ENVIRONMENT=true;
test('native likes paint the multi-heart fountain without a Fabric node handle',async()=>{
 const View=React.forwardRef((props,ref)=>{React.useImperativeHandle(ref,()=>({measureInWindow:cb=>cb(35,160,20,20)}),[]);return React.createElement('View',props,props.children)});
 const {LikeBurstProvider,LikeBurst,LikeBurstLayer}=load(path.resolve(__dirname,'../components/feed/LikeBurst.tsx'),{
 'react-native':{View,StyleSheet:{create:x=>x,absoluteFill:{}}},
 'react-native-reanimated':{__esModule:true,default:{View},useSharedValue:x=>React.useRef({value:x}).current,useAnimatedStyle:fn=>fn(),withDelay:(_,x)=>x,withTiming:x=>x,cancelAnimation:()=>{}},
 '@/components/BrandIcon':{BrandIonicons:'Icon'},'@/components/ui/useReducedMotion':{useReducedMotion:()=>false}});
 const host={current:{measureInWindow:cb=>cb(10,60,360,300)}};
 const tree=active=>React.createElement(LikeBurstProvider,{hostRef:host},React.createElement(LikeBurst,{active}),React.createElement(LikeBurstLayer));
 let view;try{await Renderer.act(async()=>{view=Renderer.create(tree(false))});assert.equal(view.root.findAllByType('Icon').length,0);
 await Renderer.act(async()=>view.update(tree(true)));assert.ok(view.root.findAllByType('Icon').length>=6,'a new like must produce multiple independent hearts');
 }finally{if(view)await Renderer.act(async()=>view.unmount())}
});
