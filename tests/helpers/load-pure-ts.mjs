import { readFile } from 'node:fs/promises';
import ts from 'typescript';
const urlFor = source => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
/** Bundle relative dependencies for isolated tests of pure TS modules. */
export async function bundlePureTs(file) {
  let code = ts.transpileModule(await readFile(file, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText;
  const matches = [...code.matchAll(/from\s+(["'])(\.[^"']+)\1/g)];
  for (const match of matches) {
    const specifier = match[2];
    const dependency = new URL(/\.[cm]?[jt]s$/.test(specifier) ? specifier : `${specifier}.ts`, file);
    code = code.replaceAll(`${match[1]}${specifier}${match[1]}`, JSON.stringify(urlFor(await bundlePureTs(dependency))));
  }
  return code;
}
export async function loadPureTs(file) { return import(urlFor(await bundlePureTs(file))); }
