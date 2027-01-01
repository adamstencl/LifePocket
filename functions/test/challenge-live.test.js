// Společné výzvy naživo (5.28): souhrn, slučování, šťouchnutí 1×/den, noční klid, vypnutí.
// index.js se bez firebase-admin nenačte → čisté funkce se vyjmou ze zdroje mezi značkami a spustí se s tS ze slovníku.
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
const GN_EM = {challenge: '🤝'};
const X = new Function('tS', 'GN_BODY_MAX', 'addDaysDS', 'GN_EM', block + `
  return {chalEv, cheerEv, chalNormS, chalLivePushes, chalCheerPush, chalCheerOk, chalNudgeList, chalNudgePush, chalSentState, chalNewPush, chalYdList, chalYdPush, CHAL_NUDGE_TIME};`)(tS, 180, addDaysDS, GN_EM);
const isMsSrc = between('const gnIsMs = ', 'const gnModeOf');
const E = new Function('tS', 'chalEv', 'GN_EM', 'GN_MODULES', isMsSrc + fnSrc('function gnCount(') + fnSrc('function gnEveningBody(') + 'return {gnIsMs, gnEveningBody};')(
  tS, X.chalEv, {challenge: '🤝'}, ['challenge']);
const inQuiet = new Function(fnSrc('function inQuiet(') + 'return inQuiet;')();
const isTimeMatch = new Function(fnSrc('function isTimeMatch(') + 'return isTimeMatch;')();

const T = '2026-12-28', Y = '2026-12-27';
const members = {me: {name: 'Adam'}, ja: {name: 'Jana'}, ku: {name: 'Kuba'}};
const names = a => members[a.uid] ? members[a.uid].name : 'Někdo';
const daily = (p, x = {}) => X.chalNormS({kind: 'daily', title: 'Pitný režim', emoji: '💧', target: 7, from: '2026-12-25', to: '2026-12-31', board: false, p, ...x});
const sum = (p, board) => X.chalNormS({kind: 'sum', title: 'Kliky', emoji: '💪', unit: 'x', target: 100, from: '2026-12-25', to: '2026-12-31', board, p});
const ev = (uid, action, ref, x = {}) => { const a = {module: 'challenge', uid, action, ref, title: 'Kliky', ...x}; a._ev = X.chalEv(a); return a; };
const ctx = (L = 'cs', uid = 'me') => ({L, uid, members, gid: 'DOMA-ABCDEF', today: T, names});

test('chalEv: formát ref a akce; staré záznamy (bez dvojtečky) nejsou krok', () => {
  assert.deepStrictEqual(X.chalEv({module: 'challenge', action: 'add', ref: 'c1:2026-12-28:j'}), {cid: 'c1', ds: T, t: 'j'});
  assert.strictEqual(X.chalEv({module: 'challenge', action: 'done', ref: 'c1:2026-12-28:j'}), null);
  assert.strictEqual(X.chalEv({module: 'challenge', action: 'add', ref: 'c1:2026-12-28:d'}), null);
  assert.strictEqual(X.chalEv({module: 'challenge', action: 'done', ref: 'c1'}), null);
  assert.strictEqual(X.chalEv({module: 'habit', action: 'done', ref: 'c1:2026-12-28:d'}), null);
});

test('milník: jen splnění celé výzvy a „všichni dnes“, ne běžný krok', () => {
  assert.strictEqual(E.gnIsMs({module: 'challenge', action: 'done', ref: 'c1'}), true);
  assert.strictEqual(E.gnIsMs({module: 'challenge', action: 'done', ref: 'c1:2026-12-28:a'}), true);
  assert.strictEqual(E.gnIsMs({module: 'challenge', action: 'done', ref: 'c1:2026-12-28:d'}), false);
  assert.strictEqual(E.gnIsMs({module: 'challenge', action: 'done', ref: 'c1:2026-12-28:s', val: 20}), false);
  assert.strictEqual(E.gnIsMs({module: 'challenge', action: 'add', ref: 'c1:2026-12-28:j'}), false);
});

test('přidání se: „Jana se přidala k výzvě“, autor ani neúčastník nedostane nic', () => {
  const c = daily({me: {n: 0, d: [], j: '2026-12-25'}, ja: {n: 0, d: [], j: T}});
  const [p] = X.chalLivePushes([ev('ja', 'add', 'c1:2026-12-28:j', {g: 'f'})], c, ctx());
  assert.strictEqual(p[0], '💧 Pitný režim');
  assert.strictEqual(p[1], 'Jana se přidala k výzvě');
  assert.strictEqual(p[2], 'chal-c1');
  assert.deepStrictEqual(p[3].data, {open: 'grpfeed', gid: 'DOMA-ABCDEF', module: 'challenge', cid: 'c1'});
  assert.deepStrictEqual(X.chalLivePushes([ev('ja', 'add', 'c1:2026-12-28:j')], c, ctx('cs', 'ku')), []);
  assert.deepStrictEqual(X.chalLivePushes([ev('me', 'add', 'c1:2026-12-28:j')], c, ctx()), []);
});

test('denní výzva: „Jana dnes splnila · dnes už 1/3“, sloučení více změn do jednoho pushe', () => {
  const p0 = {me: {n: 1, d: [Y], j: '2026-12-25'}, ja: {n: 1, d: [T], j: '2026-12-25'}, ku: {n: 0, d: [], j: '2026-12-25'}};
  let [p] = X.chalLivePushes([ev('ja', 'done', 'c1:2026-12-28:d', {g: 'f'})], daily(p0), ctx());
  assert.strictEqual(p[1], 'Jana dnes splnila · dnes už 1/3');
  const p1 = {...p0, ku: {n: 1, d: [T], j: '2026-12-25'}};
  const out = X.chalLivePushes([ev('ja', 'done', 'c1:2026-12-28:d', {g: 'f'}), ev('ku', 'done', 'c1:2026-12-28:d'), ev('ku', 'add', 'c1:2026-12-28:j')], daily(p1), ctx());
  assert.strictEqual(out.length, 1, 'jedna notifikace na výzvu');
  assert.strictEqual(out[0][1], 'Kuba se přidal k výzvě · Jana a Kuba dnes splnili · dnes už 2/3');
  [p] = X.chalLivePushes([ev('ja', 'done', 'c1:2026-12-28:d', {g: 'f'})], daily(p1), ctx('en'));
  assert.strictEqual(p[1], 'Jana completed today · 2/3 done today');
});

test('mezitím odškrtnutý den se nehlásí; starý den taky ne', () => {
  const c = daily({me: {n: 0, d: [], j: '2026-12-25'}, ja: {n: 0, d: [], j: '2026-12-25'}});
  assert.deepStrictEqual(X.chalLivePushes([ev('ja', 'done', 'c1:2026-12-28:d')], c, ctx()), []);
  const c2 = daily({me: {n: 0, d: [], j: '2026-12-25'}, ja: {n: 1, d: ['2026-12-26'], j: '2026-12-25'}});
  assert.deepStrictEqual(X.chalLivePushes([ev('ja', 'done', 'c1:2026-12-26:d')], c2, ctx()), []);
});

test('„Dnes jste to dali všichni 🎉“: jen když to opravdu platí a jsou aspoň 2', () => {
  const all = daily({me: {n: 1, d: [T], j: '2026-12-25'}, ja: {n: 1, d: [T], j: '2026-12-25'}});
  const [p] = X.chalLivePushes([ev('ja', 'done', 'c1:2026-12-28:a', {g: 'f'})], all, ctx());
  assert.strictEqual(p[0], 'Dnes jste to dali všichni 🎉');
  assert.strictEqual(p[1], 'Pitný režim · dnes 2/2');
  assert.strictEqual(p[2], 'chal-c1', 'nahradí dřívější notifikaci výzvy');
  const not = daily({me: {n: 1, d: [T], j: '2026-12-25'}, ja: {n: 1, d: [T], j: '2026-12-25'}, ku: {n: 0, d: [], j: '2026-12-25'}});
  assert.strictEqual(X.chalLivePushes([ev('ja', 'done', 'c1:2026-12-28:a', {g: 'f'})], not, ctx())[0][1], 'Jana dnes splnila · dnes už 2/3');
  assert.strictEqual(X.chalLivePushes([ev('ja', 'done', 'c1:2026-12-28:a')], all, ctx('en'))[0][0], 'You all did it today 🎉');
});

test('součtová výzva: se žebříčkem čísla jednotlivců, bez něj jen „přispěla“ + společné číslo', () => {
  const p = {me: {n: 10}, ja: {n: 40}, ku: {n: 15}};
  const evs = [ev('ja', 'done', 'c1:2026-12-28:s', {val: 15, g: 'f'}), ev('ja', 'done', 'c1:2026-12-28:s', {val: 5, g: 'f'}), ev('ku', 'done', 'c1:2026-12-28:s', {val: 10})];
  assert.strictEqual(X.chalLivePushes(evs, sum(p, true), ctx())[0][1], 'Jana přidala 20 x, Kuba přidal 10 x · spolu 65 / 100 x');
  const off = X.chalLivePushes(evs, sum(p, false), ctx())[0][1];
  assert.strictEqual(off, 'Jana a Kuba přispěli · spolu 65 / 100 x');
  assert.strictEqual(X.chalLivePushes(evs.slice(0, 1), sum(p, false), ctx())[0][1], 'Jana přispěla · spolu 65 / 100 x');
  assert.strictEqual(X.chalLivePushes(evs.slice(0, 1), sum(p, true), ctx('en'))[0][1], 'Jana added 15 x · together 65 / 100 x');
});

test('smazaná / ukončená výzva, odešlý autor → nic', () => {
  const e1 = [ev('ja', 'done', 'c1:2026-12-28:s', {val: 5})];
  assert.deepStrictEqual(X.chalLivePushes(e1, null, ctx()), []);
  assert.deepStrictEqual(X.chalLivePushes(e1, {...sum({me: {n: 1}, ja: {n: 5}}, true), ended: true}, ctx()), []);
  assert.deepStrictEqual(X.chalLivePushes(e1, sum({me: {n: 1}}, true), ctx()), []);
});

test('nová výzva zve k přidání (rod), název a existence z dokumentu', () => {
  const a = {module: 'challenge', action: 'add', ref: 'c1', title: 'Podvržený název', uid: 'me'};
  const c = daily({me: {n: 0, d: [], j: '2026-12-25'}}, {title: 'Týden pitného režimu'});
  const p = X.chalNewPush(a, c, 'cs', 'DOMA-ABCDEF', 'Rodina', 'Adam', T);
  assert.strictEqual(p[1], 'Adam založil výzvu Týden pitného režimu. Přidáš se?');
  assert.strictEqual(p[2], 'chal-c1');
  assert.strictEqual(p[3].data.cid, 'c1');
  assert.strictEqual(X.chalNewPush({...a, g: 'f'}, c, 'cs', 'G', 'R', 'Jana', T)[1], 'Jana založila výzvu Týden pitného režimu. Přidáš se?');
  assert.strictEqual(X.chalNewPush(a, c, 'en', 'G', 'R', 'Adam', T)[1], 'Adam started the challenge Týden pitného režimu. Will you join?');
  assert.strictEqual(X.chalNewPush(a, null, 'cs', 'G', 'R', 'Adam', T), null, 'smazaná výzva');
  assert.strictEqual(X.chalNewPush(a, {...c, ended: true}, 'cs', 'G', 'R', 'Adam', T), null, 'ukončená');
  assert.strictEqual(X.chalNewPush(a, c, 'cs', 'G', 'R', 'Adam', '2027-01-05'), null, 'skončená');
  assert.strictEqual(X.chalNewPush({...a, ref: 'c1:x'}, c, 'cs', 'G', 'R', 'Adam', T), null, 'neplatné cid');
});

test('povzbuzení: jen adresátovi, víc autorů v jednom pushi', () => {
  const r = (uid, to) => ({module: 'react', action: 'add', uid, to, em: 'clap', title: 'Pitný režim', ref: `s_chn_c1_${T}_${to}`});
  assert.ok(X.cheerEv(r('ja', 'me'), 'me'));
  assert.strictEqual(X.cheerEv(r('ja', 'ku'), 'me'), null);
  const list = [r('ja', 'me'), r('ku', 'me')].map(a => ({...a, _cheer: X.cheerEv(a, 'me')}));
  const c = daily({me: {n: 0, d: [], j: '2026-12-25'}, ja: {n: 1, d: [T], j: '2026-12-25'}, ku: {n: 0, d: [], j: '2026-12-25'}}, {title: 'Týden pitného režimu'});
  const p = X.chalCheerPush(list, c, 'cs', 'G', names);
  assert.strictEqual(p[0], '💧 Týden pitného režimu', 'titulek z dokumentu, ne z aktivity');
  assert.strictEqual(p[1], '👏 Jana a Kuba tě povzbuzují – dnes to dáš 💪');
  assert.strictEqual(p[3].data.cid, 'c1');
  assert.strictEqual(X.chalCheerPush(list.slice(0, 1), c, 'cs', 'G', names)[1], '👏 Jana tě povzbuzuje – dnes to dáš 💪');
});

test('povzbuzení jen v běžící denní výzvě mezi účastníky, příjemci, který den nesplnil', () => {
  const p = {me: {n: 0, d: [], j: '2026-12-25'}, ja: {n: 1, d: [T], j: '2026-12-25'}};
  const c = daily(p);
  assert.strictEqual(X.chalCheerOk(c, members, 'ja', 'me', T, T), true);
  assert.strictEqual(X.chalCheerOk(c, members, 'ja', 'me', Y, T), true, 'včerejšek');
  assert.strictEqual(X.chalCheerOk(c, members, 'ja', 'me', '2026-12-26', T), false, 'starší den');
  assert.strictEqual(X.chalCheerOk(c, members, 'me', 'ja', T, T), false, 'příjemce už splnil');
  assert.strictEqual(X.chalCheerOk(c, members, 'ku', 'me', T, T), false, 'autor není účastník');
  assert.strictEqual(X.chalCheerOk(daily({ja: p.ja}), members, 'ja', 'me', T, T), false, 'příjemce není účastník');
  assert.strictEqual(X.chalCheerOk(c, {me: members.me}, 'ja', 'me', T, T), false, 'autor už není člen');
  assert.strictEqual(X.chalCheerOk({...c, ended: true}, members, 'ja', 'me', T, T), false, 'ukončená');
  assert.strictEqual(X.chalCheerOk(null, members, 'ja', 'me', T, T), false, 'smazaná');
  assert.strictEqual(X.chalCheerOk(sum({me: {n: 0}, ja: {n: 1}}), members, 'ja', 'me', T, T), false, 'součtová');
});

test('příspěvek: val ≤ 0 / nečíselné → bez čísla; se žebříčkem číslo nejvýš součet autora v dokumentu', () => {
  const p = {me: {n: 10}, ja: {n: 8}, ku: {n: 15}};
  const bad = [ev('ja', 'done', 'c1:2026-12-28:s', {val: 0, g: 'f'}), ev('ku', 'done', 'c1:2026-12-28:s', {val: 'x'})];
  assert.strictEqual(X.chalLivePushes(bad, sum(p, true), ctx())[0][1], 'Jana přispěla, Kuba přispěl · spolu 33 / 100 x');
  const big = [ev('ja', 'done', 'c1:2026-12-28:s', {val: 900, g: 'f'})];
  assert.strictEqual(X.chalLivePushes(big, sum(p, true), ctx())[0][1], 'Jana přidala 8 x · spolu 33 / 100 x');
  assert.strictEqual(X.chalLivePushes([ev('ja', 'done', 'c1:2026-12-28:s', {val: -5})], sum(p, false), ctx())[0][1], 'Jana přispěl · spolu 33 / 100 x', 'záporné val bez čísla');
});

test('chalSent: opakované přidání a znovu odškrtnutý „všichni dnes“ necinkají podruhé', () => {
  const st = X.chalSentState({}, T);
  const c = daily({me: {n: 0, d: [], j: '2026-12-25'}, ja: {n: 0, d: [], j: T}});
  const c1 = {...ctx(), sent: st};
  assert.strictEqual(X.chalLivePushes([ev('ja', 'add', 'c1:2026-12-28:j')], c, c1).length, 1);
  assert.ok(st.k.includes('j:DOMA-ABCDEF:c1:ja'));
  assert.strictEqual(X.chalLivePushes([ev('ja', 'add', 'c1:2026-12-28:j')], c, c1).length, 0, 'znovu přidání stejný den');
  const all = daily({me: {n: 1, d: [T], j: '2026-12-25'}, ja: {n: 1, d: [T], j: '2026-12-25'}});
  assert.strictEqual(X.chalLivePushes([ev('ja', 'done', 'c1:2026-12-28:a')], all, c1)[0][0], 'Dnes jste to dali všichni 🎉');
  assert.ok(st.k.includes('a:DOMA-ABCDEF:c1:' + T));
  assert.deepStrictEqual(X.chalLivePushes([ev('ja', 'done', 'c1:2026-12-28:a')], all, c1), [], 'znovu odškrtnuto → nic');
  const next = X.chalSentState({chalSent: {d: st.d, k: st.k}}, '2026-12-29');
  assert.strictEqual(next.k.length, 0, 'denní reset');
});

test('šťouchnutí: jen nesplněný účastník denní výzvy, když aspoň jeden jiný splnil', () => {
  const c = daily({me: {n: 0, d: [], j: '2026-12-25'}, ja: {n: 1, d: [T], j: '2026-12-25'}, ku: {n: 0, d: [], j: '2026-12-25'}});
  const list = [{id: 'c1', c}];
  const out = X.chalNudgeList(list, members, 'me', T);
  assert.strictEqual(out.length, 1);
  assert.deepStrictEqual(out[0].others, ['ja']);
  const p = X.chalNudgePush(out[0], 'cs', 'G', u => members[u].name);
  assert.strictEqual(p[1], 'Jana už má dnešek splněný. Dáš to taky?');
  assert.strictEqual(p[2], 'chal-c1');
  assert.strictEqual(X.chalNudgeList(list, members, 'ja', T).length, 0, 'kdo splnil, nedostane');
  assert.strictEqual(X.chalNudgeList([{id: 'c1', c: daily({me: {n: 0, d: [], j: '2026-12-25'}, ja: {n: 0, d: [], j: '2026-12-25'}})}], members, 'me', T).length, 0, 'nikdo nesplnil');
  assert.strictEqual(X.chalNudgeList([{id: 'c1', c: {...c, ended: true}}], members, 'me', T).length, 0);
  assert.strictEqual(X.chalNudgeList([{id: 'c1', c: sum({me: {n: 0}, ja: {n: 5}})}], members, 'me', T).length, 0, 'jen denní');
  assert.strictEqual(X.chalNudgeList(list, members, 'nekdo', T).length, 0, 'neúčastník');
  const two = X.chalNudgeList([{id: 'c1', c: daily({me: {n: 0, d: [], j: '2026-12-25'}, ja: {n: 1, d: [T]}, ku: {n: 1, d: [T]}})}], members, 'me', T);
  assert.strictEqual(X.chalNudgePush(two[0], 'en', 'G', u => members[u].name)[1], 'Jana and Kuba have already done today. Your turn?');
});

test('šťouchnutí a povzbuzení nejvýš 1× za den (chalSent), další den znovu', () => {
  let st = X.chalSentState({}, T);
  assert.strictEqual(st.add('n:G:c1'), true);
  assert.strictEqual(st.add('n:G:c1'), false);
  assert.strictEqual(st.dirty, true);
  const saved = {chalSent: {d: st.d, k: st.k}};
  st = X.chalSentState(saved, T);
  assert.strictEqual(st.add('n:G:c1'), false, 'druhý běh téhož dne');
  assert.strictEqual(st.dirty, false);
  st = X.chalSentState(saved, '2026-12-29');
  assert.strictEqual(st.add('n:G:c1'), true, 'zítra znovu');
  st = X.chalSentState({chalSent: {d: T, k: Array.from({length: 60}, (_, i) => 'k' + i)}}, T);
  assert.ok(st.k.length <= 40);
});

test('večerní souhrn: přidání a příspěvky zvlášť od splněné výzvy', () => {
  const by = new Map([['challenge', [ev('ja', 'add', 'c1:2026-12-28:j'), ev('ja', 'done', 'c1:2026-12-28:d'), ev('ku', 'done', 'c1:2026-12-28:s', {val: 3}), {module: 'challenge', action: 'done', ref: 'c1', uid: 'ku'}]]]);
  assert.strictEqual(E.gnEveningBody(by, 'cs'), '🤝 1 nový účastník výzvy, 2 příspěvky do výzvy, 🎉 1 splněná výzva');
});

test('šťouchnutí v cronu: 19:30, mimo noční klid, vypnutelné; chalSent se zapíše dřív než push', () => {
  assert.strictEqual(X.CHAL_NUDGE_TIME, '19:30');
  assert.match(src, /const nudgeRun = gp\.chalNudge && isTimeMatch\(h, m, CHAL_NUDGE_TIME\) && !quiet;/);
  assert.ok(isTimeMatch(19, 30, '19:30') && isTimeMatch(19, 34, '19:30') && !isTimeMatch(19, 35, '19:30'));
  assert.strictEqual(inQuiet(19, 30, {from: '19:00', to: '07:00'}), true, 'noční klid od 19:00 šťouchnutí zablokuje');
  assert.strictEqual(inQuiet(19, 30, {from: '22:00', to: '07:00'}), false);
  assert.match(src, /gp\.chalNudge = raw\.chalNudge !== false;/);
  assert.match(src, /feed: 'rem', chalNudge: true, tips: true\}/);   // 5.29.2: + Tipy a novinky
  const i = src.indexOf('if (updates.length || chs.dirty)');
  const j = src.indexOf("new FieldPath('chalSent')", i);
  assert.ok(i > 0 && j > i && src.indexOf('for (const [title, body, tag, options] of pushes)', i) > j);
  const app = fs.readFileSync(path.join(__dirname, '..', '..', 'app.js'), 'utf8');
  assert.match(app, /feed:'rem', chalNudge:true, tips:true\}/, 'klient má stejné výchozí hodnoty');
});

// 5.28.2: množné číslo podle rodu, pozvánka jen neúčastníkům, stará fronta po zapnutí z „Vypnuto“
test('plurál podle rodu: všechny ženy „přidaly/splnily/přispěly“, jinak „přidali“', () => {
  const mem = {...members, le: {name: 'Lenka'}};
  const cx = {...ctx(), members: mem, names: a => mem[a.uid] ? mem[a.uid].name : 'Někdo'};
  const pj = {me: {n: 0, d: [], j: '2026-12-25'}, ja: {n: 0, d: [], j: T}, le: {n: 0, d: [], j: T}, ku: {n: 0, d: [], j: T}};
  const fem = [ev('le', 'add', 'c1:2026-12-28:j', {g: 'f'}), ev('ja', 'add', 'c1:2026-12-28:j', {g: 'f'})];
  assert.strictEqual(X.chalLivePushes(fem, daily(pj), cx)[0][1], 'Lenka a Jana se přidaly k výzvě');
  assert.strictEqual(X.chalLivePushes([...fem, ev('ku', 'add', 'c1:2026-12-28:j')], daily(pj), cx)[0][1], 'Lenka, Jana a Kuba se přidali k výzvě');
  const pd = {me: {n: 0, d: [], j: '2026-12-25'}, ja: {n: 1, d: [T], j: '2026-12-25'}, le: {n: 1, d: [T], j: '2026-12-25'}};
  const days = [ev('ja', 'done', 'c1:2026-12-28:d', {g: 'f'}), ev('le', 'done', 'c1:2026-12-28:d', {g: 'f'})];
  assert.strictEqual(X.chalLivePushes(days, daily(pd), cx)[0][1], 'Jana a Lenka dnes splnily · dnes už 2/3');
  const ps = {me: {n: 1}, ja: {n: 5}, le: {n: 5}};
  const sums = [ev('ja', 'done', 'c1:2026-12-28:s', {val: 5, g: 'f'}), ev('le', 'done', 'c1:2026-12-28:s', {val: 5, g: 'f'})];
  assert.strictEqual(X.chalLivePushes(sums, sum(ps, false), cx)[0][1], 'Jana a Lenka přispěly · spolu 11 / 100 x');
  assert.strictEqual(X.chalLivePushes(fem, daily(pj), {...cx, L: 'en'})[0][1], 'Lenka and Jana joined the challenge');
});

test('pozvánka „Přidáš se?“ nejde tomu, kdo už ve výzvě je', () => {
  const a = {module: 'challenge', action: 'add', ref: 'c1', uid: 'me'};
  const c = daily({me: {n: 0, d: [], j: T}, ja: {n: 0, d: [], j: T}});
  assert.strictEqual(X.chalNewPush(a, c, 'cs', 'G', 'R', 'Adam', T, 'ja'), null, 'Jana už se přidala');
  assert.ok(X.chalNewPush(a, c, 'cs', 'G', 'R', 'Adam', T, 'ku'), 'Kuba ještě ne');
});

test('pozvánka jde v cronu před živými zprávami výzvy (stejný tag, novější zpráva ji nahradí)', () => {
  const i = src.indexOf('chalNewPush(a, await chalDoc('), j = src.indexOf('pushes.push(...chalLivePushes(');
  assert.ok(i > 0 && j > i, 'pozvánka se do pushes přidá dřív než živé zprávy');
});

test('zapnutí z „Vypnuto“: aktivity modulu do groupNotifOn se nehlásí', () => {
  const gnOnAtOf = new Function('gnIsFeed', fnSrc('function gnOnAtOf(') + 'return gnOnAtOf;')(a => a.module === 'cal' && a.action === 'done' && /^feed:/.test(a.ref || ''));
  const on = 1000000;
  const prof = {groupNotifOn: {challenge: {toMillis: () => on}, feed: on + 5}};
  assert.strictEqual(gnOnAtOf(prof, {module: 'challenge'}), on);
  assert.strictEqual(gnOnAtOf(prof, {module: 'shop'}), 0, 'jiný modul beze změny');
  assert.strictEqual(gnOnAtOf(prof, {module: 'cal', action: 'done', ref: 'feed:p1:2026-12-28:0'}), on + 5, 'krmení podle klíče feed');
  assert.strictEqual(gnOnAtOf(prof, {module: '__proto__'}), 0);
  assert.strictEqual(gnOnAtOf({}, {module: 'challenge'}), 0);
  assert.strictEqual(gnOnAtOf({groupNotifOn: {challenge: 'x'}}, {module: 'challenge'}), 0, 'neplatná hodnota');
  assert.ok(/!\(a\._ts <= gnOnAtOf\(prof, a\)\)/.test(src), 'filtr wanted() používá gnOnAtOf');
});

// 5.29.6: ráno připomenout nevyplněný včerejšek denní výzvy (jako „Doplň včerejšek“ u návyků)
test('včerejšek výzvy: nesplněno → připomínka, splněno / přidal se dnes / součtová / ukončená → nic', () => {
  const c = daily({me: {n: 0, d: [], j: '2026-12-25'}, ja: {n: 1, d: [Y], j: '2026-12-25'}});
  const out = X.chalYdList([{id: 'c1', c}], members, 'me', T, 8);
  assert.strictEqual(out.length, 1);
  const p = X.chalYdPush(out.map(x => ({gid: 'DOMA-ABCDEF', ...x})), 'cs', '');
  assert.strictEqual(p[0], '💧 Pitný režim');
  assert.strictEqual(p[1], 'Včera nemáš odškrtnuto – nezapomněl jsi? Odškrtnout jde ještě dnes.');
  assert.strictEqual(p[2], 'chal-c1');
  assert.deepStrictEqual(p[3].data, {open: 'grpfeed', gid: 'DOMA-ABCDEF', module: 'challenge', cid: 'c1'});
  assert.match(X.chalYdPush([{gid: 'G', ...out[0]}], 'cs', 'f')[1], /nezapomněla jsi\?/);
  assert.match(X.chalYdPush([{gid: 'G', ...out[0]}], 'cs', 'x')[1], /není to jen zapomenuté\?/);
  assert.strictEqual(X.chalYdPush([{gid: 'G', ...out[0]}], 'en', '')[1], 'Yesterday isn’t ticked off – did you just forget? You can still tick it off today.');
  assert.strictEqual(X.chalYdList([{id: 'c1', c}], members, 'ja', T, 8).length, 0, 'včera splněno');
  assert.strictEqual(X.chalYdList([{id: 'c1', c: daily({me: {n: 0, d: [], j: T}})}], members, 'me', T, 8).length, 0, 'přidal se dnes');
  assert.strictEqual(X.chalYdList([{id: 'c1', c: daily({me: {n: 0, d: [], j: '2026-12-25'}}, {from: T})}], members, 'me', T, 8).length, 0, 'výzva začala dnes');
  assert.strictEqual(X.chalYdList([{id: 'c1', c: {...c, ended: true}}], members, 'me', T, 8).length, 0, 'ukončená');
  assert.strictEqual(X.chalYdList([{id: 'c1', c: sum({me: {n: 0}})}], members, 'me', T, 8).length, 0, 'jen denní');
  assert.strictEqual(X.chalYdList([{id: 'c1', c}], members, 'nekdo', T, 8).length, 0, 'neúčastník');
  assert.strictEqual(X.chalYdList([{id: 'c1', c}], {ja: {}}, 'me', T, 8).length, 0, 'už není člen');
});

test('včerejšek výzvy po posledním dni: jen ráno do poledne („do poledne“), pak už nic', () => {
  const c = daily({me: {n: 0, d: [], j: '2026-12-25'}}, {to: Y});
  const out = X.chalYdList([{id: 'c1', c}], members, 'me', T, 8);
  assert.strictEqual(out.length, 1);
  assert.strictEqual(X.chalYdPush([{gid: 'G', ...out[0]}], 'cs', '')[1], 'Včera nemáš odškrtnuto – nezapomněl jsi? Odškrtnout jde ještě dnes do poledne.');
  assert.strictEqual(X.chalYdList([{id: 'c1', c}], members, 'me', T, 12).length, 0, 'odpoledne už odškrtnout nejde');
  assert.strictEqual(X.chalYdList([{id: 'c1', c}], members, 'me', '2026-12-29', 8).length, 0, 'druhý den po konci nic');
});

test('včerejšek: víc výzev (i z víc skupin) = jeden souhrnný push, klepnutí otevře první', () => {
  const a = daily({me: {n: 0, d: [], j: '2026-12-25'}});
  const b = X.chalNormS({kind: 'daily', title: 'Bez sladkostí', emoji: '🍫', target: 0, from: '2026-12-20', to: '2026-12-31', board: false, p: {me: {n: 0, d: []}}});
  const items = [{gid: 'DOMA-ABCDEF', ...X.chalYdList([{id: 'c1', c: a}], members, 'me', T, 8)[0]},
    {gid: 'PRACE-ABCDEF', ...X.chalYdList([{id: 'c2', c: b}], members, 'me', T, 8)[0]}];
  const p = X.chalYdPush(items, 'cs', 'f');
  assert.strictEqual(p[0], '🌙 Včerejšek ve výzvách');
  assert.strictEqual(p[1], 'Včera nemáš odškrtnuto: 💧 Pitný režim, 🍫 Bez sladkostí. Nezapomněla jsi? Odškrtnout jde ještě dnes.');
  assert.strictEqual(p[2], 'chal-yd');
  assert.deepStrictEqual(p[3].data, {open: 'grpfeed', gid: 'DOMA-ABCDEF', module: 'challenge', cid: 'c1'});
});

test('včerejšek v cronu: čas ranního přehledu, mimo noční klid, vypnutelné jako šťouchnutí, 1× denně, jeden push', () => {
  assert.match(src, /const ydRun = gp\.chalNudge && isTimeMatch\(h, m, ns\.morning \|\| '08:00'\) && !quiet;/);
  assert.match(src, /if \(ydRun && mods\.includes\('challenge'\)\)/, 'Vypnuto u výzev = nic');
  assert.match(src, /chs\.add\(`y:\$\{gid\}:\$\{x\.id\}`\)/, '1× denně přes chalSent');
  assert.match(src, /if \(ydItems\.length\) pushes\.push\(chalYdPush\(ydItems, /, 'jeden push za všechny skupiny');
  const i = src.indexOf('if (ydItems.length) pushes.push(');
  assert.ok(i > 0 && i < src.indexOf('if (updates.length || chs.dirty)', i), 'push se připraví před zápisem chalSent');
  let st = X.chalSentState({}, T);
  assert.strictEqual(st.add('y:G:c1'), true);
  st = X.chalSentState({chalSent: {d: st.d, k: st.k}}, T);
  assert.strictEqual(st.add('y:G:c1'), false, 'druhý běh téhož rána nic');
});
