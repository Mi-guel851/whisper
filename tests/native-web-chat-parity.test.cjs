const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), ts = require('typescript');
const { createRequire } = require('node:module');
const root = path.resolve(__dirname, '..'), file = 'whisper-native/app/conversation.tsx';
const nativeRequire = createRequire(path.join(root, 'whisper-native/package.json'));
const React = nativeRequire('react'), Renderer = nativeRequire('react-test-renderer');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
function compile(source, globals = {}) {
  const module = { exports: {} };
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  vm.runInNewContext(`(function(require,module,exports){${js}})`, { ...globals, console })(nativeRequire, module, module.exports);
  return module.exports;
}
function declaration(name, sourceFile = file) {
  const source = read(sourceFile), ast = ts.createSourceFile(sourceFile, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let result;
  function visit(node) {
    if ((ts.isFunctionDeclaration(node) || ts.isVariableDeclaration(node)) && node.name?.getText(ast) === name) result = ts.isFunctionDeclaration(node) ? node.getText(ast) : `const ${node.getText(ast)};`;
    ts.forEachChild(node, visit);
  }
  visit(ast); assert.ok(result, name); return result;
}
const core = compile(read('whisper-native/lib/bubbleStyleCore.ts'));
const web = compile(declaration('BUBBLE_STYLES', 'lib/bubbleStyle.ts') + '\nexports.styles=BUBBLE_STYLES;').styles;
test('native outgoing surfaces match every opaque web palette in light and dark mode', () => {
  for (const item of web.filter(item => item.key !== 'glass')) for (const theme of ['light', 'dark']) {
    const actual = core.bubbleStyleForTheme(item.key, theme);
    const hi = String(item[theme].hi || item[theme].bg).toLowerCase();
    assert.equal(actual.colors[0].toLowerCase(), hi);
    assert.equal(actual.colors[1].toLowerCase(), item[theme].bg.toLowerCase());
    assert.equal(core.bubbleStyleForTheme(item.key, theme), actual, 'recycled rows reuse presentation objects');
  }
  assert.equal(core.bubbleStyleForTheme('aurora', 'mono').colors[0], '#272C30');
});
test('theme-specific palettes keep readable ink and Glass keeps its existing opaque readability fix', () => {
  const contrast = compile(read('whisper-native/lib/bubbleContrast.ts'));
  for (const theme of ['light', 'dark', 'mono']) for (const item of web) {
    const surface = contrast.readableBubble(core.bubbleStyleForTheme(item.key, theme).colors, theme === 'light' ? '#EDE7F6' : '#000000');
    assert.equal(surface.ink, theme === 'light' ? '#000000' : '#FFFFFF');
    if (item.key === 'glass') assert.ok(surface.rim);
  }
});
test('bubble padding and receipt spacing retain the web rhythm without a JS text-measurement loop', () => {
  const shape = compile(read('whisper-native/lib/bubbleShape.ts'));
  assert.equal(shape.BUBBLE_PAD_H, 12); assert.equal(shape.BUBBLE_PAD_V, 8);
  assert.equal(shape.BUBBLE_RADIUS, 20); assert.equal(shape.QUOTE_RADIUS, 12);
  const source = read(file);
  assert.match(source, /inlineReceipt: \{ fontSize: 10, lineHeight: emojiSafeLineHeight\(14\) \}/);
  assert.match(source, /fontSize: 14,\s*lineHeight: emojiSafeLineHeight\(14\)/);
  assert.match(declaration('BubbleBody'), /\\u2002/);
  assert.doesNotMatch(declaration('BubbleBody'), /onTextLayout|requestAnimationFrame|setInterval/);
});
test('native composer puts text and attachments inside the field, with a separate microphone/send control', () => {
  const noop = () => {}, styles = new Proxy({}, { get: (_, key) => key });
  const Composer = compile(declaration('ComposerRow') + '\nmodule.exports=ComposerRow;', {
    memo: fn => fn, useStyles: () => styles, makeStyles: noop, useSyncExternalStore: (_, get) => get(), useRef: value => ({ current: value }),
    useFocusEffect: noop, useCallback: fn => fn, useEffect: noop, View: 'View', Pressable: 'Pressable', SparkTextInput: 'Input', Ionicons: 'Icon', LinearGradient: 'Gradient',
    BlurView: 'BlurView', COMPOSER_BLUR_INTENSITY: 24, BLUR_METHOD: 'none', BLUR_REDUCTION: 4, COLORS: {}, GLASS: {}, GRADIENT_COLORS: ['#00FFFF', '#8800FF'], StyleSheet: { absoluteFill: {} },
  });
  for (const draft of ['', 'Hello']) {
    const tree = Composer({ store: { get: () => draft }, onCapturePhoto: noop });
    const [field, action] = tree.props.children;
    assert.equal(field.props.style, 'composerField');
    assert.equal(field.props.children.some(child => child?.type === 'Input'), true);
    const labels = field.props.children.filter(Boolean).map(child => child.props.accessibilityLabel);
    assert.ok(labels.includes('Take a photo'));
    assert.equal(action.props.accessibilityLabel, draft ? 'Send message' : 'Start a free voice note');
  }
});
test('missed, unanswered, connected and video receipts keep the same meaning as web for both participants', () => {
  const native = compile(read('whisper-native/lib/calls/callFormat.ts'));
  const web = compile(read('lib/calls/callFormat.ts'));
  for (const status of ['ringing','answered','completed','missed','expired','canceled','declined','busy','failed']) for (const viewer of ['caller','callee']) for (const kind of ['audio','video']) {
    const entry = { id: 'call', caller_id: 'caller', callee_id: 'callee', status, call_type: kind,
      started_at: '2026-11-18T00:00:00Z', answered_at: ['answered','completed'].includes(status) ? '2026-11-18T00:00:10Z' : null,
      ended_at: status === 'ringing' ? null : '2026-11-18T00:01:40Z', duration_ms: 90000 };
    assert.equal(JSON.stringify(native.describeCallEntry(entry, viewer, Date.parse('2026-11-18T00:02:00Z'))), JSON.stringify(web.describeCallEntry(entry, viewer, Date.parse('2026-11-18T00:02:00Z'))));
  }
});
test('call cards expose all server details and keep the callback handler independently actionable', async () => {
  const styles = new Proxy({}, { get: (_, key) => key }), noop = () => {};
  const Row = compile(['CallLogRow','CallDetailRow','longStamp'].map(name => declaration(name)).join('\n')+'\nmodule.exports=CallLogRow;', {
    useState: React.useState, useStyles: () => styles, makeStyles: noop, Text: 'Text', View: 'View', Pressable: 'Pressable', Ionicons: 'Icon',
    COLORS: { danger: '#ff0000', success: '#00aa00', subtle: '#888888', cyan: '#00FFFF' }, CHAT: {}, vibrate: noop,
    LinearGradient: 'Gradient', StyleSheet: { absoluteFill: {} }, GRADIENT_COLORS: ['#00FFFF', '#8800FF'],
  });
  let tree, calls = 0;
  const props = { view: { tone: 'neutral', direction: 'outgoing', kind: 'audio', title: 'Voice call', label: 'Outgoing voice call', status: 'Completed', duration: '1:30', connected: true },
    entry: { started_at: '2026-11-18T00:00:00Z', answered_at: '2026-11-18T00:00:10Z', ended_at: '2026-11-18T00:01:40Z' },
    time: '12:00 AM', showCallBack: false, callBackRestriction: null, onCallBack: () => calls++ };
  try {
    await Renderer.act(async () => { tree = Renderer.create(React.createElement(Row, props)); });
    await Renderer.act(async () => tree.root.findByProps({ accessibilityLabel: 'Show call details' }).props.onPress());
    const text = tree.root.findAllByType('Text').map(node => node.props.children);
    for (const label of ['Started','Answered','Ended','Duration','1:30']) assert.ok(text.includes(label));
    await Renderer.act(async () => tree.update(React.createElement(Row, { ...props, showCallBack: true })));
    await Renderer.act(async () => tree.root.findByProps({ accessibilityLabel: 'Call back' }).props.onPress());
    assert.equal(calls, 1);
  } finally { if (tree) await Renderer.act(async () => tree.unmount()); }
});
