// Upozornění pro správce (5.29.5): dotazy hned a denní souhrn nad falešnou Firestore. Blok se vyjme ze zdroje
// mezi značkami (index.js se bez firebase-admin nenačte); Auth, push a čas jsou podvržené, texty ze skutečného slovníku.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const {FakeFirestore} = require('./fake-firestore');
const {tS, normLang} = require('../i18n-server');

const src = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
const between = (a, b) => { const i = src.indexOf(a); assert.ok(i >= 0, a + ' chybí'); const j = src.indexOf(b, i); assert.ok(j > i, b + ' chybí'); return src.slice(i, j); };
const block = between('// ── Upozornění pro správce (5.29.5) ──', '// ── konec: upozornění pro správce ──');
const fnSrc = head => { const i = src.indexOf(head); assert.ok(i >= 0, head + ' chybí'); return src.slice(i, src.indexOf('\n}\n', i) + 3); };
const inQuiet = new Function(fnSrc('function inQuiet(') + 'return inQuiet;')();
const MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;
// Prosinec = SEČ (UTC+1): pražský čas hh:mm → okamžik
const at = (day, hm) => Date.parse(`2026-12-${day}T${hm}:00+01:00`);

function setup({admins = ['adam'], prof = {}, auth = []} = {}) {
  const db = new FakeFirestore();
  const pushes = [];
  const Timestamp = {now: () => ({ms: Date.now()}), fromMillis: ms => ({ms})};
  const env = {
    db, Timestamp, tS, normLang, inQuiet, DEF_TZ: 'Europe/Prague',
    getAuth: () => ({listUsers: async () => ({users: auth})}),
    toMillis: v => v && typeof v.ms === 'number' ? v.ms : typeof v === 'string' ? Date.parse(v) : null,
    admStr: (v, max) => typeof v === 'string' ? v.slice(0, max) : '',
    normTz: tz => typeof tz === 'string' && tz ? tz : 'Europe/Prague',
    zoneNow: (tz, d) => {
      const p = {};
      for (const x of new Intl.DateTimeFormat('en-CA', {timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'}).formatToParts(d)) p[x.type] = x.value;
      return {h: +p.hour, m: +p.minute, today: `${p.year}-${p.month}-${p.day}`};
    },
    groupNotifPrefs: p => ({quiet: p.groupNotif && p.groupNotif.quiet === null ? null : (p.groupNotif && p.groupNotif.quiet) || {from: '22:00', to: '07:00'}}),
    collectTokens: p => Object.values(p.fcmTokens || {}),
    sendPushToUser: async (uid, p, t, b, tag, o) => { pushes.push({uid, t, b, tag, o}); return {sent: 1}; },
  };
  const names = Object.keys(env);
  const X = new Function(...names, block + '\nreturn {adminNotifyRun, admFbSeen, admDigestBody};')(...names.map(n => env[n]));
  db.poloz('config/admins', {uids: admins});
  const TOK = {fcmTokens: {d1: {token: 't'}}, tz: 'Europe/Prague', lang: 'cs'};
  for (const uid of ['adam', 'eva', 'jana']) db.poloz(`users/${uid}/profile/main`, {...TOK, ...(prof[uid] || {})});
  const run = (ms) => X.adminNotifyRun(new Date(ms));
  return {db, X, pushes, run};
}
const fbMsg = (db, uid, id, ms) => db.poloz(`users/${uid}/feedback/${id}`, {createdAt: {ms}, v: '5.29.5', msg: 'Ahoj, Jana Nováková, jana@x.cz'});
const assertClean = p => assert.doesNotMatch(p.t + ' ' + p.b + ' ' + JSON.stringify(p.o), /Jana|jana|Ahoj|@|eva|adam/, 'push bez jmen, e-mailů, uid a textů');

test('denní souhrn: bez změn nic, před 20:00 nic, počty a tvary cs/en, jen admini, druhý běh stejný den nic', async () => {
  // Nejdřív den bez změn (kurzory se založí, push žádný)
  const s0 = setup({admins: ['adam']});
  await s0.run(at(29, '20:05'));
  assert.strictEqual(s0.pushes.length, 0, 'vše 0 = žádný push');
  assert.strictEqual(s0.db.dej('config/adminDigest').day, '2026-12-29');

  const since = at(29, '20:05');
  const auth = [
    {uid: 'n1', providerData: [{providerId: 'google.com'}], metadata: {creationTime: new Date(since + HOUR).toUTCString()}},
    {uid: 'n2', providerData: [{providerId: 'password'}], metadata: {creationTime: new Date(since + 2 * HOUR).toUTCString()}},
    {uid: 'anon', providerData: [], metadata: {creationTime: new Date(since + HOUR).toUTCString()}},
    {uid: 'old', providerData: [{providerId: 'password'}], metadata: {creationTime: new Date(since - DAY).toUTCString()}},
  ];
  const {db, pushes, run} = setup({admins: ['adam', 'eva'], prof: {eva: {lang: 'en'}}, auth});
  db.poloz('config/adminDigest', {day: '2026-12-29', lastAt: since, fbAt: at(30, '20:00')}); // dotazy hned mimo hru
  fbMsg(db, 'jana', 'm1', since + HOUR);
  fbMsg(db, 'jana', 'mOld', since - HOUR);
  db.poloz('users/jana/feedback/survey7', {createdAt: {ms: since + HOUR}, kind: 'survey7', rating: 4});
  const err = (id, msg, ms) => db.poloz(`users/jana/errorLogs/${id}`, {ts: new Date(ms).toISOString(), msg, src: 'app.js:1'});
  err('e1', 'TypeError a', since + HOUR); err('e2', 'TypeError a', since + 2 * HOUR); err('e3', 'TypeError b', since + HOUR); err('e4', 'Chyba c', since + 3 * HOUR);
  err('e0', 'Stará', since - HOUR);
  db.poloz('referrals/n1', {by: 'adam', claimedAt: {ms: since + HOUR}});
  db.poloz('referrals/x', {by: 'adam', claimedAt: {ms: since - HOUR}});

  await run(at(30, '19:55'));
  assert.strictEqual(pushes.length, 0, 'před 20:00 nic');
  await run(at(30, '20:00'));
  assert.strictEqual(pushes.length, 2, 'jen dva admini, Jana (ne-admin) nic');
  const a = pushes.find(p => p.uid === 'adam'), e = pushes.find(p => p.uid === 'eva');
  assert.strictEqual(a.t, '📊 LifePocket dnes');
  assert.strictEqual(a.b, '2 noví uživatelé · 1 nový dotaz · 1 odpověď v dotazníku · 3 nové chyby · 1 přijatá pozvánka');
  assert.strictEqual(e.t, '📊 LifePocket today');
  assert.strictEqual(e.b, '2 new users · 1 new message · 1 survey answer · 3 new errors · 1 accepted invite');
  assert.strictEqual(a.tag, 'adm-digest'); assert.strictEqual(a.o.data.tag, a.tag, 'data.tag = tag');
  assert.strictEqual(a.o.data.open, 'adm');
  pushes.forEach(assertClean);
  await run(at(30, '21:00'));
  assert.strictEqual(pushes.length, 2, 'druhý běh stejný den nic');
});

test('denní souhrn: tvary 5+ a vypnutý souhrn', async () => {
  const {X} = setup();
  assert.strictEqual(X.admDigestBody('cs', {users: 5, msgs: 0, svy: null, errs: 22, refs: 2}), '5 nových uživatelů · 22 nových chyb · 2 přijaté pozvánky');
  assert.strictEqual(X.admDigestBody('cs', {users: 0, msgs: 0, svy: 0, errs: 0, refs: 0}), '');
  const {db, pushes, run} = setup({prof: {adam: {adminDigest: false}}});
  db.poloz('config/adminDigest', {lastAt: at(29, '20:00'), fbAt: at(30, '23:00')});
  db.poloz('referrals/n1', {by: 'adam', claimedAt: {ms: at(30, '10:00')}});
  await run(at(30, '20:00'));
  assert.strictEqual(pushes.length, 0, 'vypnuto = nic');
});

test('dotazy hned: první běh jen kurzor, nová zpráva = push, další se přičtou se stejným tagem, otevření přehledu vynuluje', async () => {
  const {db, X, pushes, run} = setup({admins: ['adam']});
  fbMsg(db, 'jana', 'old', at(30, '09:00'));
  await run(at(30, '10:00'));
  assert.strictEqual(pushes.length, 0, 'staré zprávy před spuštěním se neohlásí');
  fbMsg(db, 'jana', 'm1', at(30, '10:02'));
  await run(at(30, '10:05'));
  assert.strictEqual(pushes.length, 1);
  assert.strictEqual(pushes[0].t, '💬 Nový dotaz v LifePocket');
  assert.strictEqual(pushes[0].b, '1 nový dotaz');
  assert.strictEqual(pushes[0].tag, 'adm-fb'); assert.strictEqual(pushes[0].o.data.tag, 'adm-fb'); assert.strictEqual(pushes[0].o.data.id, 'fb');
  await run(at(30, '10:10'));
  assert.strictEqual(pushes.length, 1, 'bez nové zprávy nic');
  fbMsg(db, 'jana', 'm2', at(30, '10:11')); fbMsg(db, 'eva', 'm3', at(30, '10:12'));
  db.poloz('users/eva/feedback/survey7', {createdAt: {ms: at(30, '10:13')}, kind: 'survey7'});
  await run(at(30, '10:15'));
  assert.strictEqual(pushes.length, 2, 'víc zpráv za 5 min = jeden push');
  assert.strictEqual(pushes[1].b, '3 nové dotazy · 1 odpověď v dotazníku', 'přičteno k nepřečteným');
  assert.strictEqual(pushes[1].tag, 'adm-fb', 'stejný tag přepíše předchozí');
  await X.admFbSeen('adam');
  fbMsg(db, 'jana', 'm4', at(30, '10:16'));
  await run(at(30, '10:20'));
  assert.strictEqual(pushes[2].b, '1 nový dotaz', 'po otevření přehledu od nuly');
  pushes.forEach(assertClean);
});

test('dotazy hned: noční klid odloží do rána (souhrnně), vypnuto = nic', async () => {
  const {db, pushes, run} = setup({admins: ['adam', 'eva'], prof: {eva: {adminFbNow: false}}});
  db.poloz('config/adminDigest', {fbAt: at(30, '22:30'), day: '2026-12-30'});
  fbMsg(db, 'jana', 'n1', at(30, '23:01'));
  await run(at(30, '23:05'));
  fbMsg(db, 'jana', 'n2', at(31, '02:00'));
  await run(at(31, '02:05'));
  assert.strictEqual(pushes.length, 0, 'v nočním klidu nic');
  assert.strictEqual(db.dej('config/adminDigest').fb.adam.due, true);
  await run(at(31, '06:55'));
  assert.strictEqual(pushes.length, 0);
  await run(at(31, '07:00'));
  assert.strictEqual(pushes.length, 1, 'ráno jeden souhrnný push');
  assert.strictEqual(pushes[0].uid, 'adam', 'Eva má dotazy vypnuté');
  assert.strictEqual(pushes[0].b, '2 nové dotazy');
  await run(at(31, '07:05'));
  assert.strictEqual(pushes.length, 1, 'odeslané se neopakuje');
});
