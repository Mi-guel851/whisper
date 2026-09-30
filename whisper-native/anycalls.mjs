import ts from "typescript";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
const root = process.cwd();
const resolve = (spec, from) => {
  let base = spec.startsWith("@/") ? path.join(root, spec.slice(2)) : spec.startsWith(".") ? path.resolve(path.dirname(from), spec) : null;
  if (!base) return null;
  for (const ext of [".ts", ".tsx", "/index.ts", "/index.tsx"]) if (existsSync(base + ext)) return base + ext;
  return null;
};
const entry = path.join(root, "app/friends.tsx");
const seen = new Set(); const queue = [entry];
while (queue.length) {
  const file = queue.pop();
  if (seen.has(file)) continue;
  seen.add(file);
  const src = readFileSync(file, "utf8");
  for (const m of src.matchAll(/from\s+"([^"]+)"/g)) {
    const t = resolve(m[1], file);
    if (t && !seen.has(t)) queue.push(t);
  }
}
const all = [...seen];
const program = ts.createProgram(all, {
  strict: true, jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
  target: ts.ScriptTarget.ESNext, baseUrl: root, paths: { "@/*": ["./*"] }, skipLibCheck: true, noEmit: true,
});
const checker = program.getTypeChecker();
let count = 0;
for (const sf of program.getSourceFiles()) {
  if (!all.includes(sf.fileName)) continue;
  const visit = (node) => {
    if (ts.isCallExpression(node)) {
      const type = checker.getTypeAtLocation(node.expression);
      if (type.flags & ts.TypeFlags.Any) {
        const { line } = sf.getLineAndCharacterOfPosition(node.expression.getStart());
        console.log(`ANY-CALL ${path.relative(root, sf.fileName)}:${line + 1}  ${node.expression.getText().slice(0, 70)}`);
        count += 1;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
}
console.log("any-typed calls:", count, "| modules:", all.length);
