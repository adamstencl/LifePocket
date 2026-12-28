// Rod v textech výzev a milníků (5.28.4): „daly všechny“ jen u samých žen, „Pošli mu / jí / Pošli 👏“ podle autora.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const {tS} = require('../i18n-server');

const src = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
const between = (a, b) => { const i = src.indexOf(a); assert.ok(i >= 0, a + ' chybí'); const j = src.indexOf(b, i); assert.ok(j > i, b + ' chybí'); return src.slice(i, j); };
const fnSrc = (head) => { const i = src.indexOf(head); assert.ok(i >= 0, head + ' chybí'); return src.slice(i, src.indexOf('\n}\n', i) + 3); };
const block = between('// ── Společné výzvy naživo (5.28) ──', '// ── konec: výzvy naživo ──');
const addDaysDS = (ds, n) => new Date(Date.parse(ds + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const X = new Function('tS', 'GN_BODY_MAX', 'addDaysDS', 'GN_EM', block + 'return {chalEv, chalNormS, chalLivePushes};')(tS, 180, addDaysDS, {challenge: '🤝'});
const gnRef = new Function(between('const gnRef = ', '\n') + '\nreturn gnRef;')();
const M = new Function('tS', 'GN_BODY_MAX', 'gnRef', 'gnAuthorName', fnSrc('function gnMilestonePush(') + 'return gnMilestonePush;')(
  tS, 180, gnRef, (fam, a) => a.name);

const T = '2026-12-28';
const members = {me: {name: 'Lenka'}, ja: {name: 'Jana'}, pe: {name: 'Petr'}};
const names = a => members[a.uid].name;
const daily = p => X.chalNormS({kind: 'daily', title: 'Pitný režim', emoji: '💧', target: 7, from: '2026-12-25', to: '2026-12-31', board: false, p});
const ev = (uid, ref, x = {}) => { const a = {module: 'challenge', uid, action: 'done', ref, title: 'x', ...x}; a._ev = X.chalEv(a); return a; };
const ctx = (fem, L = 'cs') => ({L, uid: 'me', members, gid: 'DOMA-ABCDEF', today: T, names, fem});
const P = {n: 1, d: [T], j: '2026-12-25'};

test('„dnes jste to daly všechny“ jen když jsou všichni účastníci ženy', () => {
  const two = daily({me: P, ja: P});
  assert.strictEqual(X.chalLivePushes([ev('ja', 'c1:2026-12-28:a', {g: 'f'})], two, ctx(new Set(['me'])))[0][0], 'Dnes jste to daly všechny 🎉');
  // příjemce bez známého rodu → mužský / smíšený tvar
  assert.strictEqual(X.chalLivePushes([ev('ja', 'c1:2026-12-28:a', {g: 'f'})], two, ctx(new Set()))[0][0], 'Dnes jste to dali všichni 🎉');
  const three = daily({me: P, ja: P, pe: P});
  assert.strictEqual(X.chalLivePushes([ev('ja', 'c1:2026-12-28:a', {g: 'f'}), ev('pe', 'c1:2026-12-28:d', {g: 'm'})], three, ctx(new Set(['me'])))[0][0], 'Dnes jste to dali všichni 🎉');
  // bez ctx.fem (starší volání) → výchozí tvar
  assert.strictEqual(X.chalLivePushes([ev('ja', 'c1:2026-12-28:a', {g: 'f'})], two, ctx(undefined))[0][0], 'Dnes jste to dali všichni 🎉');
  assert.strictEqual(X.chalLivePushes([ev('ja', 'c1:2026-12-28:a', {g: 'f'})], two, ctx(new Set(['me']), 'en'))[0][0], 'You all did it today 🎉');
});

test('milník série: Pošli mu / jí / neutrálně podle rodu autora', () => {
  const ms = g => M({module: 'habit', action: 'done', val: 7, title: 'Běh', name: 'Petr', ...(g ? {g} : {})}, {}, 'cs')[1];
  assert.strictEqual(ms('m'), 'Běh – celý týden bez přerušení. Pošli mu 👏');
  assert.strictEqual(ms('f'), 'Běh – celý týden bez přerušení. Pošli jí 👏');
  assert.strictEqual(ms('x'), 'Běh – celý týden bez přerušení. Pošli 👏');
  assert.strictEqual(ms(''), 'Běh – celý týden bez přerušení. Pošli 👏', 'starší klient bez g = neutrálně');
  assert.strictEqual(M({module: 'habit', action: 'done', val: 7, title: '', name: 'Petr', g: 'x'}, {}, 'en')[1], 'a whole week without a break. Send a 👏');
});

test('mezník a splněný cíl: rod autora, neutrální tvar bez rodu', () => {
  const goal = (g, val, action = 'progress') => M({module: 'goal', action, val, title: 'Maraton', name: 'Jana', ...(g ? {g} : {})}, {}, 'cs');
  assert.strictEqual(goal('f', 50)[1], 'Maraton – půlka hotová. Pošli jí 👏');
  assert.deepStrictEqual(goal('f', 100, 'done'), ['🏆 Jana splnila cíl!', 'Maraton 🎉 Pogratuluj jí.']);
  assert.deepStrictEqual(goal('m', 100, 'done'), ['🏆 Jana splnil cíl!', 'Maraton 🎉 Pogratuluj mu.']);
  assert.deepStrictEqual(goal('x', 100, 'done'), ['🏆 Jana: cíl splněn!', 'Maraton 🎉 Pošli gratulaci.']);
  assert.strictEqual(goal('x', 100, 'done')[0].includes('splnil '), false);
});

test('splněná společná výzva: bez rodu', () => {
  const [t, b] = M({module: 'challenge', action: 'done', title: 'Kliky', name: 'Jana'}, {}, 'cs');
  assert.strictEqual(t, '🤝 Společná výzva splněna!');
  assert.strictEqual(b, 'Kliky – parádní týmová práce 🎉');
  assert.ok(!/dali|daly/.test(b));
});
