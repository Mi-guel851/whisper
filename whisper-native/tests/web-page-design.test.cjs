const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const makeHarness = require('./helpers/native-design-harness.cjs');
const root = path.resolve(__dirname, '..');

test('Discover geometry fits narrow phones, large text and three-column tablet rails', () => {
  const h = makeHarness();
  const { discoverLayout, CONTENT_MAX_WIDTH } = h.load('lib/layout.ts');
  assert.equal(CONTENT_MAX_WIDTH, 720, 'feed/dashboard reading width must not change');
  for (const width of [280, 320, 390, 640, 768, 1024, 1400]) for (const scale of [1, 1.6]) {
    const layout = discoverLayout(width, scale);
    assert.ok(layout.frameWidth <= width);
    assert.ok(layout.tileWidth <= layout.frameWidth - 32);
    assert.ok(layout.personWidth <= layout.frameWidth - 32);
    assert.equal(layout.tileHeight, Math.ceil(198 * layout.density * scale));
    if (layout.frameWidth >= 768) assert.ok(Math.abs(3 * layout.tileWidth + 60 - layout.frameWidth) < 0.01);
  }
});

test('native Discover renders the web sections and hero palettes in both themes', () => {
  for (const appearance of ['light', 'dark']) {
    const h = makeHarness();
    const { default: Discover } = h.load('app/(tabs)/discover.tsx');
    const html = h.render(Discover, {}, appearance);
    const text = html.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ');
    let position = -1;
    for (const label of ['Discover', 'Friends', 'Whisper Games', 'Public Feed', 'People You May Know', 'Support', 'Legal']) {
      const next = text.indexOf(label, position + 1); assert.ok(next > position, label); position = next;
    }
    assert.ok(!text.includes('Hot right now'));
    for (const color of ['#6d28d9', '#a855f7', '#0e7490', '#22d3ee', '#9d174d', '#ec4899']) assert.ok(html.includes(color), color);
    assert.ok(text.includes('EchoHalo.3468'));
    for (const label of ['Friends', 'Whisper Games', 'Public Feed', 'Feedback', 'Support', 'Help Center', 'Guidelines', 'Privacy Policy', 'Terms of Service']) assert.ok(html.includes(`aria-label="${label}"`), label);
  }
});

test('profile cover switches artwork and readable edit controls with the theme', () => {
  const h = makeHarness();
  const { CoverBanner } = h.load('components/profile/CoverBanner.tsx');
  const light = h.render(CoverBanner, { onEditPress() {} }, 'light');
  const dark = h.render(CoverBanner, { onEditPress() {} }, 'dark');
  assert.ok(light.includes('#f0fcfe')); assert.ok(dark.includes('#0e1833'));
  assert.ok(light.includes('Edit profile')); assert.ok(dark.includes('Edit profile'));
  assert.notEqual(light, dark);
});

test('wallet card preserves exact balance and wallet accessibility action', () => {
  const h = makeHarness(320);
  const { ProfileWalletCard } = h.load('components/profile/ProfileWalletCard.tsx');
  const html = h.render(ProfileWalletCard, { balance: 1254618, onPress() {} });
  assert.ok(html.includes('1,254,618')); assert.ok(html.includes('Get coins'));
  assert.ok(html.includes('Open the coin wallet. Balance 1,254,618 coins'));
  assert.ok(html.includes('<svg'));
});

test('native chest retains all web illustration paths', () => {
  const web = fs.readFileSync(path.join(root, '../components/profile/CoinChestIllustration.tsx'), 'utf8');
  const native = fs.readFileSync(path.join(root, 'components/profile/CoinChestIllustration.tsx'), 'utf8');
  const paths = source => [...source.matchAll(/\bd="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(paths(native), paths(web));
  assert.ok(!native.includes('feGaussianBlur'));
});

test('owner tabs have the web gradient selection while public tabs keep their appearance', () => {
  const h = makeHarness();
  const { ProfileTabBar } = h.load('components/profile/ProfileTabBar.tsx');
  const props = { active: 'whispers', onChange() {} };
  const own = h.render(ProfileTabBar, { ...props, appearance: 'own' });
  const other = h.render(ProfileTabBar, props);
  assert.ok(own.includes('linear-gradient'));
  assert.ok(!other.includes('linear-gradient'));
  for (const label of ['Whispers', 'Replies', 'Saved', 'Media']) assert.ok(own.includes(label));
});

test('profile header keeps web order and author-only history protection', () => {
  const source = fs.readFileSync(path.join(root, 'screens/profile/ProfileScreen.tsx'), 'utf8');
  const bio = source.indexOf('{profile?.bio || "Just here for the honest whispers"}');
  const wallet = source.indexOf('<ProfileWalletCard');
  const stats = source.indexOf('<StatRow stats=');
  assert.ok(bio >= 0 && bio < wallet && wallet < stats);
  assert.ok(source.includes('ListEmptyComponent={resolvedId !== viewerId'));
  assert.ok(source.includes('mode === "own" ? (profile?.display_name?.trim()'));
});
