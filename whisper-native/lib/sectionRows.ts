/**
 * SECTIONLISTS → FLASHLIST: the row model.
 *
 * FlashList 2 has no `sections` prop. It recycles one pool of rows and sizes
 * them from the item data, which is exactly why it is fast — and exactly why a
 * section list cannot be handed to it as-is. The migration is therefore not a
 * drop-in swap: the sections are flattened into a single array of typed rows
 * (a header row, then its items), and the renderer branches on `kind`.
 *
 * Flattening rather than nesting is what keeps recycling honest: a header is
 * just another row whose type changes only when the section does, so the pool
 * stays uniform and no item ever renders inside a header's view.
 *
 * The helper is generic so the call sites keep their own types, and it is pure
 * so the behaviour (empty sections vanish, headers keep their section) is
 * testable without a renderer.
 */

export type HeaderRow<S> = { kind: "header"; key: string; section: S & { title?: string } };
export type ItemRow<T> = { kind: "item"; key: string; item: T };
export type SectionRow<T, S> = HeaderRow<S> | ItemRow<T>;

/**
 * An empty section contributes nothing at all — not even its heading. A
 * "Nothing in this filter" state belongs to the caller's empty component, not
 * to a bare header with no rows under it.
 */
export function flattenSections<T, S extends { title?: string; data: T[] }>(
  sections: readonly S[],
  keyOf: (item: T) => string,
  /** Header key; defaults to the section's title, which is unique per list. */
  headerKey: (section: S, index: number) => string = (section, index) => `section:${section.title ?? index}`,
): SectionRow<T, S>[] {
  const rows: SectionRow<T, S>[] = [];
  sections.forEach((section, index) => {
    if (section.data.length === 0) return;
    rows.push({ kind: "header", key: headerKey(section, index), section });
    for (const item of section.data) rows.push({ kind: "item", key: keyOf(item), item });
  });
  return rows;
}

/** The row type FlashList needs to keep its recycle pools separate. */
export const sectionRowType = (row: SectionRow<unknown, unknown>) => row.kind;
