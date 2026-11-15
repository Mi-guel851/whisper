import { readFile } from "node:fs/promises";
import ts from "typescript";

/**
 * Bundle relative dependencies for isolated tests of pure TS modules.
 *
 * The native suite's copy of the repo-root helper (`tests/helpers/load-pure-ts.mjs`
 * next to the web app): same job, but `typescript` resolves out of
 * `whisper-native/node_modules`, so `npm test` in this package does not start
 * failing because the *web* package has not been installed. Any test that runs
 * from `whisper-native/tests` must be runnable with only this package's
 * dependencies, which is also all an EAS build installs.
 */
const urlFor = (source) => `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;

export async function bundlePureTs(file) {
  let code = ts.transpileModule(await readFile(file, "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
  }).outputText;
  const matches = [...code.matchAll(/from\s+(["'])(\.[^"']+)\1/g)];
  for (const match of matches) {
    const specifier = match[2];
    const dependency = new URL(/\.[cm]?[jt]s$/.test(specifier) ? specifier : `${specifier}.ts`, file);
    code = code.replaceAll(`${match[1]}${specifier}${match[1]}`, JSON.stringify(urlFor(await bundlePureTs(dependency))));
  }
  return code;
}

export async function loadPureTs(file) {
  return import(urlFor(await bundlePureTs(file)));
}
