const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const ts = require("typescript");

// Execute real TSX with real React while substituting only native/platform
// imports. This keeps screen lifecycle and hook tests runnable without a phone.
const compiled = new Map();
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
