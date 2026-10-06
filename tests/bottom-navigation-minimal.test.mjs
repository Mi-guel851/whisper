import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const css = readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8');
const nav = readFileSync(new URL('../components/BottomNavigation.tsx', import.meta.url), 'utf8');
const dock = css.slice(css.indexOf('/* --- Premium bottom navigation dock'), css.indexOf('/* --- Opaque surface'));
const rule = (selector) => {
  const start = dock.indexOf(`${selector} {`);
  assert.notEqual(start, -1, `Missing ${selector}`);
  return dock.slice(start, dock.indexOf('}', start) + 1);
};

test('the existing five destinations and symbols remain, without Coins', () => {
  const items = nav.slice(nav.indexOf('const ITEMS:'), nav.indexOf('export default'));
  assert.deepEqual([...items.matchAll(/href: "([^"]+)"/g)].map(m => m[1]),
    ['/dashboard', '/discover', '/inbox', '/notifications', '/profile']);
  assert.deepEqual([...items.matchAll(/icon: "([^"]+)"/g)].map(m => m[1]),
    ['home', 'discover', 'inbox', 'whispers', 'profile']);
});

test('every inactive symbol shares neutral shading; selection alone supplies violet', () => {
  assert.doesNotMatch(dock, /\[data-nav-icon=/);
  assert.match(rule('.app-tabbar-icon'), /--nav-icon-mid: var\(--nav-neutral\)/);
  assert.match(rule('.app-tabbar-item.is-active .app-tabbar-icon'), /--nav-icon-mid: var\(--nav-accent\)/);
  assert.match(rule('.app-tabbar-label'), /color: var\(--nav-neutral\)/);
  assert.match(rule('.app-tabbar-item.is-active .app-tabbar-label'), /color: var\(--nav-accent\)/);
  assert.match(rule('.app-tabbar-pill'), /background: var\(--nav-accent\)/);
  assert.doesNotMatch(dock, /--nav-icon-glow|saturate\(1\.[123]\)/);
});

test('light and dark have dock-local surfaces and a single violet accent', () => {
  assert.match(rule('.app-tabbar'), /--nav-accent: #ae80ff/);
  assert.match(rule(':root[data-theme="light"] .app-tabbar'), /--nav-accent: #7c3aed/);
  for (const selector of ['.app-tabbar', ':root[data-theme="light"] .app-tabbar']) {
    assert.match(rule(selector), /--nav-neutral:/);
    assert.match(rule(selector), /--nav-surface:/);
    assert.match(rule(selector), /--nav-border:/);
  }
});

test('route matching, unread rendering, presence and persistent dots are retained', () => {
  assert.match(nav, /pathname\.startsWith\(item\.href\)/);
  assert.match(nav, /pathname\.startsWith\("\/friends"\)/);
  assert.match(nav, /pathname\.startsWith\("\/active"\)/);
  assert.match(nav, /aria-current=\{active \? "page" : undefined\}/);
  assert.match(nav, /badge > 9 \? "9\+" : badge/);
  assert.match(nav, /item\.presenceDot && badges\.friendOnline/);
  assert.match(nav, /item\.dot && <span className="app-tabbar-dot"/);
  assert.match(nav, /grid-cols-5/);
});

test('safe-area spacing, compact layouts, touch targets and reduced motion remain', () => {
  for (const edge of ['bottom', 'left', 'right']) assert.ok(dock.includes(`env(safe-area-inset-${edge}, 0px)`));
  assert.match(dock, /min-height: 56px/);
  assert.match(dock, /@media \(max-width: 23rem\)/);
  assert.match(dock, /@media \(min-width: 64rem\)/);
  assert.match(dock, /prefers-reduced-motion: reduce/);
});


test('navigation is opaque in both themes without backdrop sampling', () => {
  assert.match(rule('.app-tabbar'), /--nav-surface: #131727;/);
  assert.match(rule(':root[data-theme="light"] .app-tabbar'), /--nav-surface: #ffffff;/);
  assert.match(rule('.app-tabbar'), /background: .*var\(--nav-surface\);/);
  assert.match(rule('.app-tabbar'), /backdrop-filter: none;/);
  assert.doesNotMatch(dock, /backdrop-filter: blur/);
});

test('selected surface and indicator use a visible violet highlight', () => {
  assert.match(rule('.app-tabbar-item.is-active'), /var\(--nav-active-fill\), var\(--nav-surface\)/);
  assert.match(rule('.app-tabbar-item.is-active'), /0 0 10px -3px/);
  assert.match(rule('.app-tabbar-pill'), /box-shadow: 0 0 5px/);
});
