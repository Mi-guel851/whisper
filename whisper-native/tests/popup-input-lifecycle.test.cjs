const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),React=require('react'),Renderer=require('react-test-renderer'),load=require('./helpers/load-tsx.cjs');
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
test('popup autofocus waits for a visible sheet frame, registers its input and cancels on exit',async()=>{
 let focused=0,ready=false;const frames=new Map();let serial=0;const oldRequest=global.requestAnimationFrame,oldCancel=global.cancelAnimationFrame;
 global.requestAnimationFrame=fn=>{frames.set(++serial,fn);return serial;};global.cancelAnimationFrame=id=>frames.delete(id);
 const Input=React.forwardRef((props,ref)=>{React.useImperativeHandle(ref,()=>({focus:()=>focused++}));return React.createElement('SheetInput',props);});
 const {PopupTextInput}=load(path.resolve(__dirname,'../components/PopupTextInput.tsx'),{'react-native':{TextInput:Input},'@gorhom/bottom-sheet':{BottomSheetTextInput:Input,useBottomSheetInternal:()=>({})},'@/lib/sheetPresentation':{useSheetPresented:()=>ready}});
 let view;try{
  await Renderer.act(async()=>{view=Renderer.create(React.createElement(PopupTextInput,{autoFocus:true}))});assert.equal(frames.size,0);assert.equal(focused,0);assert.equal(view.root.findByType('SheetInput').props.autoFocus,false);
  ready=true;await Renderer.act(async()=>view.update(React.createElement(PopupTextInput,{autoFocus:true})));assert.equal(frames.size,1);for(const[id,fn]of frames){frames.delete(id);fn()}assert.equal(focused,1);
  ready=false;await Renderer.act(async()=>view.update(React.createElement(PopupTextInput,{autoFocus:true})));ready=true;await Renderer.act(async()=>view.update(React.createElement(PopupTextInput,{autoFocus:true})));await Renderer.act(async()=>view.unmount());assert.equal(frames.size,0);
 }finally{if(view)await Renderer.act(async()=>view.unmount());global.requestAnimationFrame=oldRequest;global.cancelAnimationFrame=oldCancel;}
});
test('inactive keyboard lifts register no listeners and reject late input measurements',async()=>{
 const listeners=new Map(),timers=new Map(),moves=[];let id=0,measure;const input={measureInWindow:cb=>{measure=cb}};class Value{setValue(){}stopAnimation(){}}
 const {KeyboardShift}=load(path.resolve(__dirname,'../components/KeyboardShift.tsx'),{'react-native':{Animated:{Value,View:'Animated',timing:(_v,c)=>({start:()=>moves.push(c.toValue)})},Dimensions:{get:()=>({height:400})},Keyboard:{addListener:(name,fn)=>{listeners.set(name,fn);return{remove:()=>listeners.delete(name)}}},Platform:{OS:'android'},TextInput:{State:{currentlyFocusedInput:()=>input}}},'@/lib/keyboardLift':{claimKeyboardLift:()=>()=>{},keyboardLiftClaimed:()=>false,subscribeInputFocus:()=>()=>{}}});
 const oldSet=global.setTimeout,oldClear=global.clearTimeout;global.setTimeout=fn=>{timers.set(++id,fn);return id};global.clearTimeout=n=>timers.delete(n);let view;
 try{await Renderer.act(async()=>{view=Renderer.create(React.createElement(KeyboardShift,{active:false,ownsModal:true}))});assert.equal(listeners.size,0);await Renderer.act(async()=>view.update(React.createElement(KeyboardShift,{active:true,ownsModal:true})));listeners.get('keyboardDidShow')({endCoordinates:{screenY:400,height:300}});for(const[n,fn]of timers){timers.delete(n);fn()}assert.equal(typeof measure,'function');await Renderer.act(async()=>view.update(React.createElement(KeyboardShift,{active:false,ownsModal:true})));measure(0,500,100,48);assert.equal(moves.length,0);assert.equal(timers.size,0);assert.equal(listeners.size,0);}finally{global.setTimeout=oldSet;global.clearTimeout=oldClear;if(view)await Renderer.act(async()=>view.unmount())}
});
