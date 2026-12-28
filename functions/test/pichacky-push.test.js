// Testy připomínek Píchaček: akce push-klic a push, pole profilu bezi, plánovaná funkce createPripominky.
// Bez sítě: generátor klíčů VAPID a odesílač oznámení jsou falešné (deps).
'use strict';
const {test, describe} = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const {createHandler, createPripominky} = require('../pichacky');
const {FakeFirestore, DOC_ID} = require('./fake-firestore');
const {pid, S} = require('./pid');

const MIN = 60000, HOD = 60 * MIN, DEN = 24 * HOD;
const T0 = Date.UTC(2026, 11, 17, 6, 32);   // čt 17. 12. 2026 7:32 v Praze (zima, UTC+1)
const TN = Date.UTC(2026, 10, 10, 9, 0);    // 10. 11. 2026: založení týmu
const sha = (v) => crypto.createHash('sha256').update(v, 'utf8').digest('hex');
const SUB = (i, host = 'fcm.googleapis.com') => ({endpoint: `https://${host}/fcm/send/odber-${i}-xxxxxxxx`,
  keys: {p256dh: 'B' + 'A'.repeat(86), auth: 'A'.repeat(22)}});
const R = (id, start, end, u, x = {}) => ({id: 'id00' + id, start, end, est: false, del: false, u, ...x}); // id aspoň 4 znaky

function prostredi(start = T0) {
  const db = new FakeFirestore();
  let t = start, generovano = 0;
  const novyVapid = () => { generovano++; return {publicKey: 'verejny-' + generovano, privateKey: 'soukromy-' + generovano}; };
  const handler = createHandler(db, {now: () => t, docId: DOC_ID, novyVapid});
  const odeslane = [], vadne = new Map(); // endpoint → statusCode chyby
  const posli = async (sub, zprava, o) => {
    if (vadne.has(sub.endpoint)) throw Object.assign(new Error('push'), {statusCode: vadne.get(sub.endpoint)});
    odeslane.push({endpoint: sub.endpoint, zprava, o});
  };
  const pripominky = createPripominky(db, {now: () => t, posli});
  async function volej(body) {
    const out = {};
    await handler({method: 'POST', body, headers: {'content-type': 'application/json'}},
      {status(c) { out.status = c; return this; }, json(o) { out.body = o; return this; }});
    return out;
  }
  return {
    db, volej, pripominky, odeslane, vadne, novyVapid, generovano: () => generovano,
    ted: () => t, nastav: (x) => { t = x; }, posun: (ms) => { t += ms; },
    id: (c) => pid(db, c),
    profil: (c) => db.dej(`pichacky/${pid(db, c)}`),
    async zaloz(cislo, pin = '123456') {
      const r = await volej({a: 'zaloz', cislo, pin});
      assert.equal(r.status, 200);
      return r.body.klic;
    },
    sync: (cislo, klic, zmeny = []) => volej({a: 'sync', cislo, klic, zmeny, od: null}),
    push: (cislo, klic, sub, x = {}) => volej({a: 'push', cislo, klic, sub, ...x}),
  };
}
// Tým „Dílna“: správce 1000, člen 2000 (od 1. 11.)
async function tym(env) {
  const zpet = env.ted();
  env.nastav(TN);
  const kA = await env.zaloz('1000');
  const z = await env.volej({a: 'tym-zaloz', cislo: '1000', klic: kA, nazev: S('Dílna'), jmeno: S('Adam'), tel: S('1000'), kontrola: 'k'.repeat(43), tid: 'dilna00000000000'});
  assert.equal(z.status, 200);
  const kB = await env.zaloz('2000', '1234');
  assert.equal((await env.volej({a: 'tym-pripoj', cislo: '2000', klic: kB, kod: z.body.kod, jmeno: S('Božena'), tel: S('2000')})).status, 200);
  env.nastav(zpet);
  return {kA, kB, tid: env.profil('1000').tym};
}

describe('push-klic', () => {
  test('vygeneruje klíče jednou, vrací jen veřejný, funguje bez čísla', async () => {
    const env = prostredi();
    const a = await env.volej({a: 'push-klic'});
    assert.deepEqual([a.status, a.body], [200, {verejny: 'verejny-1'}]);
    const b = await env.volej({a: 'push-klic', cislo: '12'});
    assert.deepEqual(b.body, {verejny: 'verejny-1'});
    assert.equal(env.generovano(), 1);
    const d = env.db.dej('pichacky/_push');
    assert.deepEqual([d.verejny, d.soukromy, d.zalozeno], ['verejny-1', 'soukromy-1', T0]);
    assert.ok(!JSON.stringify([a.body, b.body]).includes('soukromy'));
    // nová instance funkce (studený start) klíče jen přečte
    const h2 = createHandler(env.db, {now: () => T0, docId: DOC_ID, novyVapid: () => assert.fail('generovat znovu')});
    const out = {};
    await h2({method: 'POST', body: {a: 'push-klic'}, headers: {}}, {status(c) { out.s = c; return this; }, json(o) { out.b = o; return this; }});
    assert.deepEqual([out.s, out.b], [200, {verejny: 'verejny-1'}]);
  });

  test('souběh prvních volání ve více instancích: vygeneruje se jednou, všichni dostanou stejný klíč', async () => {
    const db = new FakeFirestore();
    let n = 0;
    const gen = () => { n++; return {publicKey: 'v' + n, privateKey: 's' + n}; };
    const hs = [1, 2, 3].map(() => createHandler(db, {now: () => T0, docId: DOC_ID, novyVapid: gen}));
    const r = await Promise.all(hs.map(async (h) => {
      const out = {};
      await h({method: 'POST', body: {a: 'push-klic'}, headers: {}}, {status(c) { out.s = c; return this; }, json(o) { out.b = o; return this; }});
      return out;
    }));
    const verejne = new Set(r.map(x => x.b.verejny));
    assert.equal(verejne.size, 1);
    assert.equal(db.dej('pichacky/_push').verejny, [...verejne][0]);
    assert.ok(r.every(x => x.s === 200));
  });
});

describe('push (odběr oznámení)', () => {
  test('uloží odběr telefonu pod sha(endpoint) s klíčem telefonu, druhé uložení téhož endpointu přepíše', async () => {
    const env = prostredi();
    const k = await env.zaloz('12');
    assert.equal((await env.push('12', k, {...SUB(1), expirationTime: null})).status, 200);
    env.posun(MIN);
    assert.equal((await env.push('12', k, SUB(1))).status, 200);
    const push = env.profil('12').push;
    assert.deepEqual(Object.keys(push), [sha(SUB(1).endpoint)]);
    assert.deepEqual(push[sha(SUB(1).endpoint)], {sub: SUB(1), u: T0 + MIN, k: sha(k)});
  });

  test('neplatný vstup je 400 a nic neuloží', async () => {
    const env = prostredi();
    const k = await env.zaloz('12');
    const spatne = [
      undefined, 'text', {...SUB(1), endpoint: 'http://fcm.googleapis.com/fcm/send/xxxxxxxxxxxx'},
      {...SUB(1), endpoint: 'https://evil.example.com/fcm/send/xxxxxxxx'}, {...SUB(1), endpoint: 'https://fcm.googleapis.com:8443/fcm/send/xxxxxxxx'},
      {...SUB(1), endpoint: 'https://user:pw@fcm.googleapis.com/fcm/send/xxxxxxxx'}, {...SUB(1), endpoint: 'https://notify.windows.com/w/xxxxxxxxxxxx'},
      {...SUB(1), endpoint: 'https://fcm.googleapis.com/' + 'x'.repeat(1000)}, {...SUB(1), navic: 1},
      {...SUB(1), keys: {...SUB(1).keys, x: 'y'}}, {...SUB(1), keys: {p256dh: 'kratky', auth: SUB(1).keys.auth}},
      {...SUB(1), keys: {p256dh: SUB(1).keys.p256dh, auth: 'A'.repeat(22) + '<'}}, {...SUB(1), expirationTime: 'zitra'},
    ];
    for (const sub of spatne) {
      const r = await env.volej({a: 'push', cislo: '12', klic: k, ...(sub === undefined ? {} : {sub})});
      assert.equal(r.status, 400, JSON.stringify(sub));
    }
    assert.equal((await env.push('12', k, null, {endpoint: 'https://evil.example.com/xxxxxxxxxxxxxxxx'})).status, 400);
    assert.equal(env.profil('12').push, undefined);
  });

  test('povolené služby: FCM, Mozilla, Windows, Apple', async () => {
    const env = prostredi();
    const k = await env.zaloz('12');
    for (const [i, h] of ['updates.push.services.mozilla.com', 'wns2-db5p.notify.windows.com', 'web.push.apple.com', 'api.push.apple.com'].entries()) {
      assert.equal((await env.push('12', k, SUB(i, h))).status, 200, h);
    }
    assert.equal(Object.keys(env.profil('12').push).length, 4);
  });

  test('klíč správy, cizí klíč a neexistující číslo 401', async () => {
    const env = prostredi();
    await env.zaloz('12');
    const ks = (await env.volej({a: 'prihlas', cislo: '12', pin: '123456', sprava: true})).body.klic;
    assert.equal((await env.push('12', ks, SUB(1))).status, 401);
    assert.equal((await env.push('12', 'cizi', SUB(1))).status, 401);
    assert.equal((await env.push('99', 'cizi', SUB(1))).status, 401);
    assert.equal(env.profil('12').push, undefined);
  });

  test('strop 5: nejstarší vypadne; sub null + endpoint smaže; odhlášení smaže odběry jen svého telefonu', async () => {
    const env = prostredi();
    const k = await env.zaloz('12');
    for (let i = 1; i <= 6; i++) { env.posun(MIN); assert.equal((await env.push('12', k, SUB(i))).status, 200); }
    let push = env.profil('12').push;
    assert.equal(Object.keys(push).length, 5);
    assert.ok(!push[sha(SUB(1).endpoint)], 'nejstarší vypadl');
    assert.equal((await env.push('12', k, null, {endpoint: SUB(6).endpoint})).status, 200);
    assert.ok(!env.profil('12').push[sha(SUB(6).endpoint)]);
    // druhý telefon
    const k2 = (await env.volej({a: 'prihlas', cislo: '12', pin: '123456'})).body.klic;
    assert.equal((await env.push('12', k2, SUB(9))).status, 200);
    assert.equal((await env.volej({a: 'odhlas', cislo: '12', klic: k})).status, 200);
    push = env.profil('12').push;
    assert.deepEqual(Object.keys(push), [sha(SUB(9).endpoint)]);
  });

  test('smazání profilu odběry smaže', async () => {
    const env = prostredi();
    const k = await env.zaloz('12');
    await env.push('12', k, SUB(1));
    assert.equal((await env.volej({a: 'smaz', cislo: '12', klic: k, pin: '123456'})).status, 200);
    assert.equal(env.profil('12'), undefined);
  });
});

describe('profil.bezi', () => {
  test('sync: start nastaví, konec, smazání a novější start přepočítají', async () => {
    const env = prostredi();
    const k = await env.zaloz('12');
    assert.equal((await env.sync('12', k)).status, 200);
    assert.equal(env.profil('12').bezi, null, 'pole vznikne i bez změn');
    await env.sync('12', k, [R('a1', T0, null, T0)]);
    assert.equal(env.profil('12').bezi, T0);
    env.posun(HOD);
    await env.sync('12', k, [R('a1', T0, T0 + HOD, T0 + HOD)]);
    assert.equal(env.profil('12').bezi, null);
    await env.sync('12', k, [R('a2', T0 + HOD, null, T0 + HOD + 1)]);
    assert.equal(env.profil('12').bezi, T0 + HOD);
    await env.sync('12', k, [R('a2', T0 + HOD, null, T0 + HOD + 2, {del: true})]);
    assert.equal(env.profil('12').bezi, null);
    // dvě otevřená (dvě zařízení bez signálu): nejnovější; konec nejnovějšího → zbyde starší
    await env.sync('12', k, [R('b1', T0 + 2 * MIN, null, T0 + HOD + 3), R('b2', T0 + 30 * MIN, null, T0 + HOD + 3)]);
    assert.equal(env.profil('12').bezi, T0 + 30 * MIN);
    await env.sync('12', k, [R('b2', T0 + 30 * MIN, T0 + 40 * MIN, T0 + HOD + 4)]);
    assert.equal(env.profil('12').bezi, T0 + 2 * MIN);
  });

  test('sync bez změn už nedotazuje otevřená měření (levné)', async () => {
    const env = prostredi();
    const k = await env.zaloz('12');
    await env.sync('12', k, [R('a1', T0, null, T0)]);
    const pred = env.db.stats.dotazu;
    await env.sync('12', k);
    assert.equal(env.db.stats.dotazu - pred, 1, 'jen stažení změn');
    assert.equal(env.profil('12').bezi, T0);
  });

  test('oprava správce: doplněný konec a smazání u kolegy přepočítají jeho bezi, vlastní řádek i svůj', async () => {
    const env = prostredi();
    const {kA, kB} = await tym(env);
    await env.sync('2000', kB, [R('c1', T0, null, T0), R('c2', T0 - DEN, null, T0)]);
    assert.equal(env.profil('2000').bezi, T0);
    env.posun(HOD);
    let r = await env.volej({a: 'tym-uprav', cislo: '1000', klic: kA, koho: env.id('2000'), id: 'id00c1', u: T0, start: T0, end: T0 + 30 * MIN, del: false});
    assert.equal(r.status, 200);
    assert.equal(env.profil('2000').bezi, T0 - DEN);
    r = await env.volej({a: 'tym-uprav', cislo: '1000', klic: kA, koho: env.id('2000'), id: 'id00c2', u: T0, del: true});
    assert.equal(r.status, 200);
    assert.equal(env.profil('2000').bezi, null);
    await env.sync('1000', kA, [R('d1', T0, null, T0 + HOD)]);
    assert.equal(env.profil('1000').bezi, T0);
    r = await env.volej({a: 'tym-uprav', cislo: '1000', klic: kA, koho: env.id('1000'), id: 'id00d1', u: T0 + HOD, start: T0, end: T0 + HOD, del: false});
    assert.equal(r.status, 200);
    assert.equal(env.profil('1000').bezi, null);
    assert.equal(env.profil('1000').limit.n > 0, true, 'strop zápisů správce zůstal');
  });

  test('konec doplněný o víc než hodinu později (volba „V obvyklém čase“) je ruční oprava up = r', async () => {
    const env = prostredi();
    const k = await env.zaloz('12');
    await env.sync('12', k, [R('a1', T0, null, T0)]);
    env.posun(15 * HOD);
    const konec = T0 + 8 * HOD + 43 * MIN;
    await env.sync('12', k, [R('a1', T0, konec, env.ted(), {z: T0, kdy: env.ted()})]);
    const z = env.db.dej(`pichacky/${env.id('12')}/zaznamy/id00a1`);
    assert.deepEqual([z.end, z.up, z.est], [konec, 'r', false]);
  });
});

describe('připomínky (plánovaná funkce)', () => {
  async function clovek(env, cislo = '12', start = env.ted()) {
    await env.volej({a: 'push-klic'});
    const k = await env.zaloz(cislo);
    assert.equal((await env.push(cislo, k, SUB(cislo))).status, 200);
    await env.sync(cislo, k, [R('m' + cislo, start, null, start)]);
    return k;
  }

  test('posílá jen po 10 h, jednou na měření, s pražským časem; nové měření znovu', async () => {
    const env = prostredi();
    const k = await clovek(env);
    env.posun(9 * HOD + 59 * MIN);
    assert.equal((await env.pripominky()).odeslano, 0);
    env.posun(MIN + 5 * MIN);
    let r = await env.pripominky();
    assert.equal(r.odeslano, 1);
    assert.deepEqual(env.odeslane[0].zprava, {title: 'Pořád měříš?', body: 'Od 7:32, už 10 h. Ťukni a ukonči směnu.', tag: 'pichacky-konec', url: '/pichacky/#konec'});
    assert.equal(env.odeslane[0].o.ttl, 4 * 3600);
    assert.deepEqual(env.odeslane[0].o.vapid, {verejny: 'verejny-1', soukromy: 'soukromy-1'});
    assert.equal(env.profil('12').pripomenuto, T0);
    env.posun(15 * MIN);
    assert.equal((await env.pripominky()).odeslano, 0, 'podruhé ne');
    // ukončí a začne nové měření, to po 10 h dostane připomínku znovu
    const s2 = env.ted();
    await env.sync('12', k, [R('m12', T0, T0 + 9 * HOD, s2), R('n2', s2, null, s2)]);
    env.posun(10 * HOD + MIN);
    r = await env.pripominky();
    assert.equal(r.odeslano, 1);
    assert.match(env.odeslane[1].zprava.body, /^Od včera 17:52, už 10 h\./);
  });

  test('bez odběru nic, ukončené měření nic, odběr odhlášeného telefonu se nepoužije', async () => {
    const env = prostredi();
    const k = await env.zaloz('20');
    await env.sync('20', k, [R('x', T0, null, T0)]); // bez push
    const k2 = await clovek(env, '21');
    await env.sync('21', k2, [R('m21', T0, T0 + HOD, T0 + 1)]); // ukončené
    const k3 = await clovek(env, '22');
    await env.volej({a: 'pin', cislo: '22', klic: (await env.volej({a: 'prihlas', cislo: '22', pin: '123456'})).body.klic, pin: '654321'});
    assert.equal(env.profil('22').klice[sha(k3)], undefined, 'změna PINu odhlásila první telefon');
    env.posun(11 * HOD);
    const r = await env.pripominky();
    assert.deepEqual([r.odeslano, r.pripominek, env.odeslane.length], [0, 0, 0]);
  });

  test('410 a 404 odběr smaže, jiná chyba se jen spočítá a odběr zůstane', async () => {
    const env = prostredi();
    const k = await clovek(env, '12');
    await env.push('12', k, SUB('b'));
    await env.push('12', k, SUB('c'));
    env.vadne.set(SUB('12').endpoint, 410);
    env.vadne.set(SUB('b').endpoint, 404);
    env.vadne.set(SUB('c').endpoint, 500);
    env.posun(10 * HOD + MIN);
    const r = await env.pripominky();
    assert.deepEqual([r.odeslano, r.chyb, r.smazano], [0, 1, 2]);
    assert.deepEqual(Object.keys(env.profil('12').push), [sha(SUB('c').endpoint)]);
    assert.equal(env.profil('12').pripomenuto, undefined, 'po přechodné chybě se zkusí znovu');
  });

  test('500 na všech odběrech: pripomenuto se nezapíše, další běh pošle a teprve pak zapíše', async () => {
    const env = prostredi();
    await clovek(env, '12');
    env.vadne.set(SUB('12').endpoint, 500);
    env.posun(10 * HOD + MIN);
    assert.deepEqual([(await env.pripominky()).odeslano, env.profil('12').pripomenuto], [0, undefined]);
    env.posun(15 * MIN);
    assert.equal((await env.pripominky()).chyb, 1, 'zkouší znovu');
    env.vadne.delete(SUB('12').endpoint);
    env.posun(15 * MIN);
    assert.equal((await env.pripominky()).odeslano, 1);
    assert.equal(env.profil('12').pripomenuto, T0);
    env.posun(15 * MIN);
    assert.equal((await env.pripominky()).odeslano, 0, 'po úspěchu už ne');
  });

  test('jeden odběr prošel, druhý 500: pripomenuto se zapíše (podruhé neposílat); všechny 410: zapíše se taky', async () => {
    const env = prostredi();
    const k = await clovek(env, '12');
    await env.push('12', k, SUB('b'));
    env.vadne.set(SUB('b').endpoint, 500);
    env.posun(10 * HOD + MIN);
    assert.equal((await env.pripominky()).odeslano, 1);
    assert.equal(env.profil('12').pripomenuto, T0);
    const env2 = prostredi();
    await clovek(env2, '13');
    env2.vadne.set(SUB('13').endpoint, 410);
    env2.posun(10 * HOD + MIN);
    assert.equal((await env2.pripominky()).smazano, 1);
    assert.equal(env2.profil('13').pripomenuto, T0);
    assert.deepEqual(env2.profil('13').push, {});
  });

  test('měření starší než den se už nepřipomíná, bez klíčů VAPID se nic neposílá', async () => {
    const env = prostredi();
    await clovek(env, '12');
    env.posun(DEN + MIN);
    assert.equal((await env.pripominky()).pripominek, 0);
    const env2 = prostredi();
    const k = await env2.zaloz('12');
    env2.db.poloz(`pichacky/${env2.id('12')}`, {...env2.profil('12'), bezi: T0, push: {x: {sub: SUB(1), u: T0, k: sha(k)}}});
    env2.posun(11 * HOD);
    assert.equal((await env2.pripominky()).odeslano, 0);
  });
});

describe('ranní shrnutí správcům', () => {
  async function priprav(env, startClena) {
    const {kA, kB, tid} = await tym(env);
    await env.volej({a: 'push-klic'});
    assert.equal((await env.push('1000', kA, SUB('spravce'))).status, 200);
    await env.sync('2000', kB, [R('z1', startClena, null, startClena)]);
    return {kA, kB, tid};
  }
  const sprave = (env) => env.odeslane.filter(x => x.zprava.tag === 'pichacky-sprava');

  test('zima: v 7:00–7:14 jednou denně, jen měření přes 14 h, další den znovu', async () => {
    const env = prostredi(Date.UTC(2026, 11, 16, 6, 30)); // 16. 12. 7:30 Praha
    const {tid} = await priprav(env, env.ted());
    env.nastav(Date.UTC(2026, 11, 16, 19, 0)); // ve 20:00 jen 12,5 h, mimo okno
    await env.pripominky();
    assert.equal(sprave(env).length, 0);
    env.nastav(Date.UTC(2026, 11, 17, 5, 59)); // 6:59 Praha
    await env.pripominky();
    assert.equal(sprave(env).length, 0);
    env.nastav(Date.UTC(2026, 11, 17, 6, 0)); // 7:00 Praha
    await env.pripominky();
    assert.equal(sprave(env).length, 1);
    assert.deepEqual(sprave(env)[0].zprava, {title: '1 člověk má měření bez konce', body: 'Otevři správu a oprav ho.', tag: 'pichacky-sprava', url: '/pichacky-sprava/'});
    assert.equal(sprave(env)[0].endpoint, SUB('spravce').endpoint);
    assert.equal(env.db.dej(`pichacky/_tymy/seznam/${tid}`).shrnuto, '2026-12-17');
    env.nastav(Date.UTC(2026, 11, 17, 6, 14));
    await env.pripominky();
    assert.equal(sprave(env).length, 1, 'podruhé týž den ne');
    env.nastav(Date.UTC(2026, 11, 17, 6, 15)); // 7:15 už mimo okno
    await env.pripominky();
    env.nastav(Date.UTC(2026, 11, 18, 6, 1)); // další den
    await env.pripominky();
    assert.equal(sprave(env).length, 2);
  });

  test('léto (UTC+2): okno 7:00 Praha = 5:00 UTC; víc lidí v množném čísle; bývalý člen se nepočítá', async () => {
    const env = prostredi(Date.UTC(2027, 6, 1, 5, 0));
    const {kA} = await priprav(env, Date.UTC(2027, 6, 1, 5, 0));
    const kC = await env.zaloz('3000');
    const kod = env.db.dej(`pichacky/_tymy/seznam/${env.profil('1000').tym}`).kod;
    assert.equal((await env.volej({a: 'tym-pripoj', cislo: '3000', klic: kC, kod, jmeno: S('Cyril'), tel: S('3000')})).status, 200);
    await env.sync('3000', kC, [R('y1', Date.UTC(2027, 6, 1, 5, 0), null, Date.UTC(2027, 6, 1, 5, 0))]);
    await env.sync('1000', kA, [R('w1', Date.UTC(2027, 6, 1, 5, 0), null, Date.UTC(2027, 6, 1, 5, 0))]);
    env.nastav(Date.UTC(2027, 6, 2, 6, 0)); // 8:00 Praha v létě: mimo okno
    await env.pripominky();
    assert.equal(sprave(env).length, 0);
    env.nastav(Date.UTC(2027, 6, 2, 5, 0)); // 7:00 Praha
    await env.pripominky();
    assert.equal(sprave(env).length, 1);
    assert.equal(sprave(env)[0].zprava.title, '3 lidé mají měření bez konce');
    assert.equal(sprave(env)[0].zprava.body, 'Otevři správu a oprav je.');
    // Cyril odejde: další den jen 2
    await env.volej({a: 'tym-odejdi', cislo: '3000', klic: kC});
    env.nastav(Date.UTC(2027, 6, 3, 5, 5));
    await env.pripominky();
    assert.equal(sprave(env)[1].zprava.title, '2 lidé mají měření bez konce');
  });

  test('správce se slabým PINem (silny není true) shrnutí nedostane', async () => {
    const env = prostredi(Date.UTC(2026, 11, 16, 6, 30));
    await priprav(env, env.ted());
    env.db.poloz(`pichacky/${env.id('1000')}`, {...env.profil('1000'), silny: false});
    env.nastav(Date.UTC(2026, 11, 17, 6, 0));
    await env.pripominky();
    assert.equal(sprave(env).length, 0);
    env.db.poloz(`pichacky/${env.id('1000')}`, {...env.profil('1000'), silny: true});
    env.nastav(Date.UTC(2026, 11, 18, 6, 0));
    await env.pripominky();
    assert.equal(sprave(env).length, 1, 'se silným PINem ano');
  });

  test('nikdo bez konce: nic se nepošle ani nezapíše', async () => {
    const env = prostredi(Date.UTC(2026, 11, 16, 6, 30));
    const {kB, tid} = await priprav(env, Date.UTC(2026, 11, 16, 6, 30));
    await env.sync('2000', kB, [R('z1', Date.UTC(2026, 11, 16, 6, 30), Date.UTC(2026, 11, 16, 14, 0), Date.UTC(2026, 11, 16, 6, 31))]);
    env.nastav(Date.UTC(2026, 11, 17, 6, 0));
    await env.pripominky();
    assert.equal(sprave(env).length, 0);
    assert.equal(env.db.dej(`pichacky/_tymy/seznam/${tid}`).shrnuto, undefined);
  });
});
