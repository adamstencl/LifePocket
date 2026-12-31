// Cron sendScheduledNotifications (upozornění ze skupin, výzvy naživo, povzbuzení) proti Firestore emulátoru.
// Spouští se exportovaná funkce přímo (onSchedule .run) s FIRESTORE_EMULATOR_HOST; FCM se neposílá:
// firebase-admin/messaging se před načtením index.js v require.cache nahradí záznamníkem (produkční kód beze změny).
// Projekt demo-lifepocket, falešné tokeny, žádná ostrá data. Spuštění: bash test/emulator/run.sh
import {test, before, after, beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

const PROJECT = 'demo-lifepocket';
const HOST = process.env.FIRESTORE_EMULATOR_HOST;
if(!HOST) throw new Error('Chybí FIRESTORE_EMULATOR_HOST – spusť přes test/emulator/run.sh (emulators:exec)');
process.env.GCLOUD_PROJECT = PROJECT;
process.env.FIREBASE_CONFIG = JSON.stringify({projectId: PROJECT});

const FN = fileURLToPath(new URL('../../functions/index.js', import.meta.url));
const req = createRequire(FN);

// Záznamník FCM: tokeny dead-* vrací chybu „not registered“ (server je má smazat), ostatní projdou
const sent = [];
const fakeMessaging = {
  send: async msg => {
    if(String(msg.token).startsWith('dead-')) throw Object.assign(new Error('Requested entity was not found.'), {code: 'messaging/registration-token-not-registered'});
    sent.push(msg);
    return 'projects/' + PROJECT + '/messages/fake';
  }
};
const msgPath = req.resolve('firebase-admin/messaging');
const realMsg = req('firebase-admin/messaging');
req.cache[msgPath].exports = {...realMsg, getMessaging: () => fakeMessaging};

const fns = req(FN);
const {getFirestore, Timestamp} = req('firebase-admin/firestore');
const db = getFirestore();
// Konzole cronu je hlučná (jen kódy, žádná osobní data); v testu ji ztlumíme
const quiet = async fn => {
  const o = [console.log, console.warn, console.error], errs = [];
  console.log = console.warn = () => {}; console.error = (...a) => errs.push(a.join(' '));
  try { await fn(); } finally { [console.log, console.warn, console.error] = o; }
  return errs;
};
const runCron = async () => {
  await db.doc('config/cronRun').delete();                    // jinak druhý běh ve stejném 5min slotu nic nedělá
  return quiet(() => fns.sendScheduledNotifications.run({scheduleTime: new Date().toISOString()}));
};

const TZ = 'Europe/Prague';
const TODAY = new Intl.DateTimeFormat('sv-SE', {timeZone: TZ}).format(new Date());
const addDS = (ds, n) => new Date(Date.parse(ds + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const G = 'DOMA-ABC234';
const NOW = Date.now();
const ISO = new Date(NOW).toISOString();
const MEMBERS = {adam: {name: 'Adam', avatar: 'rex', joinedAt: ISO, role: 'admin'}, jana: {name: 'Jana', avatar: 'cat', joinedAt: ISO, role: 'member'},
  kuba: {name: 'Kuba', avatar: 'dog', joinedAt: ISO, role: 'member'}};

const tokenOf = msg => msg.token;
const byUser = uid => sent.filter(m => tokenOf(m).endsWith('-' + uid));
const tags = uid => byUser(uid).map(m => m.data.tag).sort();
const find = (uid, tag) => byUser(uid).find(m => m.data.tag === tag);

before(async () => {
  await fetch(`http://${HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, {method: 'DELETE'});
});
after(async () => { await db.terminate(); });

beforeEach(async () => {
  await fetch(`http://${HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, {method: 'DELETE'});
  sent.length = 0;
  const cur = NOW - 15 * 60000;                                // kurzory upozornění: 15 min zpět
  const prof = (uid, x = {}) => ({prezdivka: MEMBERS[uid].name, familyId: G, tz: TZ, lang: 'cs', gender: uid === 'jana' ? 'f' : 'm',
    fcmTokens: {dev1: {token: 'tok1-' + uid, platform: 'web', updatedAt: ISO}},
    notifSettings: {eveningDigest: false},
    groupNotif: {challenge: 'instant', react: 'instant', quiet: null},
    groupNotifSent: {[G]: {instant: cur, q15: cur, evening: cur}}, ...x});
  await db.doc(`families/${G}`).set({groupName: 'Doma', createdBy: 'adam', createdAt: ISO, code: G, members: MEMBERS,
    shareShop: true, shareCal: true, shareMeal: false, shareChecklist: true});
  await db.doc('users/adam/profile/main').set(prof('adam'));
  await db.doc('users/jana/profile/main').set(prof('jana'));
  // Kuba: druhé zařízení s mrtvým tokenem (server ho má smazat)
  await db.doc('users/kuba/profile/main').set(prof('kuba', {fcmTokens: {dev1: {token: 'tok1-kuba', platform: 'web', updatedAt: ISO},
    dev2: {token: 'dead-kuba', platform: 'android', updatedAt: ISO}}}));
  // Denní výzva: Adam a Kuba dnes splnili, Jana se právě přidala; součtová výzva ch2 (Adam ji založil)
  const endAt = Timestamp.fromMillis(Date.parse(addDS(TODAY, 7) + 'T12:00:00Z'));
  const chBase = {emoji: '💧', from: TODAY, to: addDS(TODAY, 6), by: 'adam', board: false, createdAt: Timestamp.fromMillis(NOW - 3600e3),
    endAt, expireAt: Timestamp.fromMillis(endAt.toMillis() + 30 * 864e5)};
  await db.doc(`families/${G}/challenges/ch1`).set({...chBase, title: 'Pitný režim', kind: 'daily', target: 7,
    p: {adam: {n: 1, d: [TODAY], j: TODAY}, jana: {n: 0, d: [], j: TODAY}, kuba: {n: 1, d: [TODAY], j: TODAY}}});
  await db.doc(`families/${G}/challenges/ch2`).set({...chBase, title: 'Kliky', emoji: '💪', kind: 'sum', target: 100, unit: 'x',
    p: {adam: {n: 10}, jana: {n: 20}}});
  // Aktivita přesně ve tvaru flushGroupActivity (ts 5 min zpět = „Hned“ po 2 min klidu)
  const act = (uid, module, action, x) => db.collection(`families/${G}/activity`).add({ts: Timestamp.fromMillis(NOW - 5 * 60000), uid,
    name: MEMBERS[uid].name, module, action, title: x.title || 'Pitný režim', n: 1, count: 1,
    expireAt: Timestamp.fromMillis(NOW + 7 * 864e5), ...(uid === 'jana' ? {g: 'f'} : {}), ...x});
  await act('jana', 'challenge', 'add', {ref: `ch1:${TODAY}:j`});                         // chJoin
  await act('kuba', 'challenge', 'done', {ref: `ch1:${TODAY}:d`});                        // chDayLog
  await act('adam', 'react', 'add', {ref: `s_chn_ch1_${TODAY}_jana`, to: 'jana', em: 'clap'}); // chCheer
  await act('adam', 'challenge', 'add', {ref: 'ch2', title: 'Kliky'});                    // chCreate
  await act('jana', 'challenge', 'done', {ref: `ch2:${TODAY}:s`, val: 20, title: 'Kliky'}); // chSumLog
});

test('výzvy naživo: přidání, splnění dne, povzbuzení, nová výzva a příspěvek → správné pushe správným lidem', async () => {
  const errs = await runCron();
  assert.deepEqual(errs, [], 'cron hlásil chyby: ' + errs.join(' | '));
  // Adam: Jana se přidala + Kuba splnil (jeden push na výzvu), Jana přispěla do ch2
  assert.deepEqual(tags('adam'), ['chal-ch1', 'chal-ch2']);
  assert.match(find('adam', 'chal-ch1').data.body, /Jana se přidala k výzvě/);
  assert.match(find('adam', 'chal-ch1').data.body, /Kuba dnes splnil · dnes už 2\/3/);
  assert.match(find('adam', 'chal-ch2').data.body, /Jana přispěla · spolu 30 \/ 100 x/);
  // Jana: Kuba splnil, povzbuzení od Adama; pozvánku do ch2 ne, už v ní je (5.28.2; vlastní příspěvek ani přidání ne)
  assert.deepEqual(tags('jana'), ['chal-ch1', 'chal-ch1-cheer']);
  assert.match(find('jana', 'chal-ch1').data.body, /Kuba dnes splnil/);
  assert.doesNotMatch(find('jana', 'chal-ch1').data.body, /Jana/);
  assert.match(find('jana', 'chal-ch1-cheer').data.body, /Adam tě povzbuzuje/);
  // Kuba: Jana se přidala (vlastní splnění ne), ch2: pozvánka i příspěvek
  assert.ok(tags('kuba').includes('chal-ch1'));
  assert.match(find('kuba', 'chal-ch1').data.body, /Jana se přidala k výzvě/);
  assert.doesNotMatch(find('kuba', 'chal-ch1').data.body, /Kuba/);
  assert.ok(tags('kuba').filter(t => t === 'chal-ch2').length >= 1);
  // Kuba ve ch2 není: dostane jen pozvánku (živé zprávy výzvy jdou jen účastníkům)
  assert.match(find('kuba', 'chal-ch2').data.body, /Adam založil výzvu Kliky/);
  // data.tag shodný s webpush.notification.tag (jinak dvě notifikace), klepnutí otevře výzvu
  for(const m of sent) {
    assert.equal(m.data.tag, m.webpush.notification.tag);
    assert.equal(m.data.open, 'grpfeed');
    assert.equal(m.data.gid, G);
  }
  assert.equal(find('adam', 'chal-ch1').data.cid, 'ch1');
});

test('druhý běh nic neopakuje (kurzory, chalSent); mrtvý token smazán, živý zůstal', async () => {
  await runCron();
  const first = sent.length;
  assert.ok(first > 0);
  const kuba = (await db.doc('users/kuba/profile/main').get()).data();
  assert.deepEqual(Object.keys(kuba.fcmTokens), ['dev1']);
  const adam = (await db.doc('users/adam/profile/main').get()).data();
  assert.ok(adam.groupNotifSent[G].instant > NOW - 15 * 60000, 'kurzor se posunul');
  assert.equal(adam.chalSent?.d, TODAY);
  sent.length = 0;
  const errs = await runCron();
  assert.deepEqual(errs, []);
  assert.deepEqual(sent.map(m => m.data.tag), []);
});

test('vypnuté upozornění výzev a ne-člen nedostanou nic', async () => {
  await db.doc('users/adam/profile/main').update({'groupNotif.challenge': 'off', 'groupNotif.react': 'off'});
  await db.doc('users/eva/profile/main').set({prezdivka: 'Eva', familyId: G, tz: TZ, lang: 'cs',
    fcmTokens: {dev1: {token: 'tok1-eva', platform: 'web', updatedAt: ISO}}, groupNotif: {challenge: 'instant', quiet: null},
    groupNotifSent: {[G]: {instant: NOW - 15 * 60000}}});
  await runCron();
  assert.deepEqual(tags('adam'), []);
  assert.deepEqual(tags('eva'), []);
  assert.ok(tags('jana').length > 0);
});

// ── Pozvánky (5.29.1): myReferral + claimReferral proti Auth a Firestore emulátoru ──
const {getAuth} = req('firebase-admin/auth');
const callAs = (fn, uid, data, tok = {}) => quiet(async () => { callAs.r = await fns[fn].run({data, auth: {uid, token: {firebase: {sign_in_provider: 'google.com'}, email_verified: true, ...tok}}, rawRequest: {headers: {}}}); }).then(() => callAs.r);
const callErr = (fn, uid, data, tok) => callAs(fn, uid, data, tok).then(() => null, e => e.code);
const mkUser = async (uid, ageDays = 0) => {
  await getAuth().deleteUser(uid).catch(() => {});
  if(!ageDays) return getAuth().createUser({uid, email: uid + '@example.test'});
  const r = await getAuth().importUsers([{uid, email: uid + '@example.test', metadata: {creationTime: new Date(NOW - ageDays * 864e5).toUTCString(), lastSignInTime: new Date(NOW).toUTCString()}}]);
  assert.equal(r.failureCount, 0, 'importUsers');
};
test('claimReferral: nový účet připíše zvoucímu, druhý pokus ne; starý účet, sám sebe, neověřený e-mail odmítne', async () => {
  await mkUser('adam', 60); await mkUser('petr'); await mkUser('stary', 30); await mkUser('eva');
  const a = await callAs('myReferral', 'adam', {});
  assert.match(a.code, /^[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{8}$/);
  assert.equal((await callAs('myReferral', 'adam', {})).code, a.code, 'kód se drží');
  const r = await callAs('claimReferral', 'petr', {code: a.code, via: 'ch', pre: 'sweets'});
  assert.deepEqual(r, {ok: true, st: 'ok'});
  assert.equal((await callAs('claimReferral', 'petr', {code: a.code})).st, 'dup');
  assert.equal((await callAs('claimReferral', 'stary', {code: a.code})).st, 'old');
  assert.equal((await callAs('claimReferral', 'adam', {code: a.code})).st, 'old', 'zvoucí (starý účet) sám sebe');
  assert.equal(await callErr('claimReferral', 'eva', {code: a.code}, {firebase: {sign_in_provider: 'password'}, email_verified: false}), 'failed-precondition');
  const ref = (await db.doc('referrals/adam').get()).data();
  assert.equal(ref.n, 1); assert.equal(ref.nMonth, 1);
  const p = (await db.doc('referrals/petr').get()).data();
  assert.equal(p.by, 'adam'); assert.equal(p.via, 'ch'); assert.equal(p.rewarded, true);
  assert.ok(!('pre' in p) && !('pre' in ref), 'předloha se k účtům neukládá');
  const sr = (await db.collection('config/stats_ref/days').get()).docs.map(d => d.data());
  assert.ok(sr.some(x => x.pre?.sweets >= 1), 'jen anonymní počet za den');
  assert.equal((await db.doc('users/adam/profile/main').get()).data().amb.n, 1);
  // Push zvoucímu: jeden, bez jména pozvaného, tag = data.tag; Jana (nikoho nepozvala) nic
  const pushes = sent.filter(m => m.data.tag === 'ref-adam');
  assert.equal(pushes.length, 1);
  assert.equal(pushes[0].webpush.notification.tag, 'ref-adam');
  assert.doesNotMatch(JSON.stringify(pushes[0].data), /Petr|petr/);
  assert.equal(byUser('jana').length, 0);
});

test('upozornění pro správce: dotaz hned + denní souhrn jen adminovi, bez textu zprávy; druhý běh nic', async () => {
  // Účet s heslem (provider password); bez poskytovatele by šlo o anonymní účet, ten se nepočítá
  await getAuth().deleteUser('novy').catch(() => {});
  await getAuth().createUser({uid: 'novy', email: 'novy@example.test', password: 'heslo-jen-emulator'});
  await db.doc('config/admins').set({uids: ['adam']});
  // hour 0 = souhrn hned v tomto běhu; kurzor dotazů 1 h zpět
  await db.doc('config/adminDigest').set({hour: 0, fbAt: NOW - 3600e3, lastAt: NOW - 864e5});
  await db.doc('users/jana/feedback/m1').set({createdAt: Timestamp.fromMillis(NOW - 5 * 60000), v: '5.29.5', msg: 'Ahoj od Jany'});
  await runCron();
  const fb = find('adam', 'adm-fb'), dg = find('adam', 'adm-digest');
  assert.ok(fb, 'okamžitý push');
  assert.equal(fb.webpush.notification.tag, 'adm-fb');
  assert.equal(fb.data.open, 'adm'); assert.equal(fb.data.id, 'fb');
  assert.equal(fb.data.body, '1 nový dotaz');
  assert.ok(dg, 'denní souhrn');
  assert.equal(dg.webpush.notification.tag, 'adm-digest');
  assert.match(dg.data.body, /nov\S* uživatel/);
  assert.match(dg.data.body, /1 nový dotaz/);
  for(const m of [fb, dg]) assert.doesNotMatch(JSON.stringify(m.data) + JSON.stringify(m.webpush.notification), /Ahoj|Jan|novy@|example/);
  assert.ok(!tags('jana').some(t => t.startsWith('adm-')) && !tags('kuba').some(t => t.startsWith('adm-')), 'ne-admini nic');
  const n = sent.length;
  await runCron();
  assert.ok(!sent.slice(n).some(m => m.data.tag.startsWith('adm-')), 'druhý běh nic');
});
