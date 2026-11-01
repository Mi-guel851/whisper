// Android resolves @raw/name through resources.arsc, not through ZIP filenames.
// AAPT2 may shorten/deduplicate paths and use sparse, 16-bit or compact entries.
// Format: frameworks/base/libs/androidfw/include/androidfw/ResourceTypes.h.
export function readRawResourceFiles(buffer) {
  const invalid = () => { throw new Error('Invalid Android resources.arsc'); };
  function need(at, bytes, end = buffer.length) {
    if (!Number.isSafeInteger(at) || at < 0 || bytes < 0 || at + bytes > end || end > buffer.length) invalid();
  }
  function chunk(at, end = buffer.length) {
    need(at, 8, end);
    const header = buffer.readUInt16LE(at + 2), size = buffer.readUInt32LE(at + 4);
    if (header < 8 || size < header) invalid();
    need(at, size, end);
    return { at, header, end: at + size, type: buffer.readUInt16LE(at) };
  }
  function pool(c) {
    if (c.type !== 1 || c.header < 28) invalid();
    const count = buffer.readUInt32LE(c.at + 8), flags = buffer.readUInt32LE(c.at + 16);
    const start = c.at + buffer.readUInt32LE(c.at + 20);
    need(c.at + c.header, count * 4, c.end);
    if (start < c.at + c.header + count * 4 || start > c.end) invalid();
    function length(at, utf8) {
      need(at, utf8 ? 1 : 2, c.end);
      const value = utf8 ? buffer[at] : buffer.readUInt16LE(at);
      const high = utf8 ? 0x80 : 0x8000, step = utf8 ? 1 : 2;
      if (!(value & high)) return [value, at + step];
      need(at + step, step, c.end);
      return [(value & (high - 1)) * high * 2 + (utf8 ? buffer[at + step] : buffer.readUInt16LE(at + step)), at + step * 2];
    }
    return index => {
      if (!Number.isInteger(index) || index < 0 || index >= count) invalid();
      let at = start + buffer.readUInt32LE(c.at + c.header + index * 4);
      const utf8 = Boolean(flags & 0x100);
      let size; [size, at] = length(at, utf8);
      if (utf8) [size, at] = length(at, true); // UTF-16 length precedes UTF-8 byte length.
      const bytes = size * (utf8 ? 1 : 2);
      need(at, bytes + (utf8 ? 1 : 2), c.end);
      return buffer.toString(utf8 ? 'utf8' : 'utf16le', at, at + bytes);
    };
  }
  const table = chunk(0);
  if (table.type !== 2 || table.header < 12 || table.end !== buffer.length) invalid();
  let strings;
  const packages = [], result = new Map(), values = new Map(), rawIds = new Map();
  for (let at = table.header; at < table.end;) {
    const c = chunk(at, table.end);
    if (c.type === 1 && !strings) strings = pool(c);
    if (c.type === 0x200) packages.push(c);
    at = c.end;
  }
  if (!strings) invalid();
  for (const pkg of packages) {
    if (pkg.header < 284) invalid();
    const packageId = buffer.readUInt32LE(pkg.at + 8);
    const typeIdOffset = pkg.header >= 288 ? buffer.readUInt32LE(pkg.at + 284) : 0;
    const typeAt = pkg.at + buffer.readUInt32LE(pkg.at + 268);
    const keyAt = pkg.at + buffer.readUInt32LE(pkg.at + 276);
    if (typeAt < pkg.at + pkg.header || keyAt < pkg.at + pkg.header) invalid();
    const types = pool(chunk(typeAt, pkg.end)), keys = pool(chunk(keyAt, pkg.end));
    for (let at = pkg.at + pkg.header; at < pkg.end;) {
      const c = chunk(at, pkg.end); at = c.end;
      if (c.type !== 0x201) continue;
      if (c.header < 20) invalid();
      const typeId = buffer[c.at + 8], typeName = types(typeId - 1);
      if (packageId > 255 || typeId + typeIdOffset > 255) invalid();
      const flags = buffer[c.at + 9], count = buffer.readUInt32LE(c.at + 12);
      const entryStart = c.at + buffer.readUInt32LE(c.at + 16);
      const step = flags & 1 ? 4 : flags & 2 ? 2 : 4;
      need(c.at + c.header, count * step, c.end);
      if (entryStart < c.at + c.header + count * step || entryStart > c.end) invalid();
      for (let i = 0; i < count; i++) {
        const indexAt = c.at + c.header + i * step;
        let offset, entryId = i;
        if (flags & 1) { entryId = buffer.readUInt16LE(indexAt); offset = buffer.readUInt16LE(indexAt + 2) * 4; }
        else if (flags & 2) { const v = buffer.readUInt16LE(indexAt); if (v === 0xffff) continue; offset = v * 4; }
        else { offset = buffer.readUInt32LE(indexAt); if (offset === 0xffffffff) continue; }
        const entry = entryStart + offset;
        need(entry, 8, c.end);
        const entryFlags = buffer.readUInt16LE(entry + 2);
        if (entryFlags & 1) continue; // Bags do not contain raw audio files.
        let key, dataType, data;
        if (entryFlags & 8) {
          key = buffer.readUInt16LE(entry); dataType = entryFlags >>> 8; data = buffer.readUInt32LE(entry + 4);
        } else {
          const size = buffer.readUInt16LE(entry);
          if (size < 8) invalid();
          const value = entry + size; need(value, 8, c.end);
          if (buffer.readUInt16LE(value) < 8) invalid();
          key = buffer.readUInt32LE(entry + 4); dataType = buffer[value + 3]; data = buffer.readUInt32LE(value + 4);
        }
        const id = packageId * 0x1000000 + (typeId + typeIdOffset) * 0x10000 + entryId;
        const name = keys(key);
        if (typeName === 'raw') {
          if (!rawIds.has(name)) rawIds.set(name, new Set());
          rawIds.get(name).add(id);
        }
        if (!values.has(id)) values.set(id, []);
        // AAPT2 can replace an identical raw file with TYPE_REFERENCE to a
        // Metro-bundled resource. Android follows it; checking TYPE_STRING
        // alone falsely reports the alias as missing.
        if (dataType === 3) values.get(id).push({ file: strings(data) });
        else if (dataType === 1 || dataType === 7) values.get(id).push({
          reference: data >= 0x1000000 ? data : packageId * 0x1000000 + data,
        });
      }
    }
  }
  const resolve = (id, visiting = new Set()) => {
    if (visiting.has(id) || visiting.size >= 64) return new Set();
    const next = new Set(visiting); next.add(id);
    const files = new Set();
    for (const value of values.get(id) ?? []) {
      if (value.file) files.add(value.file);
      else if (value.reference !== undefined) for (const file of resolve(value.reference, next)) files.add(file);
    }
    return files;
  };
  for (const [name, ids] of rawIds) {
    const files = new Set();
    for (const id of ids) for (const file of resolve(id)) files.add(file);
    result.set(name, files);
  }
  return result;
}

export function inspectNotificationSounds(entries, readEntry) {
  const table = entries.find(entry => entry.name === 'resources.arsc');
  if (!table) throw new Error('APK has no resources.arsc; notification sound resources cannot be resolved');
  const resources = readRawResourceFiles(readEntry(table));
  return ['whisper_chime', 'ring_burst', 'send_snap'].map(name => {
    const paths = resources.get(name) ?? [];
    const file = [...paths].find(path => {
      const entry = entries.find(entry => entry.name === path);
      return entry && readEntry(entry).length > 0;
    });
    if (file) return { name, file };
    const problem = !resources.has(name) ? 'resource name is absent from resources.arsc — a colliding res/raw/keep.xml can drop its by-name keep rule'
      : !paths.size ? 'resource exists but its value/reference chain does not resolve to a file'
      : `resource resolves to ${[...paths].join(', ')} but the referenced file is missing or empty`;
    return { name, file, problem };
  });
}
