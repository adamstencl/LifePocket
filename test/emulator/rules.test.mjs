// Testy skutečných firestore.rules ve Firestore emulátoru (projekt demo-lifepocket, bez ostrých dat).
// Zápisy mají stejný tvar jako app.js (bdSave, chrSave, chrDoneTap, chCreate, chJoin, chDay, chAdd, chCheer, flushGroupActivity …).
// Spuštění: bash test/emulator/run.sh
import {test, before, after, beforeEach, describe} from 'node:test';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {initializeTestEnvironment, assertSucceeds, assertFails} from '@firebase/rules-unit-testing';
import {doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, deleteField, serverTimestamp,
  Timestamp, FieldPath, increment, runTransaction, setLogLevel} from 'firebase/firestore';

setLogLevel('silent'); // zamítnuté zápisy jsou v testech očekávané

const RULES = readFileSync(fileURLToPath(new URL('../../firestore.rules', import.meta.url)), 'utf8');
const DAY = 864e5;
// Lokální datum jako toDS() v app.js
const toDS = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (ds, n) => { const d = new Date(ds + 'T12:00:00'); d.setDate(d.getDate() + n); return toDS(d); };
const chEndMs = to => { const d = new Date(to + 'T12:00:00'); d.setDate(d.getDate() + 1); return d.getTime(); };
const TODAY = toDS();

const G = 'DOMA-ABC234';      // nový formát kódu
const OLD = 'JANA-1234';      // starý formát (jen členové)
const ISO = new Date().toISOString();
const mem = (name, role = 'member') => ({name, avatar: 'rex', joinedAt: ISO, role});
const FAM = {groupName: 'Doma', createdBy: 'adam', createdAt: ISO, code: G, shareShop: true, shareCal: true, shareMeal: true, shareChecklist: true,
  members: {adam: mem('Adam', 'admin'), jana: mem('Jana'), kuba: mem('Kuba')}};

let env;
const as = uid => env.authenticatedContext(uid).firestore();
const anon = () => env.unauthenticatedContext().firestore();
const seed = fn => env.withSecurityRulesDisabled(ctx => fn(ctx.firestore()));

before(async () => {
  env = await initializeTestEnvironment({projectId: 'demo-lifepocket', firestore: {rules: RULES}});
});
after(async () => { await env?.cleanup(); });
beforeEach(async () => {
  await env.clearFirestore();
  await seed(async db => {
    await setDoc(doc(db, 'families', G), FAM);
    await setDoc(doc(db, 'families', OLD), {groupName: 'Stará', createdBy: 'adam', code: OLD, members: {adam: mem('Adam', 'admin')}});
    await setDoc(doc(db, 'users/adam/profile/main'), {prezdivka: 'Adam', familyId: G});
    await setDoc(doc(db, 'users/adam/habits/h1'), {name: 'Voda'});
    await setDoc(doc(db, 'config/ai'), {model: 'x'});
    await setDoc(doc(db, 'config/admins'), {uids: ['adam']});
    await setDoc(doc(db, 'rateLimits/adam'), {n: 3});
  });
});

describe('users, config, rateLimits', () => {
  test('users/{uid}/** jen vlastník', async () => {
    await assertSucceeds(getDoc(doc(as('adam'), 'users/adam/profile/main')));
    await assertSucceeds(setDoc(doc(as('adam'), 'users/adam/habits/h2'), {name: 'Běh'}));
    await assertFails(getDoc(doc(as('jana'), 'users/adam/profile/main')));
    await assertFails(getDoc(doc(as('jana'), 'users/adam/habits/h1')));
    await assertFails(setDoc(doc(as('jana'), 'users/adam/habits/h3'), {name: 'x'}));
    await assertFails(getDoc(doc(anon(), 'users/adam/profile/main')));
  });
  test('pozvánky (5.29.1): referrals a refCodes klient nečte ani nepíše (jen Admin SDK)', async () => {
    for(const u of ['adam', 'jana']) {
      await assertFails(getDoc(doc(as(u), 'referrals/adam')));
      await assertFails(setDoc(doc(as(u), 'referrals/' + u), {by: 'jana'}));
      await assertFails(getDoc(doc(as(u), 'refCodes/ABCDEFGH')));
      await assertFails(setDoc(doc(as(u), 'refCodes/ABCDEFGH'), {uid: u}));
    }
    await assertFails(getDocs(collection(as('adam'), 'referrals')));
    await assertFails(getDocs(collection(as('adam'), 'refCodes')));
  });
  test('config zavřeno, config/admins jen get pro admina', async () => {
    await assertFails(getDoc(doc(as('adam'), 'config/ai')));
    await assertFails(setDoc(doc(as('adam'), 'config/ai'), {model: 'y'}));
    await assertSucceeds(getDoc(doc(as('adam'), 'config/admins')));
    await assertFails(getDoc(doc(as('jana'), 'config/admins')));
    await assertFails(setDoc(doc(as('adam'), 'config/admins'), {uids: ['adam', 'jana']}));
    await assertFails(getDocs(collection(as('adam'), 'config')));
  });
  test('rateLimits jen čtení vlastního', async () => {
    await assertSucceeds(getDoc(doc(as('adam'), 'rateLimits/adam')));
    await assertFails(getDoc(doc(as('jana'), 'rateLimits/adam')));
    await assertFails(setDoc(doc(as('adam'), 'rateLimits/adam'), {n: 0}));
  });
});

describe('families', () => {
  test('get: nový kód kdokoli přihlášený, starý jen člen, neexistující ano, list nikdo', async () => {
    await assertSucceeds(getDoc(doc(as('eva'), 'families', G)));
    await assertFails(getDoc(doc(anon(), 'families', G)));
    await assertFails(getDoc(doc(as('eva'), 'families', OLD)));
    await assertSucceeds(getDoc(doc(as('adam'), 'families', OLD)));
    await assertSucceeds(getDoc(doc(as('eva'), 'families', 'NORA-1111')));
    await assertFails(getDocs(collection(as('adam'), 'families')));
  });
  test('create jen WORD-XXXXXX, zakladatel jediný člen a správce', async () => {
    const mk = (code, x = {}) => ({groupName: 'Moje', createdBy: 'eva', createdAt: ISO, code,
      members: {eva: mem('Eva', 'admin')}, shareShop: true, shareCal: false, shareMeal: false, shareChecklist: true, ...x});
    await assertSucceeds(setDoc(doc(as('eva'), 'families', 'NORA-XYZ789'), mk('NORA-XYZ789')));
    await assertFails(setDoc(doc(as('eva'), 'families', 'NORA-1234'), mk('NORA-1234')));          // starý formát
    await assertFails(setDoc(doc(as('eva'), 'families', 'NORA-ABCDE1'), mk('NORA-ABCDE1')));      // 1 není v abecedě
    await assertFails(setDoc(doc(as('eva'), 'families', 'NORA-ABCDEO'), mk('NORA-ABCDEO')));      // O není v abecedě
    await assertFails(setDoc(doc(as('eva'), 'families', 'ZZZZ-ABCDEF'), mk('ZZZZ-ABCDEF')));      // slovo mimo FAMILY_WORDS
    await assertFails(setDoc(doc(as('eva'), 'families', 'SARA-ABCDEF'), mk('HANA-ABCDEF')));      // code != ID
    await assertFails(setDoc(doc(as('eva'), 'families', 'SARA-ABCDEG'), mk('SARA-ABCDEG', {members: {eva: mem('Eva', 'member')}})));
    await assertFails(setDoc(doc(as('eva'), 'families', 'SARA-ABCDEH'), mk('SARA-ABCDEH', {members: {eva: mem('Eva', 'admin'), jana: mem('Jana')}})));
    await assertFails(setDoc(doc(as('eva'), 'families', 'SARA-ABCDEJ'), mk('SARA-ABCDEJ', {createdBy: 'jana'})));
  });
  test('join: ne-člen přidá jen sebe jako member (joinFamily)', async () => {
    const join = (uid, x = {}) => updateDoc(doc(as(uid), 'families', G), {['members.' + uid]: {name: 'Eva', avatar: 'rex', joinedAt: ISO, role: 'member', ...x}});
    await assertFails(join('eva', {role: 'admin'}));
    await assertFails(join('eva', {extra: 1}));
    await assertFails(join('eva', {name: 'x'.repeat(41)}));
    await assertFails(updateDoc(doc(as('eva'), 'families', G), {['members.eva']: mem('Eva'), groupName: 'Hack'}));
    await assertFails(updateDoc(doc(as('eva'), 'families', G), {['members.eva']: mem('Eva'), ['members.cizi']: mem('Cizí')}));
    await assertSucceeds(join('eva'));
    await assertFails(updateDoc(doc(as('eva'), 'families', OLD), {['members.eva']: mem('Eva')}));    // ke staré skupině ne
  });
  test('max 8 členů: 8. projde, 9. ne; zmenšení vždy', async () => {
    const many = {...FAM.members};
    for(let i = 4; i <= 7; i++) many['u' + i] = mem('U' + i);             // 7 členů
    await seed(db => setDoc(doc(db, 'families', G), {...FAM, members: many}));
    await assertSucceeds(updateDoc(doc(as('eva'), 'families', G), {['members.eva']: mem('Eva')}));   // 8.
    await assertFails(updateDoc(doc(as('petr'), 'families', G), {['members.petr']: mem('Petr')}));   // 9.
    await assertSucceeds(updateDoc(doc(as('kuba'), 'families', G), {['members.kuba']: deleteField()})); // odchod
  });
  test('člen: název a vlastní záznam ano, role/cizí ne; správce cokoli; delete nikdo', async () => {
    await assertSucceeds(updateDoc(doc(as('jana'), 'families', G), {groupName: 'Naše'}));
    await assertSucceeds(updateDoc(doc(as('jana'), 'families', G), {'members.jana.name': 'Janička'}));
    await assertFails(updateDoc(doc(as('jana'), 'families', G), {'members.jana.role': 'admin'}));
    await assertFails(updateDoc(doc(as('jana'), 'families', G), {'members.jana.joinedAt': '2000-01-01'}));
    await assertFails(updateDoc(doc(as('jana'), 'families', G), {'members.kuba': deleteField()}));
    await assertFails(updateDoc(doc(as('jana'), 'families', G), {createdBy: 'jana'}));
    await assertFails(updateDoc(doc(as('eva'), 'families', G), {groupName: 'Hack'}));
    await assertSucceeds(updateDoc(doc(as('adam'), 'families', G), {'members.kuba': deleteField()}));
    await assertSucceeds(updateDoc(doc(as('jana'), 'families', G), {'members.jana': deleteField()}));
    await assertFails(deleteDoc(doc(as('adam'), 'families', G)));
  });
  test('obecné podkolekce (shopItems): jen členové', async () => {
    await assertSucceeds(setDoc(doc(as('jana'), 'families', G, 'shopItems', 'i1'), {text: 'Mléko'}));
    await assertFails(getDoc(doc(as('eva'), 'families', G, 'shopItems', 'i1')));
    await assertFails(setDoc(doc(as('eva'), 'families', G, 'shopItems', 'i2'), {text: 'x'}));
  });
});

describe('checklists (sdílené seznamy)', () => {
  // Tvar jako shareChecklistTo / petTrip: {name, items, updatedAt, owner, createdBy}
  const cl = (uid, x = {}) => ({name: 'Na chatu', items: [{id: 'i1', text: 'Spacáky', done: false}], updatedAt: Date.now(), owner: uid, createdBy: uid, ...x});
  const ref = (uid, id = 'l1') => doc(as(uid), 'families', G, 'checklists', id);
  const seedCl = (data, id = 'l1') => seed(db => setDoc(doc(db, 'families', G, 'checklists', id), data));

  test('create: vlastní autor člen; cizí autor jen správce (Zpět); bez autora ano (starší klient); ne-člen nic', async () => {
    await assertSucceeds(setDoc(ref('jana', 'a'), cl('jana')));
    await assertFails(setDoc(ref('jana', 'b'), cl('kuba')));
    await assertFails(setDoc(ref('jana', 'c'), cl('jana', {createdBy: 'kuba'})));
    await assertFails(setDoc(ref('jana', 'd'), cl('jana', {owner: 'kuba'})));
    await assertSucceeds(setDoc(ref('adam', 'e'), cl('jana')));
    const {owner, createdBy, ...noBy} = cl('jana');
    await assertSucceeds(setDoc(ref('jana', 'f'), noBy));
    await assertFails(setDoc(ref('eva', 'h'), cl('eva')));
    await assertFails(getDoc(ref('eva', 'a')));
    await assertSucceeds(getDocs(collection(as('kuba'), 'families', G, 'checklists')));
  });
  test('update: člen položky a název ano (transakce clSave), autor neměnný', async () => {
    await seedCl(cl('jana'));
    await assertSucceeds(updateDoc(ref('kuba'), {items: [{id: 'i1', text: 'Spacáky', done: true}], updatedAt: Date.now()}));
    const kdb = as('kuba');
    await assertSucceeds(runTransaction(kdb, async tx => {
      const r = doc(kdb, 'families', G, 'checklists', 'l1'), s = await tx.get(r);
      tx.update(r, {items: [...s.data().items, {id: 'i2', text: 'Repelent', done: false}], updatedAt: Date.now()});
    }));
    await assertSucceeds(updateDoc(ref('kuba'), {name: 'Chata'}));
    await assertSucceeds(setDoc(ref('kuba'), cl('jana', {name: 'Celý dokument'})));   // setDoc se stejným autorem
    await assertFails(updateDoc(ref('kuba'), {createdBy: 'kuba'}));
    await assertFails(updateDoc(ref('kuba'), {owner: 'kuba'}));
    await assertFails(updateDoc(ref('jana'), {createdBy: deleteField()}));
    await assertFails(updateDoc(ref('adam'), {owner: 'adam'}));
    await assertFails(updateDoc(ref('eva'), {name: 'Hack'}));
    // starý bez autora: autor se nedá doplnit
    const {owner, createdBy, ...noBy} = cl('jana');
    await seedCl(noBy, 'old');
    await assertSucceeds(updateDoc(ref('kuba', 'old'), {items: [], updatedAt: Date.now()}));
    await assertFails(updateDoc(ref('kuba', 'old'), {createdBy: 'kuba'}));
  });
  test('delete: autor a správce, ostatní ne; jen owner = autor; bez autora jen správce; neexistující projde', async () => {
    await seedCl(cl('jana'));
    await assertFails(deleteDoc(ref('kuba')));
    await assertFails(deleteDoc(ref('eva')));
    await assertSucceeds(deleteDoc(ref('jana')));
    await seedCl(cl('jana'));
    await assertSucceeds(deleteDoc(ref('adam')));
    const {createdBy, ...ownerOnly} = cl('jana');                 // starší kopie jen s owner
    await seedCl(ownerOnly, 'o');
    await assertFails(deleteDoc(ref('kuba', 'o')));
    await assertSucceeds(deleteDoc(ref('jana', 'o')));
    const {owner, ...noBy} = ownerOnly;
    await seedCl(noBy, 'old');
    await assertFails(deleteDoc(ref('jana', 'old')));
    await assertFails(deleteDoc(ref('kuba', 'old')));
    await assertSucceeds(deleteDoc(ref('adam', 'old')));
    await assertSucceeds(deleteDoc(ref('kuba', 'neni')));          // resource == null
  });
  test('Zpět po smazání: autor obnoví svůj, správce cizí i bez autora', async () => {
    await seedCl(cl('jana'));
    await assertSucceeds(deleteDoc(ref('jana')));
    await assertSucceeds(setDoc(ref('jana'), cl('jana')));
    await assertSucceeds(deleteDoc(ref('adam')));
    await assertSucceeds(setDoc(ref('adam'), cl('jana')));
    await assertFails(setDoc(ref('kuba', 'x'), cl('jana')));
    const {owner, createdBy, ...noBy} = cl('jana');
    await assertSucceeds(setDoc(ref('adam', 'old'), noBy));
  });
  test('ostatní podkolekce dál jen pro členy (obecné pravidlo)', async () => {
    await assertSucceeds(setDoc(doc(as('kuba'), 'families', G, 'pantry', 'p1'), {name: 'Rýže'}));
    await assertSucceeds(deleteDoc(doc(as('jana'), 'families', G, 'pantry', 'p1')));
  });
});

describe('board (nástěnka)', () => {
  const bd = (uid, x = {}) => {
    const exp = addDays(TODAY, 3);
    return {text: 'Ahoj všichni', uid, name: 'Jana', at: Date.now(), ts: serverTimestamp(), pin: false, exp,
      expireAt: Timestamp.fromMillis(new Date(exp + 'T23:59:59').getTime() + 7 * DAY), likes: {}, ...x};
  };
  const ref = (uid, id = 'b1') => doc(as(uid), 'families', G, 'board', id);
  const seedBd = (x = {}) => seed(db => setDoc(doc(db, 'families', G, 'board', 'b1'), {...bd('jana'), ts: Timestamp.now(), ...x}));

  test('create: vlastní uid člen; cizí uid jen správce (Zpět); ne-člen nic', async () => {
    await assertSucceeds(setDoc(ref('jana', 'n1'), bd('jana')));
    await assertSucceeds(setDoc(ref('jana', 'n2'), bd('jana', {exp: null, expireAt: null, pin: true})));
    await assertFails(setDoc(ref('jana', 'n3'), bd('kuba')));
    await assertSucceeds(setDoc(ref('adam', 'n4'), bd('kuba')));
    await assertFails(setDoc(ref('eva', 'n5'), bd('eva')));
    await assertFails(getDoc(ref('eva', 'n1')));
    await assertSucceeds(getDoc(ref('kuba', 'n1')));
  });
  test('create: text 1–280, povinné klíče, expireAt ≤ 31 dní, ts = server', async () => {
    await assertSucceeds(setDoc(ref('jana', 'n1'), bd('jana', {text: 'x'.repeat(280)})));
    await assertFails(setDoc(ref('jana', 'n2'), bd('jana', {text: 'x'.repeat(281)})));
    await assertFails(setDoc(ref('jana', 'n3'), bd('jana', {text: ''})));
    const {likes, ...noLikes} = bd('jana');
    await assertFails(setDoc(ref('jana', 'n4'), noLikes));
    await assertFails(setDoc(ref('jana', 'n5'), bd('jana', {extra: 1})));
    await assertFails(setDoc(ref('jana', 'n6'), bd('jana', {expireAt: Timestamp.fromMillis(Date.now() + 32 * DAY)})));
    await assertFails(setDoc(ref('jana', 'n7'), bd('jana', {ts: Timestamp.fromMillis(Date.now() - 60000)})));
    await assertFails(setDoc(ref('jana', 'n8'), bd('jana', {at: Date.now() + 2 * DAY})));
  });
  test('update: autor text/pin, správce jen pin, ostatní jen vlastní like', async () => {
    await seedBd();
    await assertSucceeds(updateDoc(ref('jana'), {text: 'Opraveno'}));
    await assertSucceeds(updateDoc(ref('jana'), {pin: true}));
    await assertFails(updateDoc(ref('jana'), {name: 'Jiná'}));
    await assertFails(updateDoc(ref('jana'), {text: 'x'.repeat(281)}));
    await assertFails(updateDoc(ref('kuba'), {text: 'Cizí'}));
    await assertFails(updateDoc(ref('kuba'), {pin: false}));
    await assertSucceeds(updateDoc(ref('adam'), {pin: false}));
    await assertFails(updateDoc(ref('adam'), {text: 'Správce'}));
    // bdLike
    await assertSucceeds(updateDoc(ref('kuba'), {'likes.kuba': true}));
    await assertFails(updateDoc(ref('kuba'), {'likes.adam': true}));
    await assertFails(updateDoc(ref('kuba'), {'likes.kuba': false}));
    await assertSucceeds(updateDoc(ref('kuba'), {'likes.kuba': deleteField()}));
    await assertFails(updateDoc(ref('eva'), {'likes.eva': true}));
  });
  test('delete: autor a správce, ostatní ne; neexistující projde; Zpět obnoví', async () => {
    await seedBd();
    await assertFails(deleteDoc(ref('kuba')));
    await assertSucceeds(deleteDoc(ref('jana')));
    await assertSucceeds(deleteDoc(ref('kuba', 'neni')));              // resource == null (souběžný úklid)
    // bdDel → Zpět: stejné ID, původní at a uid
    await assertSucceeds(setDoc(ref('jana'), bd('jana', {likes: {kuba: true}})));
    await assertSucceeds(deleteDoc(ref('adam')));
    await assertSucceeds(setDoc(ref('adam'), bd('jana')));               // Zpět správcem (cizí uid)
  });
});

describe('chores (služby)', () => {
  const chr = (x = {}) => ({name: 'Koš', em: '🗑️', ppl: [{u: 'jana'}, {u: 'kuba'}, {n: 'Babi'}], rot: 'done', rep: {t: 'daily'},
    turn: 0, base: 0, anchor: TODAY, last: null, by: 'jana', at: Date.now(), order: 0, ...x});
  const ref = (uid, id = 'c1') => doc(as(uid), 'families', G, 'chores', id);
  const seedChr = (x = {}) => seed(db => setDoc(doc(db, 'families', G, 'chores', 'c1'), chr(x)));

  test('create (chrSave): klíče, ppl ≤ 12, typy', async () => {
    await assertSucceeds(setDoc(ref('jana', 'a'), chr()));
    await assertSucceeds(setDoc(ref('jana', 'b'), chr({by: 'kuba'})));                       // Zpět vrací původního autora
    await assertSucceeds(setDoc(ref('jana', 'c'), chr({rot: 'week', rep: {t: 'week', d: 1}})));
    await assertSucceeds(setDoc(ref('jana', 'd'), chr({rot: 'day', rep: {t: 'days', d: [1, 3, 5]}})));
    await assertSucceeds(setDoc(ref('jana', 'e'), chr({ppl: Array.from({length: 12}, (_, i) => ({n: 'P' + i}))})));
    await assertFails(setDoc(ref('jana', 'f'), chr({ppl: Array.from({length: 13}, (_, i) => ({n: 'P' + i}))})));
    await assertFails(setDoc(ref('jana', 'g'), chr({rep: {t: 'monthly'}})));
    await assertFails(setDoc(ref('jana', 'h'), chr({rot: 'year'})));
    await assertFails(setDoc(ref('jana', 'i'), chr({name: ''})));
    await assertFails(setDoc(ref('jana', 'j'), chr({extra: true})));
    const {order, ...noOrder} = chr();
    await assertFails(setDoc(ref('jana', 'k'), noOrder));
    await assertFails(setDoc(ref('eva', 'l'), chr()));
  });
  test('splnění (chrDoneTap): transakce turn+last, časové jen last; Zpět', async () => {
    await seedChr();
    const last = {d: TODAY, u: 'jana', n: 'Jana', i: 0, by: 'kuba'};       // Kuba splnil za Janu
    const kuba = as('kuba');
    await assertSucceeds(runTransaction(kuba, async tx => {
      const sn = await tx.get(doc(kuba, 'families', G, 'chores', 'c1'));
      tx.update(sn.ref, {turn: 1, last});
    }));
    await assertSucceeds(updateDoc(ref('jana'), {turn: 0, last: null}));   // chrUndo
    await assertSucceeds(updateDoc(ref('jana'), {last}));
    await assertFails(updateDoc(ref('jana'), {last: {...last, x: 1}}));
    await assertFails(updateDoc(ref('jana'), {last: {...last, d: 'dnes'}}));
    await assertFails(updateDoc(ref('eva'), {last}));
  });
  test('úprava: by/at/order neměnné, ppl ≤ 12; delete člen', async () => {
    await seedChr();
    await assertSucceeds(updateDoc(ref('kuba'), {name: 'Odpadky', em: '♻️'}));
    await assertSucceeds(updateDoc(ref('kuba'), {ppl: [{u: 'kuba'}], rot: 'week', rep: {t: 'week', d: 7}, turn: 0, base: 0, anchor: addDays(TODAY, -1)}));
    await assertFails(updateDoc(ref('kuba'), {by: 'kuba'}));
    await assertFails(updateDoc(ref('kuba'), {at: 1}));
    await assertFails(updateDoc(ref('kuba'), {order: 5}));
    await assertFails(updateDoc(ref('kuba'), {ppl: Array.from({length: 13}, (_, i) => ({n: 'P' + i}))}));
    await assertFails(updateDoc(ref('kuba'), {turn: -1}));
    await assertFails(deleteDoc(ref('eva')));
    await assertSucceeds(deleteDoc(ref('kuba')));
  });
});

describe('challenges (společné výzvy)', () => {
  const ch = (uid, kind = 'daily', x = {}) => {
    const days = 7, from = TODAY, to = addDays(from, days - 1), end = chEndMs(to);
    return {title: 'Pitný režim', emoji: '💧', kind, target: kind === 'daily' ? days : 100, from, to, by: uid, board: false,
      createdAt: serverTimestamp(), endAt: Timestamp.fromMillis(end), expireAt: Timestamp.fromMillis(end + 30 * DAY), ...x};
  };
  const ref = (uid, id = 'ch1') => doc(as(uid), 'families', G, 'challenges', id);
  const seedCh = (kind = 'daily', x = {}) => seed(db => setDoc(doc(db, 'families', G, 'challenges', 'ch1'), {...ch('adam', kind), createdAt: Timestamp.now(), ...x}));

  test('create (chCreate) + zakladatel se přidá', async () => {
    await assertSucceeds(setDoc(ref('jana', 'a'), ch('jana')));
    await assertSucceeds(updateDoc(ref('jana', 'a'), new FieldPath('p', 'jana'), {n: 0, d: [], j: TODAY}));
    await assertSucceeds(setDoc(ref('jana', 'b'), {...ch('jana', 'sum'), unit: 'x'}));
    await assertFails(setDoc(ref('jana', 'c'), ch('kuba')));                                    // by = cizí
    await assertFails(setDoc(ref('jana', 'd'), ch('jana', 'daily', {target: 29})));
    await assertFails(setDoc(ref('jana', 'e'), ch('jana', 'sum', {target: 100001})));
    const end = Date.now() + 31 * DAY;
    await assertFails(setDoc(ref('jana', 'f'), ch('jana', 'daily', {endAt: Timestamp.fromMillis(end), expireAt: Timestamp.fromMillis(end + 30 * DAY)})));
    await assertFails(setDoc(ref('jana', 'g'), ch('jana', 'daily', {p: {}})));
    await assertFails(setDoc(ref('eva', 'h'), ch('eva')));
  });
  test('denní: join p.<uid>, den, cizí p ne, j neměnné, n = počet dní', async () => {
    await seedCh();
    const p = uid => new FieldPath('p', uid);
    await assertSucceeds(updateDoc(ref('jana'), p('jana'), {n: 0, d: [], j: TODAY}));          // chJoin
    await assertSucceeds(updateDoc(ref('kuba'), p('kuba'), {n: 0, d: [], j: TODAY}));
    await assertSucceeds(updateDoc(ref('jana'), p('jana'), {n: 1, d: [TODAY], j: TODAY}));     // chDay
    await assertFails(updateDoc(ref('jana'), p('kuba'), {n: 1, d: [TODAY], j: TODAY}));        // cizí příspěvek
    await assertFails(updateDoc(ref('jana'), p('jana'), {n: 2, d: [TODAY], j: TODAY}));        // n ≠ počet
    await assertFails(updateDoc(ref('jana'), p('jana'), {n: 2, d: [TODAY, TODAY], j: TODAY})); // duplicita
    await assertFails(updateDoc(ref('jana'), p('jana'), {n: 1, d: [TODAY], j: addDays(TODAY, 1)})); // j se nemění
    await assertFails(updateDoc(ref('jana'), p('jana'), {n: 1, d: [TODAY]}));                  // chybí j
    await assertFails(updateDoc(ref('jana'), {title: 'Moje'}));                                 // jen zakladatel/správce
    await assertFails(updateDoc(ref('eva'), p('eva'), {n: 0, d: [], j: TODAY}));
    await assertSucceeds(updateDoc(ref('jana'), p('jana'), deleteField()));                    // chLeave
  });
  test('součet: increment vlastního n, nejvýš +1000', async () => {
    await seedCh('sum', {p: {jana: {n: 10}}});
    await assertSucceeds(updateDoc(ref('jana'), new FieldPath('p', 'jana', 'n'), increment(20)));   // chAdd
    await assertSucceeds(updateDoc(ref('jana'), new FieldPath('p', 'jana', 'n'), increment(-5)));
    await assertFails(updateDoc(ref('jana'), new FieldPath('p', 'jana', 'n'), increment(1001)));
    await assertSucceeds(updateDoc(ref('jana'), new FieldPath('p', 'jana', 'n'), 40));               // chSetTotalSave
    await assertFails(updateDoc(ref('kuba'), new FieldPath('p', 'jana', 'n'), increment(1)));
    await assertFails(updateDoc(ref('jana'), new FieldPath('p', 'jana'), {n: 1, d: []}));            // součet bez d
  });
  test('zakladatel/správce: název, ukončení; po ukončení už žádný příspěvek', async () => {
    await seedCh('daily', {p: {jana: {n: 0, d: [], j: TODAY}, kuba: {n: 0, d: [], j: TODAY}}});
    await assertFails(updateDoc(ref('jana'), {ended: true}));
    await assertSucceeds(updateDoc(ref('adam'), {title: 'Voda', board: true}));
    await assertSucceeds(updateDoc(ref('adam'), new FieldPath('p', 'kuba'), deleteField()));        // správce odebere příspěvek
    await assertSucceeds(updateDoc(ref('adam'), {ended: true}));
    await assertFails(updateDoc(ref('adam'), {ended: false}));
    await assertFails(updateDoc(ref('jana'), new FieldPath('p', 'jana'), {n: 1, d: [TODAY], j: TODAY}));
    await assertSucceeds(updateDoc(ref('jana'), new FieldPath('p', 'jana'), deleteField()));        // odejít jde vždy
  });
  test('delete: zakladatel a správce; ostatní až po expireAt', async () => {
    await seedCh();
    await assertFails(deleteDoc(ref('jana')));
    await assertSucceeds(deleteDoc(ref('adam')));
    await seedCh('daily', {by: 'jana', expireAt: Timestamp.fromMillis(Date.now() - 1000)});
    await assertSucceeds(deleteDoc(ref('kuba')));                                                    // chSweep
    await assertFails(getDoc(ref('eva')));
  });
});

describe('activity (feed + push)', () => {
  // Tvar z flushGroupActivity
  const act = (uid, module, action, x = {}) => ({ts: serverTimestamp(), uid, name: 'Jana', module, action, title: 'Pitný režim',
    n: 1, count: 1, expireAt: Timestamp.fromMillis(Date.now() + 7 * DAY), g: 'f', ...x});
  const add = (uid, data, id) => setDoc(doc(as(uid), 'families', G, 'activity', id), data);
  let k = 0;
  const id = () => 'a' + (++k);

  test('výzva: add (založení, přidání cid:den:j), done (cid, :d, :a, :s s val)', async () => {
    await assertSucceeds(add('jana', act('jana', 'challenge', 'add', {ref: 'ch1'}), id()));
    await assertSucceeds(add('jana', act('jana', 'challenge', 'add', {ref: `ch1:${TODAY}:j`}), id()));
    await assertSucceeds(add('jana', act('jana', 'challenge', 'done', {ref: `ch1:${TODAY}:d`}), id()));
    await assertSucceeds(add('jana', act('jana', 'challenge', 'done', {ref: `ch1:${TODAY}:a`}), id()));
    await assertSucceeds(add('jana', act('jana', 'challenge', 'done', {ref: `ch1:${TODAY}:s`, val: 20}), id()));
    await assertSucceeds(add('jana', act('jana', 'challenge', 'done', {ref: 'ch1'}), id()));
    await assertFails(add('jana', act('jana', 'challenge', 'edit', {ref: 'ch1'}), id()));
    await assertFails(add('jana', act('jana', 'challenge', 'done', {ref: 'ch1', val: 1001}), id()));
  });
  test('povzbuzení (react s_chn_…), služby, nákup, cíl, poznámka', async () => {
    await assertSucceeds(add('jana', act('jana', 'react', 'add', {ref: `s_chn_ch1_${TODAY}_kuba`, to: 'kuba', em: 'clap'}), id()));
    await assertSucceeds(add('jana', act('jana', 'check', 'done', {title: 'Koš'}), id()));            // chrDoneTap
    await assertSucceeds(add('jana', act('jana', 'shop', 'add', {title: 'Mléko', n: 1, count: 3}), id()));
    await assertSucceeds(add('jana', act('jana', 'goal', 'progress', {ref: 'g1', val: 50}), id()));
    await assertFails(add('jana', act('jana', 'goal', 'progress', {ref: 'g1', val: 30}), id()));
    await assertFails(add('jana', act('jana', 'habit', 'progress', {val: 50}), id()));
    await assertSucceeds(add('jana', act('jana', 'note', 'share', {ref: 'n_jana_x'}), id()));
    await assertFails(add('jana', act('jana', 'note', 'add'), id()));
    await assertSucceeds(add('jana', act('jana', 'react', 'add', {to: 'kuba', rid: 'c_abc123', ref: 's_h_kuba_x'}), id()));
    await assertFails(add('jana', act('jana', 'react', 'add', {rid: 'x_abc'}), id()));
  });
  test('tvar: cizí uid, neznámý modul, ts, expireAt ≤ 8 d, délky, n ≤ count', async () => {
    await assertFails(add('jana', act('kuba', 'shop', 'add'), id()));
    await assertFails(add('jana', act('jana', 'diary', 'add'), id()));
    await assertFails(add('jana', act('jana', 'shop', 'add', {ts: Timestamp.now()}), id()));
    await assertFails(add('jana', act('jana', 'shop', 'add', {expireAt: Timestamp.fromMillis(Date.now() + 9 * DAY)}), id()));
    await assertFails(add('jana', act('jana', 'shop', 'add', {title: 'x'.repeat(61)}), id()));
    await assertFails(add('jana', act('jana', 'shop', 'add', {ref: 'x'.repeat(201)}), id()));
    await assertFails(add('jana', act('jana', 'shop', 'add', {n: 2, count: 1}), id()));
    await assertFails(add('jana', act('jana', 'shop', 'add', {text: 'navíc'}), id()));
    await assertFails(add('eva', act('eva', 'shop', 'add'), id()));
  });
  test('update nikdo, delete autor a správce, čtení jen členové', async () => {
    const aid = id();
    await assertSucceeds(add('jana', act('jana', 'shop', 'add'), aid));
    const r = u => doc(as(u), 'families', G, 'activity', aid);
    await assertFails(updateDoc(r('jana'), {title: 'Jiné'}));
    await assertFails(deleteDoc(r('kuba')));
    await assertFails(getDoc(r('eva')));
    await assertSucceeds(getDoc(r('kuba')));
    await assertSucceeds(deleteDoc(r('jana')));
    const bid = id();
    await assertSucceeds(add('jana', act('jana', 'shop', 'add'), bid));
    await assertSucceeds(deleteDoc(doc(as('adam'), 'families', G, 'activity', bid)));
  });
});

describe('reactions (povzbuzení a komentáře)', () => {
  const cheer = (from, to, cid = 'ch1', ds = TODAY) => {
    const target = `s_chn_${cid}_${ds}_${to}`;
    return [target + '_' + from + '_clap', {kind: 'e', target, to, uid: from, em: 'clap', ts: serverTimestamp(), expireAt: Timestamp.fromMillis(Date.now() + 30 * DAY)}];
  };
  const ref = (uid, rid) => doc(as(uid), 'families', G, 'reactions', rid);

  test('chCheer: založení projde, podruhé (update) ne', async () => {
    const [rid, data] = cheer('jana', 'kuba');
    await assertSucceeds(setDoc(ref('jana', rid), data));
    await assertFails(setDoc(ref('jana', rid), data));
    await assertSucceeds(getDoc(ref('kuba', rid)));
    await assertFails(getDoc(ref('eva', rid)));
  });
  test('tvar: sám sobě ne, rid podle cíle, em ze seznamu, expireAt ≤ 31 d', async () => {
    const [rid, data] = cheer('jana', 'jana');
    await assertFails(setDoc(ref('jana', rid), data));
    const [rid2, d2] = cheer('jana', 'kuba');
    await assertFails(setDoc(ref('jana', rid2 + 'x'), d2));
    await assertFails(setDoc(ref('jana', rid2.replace('_clap', '_kiss')), {...d2, em: 'kiss'}));
    await assertFails(setDoc(ref('jana', rid2), {...d2, expireAt: Timestamp.fromMillis(Date.now() + 32 * DAY)}));
    await assertFails(setDoc(ref('jana', rid2), {...d2, uid: 'kuba'}));
    await assertFails(setDoc(ref('eva', rid2.replace('_jana_', '_eva_')), {...d2, uid: 'eva'}));
  });
  test('komentář c_…: text 1–200; smaže autor, adresát i správce', async () => {
    const c = (x = {}) => ({kind: 'c', target: 's_h_kuba_h1', to: 'kuba', uid: 'jana', text: 'Super!', ts: serverTimestamp(),
      expireAt: Timestamp.fromMillis(Date.now() + 30 * DAY), ...x});
    await assertSucceeds(setDoc(ref('jana', 'c_abc1'), c()));
    await assertFails(setDoc(ref('jana', 'c_abc2'), c({text: 'x'.repeat(201)})));
    await assertFails(setDoc(ref('jana', 'abc3'), c()));
    await assertFails(updateDoc(ref('jana', 'c_abc1'), {text: 'Jiné'}));
    await assertSucceeds(deleteDoc(ref('kuba', 'c_abc1')));
    await assertSucceeds(setDoc(ref('jana', 'c_abc4'), c()));
    await assertFails(deleteDoc(doc(as('eva'), 'families', G, 'reactions', 'c_abc4')));
    await assertSucceeds(deleteDoc(ref('adam', 'c_abc4')));
  });
});
