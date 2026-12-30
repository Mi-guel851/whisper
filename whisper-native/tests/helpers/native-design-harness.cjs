const fs = require('node:fs');
const path = require('node:path');
const React = require('react');
const ReactDOM = require('react-dom/server');
const RNWeb = require('react-native-web/dist/cjs');
const loadTsx = require('./load-tsx.cjs');

/** Layout preview only: real native TSX/styles on RN Web; device APIs mocked. */
/**
 * `extraMocks` merges over the built-in ones, so a screen that reaches for a
 * module this harness does not know (a provider hook, a screen-only dependency)
 * can still be rendered: `designHarness(390, { "@/lib/ThemeProvider": { ... } })`.
 */
module.exports = function designHarness(width = 390, extraMocks = {}) {
  const root = path.resolve(__dirname, '../..');
  const cache = new Map();
  const RN = { ...RNWeb, Platform: { ...RNWeb.Platform, OS: 'android', select: choices => choices.android ?? choices.default }, useWindowDimensions: () => ({ width, height: 1000, scale: 1, fontScale: 1 }) };
  const svg = { __esModule: true };
  for (const tag of ['Svg', 'Defs', 'LinearGradient', 'RadialGradient', 'Stop', 'Path', 'Circle', 'Ellipse', 'G', 'Rect', 'Line']) {
    const node = tag === 'Svg' ? 'svg' : tag[0].toLowerCase() + tag.slice(1);
    svg[tag] = ({ children, accessible, pointerEvents, style, ...props }) => React.createElement(node, { ...props, style: RN.StyleSheet.flatten(style) }, children);
  }
  svg.default = svg.Svg;
  let theme;
  const gradient = ({ colors, start = { x: 0, y: 0 }, end = { x: 1, y: 1 }, style, children, ...props }) => {
    const degrees = Math.atan2(end.x - start.x, -(end.y - start.y)) * 180 / Math.PI;
    return React.createElement(RN.View, { ...props, style: [style, { backgroundImage: `linear-gradient(${degrees}deg, ${colors.join(',')})` }] }, children);
  };
  const nativeMocks = {
    '@/lib/localePreferences':{useLocalePreferences:()=>({locale:'en',translationLanguage:'en'})},
    '@/components/feed/PhotoWhisper':{PhotoWhisper:()=>null},
    '@/components/feed/LikeBurst':{LikeBurst:()=>null,LikeBurstLayer:()=>null,LikeBurstProvider:({children})=>children},
    react: React, 'react-native': RN, 'react-native-svg': svg,
    'expo-linear-gradient': { LinearGradient: gradient },
    'expo-image': { Image: ({ style, ...props }) => React.createElement('img', { style: RN.StyleSheet.flatten(style), alt: props.alt ?? '' }) },
    'react-native-reanimated': { __esModule: true, default: { View: RN.View }, useReducedMotion: () => true, useSharedValue: value => ({ value }), useAnimatedStyle: () => ({}), cancelAnimation() {}, Easing: {} },
    'expo-router': { router: { push() {}, navigate() {} }, useFocusEffect() {} },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) },
    '@/lib/session': { useSession: () => ({ userId: 'preview-owner' }) },
    '@/lib/toast': { useToast: () => ({ showToast() {} }) },
    '@/lib/verified': { useVerifiedSet: () => new Set(), useVerifiedBadgeType: () => null },
    '@/lib/identity': { useAnonNames: ids => ids.map((id, index) => ['EchoHalo.3468', 'NovaMirage.6125'][index] ?? id) },
    '@/lib/offlineCache': { cacheKey: (...parts) => parts.join(':'), peekCacheSync: () => null },
    '@/components/Avatar': { Avatar: ({ size = 68 }) => React.createElement(RN.View, { style: { width: size, height: size, borderRadius: size / 2, backgroundColor: '#dd8e50', alignItems: 'center', justifyContent: 'center' } }, React.createElement(RN.Text, { style: { fontSize: 28 } }, '☺')) },
    '@/components/VerifiedBadge': { VerifiedBadge: () => null },
    '../VerifiedBadge': { VerifiedBadge: () => null },
    '@/components/LoadingImage': { LoadingImage: () => null },
    '@/components/BrandIcon': { BrandIonicons: ({ name, size = 16, color }) => React.createElement(RN.Text, { style: { fontSize: size, color } }, name.includes('arrow') ? '→' : name.includes('pencil') ? '✎' : '✓') },
    '@/components/Screen': { Screen: ({ children, ambient }) => React.createElement(RN.View, { style: { width, minHeight: 1000, backgroundColor: theme.COLORS.background } }, ambient, children) },
    '@/components/glass/FrostPanel': { FrostPanel: () => null },
    '@/lib/haptics': { vibrate() {} },
    '@/lib/uiWork': {}, '@/lib/net': { useNetworkState: () => 'online', checkConnectionNow: async () => true }, '@/lib/friends': {}, '@/lib/errors': {},
    '@/lib/presence': { presenceManager: { currentIds: () => [], connect: async () => {}, subscribe: () => () => {}, subscribeInterest: () => () => {} } },
    '@/lib/supabase': {},
    '@/components/Spinner': { Spinner: () => null },
    '@/components/skeleton/presets': { DiscoverRailSkeleton: () => null },
    ...extraMocks,
  };
  function load(relative) {
    if (cache.has(relative)) return cache.get(relative);
    const file = path.join(root, relative);
    const actualFile = file;
    if (!fs.existsSync(actualFile)) return {};
    let stateIndex = 0;
    const mocks = { ...nativeMocks,
      __fallback(name) {
        if (name === '@/lib/theme') return theme;
        if (name.startsWith('@/')) {
          for (const suffix of ['.tsx', '.ts']) {
            const target = name.slice(2) + suffix;
            if (fs.existsSync(path.join(root, target))) return load(target);
          }
          return {};
        }
        if (name.startsWith('./') || name.startsWith('../')) {
          const target = path.relative(root, path.resolve(path.dirname(file), name));
          for (const suffix of ['.tsx', '.ts']) if (fs.existsSync(path.join(root, target + suffix))) return load(target + suffix);
        }
        return undefined;
      },
    };
    // Keep this preview independent of network/auth. React effects do not run in SSR.
    if (relative === 'app/(tabs)/discover.tsx') mocks.react = { ...React, useState(initial) {
      const index = stateIndex++;
      const seed = Array.isArray(initial) && initial.length === 0 ? [{ profile_id: 'person-a', active_recent: true }, { profile_id: 'person-b', active_recent: false }] : initial === true ? false : initial;
      return React.useState(seed);
    } };
    const result = loadTsx(actualFile, mocks);
    if (relative === 'app/(tabs)/discover.tsx') {
      const component = result.default;
      result.default = props => { stateIndex = 0; return React.createElement(component, props); };
    }
    cache.set(relative, result);
    return result;
  }
  theme = load('lib/theme.ts');
  function render(component, props, appearance = 'light') {
    theme.applyPalette(appearance === 'light' ? theme.LIGHT : theme.DARK);
    return ReactDOM.renderToStaticMarkup(React.createElement(component, props));
  }
  return { load, render, theme, RN, React, css: () => RNWeb.StyleSheet.getSheet().textContent };
};
