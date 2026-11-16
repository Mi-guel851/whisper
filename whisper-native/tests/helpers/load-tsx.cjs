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
const originalResolveFilename = Module._resolveFilename;
Module._resolveFilename = function resolveWithTypeScript(request, parent, isMain, options) {
  let candidate = request;
  if (candidate.startsWith("@/")) candidate = path.join(nativeRoot, candidate.slice(2));
  try {
    return originalResolveFilename.call(this, candidate, parent, isMain, options);
  } catch (error) {
    if (!path.extname(candidate)) {
      for (const extension of [".ts", ".tsx"]) {
        try {
          return originalResolveFilename.call(this, `${candidate}${extension}`, parent, isMain, options);
        } catch {}
      }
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
  const original = Module._load;
  try {
    Module._load = function (request, parent, isMain) {
      if (Object.hasOwn(mocks, request)) return mocks[request];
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
