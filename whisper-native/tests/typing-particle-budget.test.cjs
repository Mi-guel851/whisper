const test=require('node:test'),assert=require('node:assert/strict'),React=require('react'),Renderer=require('react-test-renderer'),path=require('node:path');
const load=require('./helpers/load-tsx.cjs');
global.IS_REACT_ACT_ENVIRONMENT=true;
test('new typing bursts do not reconstruct existing particle animation graphs',async t=>{
 t.mock.timers.enable({apis:['Date'],now:1000});
 let listener,values=0,interpolations=0;const completions=[];
 class Value{constructor(){values++}interpolate(){interpolations++;return 0}}
 const Component=load(path.join(__dirname,'../components/TypingSparks.tsx'),{
  'react-native':{AppState:{currentState:'active'},View:'View',Animated:{View:'Particle',Value,timing:()=>({start:done=>completions.push(done),stop(){}})},StyleSheet:{create:x=>x,absoluteFill:{}}},
  'react-native-reanimated':{useReducedMotion:()=>false},
  '@/lib/theme':{COLORS:{cyan:'#22d3ee'}},
  '@/lib/typingSparks':{subscribeTypingSparks:fn=>{listener=fn;return()=>listener=null}},
 }).default;
 let view;try{
  await Renderer.act(async()=>{view=Renderer.create(React.createElement(Component),{createNodeMock:()=>({measureInWindow:callback=>callback(0,0,500,1000)})})});
  await Renderer.act(async()=>listener({x:50,y:100}));assert.equal(values,3);assert.equal(interpolations,15);
  t.mock.timers.tick(100);
  await Renderer.act(async()=>listener({x:50,y:100}));assert.equal(values,6);assert.equal(interpolations,30);
  assert.equal(view.root.findAllByType('Particle').length,6);
  await Renderer.act(async()=>completions[0]({finished:false}));assert.equal(view.root.findAllByType('Particle').length,6);
  await Renderer.act(async()=>completions[0]({finished:true}));assert.equal(view.root.findAllByType('Particle').length,5);
 }finally{if(view)await Renderer.act(async()=>view.unmount())}assert.equal(listener,null);
});
