const { readFileSync: readCurrentFile } = require("node:fs");
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const path = require('node:path');
const React = require('react');
const render = require('react-test-renderer');
global.IS_REACT_ACT_ENVIRONMENT = true;
const load = (relative, mocks) => require('./helpers/load-tsx.cjs')(path.join(__dirname, '..', relative), { ...mocks, '@/components/SpringPressable': {SpringPressable: mocks['react-native']?.Pressable} });
test("Android commits tab navigation on the completed spring press, with accessible selection", async () => {
let presses=0; const {TabPressTarget}=load('components/navigation/TabPressTarget.tsx',{'react-native':{Platform:{OS:'android'},Pressable:'NativeButton'}}); let tree; try { await render.act(async()=>{tree=render.create(React.createElement(TabPressTarget,{onPress:()=>presses++,label:'Inbox',selected:true,style:{},pressedStyle:{},rippleColor:'#abcdef'},React.createElement('View')))});const button=tree.root.findByType('NativeButton');assert.equal(button.props.accessibilityRole,'tab');assert.equal(button.props.accessibilityLabel,'Inbox');assert.equal(button.props.accessibilityState.selected,true);assert.equal(presses,0);button.props.onPress();assert.equal(presses,1); } finally {if(tree)await render.act(async()=>tree.unmount());}
});
test('tab work resumes after the committed frame and rapid presses cancel the older release', () => {
  const events = [], frames = new Map(); let next = 0;
  const { createTabWorkGate } = load('lib/tabWorkGate.ts', { './uiWork': {
    pauseUiWork: (...args) => events.push(['pause', ...args]), resumeUiWork: (...args) => events.push(['resume', ...args]),
  }});
  const gate = createTabWorkGate(task => { frames.set(++next, task); return next; }, id => frames.delete(id));
  gate.committed(); assert.equal(frames.size, 0);
  gate.begin(); assert.equal(events[0][0], 'pause');
  gate.committed(); assert.equal(frames.size, 1);
  gate.begin(); assert.equal(frames.size, 0);
  gate.committed(); assert.equal(frames.size, 1);
  const run = [...frames.values()][0]; frames.clear(); run();
  assert.equal(events.filter(event => event[0] === 'resume').length, 1);
  gate.committed(); assert.equal(frames.size, 0);
  gate.begin(); gate.committed(); gate.dispose(); assert.equal(frames.size, 0);
  assert.equal(events.at(-1)[0], 'resume');
});
test('iOS keeps the standard accessible press target and pressed styling', async () => {
  let presses = 0;
  const { TabPressTarget } = load('components/navigation/TabPressTarget.tsx', {
    'react-native': { Platform: { OS: 'ios' }, Pressable: 'JSButton' },
    'react-native-gesture-handler': { RectButton: 'NativeButton' },
  });
  let tree;
  await render.act(async () => { tree = render.create(React.createElement(TabPressTarget, {
    onPress: () => presses++, label: 'Home', selected: false, style: { flex: 1 },
    pressedStyle: { opacity: 0.85 }, rippleColor: '#abcdef',
  }, React.createElement('View'))); });
  const button = tree.root.findByType('JSButton');
  assert.equal(button.props.accessibilityRole, 'tab');
  assert.equal(button.props.accessibilityState.selected, false);
  assert.equal(button.props.style({ pressed: true })[1].opacity, 0.85);
  button.props.onPress(); assert.equal(presses, 1);
  await render.act(async () => tree.unmount());
});
