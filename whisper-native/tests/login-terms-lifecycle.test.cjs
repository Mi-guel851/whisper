const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const React = require('react');
const Renderer = require('react-test-renderer');
const load = require('./helpers/load-tsx.cjs');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const session = (id, login, signature = 'sig') => ({ user: { id }, access_token: `header.${btoa(JSON.stringify({ session_id: login }))}.${signature}` });
const shared = load(path.resolve(__dirname, '../../shared/loginTerms.ts'), {});

for (const platform of ['web', 'native']) {
  test(`${platform}: terms ask only on login, survive refresh/navigation/runtime restart, and re-arm on login again`, async () => {
    let current = null, route = '/dashboard', tree, busy = false;
    const values = new Map();
    const storage = { getItem: async key => values.get(key) ?? null, setItem: async (key, value) => values.set(key, value) };
    const noop = () => {};
    const Terms = props => React.createElement('Terms', props);
    global.window = { localStorage: { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) } };
    function component() {
      return load(path.resolve(__dirname, platform === 'web' ? '../../components/TermsGate.tsx' : '../components/TermsGate.tsx'), {
        react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
        'next/navigation': { usePathname: () => route }, 'expo-router': { usePathname: () => route },
        '@/components/TermsModal': { __esModule: true, default: Terms },
        '@/lib/usePromptSession': { usePromptSession: () => current },
        '@/lib/supabase/session': { peekSession: () => current },
        '@/lib/session': { useSession: () => ({ session: current, loading: false }) },
        '@/lib/useCallPriority': { useCallPriority: () => busy },
        '@/lib/promptBus': { setTermsPromptOpen: noop, setIntroPromptPending: noop },
        '@/lib/firstFrame': { useFirstFramePainted: () => true },
        '@/components/SpringModal': { MotionPresence: ({ children }) => children },
        '@/shared/loginTerms': shared,
        '@react-native-async-storage/async-storage': storage,
      }).default;
    }
    let Gate = component();
    const render = () => Renderer.act(async () => {
      if (!tree) tree = Renderer.create(React.createElement(Gate));
      else tree.update(React.createElement(Gate));
    });
    const count = () => tree.root.findAllByType('Terms').length;
    try {
      await render(); assert.equal(count(), 0, 'signed out');
      current = session('alice', 'login-1');
      await render(); assert.equal(count(), 1);
      const staleAccept = tree.root.findByType('Terms').props.onAccept;
      await Renderer.act(async () => staleAccept());
      assert.equal(count(), 0);
      route = '/profile'; await render(); assert.equal(count(), 0);
      current = session('alice', 'login-1', 'refreshed'); await render(); assert.equal(count(), 0);
      await Renderer.act(async () => tree.unmount()); tree = null;
      Gate = component(); await render(); assert.equal(count(), 0, 'restored login in a fresh runtime');
      current = null; await render(); assert.equal(count(), 0);
      current = session('alice', 'login-2'); await render(); assert.equal(count(), 1, 'fresh login asks again');
      await Renderer.act(async () => staleAccept()); assert.equal(count(), 1, 'old login cannot dismiss new login');
      current = session('bob', 'login-3'); await render(); assert.equal(count(), 1);
      assert.match(tree.root.findByType('Terms').props.login, /^bob:/);
      if (platform === 'native') {
        busy = true; await render(); assert.equal(count(), 0, 'calls take priority');
        busy = false; await render(); assert.equal(count(), 1);
      }
      await Renderer.act(async () => tree.root.findByType('Terms').props.onAccept());
      assert.equal(count(), 0);
      assert.equal(values.size, 2, 'one bounded marker per account, not per token');
    } finally { if (tree) await Renderer.act(async () => tree.unmount()); delete global.window; }
  });
}

for (const platform of ['web', 'native']) {
  test(`${platform}: agreement is not dismissed on failed persistence or a changed login`, async () => {
    let current = session('alice', 'login-1'), saveError = Error('offline'), accepts = 0, writes = 0, tree;
    const noop = () => {};
    const supabase = {
      auth: { getSession: async () => ({ data: { session: current }, error: null }) },
      from: () => ({ update: () => ({ eq: () => ({ select: () => ({ single: async () => { writes++; return { error: saveError }; } }) }) }) }),
    };
    const Component = load(path.resolve(__dirname, platform === 'web' ? '../../components/TermsModal.tsx' : '../components/TermsModal.tsx'), {
      react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
      '@/shared/loginTerms': shared,
      '@/lib/supabase/client': { supabase },
      '@/lib/requestDeadline': { withRequestDeadline: request => request },
      '@/lib/supabase': { supabase, authRequest: (_name, fn) => fn(), withAuthTimeout: (_name, fn) => fn() },
      'next/image': { __esModule: true, default: 'Image' },
      'lucide-react': { ShieldCheck: 'ShieldCheck', HeartHandshake: 'HeartHandshake', Ban: 'Ban' },
      './GlassPanel': { __esModule: true, default: 'GlassPanel' }, './Button': { __esModule: true, default: 'Submit' },
      '@/lib/popupChrome': { borderlessPopupStyle: value => value },
      '@/components/SpringModal': { MotionPresence: ({ children }) => children, SpringModal: 'Modal' },
      '@/components/PopupBackdrop': { PopupBackdrop: 'Backdrop' },
      'react-native': { ScrollView: 'ScrollView', View: 'View', Text: 'Text', StyleSheet: { create: value => value } },
      '@/components/BrandIcon': { BrandIonicons: 'Icon' },
      'react-native-reanimated': { __esModule: true, default: { View: 'AnimatedView' }, FadeIn: { duration: noop }, FadeOut: { duration: noop } },
      'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
      '@/components/GradientButton': { GradientButton: 'Submit' }, '@/components/Logo': { GhostMark: 'Ghost', BrandMark: 'BrandMark' },
      '@/lib/haptics': { vibrate: noop }, '@/lib/theme': { COLORS: {}, RADIUS: {}, useStyles: () => ({}) },
    }).default;
    const click = () => Renderer.act(async () => {
      const button = tree.root.findByType('Submit');
      await (platform === 'web' ? button.props.onClick() : button.props.onPress());
    });
    const warn = console.warn;
    console.warn = noop;
    try {
      await Renderer.act(async () => { tree = Renderer.create(React.createElement(Component, { login: shared.loginIdentity(current), onAccept: () => accepts++ })); });
      await click();
      assert.equal(accepts, 0); assert.equal(writes, 1);
      assert.ok(JSON.stringify(tree.toJSON()).includes("Couldn't save your agreement"));
      saveError = null;
      await click(); assert.equal(accepts, 1); assert.equal(writes, 2);
      current = session('alice', 'different-login');
      await click(); assert.equal(accepts, 1); assert.equal(writes, 2, 'stale agreement must not be saved for a different login');
    } finally {
      console.warn = warn;
      if (tree) await Renderer.act(async () => tree.unmount());
    }
  });
}
