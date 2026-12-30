import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import vm from "node:vm";

/** Execute TS (no JSX) with Node's parser; substitute only platform boundaries. */
export function loadStripped(url, mocks, names, globals = {}) {
  return loadStrippedSource(readFileSync(url, "utf8"), mocks, names, globals, String(url));
}

/* Phase-4 structural modules: pure cores load for real; the dispatch
   and resume registries default to inert so suites that load a
   consumer (net, sync, badges…) do not each restate them. Explicit
   per-test mocks always win. */
let cachedStructuralDefaults = null;
function structuralDefaults() {
  if (cachedStructuralDefaults) return cachedStructuralDefaults;
  cachedStructuralDefaults = {}; // reentrancy guard while cores load
  const engagement = loadStripped(
    new URL("../../lib/engagementStoreCore.ts", import.meta.url),
    {},
    ["createEngagementStore", "EMPTY_ENGAGEMENT_SLICE"]
  );
  const focusGate = loadStripped(
    new URL("../../lib/focusGateCore.ts", import.meta.url),
    {},
    ["createFocusGate"]
  );
  const resume = { runResume() {}, registerResumeTask: () => () => {}, resumeTaskKeys: () => [] };
  const dispatch = { subscribePostgres: () => () => {}, postgresDispatchBindingCount: () => 0, postgresBindingKey: () => "" };
  cachedStructuralDefaults = {
    "./resumeCoordinator": resume,
    "@/lib/resumeCoordinator": resume,
    "./realtimeDispatch": dispatch,
    "@/lib/realtimeDispatch": dispatch,
    "./engagementStoreCore": engagement,
    "@/lib/engagementStoreCore": engagement,
    "./focusGateCore": focusGate,
    "@/lib/focusGateCore": focusGate,
  };
  return cachedStructuralDefaults;
}

export function loadStrippedSource(input, mocks, names, globals = {}, filename = "source.ts") {
  mocks = { ...structuralDefaults(), ...mocks };
  let source = stripTypeScriptTypes(input);
  source = source.replace(/import\s+([\s\S]*?)\s+from\s+["']([^"']+)["'];/g, (_, binding, name) => {
    if (binding.trim().startsWith("{")) return `const ${binding.replace(/\bas\b/g, ":")} = (mocks[${JSON.stringify(name)}] ?? {});`;
    if (binding.trim().startsWith("* as ")) return `const ${binding.trim().slice(5)} = (mocks[${JSON.stringify(name)}] ?? {});`;
    return `const ${binding} = mocks[${JSON.stringify(name)}]?.default ?? mocks[${JSON.stringify(name)}];`;
  }).replace(/\bexport\s+(?=(?:async\s+)?(?:function|const|let|class))/g, "");
  source = source.replace(/export\s*\{([\s\S]*?)\}\s*from\s*["']([^"']+)["'];?/g, (_, binding, name) => `const {${binding}} = (mocks[${JSON.stringify(name)}] ?? {});`);
  const context = vm.createContext({ mocks, console, setTimeout, clearTimeout, ...globals });
  vm.runInContext(source + `\nglobalThis.api = { ${names.join(", ")} };`, context, { filename });
  return context.api;
}
