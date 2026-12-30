import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
// Evaluate the real StyleSheet factory without booting native modules. Theme
// colours are stubs; all dimensions, flex tracks and spacing are production values.
function styles(file, tint = 'dark') {
  const source = read(file);
  /* ONLY THE FACTORY. The screen keeps ITS helpers below `makeStyles` (address
     masking, label formatting), and those carry TypeScript annotations that a
     plain `vm` cannot parse — the file has to be cut at the factory's closing
     `});`, not read to EOF. */
  const start = source.lastIndexOf('const makeStyles =');
  const end = source.indexOf('\n  });', start) + '\n  });'.length;
  const factory = source.slice(start, end);
  return vm.runInNewContext(`${factory}; makeStyles()`, {
    StyleSheet: { create: value => value }, GLASS: { tint, border: 'border' },
    COLORS: { textSoft: 'ink' }, FILLS: ['fill', 'fill'], RADIUS: { pill: 99 },
    WALLET_HERO_BASE_GRADIENT: ['base'], walletBg: () => 'bg', walletCard: () => 'card', WALLET_CYAN: 'cyan',
    walletOnGradient: () => 'white', walletActionGradient: () => ['a','b'], walletInk: () => 'ink', walletMuted: () => 'muted',
    sectionAccent: () => 'accent', heroInk: () => 'white', heroSoftInk: () => 'soft',
    heroDimInk: () => 'dim', heroLine: () => 'line', heroFill: () => 'fill',
    accentLine: () => 'line', accentWash: () => 'wash', cardHover: () => 'hover',
    cardLine: () => 'line',
  });
}
const screen = styles('app/coins.tsx');
const rail = styles('components/coins/CoinActionRail.tsx');
const unlock = styles('components/coins/CoinUnlockGrid.tsx');
const ledger = styles('components/coins/CoinHistoryList.tsx');

/* THE HERO IS THE RAIL — 2026-10-20.
 *
 * This suite used to assert a 224dp plate holding a headline figure, a metadata
 * row and the rail. That plate and that figure were removed by decision on both
 * clients: the balance lives in the header pill, once, and the hero is the four
 * actions. Asserting the old sum would have meant keeping a layout the product
 * no longer ships (and the test could only pass by asserting numbers nobody
 * could see), so it is rebased on what the screen actually guarantees:
 *
 *   1. four actions fit across the narrowest phone without a measured list;
 *   2. the hero keeps the cheap, fixed parts it had, and nothing in it can
 *      change height when the balance does;
 *   3. the figure is gone everywhere it used to be duplicated.
 */
for (const width of [360, 390, 430]) {
  test(`${width}dp: four actions fit inside the rail that is the hero`, () => {
    const inner = Math.min(width, screen.page.maxWidth) - screen.page.paddingHorizontal * 2;
    const cell = (inner - screen.heroCard.paddingHorizontal * 2 - rail.railWrap.gap * 3) / 4;
    assert.ok(cell - rail.cellButton.paddingHorizontal * 2 - 2 >= rail.well.width);
    const actionHeight =
      rail.well.height +
      rail.label.lineHeight +
      rail.cellButton.gap +
      rail.cellButton.paddingVertical * 2 +
      rail.cellButton.borderWidth * 2;
    /* The hero is exactly the rail plus its padding: there is no second band
       above it reserving room for a figure that no longer exists.
       The number is the web's, not a native invention — `.coins-action`
       (52px well + 8px gap + 14px label + 4px/2px padding = 82) + `.coins-actions`
       22px margin + `.coins-hero` 6px/4px padding = 114. If either client
       changes its hero, this is the assertion that notices. */
    assert.equal(actionHeight, 82, 'the action cell is the web .coins-action box');
    assert.equal(actionHeight + rail.railWrap.marginTop + screen.heroCard.paddingTop + screen.heroCard.paddingBottom, 114);
    assert.equal(screen.heroCard.backgroundColor, 'transparent', 'no plate behind the rail');
    assert.equal(screen.heroCard.height, undefined, 'the hero is intrinsic, not a reserved band');
    /* The balance is not rendered here at all — the header pill is the only
       place it appears. A leftover style would be a figure one edit away. */
    for (const retired of ['balanceLabel', 'balanceValue', 'balanceMeta', 'balanceFigure', 'delta', 'inlineIcon']) {
      assert.equal(screen[retired], undefined, `${retired} was retired with the headline figure`);
    }
    assert.equal(rail.cell.flex, 1);
    assert.equal(rail.cell.minWidth, 0);
    assert.equal(rail.railWrap.flexDirection, 'row');
    assert.doesNotMatch(read('components/coins/CoinActionRail.tsx'), /FlatList|onLayout=/);
  });
  test(`${width}dp: direct grid children own their widths, with exactly two flexible columns`, () => {
    /* 2026-11-02: the bundle grid is gone; the unlock grid is the last
       two-column grid on the page, and the amount card is a single full-width
       column, not a grid cell. */
    for (const [grid, cell] of [[unlock.grid, unlock.cell]]) {
      const inner = Math.min(width, screen.page.maxWidth) - screen.page.paddingHorizontal * 2;
      const basis = parseFloat(cell.flexBasis) / 100 * inner;
      assert.ok(2 * basis + grid.gap <= inner);
      assert.ok(3 * basis + 2 * grid.gap > inner);
      assert.equal(cell.flexGrow, 1);
      assert.equal(cell.minWidth, 0);
      assert.equal(grid.gap, 10);
    }
    assert.equal(screen.packageList, undefined, 'the package grid was retired with the bundles');
    assert.equal(screen.amountCard.flexBasis, undefined, 'the amount card spans the full column');
    assert.equal(screen.amountCard.gap, 10);
    assert.equal(screen.amountInput.paddingRight, 76, 'the unit has reserved room inside the field');
    assert.equal(screen.amountInput.fontSize, 20, 'the web .coins-amount-input figure');
    assert.match(read('components/coins/CoinUnlockGrid.tsx'), /<View style=\{styles.cell\} accessible/);
    assert.equal(unlock.chip.width, '100%');
    assert.equal(unlock.chip.flexDirection, 'column');
    assert.equal(unlock.well.width, 32);
    assert.equal(unlock.well.height, 32);
    assert.equal(unlock.cost.alignSelf, 'flex-end');
  });
}

test('a balance change cannot resize the header, and the amount card cannot move as the buyer types', () => {
  /* The pill reserves its height, and the amount is the only flexible part of
     it: a balance that gains a digit truncates the number instead of growing
     the row. That is what the retired `delta`/`balanceMeta` pair used to buy,
     at the cost of a permanent 22dp band on a screen where the figure is no
     longer the point. */
  const pill = styles('components/coins/CoinPill.tsx');
  assert.equal(pill.walletAmount.flexShrink, 1, 'the figure yields, the pill does not grow');
  assert.ok(pill.walletAmount.maxWidth === undefined || typeof pill.walletAmount.maxWidth === 'number');
  /* `.coins-header .coin-pill { height: 34px; gap: 5px; padding: 0 9px;
     max-width: 148px }` — the store's compact pill, not the profile's. */
  assert.equal(pill.walletPill.minHeight, 34);
  assert.equal(pill.walletPill.paddingLeft, 9);
  assert.equal(pill.walletPill.paddingRight, 9);
  assert.equal(pill.walletPill.gap, 5);
  assert.equal(pill.walletPill.maxWidth, 148);
  /* The bundle grid and its selection ring are gone (2026-11-02); the amount
     card has no selection state, so typing cannot change any geometry. */
  assert.equal(screen.packageShellChosen, undefined, 'no chosen-package ring survives');
  assert.equal(screen.packageStatus, undefined, 'no Popular ribbon survives');
  assert.equal(screen.amountCard.transform, undefined, 'the amount card has no selection transform');
  assert.ok(screen.buyButton.minHeight <= 40);
  assert.equal(screen.amountTotal.flexDirection, 'row', 'the total is one label/figure row');
});
test('ledger uses separate 32dp icon, flexible copy and compact one-line metadata', () => {
  assert.equal(ledger.iconWell.width, 32);
  assert.equal(ledger.iconWell.height, 32);
  assert.equal(ledger.iconWell.flexShrink, 0);
  assert.equal(ledger.copy.flex, 1);
  assert.equal(ledger.copy.minWidth, 0);
  const height = Math.max(ledger.iconWell.height, ledger.title.lineHeight + ledger.date.lineHeight) + ledger.row.paddingVertical * 2 + ledger.row.borderWidth * 2;
  assert.ok(Math.max(height, ledger.row.minHeight) <= 60);
  assert.equal(ledger.tab.flex, 1);
  assert.equal(ledger.tab.minWidth, 0);
});
test('wallet header opts into compact pill without changing profile/settings pills', () => {
  const pill = styles('components/coins/CoinPill.tsx');
  assert.equal(pill.walletPill.minHeight, 34);
  assert.equal(pill.walletWell.flexShrink, 0);
  assert.equal(pill.walletAmount.flexShrink, 1);
  assert.match(read('app/coins.tsx'), /<CoinPill\s+walletHeader\s+frost=\{false\}/);
  assert.match(read('components/coins/CoinPill.tsx'), /walletHeader = false/);
});
