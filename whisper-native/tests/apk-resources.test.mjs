import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectNotificationSounds, readRawResourceFiles } from '../scripts/apk-resources.mjs';

const names = ['whisper_chime', 'ring_burst', 'send_snap'];
import { resourceTable } from './helpers/android-resource-table.mjs';
const read = entry => entry.data;
const files = paths => paths.map(name => ({ name, data: Buffer.from('RIFF-test-wave') }));

for (const utf8 of [true, false]) for (const mode of ['dense', 'sparse', 'offset16']) for (const compact of [true, false]) {
  test(`renamed packaged audio resolves through ${utf8 ? 'UTF8' : 'UTF16'}/${mode}/${compact ? 'compact' : 'full'} resources`, () => {
    const paths = ['res/a.wav', 'res/b.wav', 'res/c.wav'];
    const table = resourceTable({ paths, mode, compact, utf8 });
    const result = inspectNotificationSounds([{ name: 'resources.arsc', data: table }, ...files(paths)], read);
    assert.deepEqual(result, names.map((name, i) => ({ name, file: paths[i] })));
  });
}
test('qualified and deduplicated file paths are accepted without assuming res/raw filenames', () => {
  const paths = ['res/raw-v26/a.wav', 'res/raw-v26/a.wav', 'res/raw-v26/c.wav'];
  const result = inspectNotificationSounds([{ name: 'resources.arsc', data: resourceTable({ paths }) }, ...files([...new Set(paths)])], read);
  assert.ok(result.every(row => row.file));
});
test('a resource name or unrelated WAV alone cannot conceal stripped or empty audio', () => {
  const paths = ['res/a.wav', 'res/b.wav', 'res/c.wav'];
  const entries = [{ name: 'resources.arsc', data: resourceTable({ paths }) }, ...files(paths)];
  entries.find(e => e.name === paths[1]).data = Buffer.alloc(0);
  entries.splice(entries.findIndex(e => e.name === paths[2]), 1);
  entries.push(...files(['res/unrelated.wav', 'res/raw/send_snap.wav']));
  const result = inspectNotificationSounds(entries, read);
  assert.equal(result[0].file, paths[0]); assert.equal(result[1].file, undefined); assert.equal(result[2].file, undefined);
});
test('keys in a non-raw type are not evidence that sound resources exist', () => {
  const entries = [{ name: 'resources.arsc', data: resourceTable({ type: 'drawable' }) }, ...files(['res/a.wav', 'res/b.wav', 'res/c.wav'])];
  assert.ok(inspectNotificationSounds(entries, read).every(row => !row.file));
});
test('long UTF8 paths use the two-byte string lengths correctly', () => {
  const path = 'res/' + 'a'.repeat(140) + '.wav';
  assert.equal([...readRawResourceFiles(resourceTable({ paths: [path], keys: ['whisper_chime'] })).get('whisper_chime')][0], path);
});
test('malformed resource tables fail explicitly instead of silently bypassing the check', () => {
  const table = resourceTable();
  assert.throws(() => readRawResourceFiles(table.subarray(0, table.length - 1)), /Invalid Android/);
  const corrupt = Buffer.from(table); corrupt.writeUInt32LE(0xffffffff, 12 + 8);
  assert.throws(() => readRawResourceFiles(corrupt), /Invalid Android/);
});
test('a missing resource table cannot pass merely because recognizable WAV files exist', () => {
  const entries = files(names.map(name => `res/raw/${name}.wav`));
  assert.throws(() => inspectNotificationSounds(entries, read), /no resources.arsc/);
});
