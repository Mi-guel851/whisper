import { readFileSync, appendFileSync, writeFileSync } from 'fs';
import { spawnSync } from 'child_process';
writeFileSync('all-tests-failures.log','');
const pkg = JSON.parse(readFileSync('package.json','utf8'));
const cmds = pkg.scripts.test.split(' && ');
const fails = [];
for (const [i,cmd] of cmds.entries()) {
  const r = spawnSync(cmd, { shell:true, encoding:'utf8', timeout: 180000 });
  const ok = r.status === 0;
  console.log(`${ok?'PASS':'FAIL'} [${i+1}/${cmds.length}] ${cmd}`);
  if (!ok) { fails.push(cmd); appendFileSync('all-tests-failures.log', `\n===== ${cmd} =====\n${r.stdout}\n${r.stderr}\n`); }
}
console.log('\nSUMMARY failures:', fails.length);
fails.forEach(f=>console.log(' -',f));
process.exit(fails.length?1:0);
