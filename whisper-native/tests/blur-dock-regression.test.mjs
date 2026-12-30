import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');

test('Android dock retains native selection and gates native blur on rebuilt binaries', () => {
  const tabs = read('app/(tabs)/_layout.tsx');
  assert.match(tabs, /<NativeTabs/);
  assert.doesNotMatch(tabs, /<Tabs\b|tabBarBackground/);
  assert.match(tabs, /NativeModules\.WhisperNativeTabBlur\?\.available === true/);
  assert.match(read('lib/nativeTabBar.ts'), /nativeBlur && translucent/);
  const patch = read('scripts/patch-native-tabs.cjs');
  assert.match(patch, /addView\(contentView\)[\s\S]*addView\(it\)[\s\S]*addView\(bottomNavigationView\)/);
  assert.match(patch, /isClickable = false/);
  assert.match(patch, /Build\.VERSION_CODES\.S/);
});

test('backdrop lease is held through the bounded slide-down exit', () => {
  const modal = read('components/SpringModal.tsx');
  assert.match(modal, /usePopupBackdropLease\(\(shown \|\| retained\) && backdrop\)/);
  for (const [file, state] of [
    ['components/SocialFollowPrompt.tsx', 'open'],
    ['components/WhispersAi.tsx', 'open'],
    ['components/AnnouncementPrompt.tsx', 'fadeVisible'],
    ['components/feed/HomeWindow.tsx', 'visible'],
  ]) {
    const source = read(file);
    assert.match(source, /<Modal motion="none" backdrop=\{false\}/, file);
    assert.ok(source.includes(`<PopupBackdrop active={${state}} />`), file);
  }
  assert.match(read('components/Sheet.tsx'), /<PopupBackdrop active=\{visible \|\| retained\}\/>/);
  assert.match(read('components/PopupBackdropHost.tsx'), /if \(!open && !retained\) return null/);
});
