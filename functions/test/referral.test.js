// Pozvánky a odměny (5.29): claimReferral nad falešnou Firestore. Blok funkcí se vyjme ze zdroje mezi značkami
// (index.js se bez firebase-admin nenačte); Auth, push a čas jsou podvržené.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const {FakeFirestore, FakeFieldValue} = require('./fake-firestore');

const src = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
const between = (a, b) => { const i = src.indexOf(a); assert.ok(i >= 0, a + ' chybí'); const j = src.indexOf(b, i); assert.ok(j > i, b + ' chybí'); return src.slice(i, j); };
const block = between('// ── Pozvánky a odměny (5.29) ──', '// ── konec: pozvánky ──');
const fnSrc = head => { const i = src.indexOf(head); assert.ok(i >= 0, head + ' chybí'); return src.slice(i, src.indexOf('\n}\n', i) + 3); };
const inQuiet = new Function(fnSrc('function inQuiet(') + 'return inQuiet;')();
const DAY = 86400000, NOW = Date.parse('2026-12-30T12:00:00Z');

function setup({users = {}, prof = {}} = {}) {
  const db = new FakeFirestore();
  const pushes = [];
  const auth = {getUser: async uid => { if (!users[uid]) throw Object.assign(new Error('x'), {code: 'auth/user-not-found'}); return {uid, metadata: {creationTime: new Date(users[uid]).toUTCString()}}; }};
  const Timestamp = {now: () => ({ms: Date.now()}), fromMillis: ms => ({ms})};
  const env = {
    require, db, getAuth: () => auth, Timestamp, FieldValue: FakeFieldValue, FAMILY_CODE_ALPHABET: 'ABCDEFGHJKMNPQRSTUVWXYZ23456789',
    pragueDS: d => new Intl.DateTimeFormat('en-CA', {timeZone: 'Europe/Prague'}).format(d),
    zoneNow: (tz, d) => { const p = {}; for (const x of new Intl.DateTimeFormat('en-US', {timeZone: 'Europe/Prague', hourCycle: 'h23', hour: '2-digit', minute: '2-digit'}).formatToParts(d)) p[x.type] = x.value; return {h: +p.hour, m: +p.minute}; },
    inQuiet,
    groupNotifPrefs: p => ({quiet: p.groupNotif && p.groupNotif.quiet === null ? null : (p.groupNotif && p.groupNotif.quiet) || {from: '22:00', to: '07:00'}}),
    collectTokens: p => Object.values(p.fcmTokens || {}),
    normLang: l => l === 'en' ? 'en' : 'cs',
    tS: (L, k) => L + ':' + k,
    sendPushToUser: async (uid, p, t, b, tag, o) => { pushes.push({uid, t, b, tag, o}); return {sent: 1}; },
  };
  const names = Object.keys(env);
  const X = new Function(...names, block + '\nreturn {refMine, refClaim, refPush, refDeleteFor, refStatsDay};')(...names.map(n => env[n]));
  for (const [uid, p] of Object.entries(prof)) db.poloz(`users/${uid}/profile/main`, p);
  return {db, X, pushes};
}
const tok = (x = {}) => ({firebase: {sign_in_provider: 'google.com'}, email_verified: true, ...x});
const TOKENS = {fcmTokens: {d1: {token: 't'}}, tz: 'Europe/Prague'};

test('claimReferral: nový účet se připíše, zvoucí n=1, odznak oběma, jeden push bez jména', async () => {
  const {db, X, pushes} = setup({users: {adam: NOW - 90 * DAY, petr: NOW - DAY}, prof: {adam: TOKENS, petr: {}}});
  const {code} = await X.refMine('adam');
  assert.match(code, /^[A-HJ-NP-Z2-9]{8}$/);
  assert.deepStrictEqual((await X.refMine('adam')).code, code, 'kód se drží');
  const r = await X.refClaim('petr', tok(), {code: code.toLowerCase(), via: 'ch', pre: 'sweets'}, NOW);
  assert.strictEqual(r.st, 'ok');
  const me = db.dej('referrals/petr'), own = db.dej('referrals/adam');
  assert.strictEqual(me.by, 'adam'); assert.strictEqual(me.via, 'ch'); assert.strictEqual(me.rewarded, true);
  assert.ok(!('pre' in me) && !('pre' in db.dej('referrals/adam')), 'předloha se k účtům neukládá');
  assert.deepStrictEqual(db.dej('config/stats_ref/days/2026-12-30'), {pre: {sweets: 1}}, 'jen anonymní počet za den');
  assert.strictEqual(own.n, 1); assert.strictEqual(own.nMonth, 1); assert.strictEqual(own.monthKey, '2026-12');
  assert.strictEqual(db.dej('users/adam/profile/main').amb.n, 1);
  assert.strictEqual(db.dej('users/petr/profile/main').amb.n, 0);
  assert.strictEqual(pushes.length, 1); assert.strictEqual(pushes[0].uid, 'adam'); assert.strictEqual(pushes[0].tag, 'ref-adam');
  assert.ok(!/petr/i.test(pushes[0].t + pushes[0].b), 'push bez jména pozvaného');
});

test('claimReferral: sám sebe, starý účet, neověřený e-mail, anonym, neplatný kód, smazaný zvoucí', async () => {
  const {db, X} = setup({users: {adam: NOW - 90 * DAY, stary: NOW - 8 * DAY, novy: NOW - DAY}});
  const {code} = await X.refMine('adam');
  assert.strictEqual((await X.refClaim('adam', tok(), {code}, NOW)).st, 'old', 'zvoucí je starý účet');
  const s2 = setup({users: {adam: NOW - DAY}}); const c2 = (await s2.X.refMine('adam')).code;
  assert.strictEqual((await s2.X.refClaim('adam', tok(), {code: c2}, NOW)).st, 'self');
  assert.strictEqual((await X.refClaim('stary', tok(), {code}, NOW)).st, 'old');
  assert.strictEqual((await X.refClaim('novy', tok({firebase: {sign_in_provider: 'password'}, email_verified: false}), {code}, NOW)).st, 'unverified');
  assert.strictEqual((await X.refClaim('novy', {firebase: {sign_in_provider: 'anonymous'}}, {code}, NOW)).st, 'anon');
  assert.strictEqual((await X.refClaim('novy', tok(), {code: 'ABC'}, NOW)).st, 'bad');
  assert.strictEqual((await X.refClaim('novy', tok(), {code: 'ZZZZZZZZ'}, NOW)).st, 'bad');
  assert.strictEqual(db.dej('referrals/novy'), undefined, 'nic se nezapsalo');
  // Zvoucí smazal účet: kód v refCodes zůstal, Auth ho nezná
  const c3 = 'ABCDEFGH', s4 = setup({users: {novy: NOW - DAY}});
  s4.db.poloz('refCodes/' + c3, {uid: 'adam', at: {ms: 1}});
  assert.strictEqual((await s4.X.refClaim('novy', tok(), {code: c3}, NOW)).st, 'bad');
});

test('claimReferral: dvakrát (i souběžně) se připíše jen jednou; neplatné via/pre → app/null', async () => {
  const {db, X} = setup({users: {adam: NOW - 90 * DAY, jana: NOW - 90 * DAY, petr: NOW - DAY}});
  const a = (await X.refMine('adam')).code, j = (await X.refMine('jana')).code;
  const rs = await Promise.all([X.refClaim('petr', tok(), {code: a, via: 'hack', pre: '<b>'}, NOW), X.refClaim('petr', tok(), {code: a}, NOW)]);
  assert.deepStrictEqual(rs.map(r => r.st).sort(), ['dup', 'ok']);
  assert.strictEqual((await X.refClaim('petr', tok(), {code: j}, NOW)).st, 'dup', 'jiný kód po připsání nejde');
  assert.strictEqual(db.dej('referrals/adam').n, 1);
  assert.strictEqual(db.dej('referrals/jana').n, undefined);
  const me = db.dej('referrals/petr');
  assert.strictEqual(me.by, 'adam');
});

test('claimReferral: limit 20 za měsíc, 21. se uloží bez odměny a bez pushe; nový měsíc znovu', async () => {
  const users = {adam: NOW - 90 * DAY};
  for (let i = 0; i < 22; i++) users['u' + i] = NOW - DAY;
  const {db, X, pushes} = setup({users, prof: {adam: TOKENS}});
  const code = (await X.refMine('adam')).code;
  for (let i = 0; i < 20; i++) assert.strictEqual((await X.refClaim('u' + i, tok(), {code}, NOW)).st, 'ok');
  const r = await X.refClaim('u20', tok(), {code}, NOW);
  assert.strictEqual(r.st, 'nolimit');
  assert.strictEqual(db.dej('referrals/adam').n, 20);
  assert.strictEqual(db.dej('referrals/u20').rewarded, false);
  assert.strictEqual(db.dej('referrals/u20').by, 'adam');
  assert.strictEqual(pushes.length, 1, 'push nejvýš 1× denně');
  // Nový měsíc (Praha): limit znovu od nuly, celkový počet pokračuje
  const r2 = await X.refClaim('u21', tok(), {code}, Date.parse('2027-01-02T12:00:00Z'));
  assert.strictEqual(r2.st, 'ok');
  const own = db.dej('referrals/adam');
  assert.strictEqual(own.n, 21); assert.strictEqual(own.nMonth, 1); assert.strictEqual(own.monthKey, '2027-01');
});

test('push zvoucímu: vypnuté Tipy a noční klid → žádný push, připsání proběhne', async () => {
  const night = Date.parse('2026-12-30T22:30:00Z');   // 23:30 v Praze
  const {X, pushes, db} = setup({users: {adam: NOW - 90 * DAY, a: NOW - DAY, b: NOW - DAY}, prof: {adam: {...TOKENS, groupNotif: {tips: false}}}});
  const code = (await X.refMine('adam')).code;
  assert.strictEqual((await X.refClaim('a', tok(), {code}, NOW)).st, 'ok');
  assert.strictEqual(pushes.length, 0, 'Tipy vypnuté');
  db.uprav('users/adam/profile/main', {groupNotif: {}});
  assert.strictEqual((await X.refClaim('b', tok(), {code}, night)).st, 'ok');
  assert.strictEqual(pushes.length, 0, 'noční klid');
  assert.strictEqual(db.dej('referrals/adam').n, 2);
});

test('smazání účtu: můj záznam a kód pryč, u pozvaných jen „by“', async () => {
  const {db, X} = setup({users: {adam: NOW - 90 * DAY, petr: NOW - DAY}});
  const code = (await X.refMine('adam')).code;
  await X.refClaim('petr', tok(), {code}, NOW);
  await X.refDeleteFor('adam');
  assert.strictEqual(db.dej('referrals/adam'), undefined);
  assert.strictEqual(db.dej('refCodes/' + code), undefined);
  const p = db.dej('referrals/petr');
  assert.strictEqual(p.by, undefined); assert.strictEqual(p.via, 'app');
});

test('push zvoucímu nejvýš 1× denně (Praha), další den znovu', async () => {
  const users = {adam: NOW - 90 * DAY, a: NOW - DAY, b: NOW - DAY, c: NOW - DAY};
  const {X, pushes, db} = setup({users, prof: {adam: TOKENS}});
  const code = (await X.refMine('adam')).code;
  await X.refClaim('a', tok(), {code}, NOW);
  await X.refClaim('b', tok(), {code}, NOW + 3600000);
  assert.strictEqual(pushes.length, 1);
  assert.strictEqual(db.dej('referrals/adam').n, 2, 'počet se přičte i bez pushe');
  await X.refClaim('c', tok(), {code}, NOW + DAY);
  assert.strictEqual(pushes.length, 2, 'další den nový push');
});

test('statistika za den: počty podle cesty a předlohy, bez předlohy u účtů', async () => {
  const users = {adam: NOW - 90 * DAY, a: NOW - DAY, b: NOW - DAY, c: NOW - DAY};
  const {X, db} = setup({users});
  const code = (await X.refMine('adam')).code;
  await X.refClaim('a', tok(), {code, via: 'ch', pre: 'alcohol'}, NOW);
  await X.refClaim('b', tok(), {code, via: 'ch', pre: 'alcohol'}, NOW);
  await X.refClaim('c', tok(), {code, via: 'grp', pre: '<x>'}, NOW);
  for (const u of ['a', 'b', 'c']) assert.ok(!('pre' in db.dej('referrals/' + u)));
  const from = Date.parse('2026-12-29T23:00:00Z');
  const s = await X.refStatsDay(from, from + DAY);
  assert.deepStrictEqual(s.refPre1d, {alcohol: 2});
  assert.strictEqual(s.refCh1d, 2); assert.strictEqual(s.refGrp1d, 1);
});
