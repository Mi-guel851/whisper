const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const ts = require("typescript");

// React Native injects a global `__DEV__` for every JS bundle; plain Node does
// not. `expo-modules-core` ships *source* as its package entry (`main:
// src/index.ts`, `exports["."].default`), so the very first screen import
// compiles and evaluates `if (__DEV__ && …)` at module scope and dies with
// "ReferenceError: __DEV__ is not defined" before a test can render anything.
// Define it the way a release bundle would, so the suite exercises production
// behaviour instead of a dev build.
if (typeof globalThis.__DEV__ === "undefined") globalThis.__DEV__ = false;

// Execute real TSX with real React while substituting only native/platform
// imports. This keeps screen lifecycle and hook tests runnable without a phone.
const compiled = new Map();
const nativeRoot = path.resolve(__dirname, "../..");
const appModulePaths = [path.join(nativeRoot, "node_modules")];
const originalResolveFilename = Module._resolveFilename;
/** Node only derives `node_modules` from a parent inside the app tree; a parent
 * in the repository root needs the app's paths handed to it explicitly. */
const resolveFromApp = (request, parent, isMain, options) =>
  originalResolveFilename.call(Module, request, parent, isMain, {
    ...(options ?? {}),
    paths: [...(options?.paths ?? []), ...appModulePaths],
  });
Module._resolveFilename = function resolveWithTypeScript(
  request,
  parent,
  isMain,
  options
) {
  let candidate = request;
  if (candidate.startsWith("@/"))
    candidate = path.join(nativeRoot, candidate.slice(2));
  try {
    return originalResolveFilename.call(
      this,
      candidate,
      parent,
      isMain,
      options
    );
  } catch (error) {
    if (!path.extname(candidate)) {
      /* React Native resolves `.android.js` / `.ios.js` / `.native.js` at
         bundle time; plain Node does not. Native packages (for example
         `@react-native-community/blur`) rely on that, so a test that loads a
         real component would otherwise stop at "Cannot find module". */
      for (const extension of [".ts", ".tsx", ".android.js", ".ios.js", ".native.js", ".android.tsx", ".ios.tsx"]) {
        try {
          return resolveFromApp(`${candidate}${extension}`, parent, isMain, options);
        } catch {}
      }
    }
    /* Some suites load a component from the repository root (`../components`)
       while this app owns the installed packages. Resolve those bare
       specifiers against this app's node_modules rather than the missing
       root one. */
    if (!candidate.startsWith(".") && !path.isAbsolute(candidate)) {
      try {
        return resolveFromApp(candidate, parent, isMain, options);
      } catch {}
    }
    throw error;
  }
};

function compileTypeScript(module, filename) {
  const source = fs.readFileSync(filename, "utf8");
  const output = ts.transpileModule(source, {
    fileName: filename,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText;
  module._compile(output, filename);
}
require.extensions[".ts"] = compileTypeScript;
require.extensions[".tsx"] = compileTypeScript;

module.exports = function loadTsx(filename, mocks) {
  // Platform compatibility defaults only. Explicit per-test animation callbacks
  // remain authoritative; business modules are never replaced here.
  mocks = { ...mocks };
  const animation =
    mocks["react-native-reanimated"] ?? (mocks["react-native"] ? {} : null);
  if (animation) {
    const React = require("react");
    const host = mocks["react-native"] ?? {};
    const animated = animation.default ?? {};
    mocks["react-native-reanimated"] = {
      ReduceMotion: { System: "system", Always: "always", Never: "never" },
      __esModule: true,
      Easing: {
        linear: (value) => value,
        cubic: (value) => value ** 3,
        quad: (value) => value * value,
        bezier: () => (value) => value,
        out: (fn) => fn,
        in: (fn) => fn,
        inOut: (fn) => fn,
      },
      useSharedValue: (value) => React.useRef({ value }).current,
      useAnimatedStyle: (fn) => fn(),
      withTiming: (value) => value,
      withDelay: (_delay, value) => value,
      withRepeat: (value) => value,
      interpolate: (value, input, output) =>
        output[0] +
        ((value - input[0]) / (input.at(-1) - input[0])) *
          (output.at(-1) - output[0]),
      Extrapolation: { CLAMP: "clamp" },
      makeMutable: (value) => ({ value }),
      runOnUI: (callback) => callback,
      runOnJS: (callback) => callback,
      measure: () => null,
      useAnimatedRef: () => {
        const ref = React.useRef(null);
        const assign = React.useCallback((value) => {
          ref.current = value;
        }, []);
        return assign;
      },
      useAnimatedReaction: () => {},
      interpolateColor: (_progress, _stops, colors) => colors.at(-1),
      useReducedMotion: () => false,
      withSpring: (value) => value,
      withSequence: (...values) => values.at(-1),
      cancelAnimation: () => {},
      ...animation,
      default: {
        View: host.View ?? "AnimatedView",
        createAnimatedComponent: (component) => component,
        ...animated,
      },
    };
  }
  /* RNGH IS A PLATFORM BOUNDARY.
   *
   * `components/SpringPressable` — the app's shared press target — imports
   * `Pressable` from react-native-gesture-handler, because press feedback must
   * run on the UI thread. Loading the real package in a test renderer reaches
   * for `TurboModuleRegistry.getEnforcing('RNGestureHandlerModule')`, which does
   * not exist outside a native host, and the whole screen dies at import time.
   *
   * So the boundary is substituted once here: RNGH's `Pressable` becomes the RN
   * host `Pressable` the test already stubbed (same props, same ref, same
   * `onPress`/`onPressIn`/`onPressOut` callbacks), and the gesture classes stay
   * as inert leaves. A suite that wants to inspect RNGH itself still passes its
   * own explicit `"react-native-gesture-handler"` mock, which wins below.
   */
  const host = mocks["react-native"];
  if (host && !mocks["react-native-gesture-handler"]) {
    const inert = () => null;
    const gesture = Object.assign(() => gesture, {
      onBegin: () => gesture,
      onStart: () => gesture,
      onUpdate: () => gesture,
      onEnd: () => gesture,
      onFinalize: () => gesture,
      enabled: () => gesture,
      runOnJS: () => gesture,
      simultaneousWithExternalGesture: () => gesture,
      requireExternalGestureToFail: () => gesture,
      blocksExternalGesture: () => gesture,
    });
    mocks["react-native-gesture-handler"] = {
      __esModule: true,
      Pressable: host.Pressable ?? "Pressable",
      RectButton: host.Pressable ?? "Pressable",
      BaseButton: host.Pressable ?? "Pressable",
      BorderlessButton: host.Pressable ?? "Pressable",
      TouchableOpacity: host.Pressable ?? "Pressable",
      TouchableHighlight: host.Pressable ?? "Pressable",
      TouchableWithoutFeedback: host.Pressable ?? "Pressable",
      GestureHandlerRootView: host.View ?? "View",
      GestureDetector: inert,
      Gesture: { Pan: gesture, Tap: gesture, LongPress: gesture, Race: gesture, Simultaneous: gesture },
      Directions: {},
      State: {},
      ScrollView: host.ScrollView ?? "ScrollView",
      FlatList: host.FlatList ?? inert,
    };
  }
  if (host)
    mocks["react-native"] = {
      AccessibilityInfo: {
        addEventListener: () => ({ remove() {} }),
        isReduceMotionEnabled: async () => false,
      },
      AppState: {
        currentState: "active",
        addEventListener: () => ({ remove() {} }),
      },
      ...host,
      StyleSheet: {
        flatten: (value) =>
          Array.isArray(value)
            ? Object.assign(
                {},
                ...value
                  .filter(Boolean)
                  .map((v) => (Array.isArray(v) ? Object.assign({}, ...v) : v))
              )
            : value,
        ...host.StyleSheet,
      },
    };

  let code = compiled.get(filename);
  if (!code) {
    const source = fs.readFileSync(filename, "utf8");
    code = ts.transpileModule(source, {
      fileName: filename,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
      },
    }).outputText;
    compiled.set(filename, code);
  }
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.paths = Module._nodeModulePaths(path.dirname(filename));
  const resolvedMocks = new Map();
  for (const [key, value] of Object.entries(mocks)) {
    if (!key.startsWith("@/") && !key.startsWith(".")) continue;
    try {
      resolvedMocks.set(Module._resolveFilename(key, loaded), value);
    } catch {}
  }
  const original = Module._load;
  try {
    Module._load = function (request, parent, isMain) {
      if (Object.hasOwn(mocks, request)) return mocks[request];
      try {
        const resolved = Module._resolveFilename(request, parent);
        if (resolvedMocks.has(resolved)) return resolvedMocks.get(resolved);
      } catch {}
      if (typeof mocks.__fallback === "function") {
        const fallback = mocks.__fallback(request);
        if (fallback !== undefined) return fallback;
      }
      return original.call(this, request, parent, isMain);
    };
    loaded._compile(code, filename);
  } finally {
    Module._load = original;
  }
  return loaded.exports;
};
