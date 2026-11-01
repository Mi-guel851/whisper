// Build binary Android resource tables for verifier fixtures.
const names = ['whisper_chime', 'ring_burst', 'send_snap'];
function header(type, size, bytes = 8) {
  const b = Buffer.alloc(bytes); b.writeUInt16LE(type); b.writeUInt16LE(bytes, 2); b.writeUInt32LE(size, 4); return b;
}
function pool(strings, utf8) {
  const data = [], offsets = []; let size = 0;
  const length8 = n => n < 128 ? Buffer.from([n]) : Buffer.from([0x80 | (n >>> 8), n & 255]);
  for (const s of strings) {
    const encoded = Buffer.from(s, utf8 ? 'utf8' : 'utf16le');
    const prefix = utf8 ? Buffer.concat([length8(s.length), length8(encoded.length)]) : Buffer.alloc(2);
    if (!utf8) prefix.writeUInt16LE(s.length);
    const entry = Buffer.concat([prefix, encoded, Buffer.alloc(utf8 ? 1 : 2)]);
    offsets.push(size); data.push(entry); size += entry.length;
  }
  const start = 28 + strings.length * 4, total = (start + size + 3) & ~3;
  const b = Buffer.alloc(total); header(1, total, 28).copy(b);
  b.writeUInt32LE(strings.length, 8); b.writeUInt32LE(utf8 ? 0x100 : 0, 16); b.writeUInt32LE(start, 20);
  offsets.forEach((offset, i) => b.writeUInt32LE(offset, 28 + i * 4)); Buffer.concat(data).copy(b, start); return b;
}
export function resourceTable({ paths = ['res/a.wav', 'res/b.wav', 'res/c.wav'], keys = names, mode = 'dense', compact = false, utf8 = true, type = 'raw', values = keys.map((_, i) => ({ type: 3, data: i })), typeIdOffset = 0 } = {}) {
  const global = pool(paths, utf8), types = pool([type], utf8), keyPool = pool(keys, utf8);
  const sparse = mode === 'sparse', short = mode === 'offset16';
  const count = sparse ? keys.length : keys.length * 2 - 1; // Holes exercise NO_ENTRY too.
  const offsets = Buffer.alloc(count * (short ? 2 : 4), 255), encodedValues = [];
  keys.forEach((_, i) => {
    const value = Buffer.alloc(compact ? 8 : 16), offset = i * value.length;
    if (sparse) { offsets.writeUInt16LE(i * 2, i * 4); offsets.writeUInt16LE(offset / 4, i * 4 + 2); }
    else if (short) offsets.writeUInt16LE(offset / 4, i * 4);
    else offsets.writeUInt32LE(offset, i * 8);
    if (compact) { value.writeUInt16LE(i); value.writeUInt16LE(8 | (values[i].type << 8), 2); value.writeUInt32LE(values[i].data, 4); }
    else { value.writeUInt16LE(8); value.writeUInt32LE(i, 4); value.writeUInt16LE(8, 8); value[11] = values[i].type; value.writeUInt32LE(values[i].data, 12); }
    encodedValues.push(value);
  });
  const entryStart = (84 + offsets.length + 3) & ~3;
  const typeChunk = Buffer.alloc(entryStart + Buffer.concat(encodedValues).length);
  header(0x201, typeChunk.length, 84).copy(typeChunk); typeChunk[8] = 1; typeChunk[9] = sparse ? 1 : short ? 2 : 0;
  typeChunk.writeUInt32LE(count, 12); typeChunk.writeUInt32LE(entryStart, 16); typeChunk.writeUInt32LE(64, 20);
  offsets.copy(typeChunk, 84); Buffer.concat(encodedValues).copy(typeChunk, entryStart);
  const pkg = Buffer.concat([header(0x200, 288 + types.length + keyPool.length + typeChunk.length, 288), types, keyPool, typeChunk]);
  pkg.writeUInt32LE(0x7f, 8); Buffer.from('com.whisper.app', 'utf16le').copy(pkg, 12);
  pkg.writeUInt32LE(288, 268); pkg.writeUInt32LE(288 + types.length, 276);
  pkg.writeUInt32LE(typeIdOffset, 284);
  const table = Buffer.concat([header(2, 12 + global.length + pkg.length, 12), global, pkg]); table.writeUInt32LE(1, 8); return table;
}
