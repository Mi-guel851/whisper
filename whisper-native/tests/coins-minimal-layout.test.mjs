import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
// Evaluate the real StyleSheet factory without booting native modules. Theme
// colours are stubs; all dimensions, flex tracks and spacing are production values.
function styles(file, tint = 'dark') {
  const source = read(file);
  const factory = source.slice(source.lastIndexOf('const makeStyles ='));
  return vm.runInNewContext(`${factory}; makeStyles()`, {
    StyleSheet: { create: value => value }, GLASS: { tint, border: 'border' },
    COLORS: { textSoft: 'ink' }, FILLS: ['fill', 'fill'], RADIUS: { pill: 99 },
    WALLET_HERO_BASE_GRADIENT: ['base'], WALLET_CARD: 'card', WALLET_CYAN: 'cyan',
    WALLET_ON_GRADIENT: 'white', walletInk: () => 'ink', walletMuted: () => 'muted',
    sectionAccent: () => 'accent', heroInk: () => 'white', heroSoftInk: () => 'soft',
    heroDimInk: () => 'dim', heroLine: () => 'line', heroFill: () => 'fill',
    accentLine: () => 'line', accentWash: () => 'wash', cardHover: () => 'hover',
  });
}
const screen = styles('app/coins.tsx');
const rail = styles('components/coins/CoinActionRail.tsx');
const unlock = styles('components/coins/CoinUnlockGrid.tsx');
const ledger = styles('components/coins/CoinHistoryList.tsx');

for (const width of [360, 390, 430]) {
  test(`${width}dp: four actions fit inside the hero without measured-list reflow`, () => {
    const inner = Math.min(width, screen.page.maxWidth) - screen.page.paddingHorizontal * 2;
    const cell = (inner - screen.heroCard.padding * 2 - rail.railWrap.gap * 3) / 4;
    assert.ok(cell - rail.cellButton.paddingHorizontal * 2 - 2 >= rail.well.width);
    const figureHeight = screen.balanceLabel.lineHeight + screen.balanceValue.lineHeight + screen.balanceMeta.minHeight + screen.balanceFigure.gap * 2;
    const actionHeight = rail.well.height + rail.label.lineHeight + rail.cellButton.gap + rail.cellButton.paddingVertical * 2 + rail.cellButton.borderWidth * 2;
    /* The premium hero is taller than the old compact one by decision: a 40/44
       figure, a 22dp metadata row that reserves the delta, and 52dp action
       circles. Pinning the sum still catches a rail that grows without the
       figure shrinking around it. */
    assert.equal(figureHeight + actionHeight + rail.railWrap.marginTop + screen.heroCard.padding * 2, 224);
    assert.equal(rail.cell.flex, 1);
    assert.equal(rail.cell.minWidth, 0);
    assert.equal(rail.railWrap.flexDirection, 'row');
    assert.doesNotMatch(read('components/coins/CoinActionRail.tsx'), /FlatList|onLayout=/);
  });
  test(`${width}dp: direct grid children own their widths, with exactly two flexible columns`, () => {
    for (const [grid, cell] of [[screen.packageList, screen.packageCell], [unlock.grid, unlock.cell]]) {
      const inner = Math.min(width, screen.page.maxWidth) - screen.page.paddingHorizontal * 2;
      const basis = parseFloat(cell.flexBasis) / 100 * inner;
      assert.ok(2 * basis + grid.gap <= inner);
      assert.ok(3 * basis + 2 * grid.gap > inner);
      assert.equal(cell.flexGrow, 1);
      assert.equal(cell.minWidth, 0);
      assert.equal(grid.gap, 10);
    }
    assert.match(read('components/coins/CoinUnlockGrid.tsx'), /<View style=\{styles.cell\} accessible/);
    assert.equal(unlock.chip.width, '100%');
    assert.equal(unlock.chip.flexDirection, 'column');
    assert.equal(unlock.well.width, 32);
    assert.equal(unlock.well.height, 32);
    assert.equal(unlock.cost.alignSelf, 'flex-end');
  });
}

test('balance updates reserve space and selected package rims do not move the grid', () => {
  const deltaHeight = screen.inlineIcon.height + screen.delta.paddingVertical * 2 + screen.delta.borderWidth * 2;
  assert.ok(deltaHeight <= screen.balanceMeta.minHeight);
  assert.equal(screen.packageShellChosen.transform, undefined);
  assert.equal(screen.packageStatus.minHeight, 16);
  assert.ok(screen.buyButton.minHeight <= 40);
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
  assert.equal(pill.walletPill.minHeight, 32);
  assert.equal(pill.walletWell.flexShrink, 0);
  assert.equal(pill.walletAmount.flexShrink, 1);
  assert.match(read('app/coins.tsx'), /<CoinPill\s+walletHeader\s+frost=\{false\}/);
  assert.match(read('components/coins/CoinPill.tsx'), /walletHeader = false/);
});
