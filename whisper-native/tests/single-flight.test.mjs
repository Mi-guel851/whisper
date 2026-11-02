import test from 'node:test';
import assert from 'node:assert/strict';
import { createSingleFlight } from '../lib/singleFlight.ts';
test('simultaneous reads share work, settled reads refresh', async () => {
 const run=createSingleFlight(); let calls=0;
 const load=async()=>++calls;
 const a=run('wallet:user-a',load), b=run('wallet:user-a',load);
 assert.equal(a,b); assert.deepEqual(await Promise.all([a,b]),[1,1]);
 assert.equal(await run('wallet:user-a',load),2);
});
test('keys remain isolated and rejection permits retry', async () => {
 const run=createSingleFlight();
 assert.deepEqual(await Promise.all([run('a',async()=>1),run('b',async()=>2)]),[1,2]);
 await assert.rejects(run('a',async()=>{throw Error('offline')}));
 assert.equal(await run('a',async()=>3),3);
});
