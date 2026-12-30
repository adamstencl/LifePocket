// Tipy a novinky (5.29.2): rozhodnutí o pushi „dotaz po 10 dnech“ (tipAsk10Decide) a výchozí hodnota groupNotif.tips.
// Kód se vyjme ze zdroje (index.js se bez firebase-admin nenačte).
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
const between = (a, b) => { const i = src.indexOf(a); assert.ok(i >= 0, a); const j = src.indexOf(b, i); assert.ok(j > i, b); return src.slice(i, j); };
const fnSrc = head => { const i = src.indexOf(head); assert.ok(i >= 0, head); return src.slice(i, src.indexOf('\n}\n', i) + 3); };
const consts = between('const GROUP_NOTIF_DEFAULTS', 'const INSTANT_SETTLE');
const X = new Function(consts + 'const HHMM_RE = /^([01]\\d|2[0-3]):[0-5]\\d$/;\n' + fnSrc('function groupNotifPrefs(') + fnSrc('function inQuiet(')
  + between('// ── Tipy a novinky (5.29.2) ──', '// ── konec: tipy ──') + '\nreturn {tipAsk10Decide, groupNotifPrefs};')();
const DAY = 86400000, NOW = Date.parse('2026-12-30T17:01:00Z');
const at18 = {h: 18, m: 1};
const prof = (x = {}) => ({createdAt: new Date(NOW - 10 * DAY - 3600e3).toISOString(), groupNotif: {}, ...x});

test('Tipy: výchozí zapnuté, vypnout jde jen false', () => {
  assert.strictEqual(X.groupNotifPrefs({}).tips, true);
  assert.strictEqual(X.groupNotifPrefs({groupNotif: {tips: 'x'}}).tips, true);
  assert.strictEqual(X.groupNotifPrefs({groupNotif: {tips: false}}).tips, false);
});

test('dotaz po 10 dnech: 10. den v 18:00–18:04, jen jednou (tipsSent.ask10)', () => {
  assert.strictEqual(X.tipAsk10Decide(prof(), at18, NOW), true);
  assert.strictEqual(X.tipAsk10Decide(prof(), {h: 18, m: 5}, NOW), false, 'mimo okno');
  assert.strictEqual(X.tipAsk10Decide(prof(), {h: 17, m: 59}, NOW), false);
  assert.strictEqual(X.tipAsk10Decide(prof({tipsSent: {ask10: {ms: 1}}}), at18, NOW), false, 'podruhé ne');
  // Simulace cronu: 12 běhů po 5 min přes okno 18:00, po prvním pushi se zapíše tipsSent
  let p = prof(), n = 0;
  for (let i = 0; i < 12; i++) { const z = {h: 17 + Math.floor((55 + i * 5) / 60), m: (55 + i * 5) % 60}; if (X.tipAsk10Decide(p, z, NOW)) { n++; p = {...p, tipsSent: {ask10: 1}}; } }
  assert.strictEqual(n, 1);
});

test('dotaz po 10 dnech: ne dřív než 10. den, ne po 30. dni, ne bez createdAt', () => {
  assert.strictEqual(X.tipAsk10Decide(prof({createdAt: new Date(NOW - 9 * DAY).toISOString()}), at18, NOW), false);
  assert.strictEqual(X.tipAsk10Decide(prof({createdAt: new Date(NOW - 31 * DAY).toISOString()}), at18, NOW), false);
  assert.strictEqual(X.tipAsk10Decide(prof({createdAt: undefined}), at18, NOW), false);
});

test('dotaz po 10 dnech: vypnuté Tipy, noční klid, dotaz už viděný / zamítnutý → nic', () => {
  assert.strictEqual(X.tipAsk10Decide(prof({groupNotif: {tips: false}}), at18, NOW), false);
  assert.strictEqual(X.tipAsk10Decide(prof({groupNotif: {quiet: {from: '17:30', to: '07:00'}}}), at18, NOW), false, 'noční klid od 17:30');
  assert.strictEqual(X.tipAsk10Decide(prof({groupNotif: {quiet: null}}), at18, NOW), true, 'noční klid vypnutý');
  assert.strictEqual(X.tipAsk10Decide(prof({lpAsk: {seen: '2026-12-29'}}), at18, NOW), false);
  assert.strictEqual(X.tipAsk10Decide(prof({lpAsk: {no: true}}), at18, NOW), false);
  assert.strictEqual(X.tipAsk10Decide(prof({lpAsk: {n: 1}}), at18, NOW), false);
});
