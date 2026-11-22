/** Keep one list/header instance when switching between timeline and media.
 * FlashList's numColumns requires a remount when it changes, so group media
 * cells inside ordinary rows instead. */
export function profileListRows<T extends { key: string }>(rows: T[], media: boolean): Array<T & { mediaCells?: T[] }> {
  if (!media) return rows;
  const grouped: Array<T & { mediaCells: T[] }> = [];
  for (let i = 0; i < rows.length; i += 3) {
    const mediaCells = rows.slice(i, i + 3);
    grouped.push({ ...mediaCells[0], key: `media:${mediaCells.map(cell => cell.key).join(":")}`, mediaCells });
  }
  return grouped;
}
