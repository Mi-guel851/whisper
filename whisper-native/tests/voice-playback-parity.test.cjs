const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const React = require('react');
const Renderer = require('react-test-renderer');
const load = require('./helpers/load-tsx.cjs');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

test('voice playback is lazy, autoplays a tapped claim, supports speed and releases on background', async () => {
  const players = [], stops = new Set();
  const focus = load(path.resolve(__dirname, "../lib/voicePlaybackFocus.ts"), {});
  const scope = { isActive: () => true, subscribe: fn => { stops.add(fn); return () => stops.delete(fn); } };
  const Context = React.createContext(scope);
  const { VoiceNotePlayer } = load(path.resolve(__dirname, '../components/VoiceNotePlayer.tsx'), {
    '@/lib/voicePlaybackFocus': focus,
    './chat/MediaScope': { ChatMediaScopeContext: Context },
    '@/lib/localFirst/media':{localMedia:async()=>null,currentMediaOwner:()=>null},'@/lib/voiceNoteProximity':{useVoiceNoteProximity(){}},'@/components/BrandIcon': { BrandIonicons: 'Icon' }, '@/components/ViewOnceMark': { ViewOnceMark: 'Once' }, '@/components/ViewOnceContent': { ViewOnceContent: 'OnceContent' },
    '@/components/Spinner': { Spinner: 'Spinner' }, './Waveform': { Waveform: 'Waveform' },
    '@/lib/format': { formatDuration: String },
    '@/lib/theme': { COLORS: { background: '#ffffff', purple: '#7c3aed', text: '#111', muted: '#888' }, GLASS: {}, useStyles: make => make() },
    'react-native': { View: 'View', Text: 'Text', Pressable: 'Pressable', StyleSheet: { create: x => x } },
    '@/lib/audioPlayer': { waitForAudioPlayerLoad: async () => {}, releaseAudioPlayer: p => { if (p) p.releases++; } },
    'expo-audio': { setAudioModeAsync: async () => {}, createAudioPlayer: () => {
      const p = { duration: 14, currentTime: 0, isLoaded: true, currentStatus: { isLoaded: true, duration: 14, currentTime: 0 }, plays: 0, releases: 0,
        addListener: () => ({ remove() {} }), play() { this.plays++; }, pause() {}, async seekTo(value) { this.seek = value; }, setPlaybackRate(value) { this.rate = value; } };
      players.push(p); return p;
    } },
  });
  let a, b;
  const props = { uri: 'file://first', durationMs: 15000, peaks: [], autoPlay: false, controlColor: '#D8F3E8' };
  try {
    await Renderer.act(async () => { a = Renderer.create(React.createElement(VoiceNotePlayer, props)); });
    assert.equal(players.length, 0, 'scrolling/mounting never creates a native player');
    const playStyle = [a.root.findAllByType('Pressable')[0].props.style({pressed:false})].flat(Infinity).filter(Boolean);
    assert.ok(playStyle.some(s => s.backgroundColor === '#D8F3E8'), 'the control uses the actual bubble colour');
    await Renderer.act(async () => { await a.root.findAllByType('Pressable')[0].props.onPress(); });
    assert.equal(players[0].plays, 1);
    const speed = a.root.findAllByType('Pressable').find(n => n.props.accessibilityLabel.startsWith('Playback speed'));
    await Renderer.act(async () => speed.props.onPress());
    assert.equal(players[0].rate, 1.5);
    const track = a.root.findAllByType('Pressable').find(n => n.props.accessibilityLabel === 'Seek voice note');
    await Renderer.act(async () => { track.props.onLayout({ nativeEvent: { layout: { width: 100 } } }); track.props.onPress({ nativeEvent: { locationX: 50 } }); });
    assert.equal(players[0].seek, 7, 'waveform taps seek to the measured audio duration');
    await Renderer.act(async () => { const ticket = focus.beginVoiceClaim(); focus.rememberVoiceClaim('file://claimed', ticket); b = Renderer.create(React.createElement(VoiceNotePlayer, { ...props, uri: 'file://claimed', autoPlay: true })); });
    assert.equal(players.length, 2);
    assert.equal(players[1].plays, 1, 'the claimed source plays without a second tap');
    assert.equal(players[0].releases, 1, 'only one voice note may play at once');
    await Renderer.act(async () => b.unmount()); b = null;
    await Renderer.act(async () => { b = Renderer.create(React.createElement(VoiceNotePlayer, { ...props, uri: 'file://claimed', autoPlay: true })); });
    assert.equal(players.length, 2, 'recycling the row must not autoplay its old claimed source');
    await Renderer.act(async () => { for (const stop of stops) stop(); });
    assert.equal(players[1].releases, 1, 'background/focus invalidation releases the active native player');
  } finally {
    await Renderer.act(async () => { a?.unmount(); b?.unmount(); });
  }
});
