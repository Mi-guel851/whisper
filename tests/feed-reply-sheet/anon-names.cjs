/** Deterministic anonymous handles: the sheet is tested for WHICH name it uses. */
const cache = new Map();
function handle(id) {
  if (!id) return "Someone";
  if (!cache.has(id)) cache.set(id, `anon-${id.slice(0, 2)}${id.slice(-1)}`);
  return cache.get(id);
}
module.exports = { useAnonNames: () => handle, ensureAnonNames: async () => {} };
