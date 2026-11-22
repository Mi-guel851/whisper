const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const load = require('./helpers/load-tsx.cjs');
const root = path.resolve(__dirname,'..');

test('swipe reply focuses the actual composer and reopens a dismissed keyboard', () => {
  const source = fs.readFileSync(path.join(root,'app/conversation.tsx'),'utf8');
  const file = ts.createSourceFile('conversation.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
  let callback;
  function visit(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(file)==='replyToMessage') callback=node.initializer.arguments[0].getText(file);
    ts.forEachChild(node,visit);
  }
  visit(file); assert.ok(callback);
  const js = ts.transpile(`const reply = ${callback}`,{target:ts.ScriptTarget.ES2022});
  const events=[];
  let focused=false,visible=false;
  const input={isFocused:()=>focused,focus:()=>{events.push('focus');focused=true},blur:()=>{events.push('blur');focused=false}};
  const reply = new Function('setReplyingTo','setEmojiOpen','composerInputRef','Keyboard',`${js}; return reply;`)(
    message=>events.push(message.id), value=>events.push(`emoji:${value}`),{current:input},{isVisible:()=>visible});
  reply({id:'message'});
  assert.deepEqual(events,['message','emoji:false','focus']);
  events.length=0; reply({id:'second'});
  assert.deepEqual(events,['second','emoji:false','blur','focus']);
  visible=true; events.length=0; reply({id:'third'});
  assert.deepEqual(events,['third','emoji:false','focus']);
  assert.match(source, /composerInputRef=\{composerInputRef\}/);
  assert.match(source, /const inputRef = composerInputRef \?\? localInputRef/);
  assert.match(source, /onReply=\{replyToMessage\}/);
});

test('caret uses native local coordinates in the measured RN window, rejecting stale and unfocused results', async () => {
  const frames=[], emitted=[], pending=[];
  const original=global.requestAnimationFrame;
  global.requestAnimationFrame=fn=>{frames.push(fn);return frames.length};
  try {
    const {emitSparkAtCaret}=load(path.join(root,'lib/typingCaret.ts'),{
      'react-native':{Platform:{OS:'android'},findNodeHandle:()=>10,NativeModules:{WhisperCallService:{measureTypingCaret:()=>new Promise(resolve=>pending.push(resolve))}}},
      './typingSparks':{emitTypingSpark:event=>emitted.push(event)}
    });
    let focused=true;
    const input={isFocused:()=>focused,measureInWindow:fn=>fn(20,300,240,100)};
    const flush=()=>new Promise(resolve=>setImmediate(resolve));
    emitSparkAtCaret(input,'blue');frames.shift()();
    pending.shift()({x:999,y:999,height:20,localX:42,localY:64});await flush();
    assert.deepEqual(emitted,[{x:62,y:364,color:'blue'}]);
    emitSparkAtCaret(input);frames.shift()();
    emitSparkAtCaret(input);frames.shift()();
    pending.shift()({localX:10,localY:20});await flush();assert.equal(emitted.length,1);
    pending.shift()({localX:60,localY:80});await flush();assert.equal(emitted.length,2);
    emitSparkAtCaret(input);frames.shift()();focused=false;
    pending.shift()({localX:20,localY:30});await flush();assert.equal(emitted.length,2);
    focused=true;emitSparkAtCaret(input);frames.shift()();
    pending.shift()({x:99,y:99,height:20});await flush();assert.equal(emitted.length,2,'older APK coordinates cannot paint at a guessed location');
    emitSparkAtCaret(input);frames.shift()();
    pending.shift()({localX:42,localY:140});await flush();assert.equal(emitted.length,2,'scrolled-out caret cannot emit');
  } finally {global.requestAnimationFrame=original;}
});
