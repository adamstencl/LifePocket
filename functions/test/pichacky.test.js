// Testy serveru Píchaček (functions/pichacky.js) nad falešnou Firestore v paměti.
// Spuštění bez závislostí:  node --test functions/test/
// Čas je ovladatelný (env.nastav / env.posun), takže jdou testovat zámky, stropy za hodinu/den i hranice měsíců v Praze.
'use strict';
const {test, describe} = require('node:test');
const assert = require('node:assert/strict');
const {createHandler} = require('../pichacky');
const {FakeFirestore, DOC_ID} = require('./fake-firestore');
const {pid, S, zS} = require('./pid');

const MIN = 60000, HOD = 60 * MIN, DEN = 24 * HOD;
const T0 = Date.UTC(2026, 11, 17, 7, 0);   // čt 17. 12. 2026 8:00 v Praze (zima, UTC+1)
const TN = Date.UTC(2026, 10, 10, 9, 0);   // 10. 11. 2026 10:00 v Praze: založení týmu
const OD_LISTOPAD = Date.UTC(2026, 9, 31, 23, 0); // 1. 11. 2026 0:00 v Praze
const KONTROLA = 'k'.repeat(43);
const novyTid = () => require('crypto').randomBytes(16).toString('hex').slice(0, 16); // id týmu volí klient

// ── Pomůcky ──
function prostredi(start = T0) {
  const db = new FakeFirestore();
  let t = start;
  const handler = createHandler(db, {now: () => t, docId: DOC_ID});
  async function volej(body, {method = 'POST', headers = {'content-type': 'application/json'}} = {}) {
    // telefon (šifrovaný) a kontrola klíče týmu: v testech, kde na nich nezáleží, je doplní pomůcka
    if (body && (body.a === 'tym-zaloz' || body.a === 'tym-pripoj') && !('tel' in body)) body = {...body, tel: S('tel')};
    if (body && body.a === 'tym-zaloz' && !('kontrola' in body)) body = {...body, kontrola: KONTROLA};
    if (body && body.a === 'tym-zaloz' && !('tid' in body)) body = {...body, tid: novyTid()};
    const out = {status: undefined, body: undefined, odpovedi: 0};
    const res = {
      status(c) { out.status = c; return this; },
      json(o) { out.body = o; out.odpovedi++; return this; },
    };
    await handler({method, body, headers}, res);
    assert.equal(out.odpovedi, 1, 'handler musí odpovědět právě jednou');
    return out;
  }
  const env = {
    db, volej,
    ted: () => t,
    nastav: (x) => { t = x; },
    posun: (ms) => { t += ms; },
    id: (c) => pid(db, c),
    profil: (c) => db.dej(`pichacky/${pid(db, c)}`),
    radekDb: (c, id) => db.dej(`pichacky/${pid(db, c)}/zaznamy/${id}`),
    zmeny: (c) => Object.values(db.dejVsechny(`pichacky/${pid(db, c)}/zmeny`)),
    async zaloz(cislo, pin) {
      const r = await volej({a: 'zaloz', cislo, pin});
      assert.equal(r.status, 200, `založení ${cislo}`);
      return r.body.klic;
    },
    async prihlas(cislo, pin, sprava) {
      const r = await volej({a: 'prihlas', cislo, pin, ...(sprava === undefined ? {} : {sprava})});
      assert.equal(r.status, 200, `přihlášení ${cislo}`);
      return r.body.klic;
    },
    sync: (cislo, klic, zmeny = [], od = null) => volej({a: 'sync', cislo, klic, zmeny, od}),
  };
  return env;
}
// Záznam tak, jak ho posílá telefon
const R = (id, start, end, u, x = {}) => ({id, start, end, est: false, del: false, u, ...x});
const ids = (radky) => radky.map((r) => r.id).sort();

// Tým: správce 1000 (silný PIN) založí „Dílna“ v listopadu, 2000 (PIN 1234) se připojí jako Božena
async function tym(env, {zpet = env.ted()} = {}) {
  env.nastav(TN);
  const kA = await env.zaloz('1000', '123456');
  const z = await env.volej({a: 'tym-zaloz', cislo: '1000', klic: kA, nazev: S('Dílna'), jmeno: S('Adam')});
  assert.equal(z.status, 200);
  const kod = z.body.kod;
  const kB = await env.zaloz('2000', '1234');
  const p = await env.volej({a: 'tym-pripoj', cislo: '2000', klic: kB, kod, jmeno: S('Božena')});
  assert.equal(p.status, 200);
  env.nastav(zpet);
  return {kA, kB, kod};
}
const prehled = (env, cislo, klic, mesic) => env.volej({a: 'tym-prehled', cislo, klic, mesic});
const radkyClena = (r, cislo, env) => r.body.clenove.find((c) => c.id === env.id(cislo));

// ─────────────────────────────────────────────────────────────────────────────
describe('vstup a metoda', () => {
  test('jiná metoda než POST vrací 405', async () => {
    const env = prostredi();
    const r = await env.volej({a: 'zaloz', cislo: '1', pin: '1234'}, {method: 'GET'});
    assert.deepEqual([r.status, r.body], [405, {ok: false}]);
    assert.equal(env.profil('1'), undefined);
  });

  test('neplatné obálky požadavku vrací 400 a nic nezapíšou', async () => {
    const env = prostredi();
    const spatne = [
      null, [], 'text',
      {cislo: '1', pin: '1234'},                          // chybí a
      {a: 'neznama', cislo: '1', pin: '1234'},
      {a: 'toString', cislo: '1', pin: '1234'},            // zděděná vlastnost objektu akcí
      {a: '__proto__', cislo: '1', pin: '1234'},
      {a: 'constructor', cislo: '1', pin: '1234'},
      {a: 'zaloz', cislo: 1, pin: '1234'},                 // číslo jako number
      {a: 'zaloz', cislo: '', pin: '1234'},
      {a: 'zaloz', cislo: '12345678901', pin: '1234'},     // 11 číslic
      {a: 'zaloz', cislo: '12a', pin: '1234'},
      {a: 'zaloz', cislo: '1', pin: 1234},                 // PIN jako number
      {a: 'zaloz', cislo: '1', pin: '123'},                // krátký PIN
      {a: 'zaloz', cislo: '1', pin: '123456789'},          // dlouhý PIN
      {a: 'zaloz', cislo: '1', pin: '12a4'},
      {a: 'zaloz', cislo: '1', pin: '١٢٣٤'},               // arabské číslice
    ];
    for (const b of spatne) {
      const r = await env.volej(b);
      assert.equal(r.status, 400, JSON.stringify(b));
      assert.deepEqual(r.body, {ok: false});
    }
    const {_pepr, ...zbytek} = env.db.dejVsechny('pichacky');
    assert.deepEqual(zbytek, {}, 'kromě pepře (vznikne při první akci s číslem) nic');
  });

  test('content-type jiný než JSON vrací 400', async () => {
    const env = prostredi();
    const r = await env.volej({a: 'zaloz', cislo: '1', pin: '1234'}, {headers: {'content-type': 'text/plain'}});
    assert.equal(r.status, 400);
    assert.equal(env.profil('1'), undefined);
    const s = await env.volej({a: 'zaloz', cislo: '2', pin: '1234'}, {headers: {'content-type': 'application/json; charset=utf-8'}});
    assert.equal(s.status, 200);
  });

  test('validace vstupů jednotlivých akcí vrací 400', async () => {
    const env = prostredi();
    const klic = await env.zaloz('1', '1234');
    const spatne = [
      {a: 'sync', cislo: '1', klic, zmeny: 'x'},
      {a: 'sync', cislo: '1', klic, zmeny: {}},
      {a: 'sync', cislo: '1', klic},                                   // chybí zmeny
      {a: 'sync', cislo: '1', klic: '', zmeny: []},
      {a: 'sync', cislo: '1', klic: 'x'.repeat(101), zmeny: []},
      {a: 'sync', cislo: '1', klic: 5, zmeny: []},
      {a: 'sync', cislo: '1', klic, zmeny: [], od: {s: -1, id: ''}},
      {a: 'sync', cislo: '1', klic, zmeny: [], od: {s: 1}},
      {a: 'sync', cislo: '1', klic, zmeny: [], od: {s: 1, id: 'ABC'}},
      {a: 'sync', cislo: '1', klic, zmeny: [], od: 5},
      {a: 'sync', cislo: '1', klic, zmeny: Array.from({length: 201}, (_, i) => R(`id${i}aa`, T0 - HOD, T0, T0))},
      {a: 'prihlas', cislo: '1', pin: '1234', sprava: 'ano'},
      {a: 'pin', cislo: '1', klic, pin: '12'},
      {a: 'pin', cislo: '1', klic, pin: '5678', stary: '12'},
      {a: 'tym-prehled', cislo: '1', klic, mesic: '2026-13'},
      {a: 'tym-prehled', cislo: '1', klic, mesic: '2019-12'},
      {a: 'tym-prehled', cislo: '1', klic},
      // server bere jen šifrový text (base64url 39–240 znaků) a kontrolu (43 znaků); čitelné jméno odmítne
      {a: 'tym-zaloz', cislo: '1', klic, nazev: '', jmeno: S('A')},
      {a: 'tym-zaloz', cislo: '1', klic, nazev: S('T'), jmeno: 'Adam'},
      {a: 'tym-zaloz', cislo: '1', klic, nazev: 'Úklid Novák s.r.o. a synové, Praha 4 Chodov', jmeno: S('A')},
      {a: 'tym-zaloz', cislo: '1', klic, nazev: S('T'), jmeno: 'x'.repeat(241)},
      {a: 'tym-zaloz', cislo: '1', klic, nazev: S('T'), jmeno: S('A') + '+/='},
      {a: 'tym-zaloz', cislo: '1', klic, nazev: S('T'), jmeno: S('A'), tel: '777123456'},
      {a: 'tym-zaloz', cislo: '1', klic, nazev: S('T'), jmeno: S('A'), tel: null},
      {a: 'tym-zaloz', cislo: '1', klic, nazev: S('T'), jmeno: S('A'), kontrola: 'k'.repeat(42)},
      {a: 'tym-zaloz', cislo: '1', klic, nazev: S('T'), jmeno: S('A'), kontrola: null},
      {a: 'tym-zaloz', cislo: '1', klic, nazev: S('T'), jmeno: S('A'), tid: undefined},   // tid volí klient, bez něj nic
      {a: 'tym-zaloz', cislo: '1', klic, nazev: S('T'), jmeno: S('A'), tid: 'ABCDEFGH12345678'},
      {a: 'tym-zaloz', cislo: '1', klic, nazev: S('T'), jmeno: S('A'), tid: 'seznam/../x00000'},
      {a: 'tym-pripoj', cislo: '1', klic, kod: 'ABCDEFGH', jmeno: 'Božena'},
      {a: 'tym-pripoj', cislo: '1', klic, kod: 'ABCDEFGH', jmeno: S('B'), tel: '777'},
      {a: 'tym-clen', cislo: '1', klic, koho: env.id('2'), jmeno: 'Božena'},
      {a: 'tym-clen', cislo: '1', klic, koho: '2', spravce: true},       // telefonní číslo místo pseudonymu
      {a: 'tym-uprav', cislo: '1', klic, koho: '2', id: null, del: false, start: T0 - HOD, end: T0},
      {a: 'moje-id', cislo: '1'},
      {a: 'tym-nahled', cislo: '1', klic, kod: 'abcdefgh'},
      {a: 'tym-nahled', cislo: '1', klic, kod: 'ABCDEFGI'},             // I v kódu není
      {a: 'tym-pripoj', cislo: '1', klic, kod: 'ABCDEFGH'},            // chybí jméno
      {a: 'tym-historie', cislo: '1', klic, koho: env.id('2'), id: 'X'},
      {a: 'tym-clen', cislo: '1', klic, koho: env.id('2')},                     // nic ke změně
      {a: 'tym-clen', cislo: '1', klic, koho: env.id('2'), jmeno: S('A'), odeber: true}, // dvě věci naráz
      {a: 'tym-clen', cislo: '1', klic, koho: env.id('2'), odeber: false},
      {a: 'tym-uprav', cislo: '1', klic, koho: env.id('2'), id: null, del: true},
      {a: 'tym-uprav', cislo: '1', klic, koho: env.id('2'), id: null, del: false, start: 'x', end: null},
      {a: 'tym-uprav', cislo: '1', klic, koho: env.id('2'), id: 'abcd', del: false, start: T0 - HOD, end: T0},  // chybí u
    ];
    for (const b of spatne) {
      const r = await env.volej(b);
      assert.equal(r.status, 400, JSON.stringify(b).slice(0, 120));
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('profil: založení a přihlášení', () => {
  test('založení uloží jen otisk PINu, druhé založení téhož čísla vrátí 409', async () => {
    const env = prostredi();
    const r = await env.volej({a: 'zaloz', cislo: '777', pin: '4321'});
    assert.equal(r.status, 200);
    assert.equal(typeof r.body.klic, 'string');
    assert.ok(r.body.klic.length >= 40);
    const p = env.profil('777');
    assert.equal(JSON.stringify(p).includes('4321'), false, 'PIN nesmí být v databázi čitelně');
    assert.equal(JSON.stringify(p).includes(r.body.klic), false, 'klíč nesmí být v databázi čitelně');
    assert.equal(p.silny, false);
    assert.equal(p.tym, null);
    assert.deepEqual(p.limit, {d: '2026-12-17', n: 0});
    assert.equal(Object.keys(p.klice).length, 1);

    const znovu = await env.volej({a: 'zaloz', cislo: '777', pin: '9999'});
    assert.deepEqual([znovu.status, znovu.body], [409, {ok: false}]);
    assert.deepEqual(env.profil('777').pin, p.pin, 'PIN se nesmí přepsat');

    await env.zaloz('778', '123456');
    assert.equal(env.profil('778').silny, true);
  });

  test('souběžné založení stejného čísla: jeden uspěje, druhý dostane 409', async () => {
    const env = prostredi();
    const [a, b] = await Promise.all([
      env.volej({a: 'zaloz', cislo: '42', pin: '1111'}),
      env.volej({a: 'zaloz', cislo: '42', pin: '2222'}),
    ]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    const vitez = a.status === 200 ? '1111' : '2222';
    assert.equal((await env.volej({a: 'prihlas', cislo: '42', pin: vitez})).status, 200);
    assert.equal(env.db.dej('pichacky/_zakladani').celkem, 1, 'brzda se smí započítat jen jednou');
  });

  test('brzda zakládání: 60 profilů za hodinu, další hodinu zase jde', async () => {
    const env = prostredi(Date.UTC(2026, 11, 17, 7, 0));
    for (let i = 0; i < 60; i++) await env.zaloz(`10${i}`, '1234');
    const r = await env.volej({a: 'zaloz', cislo: '200', pin: '1234'});
    assert.deepEqual([r.status, r.body], [429, {ok: false}]);
    assert.equal(env.profil('200'), undefined);
    env.posun(HOD);
    await env.zaloz('200', '1234');
  });

  test('brzda zakládání: nejvýš 1000 profilů celkem', async () => {
    const env = prostredi();
    env.db.poloz('pichacky/_zakladani', {hodina: 0, n: 0, celkem: 999});
    assert.equal((await env.volej({a: 'zaloz', cislo: '4', pin: '1234'})).status, 200);
    const r = await env.volej({a: 'zaloz', cislo: '5', pin: '1234'});
    assert.equal(r.status, 429);
  });

  test('přihlášení neexistujícího čísla vrátí 404 {novy}, profil nevznikne', async () => {
    const env = prostredi();
    const r = await env.volej({a: 'prihlas', cislo: '31337', pin: '1234'});
    assert.deepEqual([r.status, r.body], [404, {novy: true}]);
    assert.equal(env.profil('31337'), undefined);
  });

  test('přihlášení vydá nový klíč, starý dál platí; slabý → silný podle délky PINu', async () => {
    const env = prostredi();
    const k1 = await env.zaloz('5', '123456');
    env.db.uprav(`pichacky/${env.id('5')}`, {silny: false});
    const k2 = await env.prihlas('5', '123456');
    assert.notEqual(k1, k2);
    assert.equal((await env.sync('5', k1)).status, 200);
    assert.equal((await env.sync('5', k2)).status, 200);
    assert.equal(env.profil('5').silny, true, 'přihlášení dlouhým PINem povýší starý profil na silný');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('špatný PIN a zámek', () => {
  test('5 chyb zamkne na 15 min, během zámku nepomůže ani správný PIN a pokusy se nepočítají', async () => {
    const env = prostredi();
    await env.zaloz('9', '1234');
    const zbyva = [];
    for (let i = 0; i < 4; i++) {
      const r = await env.volej({a: 'prihlas', cislo: '9', pin: '0000'});
      assert.equal(r.status, 403);
      zbyva.push(r.body.zbyva);
    }
    assert.deepEqual(zbyva, [4, 3, 2, 1]);
    const paty = await env.volej({a: 'prihlas', cislo: '9', pin: '0000'});
    assert.deepEqual([paty.status, paty.body], [403, {zbyva: 0, zamcenoDo: T0 + 15 * MIN}]);

    env.posun(14 * MIN);
    const zamceno = await env.volej({a: 'prihlas', cislo: '9', pin: '1234'});
    assert.deepEqual([zamceno.status, zamceno.body], [423, {zamcenoDo: T0 + 15 * MIN}]);
    await env.volej({a: 'prihlas', cislo: '9', pin: '0000'});
    assert.equal(env.profil('9').chyb, 5, 'pokus během zámku se nepočítá');

    env.nastav(T0 + 15 * MIN);
    const ok = await env.volej({a: 'prihlas', cislo: '9', pin: '1234'});
    assert.equal(ok.status, 200);
    assert.equal(env.profil('9').chyb, 0);
    assert.equal(env.profil('9').zamcenoDo, 0);
  });

  test('zámek se zdvojuje (15 → 30 → 60 min) a strop je 24 h', async () => {
    const env = prostredi();
    await env.zaloz('9', '1234');
    const zamkni = async () => {
      let r;
      for (let i = 0; i < 5; i++) r = await env.volej({a: 'prihlas', cislo: '9', pin: '0000'});
      return r;
    };
    let r = await zamkni();
    assert.equal(r.body.zamcenoDo - env.ted(), 15 * MIN);
    env.posun(15 * MIN);
    const sesta = await env.volej({a: 'prihlas', cislo: '9', pin: '0000'});
    assert.equal(sesta.body.zbyva, 4, 'po zámku zase 5 pokusů');
    for (let i = 0; i < 3; i++) await env.volej({a: 'prihlas', cislo: '9', pin: '0000'});
    r = await env.volej({a: 'prihlas', cislo: '9', pin: '0000'});
    assert.equal(r.body.zamcenoDo - env.ted(), 30 * MIN);
    env.posun(30 * MIN);
    r = await zamkni();
    assert.equal(r.body.zamcenoDo - env.ted(), 60 * MIN);

    env.db.uprav(`pichacky/${env.id('9')}`, {chyb: 39, zamcenoDo: 0});
    r = await env.volej({a: 'prihlas', cislo: '9', pin: '0000'});
    assert.equal(r.body.zamcenoDo - env.ted(), DEN, '15 min · 2^7 by bylo 32 h, strop je 24 h');
  });

  test('souběžné chybné PINy se všechny započítají (transakce)', async () => {
    const env = prostredi();
    await env.zaloz('9', '1234');
    const rs = await Promise.all([1, 2, 3].map(() => env.volej({a: 'prihlas', cislo: '9', pin: '0000'})));
    assert.deepEqual(rs.map((r) => r.status), [403, 403, 403]);
    assert.deepEqual(rs.map((r) => r.body.zbyva).sort(), [2, 3, 4]);
    assert.equal(env.profil('9').chyb, 3);
  });

  test('změna PINu z počítače (klíč správy) chce starý PIN a chyby se počítají do zámku', async () => {
    const env = prostredi();
    await env.zaloz('9', '123456');
    const ks = await env.prihlas('9', '123456', true);
    assert.equal((await env.volej({a: 'pin', cislo: '9', klic: ks, pin: '654321'})).status, 400);
    const chyba = await env.volej({a: 'pin', cislo: '9', klic: ks, pin: '654321', stary: '111111'});
    assert.deepEqual([chyba.status, chyba.body], [403, {zbyva: 4}]);
    const ok = await env.volej({a: 'pin', cislo: '9', klic: ks, pin: '654321', stary: '123456'});
    assert.equal(ok.status, 200);
    assert.equal(env.profil('9').chyb, 0);
    assert.equal((await env.volej({a: 'prihlas', cislo: '9', pin: '123456'})).status, 403);
    await env.prihlas('9', '654321');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('klíče zařízení, změna PINu, odhlášení', () => {
  test('nejvýš 10 klíčů: jedenácté přihlášení vytlačí nejdéle nepoužitý', async () => {
    const env = prostredi();
    const k0 = await env.zaloz('5', '1234');
    const klice = [];
    for (let i = 1; i <= 10; i++) { env.posun(1000); klice.push(await env.prihlas('5', '1234')); }
    assert.equal(Object.keys(env.profil('5').klice).length, 10);
    assert.equal((await env.sync('5', k0)).status, 401, 'nejstarší klíč vypadl');
    for (const k of klice) assert.equal((await env.sync('5', k)).status, 200);
  });

  test('používaný klíč se nevytlačí (čas použití se obnovuje nejvýš jednou za hodinu)', async () => {
    const env = prostredi();
    const k0 = await env.zaloz('5', '1234');
    env.posun(2 * HOD);
    assert.equal((await env.sync('5', k0)).status, 200);
    assert.equal(Object.values(env.profil('5').klice)[0], T0 + 2 * HOD);
    env.posun(10 * MIN);
    await env.sync('5', k0);
    assert.equal(Object.values(env.profil('5').klice)[0], T0 + 2 * HOD, 'do hodiny se čas použití nepřepisuje');
    for (let i = 0; i < 10; i++) { env.posun(1000); await env.prihlas('5', '1234'); }
    // k0 byl použit dřív než všechny nové klíče, takže stejně vypadne: ověřujeme, že vypadl právě jeden
    assert.equal(Object.keys(env.profil('5').klice).length, 10);
  });

  test('klíč správy propadne po 30 dnech nepoužívání, klíč telefonu ne', async () => {
    const env = prostredi();
    const kt = await env.zaloz('5', '123456');
    const ks = await env.prihlas('5', '123456', true);
    env.posun(29 * DEN);
    assert.equal((await env.volej({a: 'tym', cislo: '5', klic: ks})).status, 200, 'použití obnoví platnost');
    env.posun(29 * DEN);
    assert.equal((await env.volej({a: 'tym', cislo: '5', klic: ks})).status, 200);
    env.posun(31 * DEN);
    assert.equal((await env.volej({a: 'tym', cislo: '5', klic: ks})).status, 401);
    assert.equal((await env.sync('5', kt)).status, 200);
  });

  test('vice: jiný telefon použitý do 30 dnů ano, přihlášení na stránce správce ne', async () => {
    const env = prostredi();
    const k1 = await env.zaloz('5', '123456');
    assert.equal((await env.sync('5', k1)).body.vice, false);
    await env.prihlas('5', '123456', true);
    assert.equal((await env.sync('5', k1)).body.vice, false, 'klíč správy se nepočítá');
    const k2 = await env.prihlas('5', '123456');
    assert.equal((await env.sync('5', k1)).body.vice, true);
    assert.equal((await env.sync('5', k2)).body.vice, true);
    env.posun(31 * DEN);
    assert.equal((await env.sync('5', k1)).body.vice, false, 'telefon nepoužitý 30 dní se nepočítá');
  });

  test('změna PINu z telefonu zneplatní ostatní klíče, vlastní zůstane', async () => {
    const env = prostredi();
    const kA = await env.zaloz('5', '1234');
    const kB = await env.prihlas('5', '1234');
    const kS = await env.prihlas('5', '1234', true);
    const r = await env.volej({a: 'pin', cislo: '5', klic: kA, pin: '987654'});
    assert.equal(r.status, 200);
    assert.equal((await env.sync('5', kA)).status, 200);
    assert.equal((await env.sync('5', kB)).status, 401);
    assert.equal((await env.volej({a: 'tym', cislo: '5', klic: kS})).status, 401);
    assert.equal(env.profil('5').silny, true);
    assert.equal((await env.volej({a: 'prihlas', cislo: '5', pin: '1234'})).status, 403);
  });

  test('odhlášení smaže jen svůj klíč; neplatný klíč je taky 200', async () => {
    const env = prostredi();
    const kA = await env.zaloz('5', '1234');
    const kB = await env.prihlas('5', '1234');
    assert.deepEqual((await env.volej({a: 'odhlas', cislo: '5', klic: kA})).body, {ok: true});
    assert.equal((await env.sync('5', kA)).status, 401);
    assert.equal((await env.sync('5', kB)).status, 200);
    const r = await env.volej({a: 'odhlas', cislo: '5', klic: 'nesmysl'});
    assert.deepEqual([r.status, r.body], [200, {ok: true}]);
    const n = await env.volej({a: 'odhlas', cislo: '404', klic: 'nesmysl'});
    assert.deepEqual([n.status, n.body], [200, {ok: true}]);
  });

  test('neexistující a cizí číslo vrací stejnou odpověď (nic neprozradí)', async () => {
    const env = prostredi();
    const k = await env.zaloz('1000', '123456');
    await env.volej({a: 'tym-zaloz', cislo: '1000', klic: k, nazev: S('T'), jmeno: S('A')});
    const akce = [
      {a: 'sync', zmeny: [R('abcd', T0 - HOD, T0, T0)]},
      {a: 'sync', zmeny: [], od: null},
      {a: 'tym'},
      {a: 'tym-prehled', mesic: '2026-12'},
      {a: 'tym-nahled', kod: 'ABCDEFGH'},
      {a: 'tym-odejdi'},
      {a: 'tym-kod'},
      {a: 'pin', pin: '1234'},
      {a: 'tym-clen', koho: env.id('1000'), jmeno: S('X')},
    ];
    for (const x of akce) {
      const cizi = await env.volej({...x, cislo: '1000', klic: 'cizi-klic'});
      const neni = await env.volej({...x, cislo: '9999', klic: 'cizi-klic'});
      assert.deepEqual([cizi.status, cizi.body], [neni.status, neni.body], x.a);
      assert.equal(cizi.status, 401, x.a);
    }
    assert.equal(env.radekDb('1000', 'abcd'), undefined);
    assert.equal(env.profil('9999'), undefined);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('synchronizace', () => {
  test('nový záznam: uloží se s čitelnými poli v pražském čase a vrátí se', async () => {
    const env = prostredi();
    const k = await env.zaloz('5', '1234');
    const z = R('r1abc', T0 - HOD, T0 + 30 * MIN, T0);
    const r = await env.sync('5', k, [z]);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.odmitnuto, []);
    assert.deepEqual(r.body.radky, [{id: 'r1abc', start: z.start, end: z.end, est: false, del: false, u: T0, up: null}]);
    assert.equal(r.body.dalsi, false);
    assert.deepEqual(r.body.od, {s: T0 - MIN, id: ''}, 'poslední stránka: kurzor o minutu zpět');
    const d = env.radekDb('5', 'r1abc');
    assert.equal(d.den, '2026-12-17');
    assert.equal(d.zacatek, '7:00');
    assert.equal(d.konec, '8:30');
    assert.equal(d.hodin, 1.5);
    assert.equal(d.s, T0);
    assert.equal(d.zalozeno, T0);
    assert.equal(d.up, null);
    assert.deepEqual(env.profil('5').limit, {d: '2026-12-17', n: 1});
  });

  test('běžící měření (end null) a smazaný řádek mají v konzoli prázdná čitelná pole', async () => {
    const env = prostredi();
    const k = await env.zaloz('5', '1234');
    await env.sync('5', k, [R('bezi', T0 - HOD, null, T0), R('smaz', T0 - 3 * HOD, T0 - 2 * HOD, T0, {del: true})]);
    const b = env.radekDb('5', 'bezi'), s = env.radekDb('5', 'smaz');
    assert.deepEqual([b.zacatek, b.konec, b.hodin], ['7:00', null, null]);
    assert.deepEqual([s.den, s.zacatek, s.konec, s.hodin, s.del], [null, null, null, null, true]);
  });

  test('ztracená odpověď: opakovaný stejný požadavek je idempotentní (nic nepřepíše, nepočítá do stropu)', async () => {
    const env = prostredi();
    const k = await env.zaloz('5', '1234');
    const zmeny = [R('aaaa', T0 - 2 * HOD, T0 - HOD, T0 - HOD), R('bbbb', T0 - HOD, null, T0)];
    const prvni = await env.sync('5', k, zmeny);
    env.posun(20 * 1000);
    const druhy = await env.sync('5', k, zmeny);
    assert.equal(druhy.status, 200);
    assert.deepEqual(druhy.body.radky, prvni.body.radky);
    assert.equal(env.radekDb('5', 'aaaa').s, T0, 'řádek se znovu nezapsal');
    assert.equal(env.profil('5').limit.n, 2);
  });

  test('novější u vyhrává, starší změna se vrátí jako novější verze ze serveru', async () => {
    const env = prostredi();
    const k = await env.zaloz('5', '1234');
    await env.sync('5', k, [R('aaaa', T0 - 2 * HOD, T0 - HOD, T0)]);
    env.posun(MIN);
    // druhý telefon má starší verzi téhož řádku
    const stara = await env.sync('5', k, [R('aaaa', T0 - 2 * HOD, T0 - 30 * MIN, T0 - 1000)], {s: T0 + 1, id: 'zzzz'});
    assert.deepEqual(stara.body.radky, [{id: 'aaaa', start: T0 - 2 * HOD, end: T0 - HOD, est: false, del: false, u: T0, up: null}],
      'novější verze se vrátí, i když je za kurzorem');
    assert.equal(env.radekDb('5', 'aaaa').end, T0 - HOD);
    const nova = await env.sync('5', k, [R('aaaa', T0 - 2 * HOD, T0 - 30 * MIN, T0 + 1000)]);
    assert.equal(nova.status, 200);
    const d = env.radekDb('5', 'aaaa');
    assert.equal(d.end, T0 - 30 * MIN);
    assert.equal(d.up, 'r', 'změna konce uloženého řádku je ruční oprava');
    assert.equal(env.zmeny('5').length, 0, 'mimo tým se historie oprav nepíše');
  });

  test('u z budoucnosti (rozhozené hodiny telefonu) se ořízne na čas serveru', async () => {
    const env = prostredi();
    const k = await env.zaloz('5', '1234');
    await env.sync('5', k, [R('aaaa', T0 - HOD, T0, T0 + 4 * MIN), R('bbbb', T0 - HOD, T0, T0 + 10 * MIN)]);
    assert.equal(env.radekDb('5', 'aaaa').u, T0 + 4 * MIN, 'do 5 min tolerance');
    assert.equal(env.radekDb('5', 'bbbb').u, T0, 'za tolerancí oříznuto');
  });

  test('neplatné a staré řádky (bez u) se odmítnou, platné ve stejné dávce projdou', async () => {
    const env = prostredi();
    const k = await env.zaloz('5', '1234');
    const {u, ...bezU} = R('staryx', T0 - HOD, T0, 1);
    const r = await env.sync('5', k, [
      bezU,
      R('ABCD', T0 - HOD, T0, T0),                         // velká písmena v id
      R('konec', T0 - HOD, T0 - 2 * HOD, T0),              // konec před začátkem
      R('dlouhy', T0 - 8 * DEN, T0, T0),                   // delší než 7 dní
      R('budouc', T0 + 2 * DEN, null, T0),                 // začátek víc než den v budoucnosti
      R('pravek', Date.UTC(2019, 0, 1), null, T0),         // před rokem 2020
      R('nulau', T0 - HOD, T0, 0),
      {...R('bezend', T0 - HOD, T0, T0), end: undefined},
      {...R('estxx', T0 - HOD, T0, T0), est: 'ne'},
      'nesmysl',
      R('dobry', T0 - HOD, T0, T0),
    ]);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.odmitnuto, ['staryx', 'ABCD', 'konec', 'dlouhy', 'budouc', 'pravek', 'nulau', 'bezend', 'estxx', null]);
    assert.deepEqual(ids(r.body.radky), ['dobry']);
  });

  test('strop 2000 zápisů na profil a pražský den', async () => {
    const env = prostredi();
    const k = await env.zaloz('5', '1234');
    env.db.uprav(`pichacky/${env.id('5')}`, {limit: {d: '2026-12-17', n: 1999}});
    const nad = await env.sync('5', k, [R('aaaa', T0 - HOD, T0, T0), R('bbbb', T0 - HOD, T0, T0)]);
    assert.deepEqual([nad.status, nad.body], [429, {ok: false}]);
    assert.equal(env.radekDb('5', 'aaaa'), undefined, 'nad stropem se nezapíše nic z dávky');
    assert.equal((await env.sync('5', k, [R('aaaa', T0 - HOD, T0, T0)])).status, 200);
    assert.equal(env.profil('5').limit.n, 2000);
    assert.equal((await env.sync('5', k, [])).status, 200, 'čtení bez zápisu jde i na stropu');
    // pražská půlnoc: 17. 12. 23:00 UTC = 18. 12. 0:00 v Praze
    env.nastav(Date.UTC(2026, 11, 17, 23, 0));
    assert.equal((await env.sync('5', k, [R('cccc', T0, T0 + HOD, env.ted())])).status, 200);
    assert.deepEqual(env.profil('5').limit, {d: '2026-12-18', n: 1});
  });

  test('dávka 200 změn projde, 201 je 400', async () => {
    const env = prostredi();
    const k = await env.zaloz('5', '1234');
    const zmeny = Array.from({length: 200}, (_, i) => R(`r${String(i).padStart(4, '0')}`, T0 - DEN + i * MIN, T0 - DEN + i * MIN + 30000, T0));
    const r = await env.sync('5', k, zmeny);
    assert.equal(r.status, 200);
    assert.equal(r.body.radky.length, 200);
    assert.equal(env.profil('5').limit.n, 200);
  });

  test('stránkování: 600 řádků projde po 500 bez ztrát a duplicit (i se shodným s)', async () => {
    const env = prostredi();
    const k = await env.zaloz('5', '1234');
    const S1 = T0 - 10 * MIN, S2 = T0 - 5 * MIN;
    for (let i = 0; i < 600; i++) {
      const id = `r${String(i).padStart(4, '0')}`;
      env.db.poloz(`pichacky/${env.id('5')}/zaznamy/${id}`, {start: T0 - DEN, end: null, est: false, del: false, u: 1, s: i < 300 ? S1 : S2, up: null});
    }
    const a = await env.sync('5', k);
    assert.equal(a.body.radky.length, 500);
    assert.equal(a.body.dalsi, true);
    assert.deepEqual(a.body.od, {s: S2, id: 'r0499'});
    const b = await env.sync('5', k, [], a.body.od);
    assert.equal(b.body.dalsi, false);
    assert.equal(b.body.radky.length, 100);
    const vse = [...a.body.radky, ...b.body.radky].map((r) => r.id);
    assert.equal(new Set(vse).size, 600);
    assert.deepEqual(b.body.od, {s: S2 - MIN, id: ''});
  });

  test('změna z jiného zařízení se dostane přes kurzor; kurzor bez id čte od s včetně', async () => {
    const env = prostredi();
    const kA = await env.zaloz('5', '1234');
    const kB = await env.prihlas('5', '1234');
    const a1 = await env.sync('5', kA, [R('aaaa', T0 - HOD, T0, T0)]);
    env.posun(5 * MIN);
    await env.sync('5', kB, [R('bbbb', T0, null, env.ted())]);
    env.posun(5 * MIN);
    const a2 = await env.sync('5', kA, [], a1.body.od);
    assert.ok(ids(a2.body.radky).includes('bbbb'), 'řádek z druhého telefonu dorazí');
    // minutový překryv kurzoru: vlastní řádek zapsaný do minuty před kurzorem chodí znovu (záměr, ať neuteče souběh)
    assert.ok(ids(a2.body.radky).includes('aaaa'));
    const a3 = await env.sync('5', kA, [], {s: T0 + 1, id: ''});
    assert.deepEqual(ids(a3.body.radky), ['bbbb'], 'za kurzorem jen novější');
    const a4 = await env.sync('5', kA, [], {s: T0, id: ''});
    assert.deepEqual(ids(a4.body.radky), ['aaaa', 'bbbb'], 's == od.s se vrací');
    const a5 = await env.sync('5', kA, [], {s: T0, id: 'aaaa'});
    assert.deepEqual(ids(a5.body.radky), ['bbbb'], 'kurzor s id: (s, id) se už nevrací');
  });

  test('výpadek uprostřed dávky: chyba databáze vrátí 500 a nezapíše nic (transakce je celá, nebo nic)', async () => {
    const env = prostredi();
    const k = await env.zaloz('5', '1234');
    env.db.predCommitem = async () => { throw Object.assign(new Error('UNAVAILABLE'), {code: 'unavailable'}); };
    const chyba = console.error;
    console.error = () => {};
    try {
      const r = await env.sync('5', k, [R('aaaa', T0 - HOD, T0, T0), R('bbbb', T0, null, T0)]);
      assert.deepEqual([r.status, r.body], [500, {ok: false}]);
    } finally { console.error = chyba; env.db.predCommitem = null; }
    assert.equal(env.radekDb('5', 'aaaa'), undefined);
    const znovu = await env.sync('5', k, [R('aaaa', T0 - HOD, T0, T0), R('bbbb', T0, null, T0)]);
    assert.deepEqual(ids(znovu.body.radky), ['aaaa', 'bbbb']);
  });

  test('změna během synchronizace: souběžný zápis jiného telefonu se transakcí neztratí', async () => {
    const env = prostredi();
    const kA = await env.zaloz('5', '1234');
    const kB = await env.prihlas('5', '1234');
    const [a, b] = await Promise.all([
      env.sync('5', kA, [R('aaaa', T0 - HOD, T0, T0)]),
      env.sync('5', kB, [R('bbbb', T0, null, T0)]),
    ]);
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    assert.ok(env.radekDb('5', 'aaaa') && env.radekDb('5', 'bbbb'));
    assert.equal(env.profil('5').limit.n, 2, 'oba zápisy se započítaly do stropu');
  });

  test('smazání čerstvého začátku (Vrátit do 2 min) není oprava, pozdější smazání ano', async () => {
    const env = prostredi();
    const k = await env.zaloz('5', '1234');
    await env.sync('5', k, [R('aaaa', T0, null, T0), R('bbbb', T0 - HOD, T0 - 30 * MIN, T0)]);
    env.posun(MIN);
    await env.sync('5', k, [R('aaaa', T0, null, env.ted(), {del: true})]);
    assert.equal(env.radekDb('5', 'aaaa').up, null);
    env.posun(5 * MIN);
    await env.sync('5', k, [R('bbbb', T0 - HOD, T0 - 30 * MIN, env.ted(), {del: true})]);
    assert.equal(env.radekDb('5', 'bbbb').up, 'r');
  });

  test('ukončení skenem není oprava, konec doplněný o víc než hodinu později ano', async () => {
    const env = prostredi();
    const k = await env.zaloz('5', '1234');
    await env.sync('5', k, [R('aaaa', T0, null, T0), R('bbbb', T0, null, T0)]);
    env.nastav(T0 + 8 * HOD);
    // sken: konec = teď, kdy = teď
    await env.sync('5', k, [R('aaaa', T0, T0 + 8 * HOD, env.ted(), {kdy: env.ted()})]);
    assert.equal(env.radekDb('5', 'aaaa').up, null);
    // ruční doplnění: konec 9:00, ale zapsaný v 16:00
    await env.sync('5', k, [R('bbbb', T0, T0 + HOD, env.ted(), {kdy: env.ted()})]);
    assert.equal(env.radekDb('5', 'bbbb').up, 'r');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('tým: založení, náhled, připojení', () => {
  test('založení týmu: správce, kód, od = 1. den měsíce v Praze', async () => {
    const env = prostredi(TN);
    const k = await env.zaloz('1000', '123456');
    const r = await env.volej({a: 'tym-zaloz', cislo: '1000', klic: k, nazev: S('Dílna'), jmeno: S('Adam'), tel: S('1000'), tid: 'dilna00000000001'});
    assert.equal(r.status, 200);
    assert.match(r.body.kod, /^[A-HJKMNP-Z2-9]{8}$/);
    const tid = env.profil('1000').tym;
    assert.equal(r.body.tid, tid);
    assert.equal(tid, 'dilna00000000001', 'tid od klienta');
    const t = await env.volej({a: 'tym', cislo: '1000', klic: k});
    assert.deepEqual(t.body, {tym: {tid, nazev: S('Dílna'), jmeno: S('Adam'), od: OD_LISTOPAD, spravce: true, spravci: [S('Adam')],
      spravciId: [env.id('1000')], ja: env.id('1000'), kontrola: KONTROLA}},
      'šifrové texty se vrací beze změny');
    assert.deepEqual(env.db.dej(`pichacky/_tymy/seznam/${tid}`), {v: 2, nazev: S('Dílna'), kod: r.body.kod, zalozeno: TN, kontrola: KONTROLA,
      spravci: [env.id('1000')], clenove: {[env.id('1000')]: {jmeno: S('Adam'), tel: S('1000'), od: OD_LISTOPAD, do: null, poradi: 1}}});
    assert.equal(env.profil('1000').tymuZalozil, 1);
    assert.deepEqual(env.db.dej(`pichacky/_kody/seznam/${r.body.kod}`), {tid});
    const znovu = await env.volej({a: 'tym-zaloz', cislo: '1000', klic: k, nazev: S('Druhý'), jmeno: S('Adam')});
    assert.deepEqual([znovu.status, znovu.body], [409, {nazev: S('Dílna'), tid}]);
    // cizí tid (už existující tým) nejde zabrat
    const k2 = await env.zaloz('1001', '123456');
    const cizi = await env.volej({a: 'tym-zaloz', cislo: '1001', klic: k2, nazev: S('Únos'), jmeno: S('Eva'), tid});
    assert.deepEqual([cizi.status, cizi.body], [409, {obsazeno: true}]);
    assert.equal(env.db.dej(`pichacky/_tymy/seznam/${tid}`).nazev, S('Dílna'));
    assert.equal(env.profil('1001').tym, null);
  });

  test('slabý PIN (méně než 6 číslic) nemůže založit tým: 412', async () => {
    const env = prostredi(TN);
    const k = await env.zaloz('3000', '1234');
    const r = await env.volej({a: 'tym-zaloz', cislo: '3000', klic: k, nazev: S('T'), jmeno: S('A')});
    assert.deepEqual([r.status, r.body], [412, {pin: true}]);
    assert.equal(env.profil('3000').tym, null);
  });

  test('bez týmu: akce tym vrací tym null, správcovské akce 403', async () => {
    const env = prostredi();
    const k = await env.zaloz('5', '123456');
    assert.deepEqual((await env.volej({a: 'tym', cislo: '5', klic: k})).body, {tym: null});
    assert.equal((await prehled(env, '5', k, '2026-12')).status, 403);
    assert.equal((await env.volej({a: 'tym-kod', cislo: '5', klic: k})).status, 403);
    assert.deepEqual((await env.volej({a: 'tym-odejdi', cislo: '5', klic: k})).body, {ok: true});
  });

  test('náhled ukáže tým a kdo hodiny uvidí, nic nezmění; připojení je idempotentní', async () => {
    const env = prostredi(TN);
    const kA = await env.zaloz('1000', '123456');
    const {body: {kod}} = await env.volej({a: 'tym-zaloz', cislo: '1000', klic: kA, nazev: S('Dílna'), jmeno: S('Adam')});
    env.nastav(T0);
    const kB = await env.zaloz('2000', '1234');
    const n = await env.volej({a: 'tym-nahled', cislo: '2000', klic: kB, kod});
    const tid = env.profil('1000').tym;
    assert.deepEqual([n.status, n.body], [200, {tid, nazev: S('Dílna'), spravci: [S('Adam')], spravciId: [env.id('1000')], ja: env.id('2000'),
      kontrola: KONTROLA, od: Date.UTC(2026, 10, 30, 23, 0)}]);
    assert.equal(env.profil('2000').tym, null);
    assert.deepEqual(Object.keys(env.db.dej(`pichacky/_tymy/seznam/${tid}`).clenove), [env.id('1000')]);

    const p1 = await env.volej({a: 'tym-pripoj', cislo: '2000', klic: kB, kod, jmeno: S('Božena'), tel: S('2000')});
    assert.deepEqual([p1.status, p1.body], [200, {ok: true, tid}]);
    assert.deepEqual(env.db.dej(`pichacky/_tymy/seznam/${tid}`).clenove[env.id('2000')], {jmeno: S('Božena'), tel: S('2000'), od: Date.UTC(2026, 10, 30, 23, 0), do: null, poradi: 2});
    const pred = env.db.dej(`pichacky/_tymy/seznam/${tid}`);
    env.posun(DEN);
    const p2 = await env.volej({a: 'tym-pripoj', cislo: '2000', klic: kB, kod, jmeno: S('Jiné jméno')});
    assert.deepEqual([p2.status, p2.body], [200, {ok: true, tid}]);
    assert.deepEqual(env.db.dej(`pichacky/_tymy/seznam/${tid}`), pred, 'opakované připojení tým nemění');
    const nahledClena = await env.volej({a: 'tym-nahled', cislo: '2000', klic: kB, kod});
    assert.equal(nahledClena.body.muj, true);
    assert.deepEqual((await env.volej({a: 'tym', cislo: '2000', klic: kB})).body.tym,
      {tid, nazev: S('Dílna'), jmeno: S('Božena'), od: Date.UTC(2026, 10, 30, 23, 0), spravce: false, spravci: [S('Adam')],
        spravciId: [env.id('1000')], ja: env.id('2000'), kontrola: KONTROLA});
  });

  test('člen jiného týmu se kódem nepřipojí: 409 s názvem svého týmu', async () => {
    const env = prostredi(TN);
    const {kod} = await tym(env);
    const k3 = await env.zaloz('3000', '654321');
    await env.volej({a: 'tym-zaloz', cislo: '3000', klic: k3, nazev: S('Sklad'), jmeno: S('Cyril')});
    for (const a of ['tym-nahled', 'tym-pripoj']) {
      const r = await env.volej({a, cislo: '3000', klic: k3, kod, jmeno: S('Cyril')});
      assert.deepEqual([r.status, r.body], [409, {nazev: S('Sklad'), tid: env.profil('3000').tym}], a);
    }
    const tid = env.profil('1000').tym;
    assert.equal(env.db.dej(`pichacky/_tymy/seznam/${tid}`).clenove[env.id('3000')], undefined);
  });

  test('neexistující kód 404, 20 pokusů za hodinu, pak 429 (i pro platný kód)', async () => {
    const env = prostredi(TN);
    const {kod} = await tym(env);
    const k = await env.zaloz('3000', '1234');
    const r = await env.volej({a: 'tym-nahled', cislo: '3000', klic: k, kod: 'ABCDEFGH'});
    assert.deepEqual([r.status, r.body], [404, {ok: false}]);
    for (let i = 0; i < 19; i++) await env.volej({a: 'tym-nahled', cislo: '3000', klic: k, kod: 'ABCDEFGH'});
    const stop = await env.volej({a: 'tym-pripoj', cislo: '3000', klic: k, kod, jmeno: S('C')});
    assert.equal(stop.status, 429);
    env.posun(HOD);
    assert.equal((await env.volej({a: 'tym-pripoj', cislo: '3000', klic: k, kod, jmeno: S('C')})).status, 200);
  });

  test('nový kód týmu zneplatní starý', async () => {
    const env = prostredi(TN);
    const {kA, kod} = await tym(env);
    const r = await env.volej({a: 'tym-kod', cislo: '1000', klic: kA});
    assert.equal(r.status, 200);
    assert.notEqual(r.body.kod, kod);
    const k = await env.zaloz('3000', '1234');
    assert.equal((await env.volej({a: 'tym-nahled', cislo: '3000', klic: k, kod})).status, 404);
    assert.equal((await env.volej({a: 'tym-nahled', cislo: '3000', klic: k, kod: r.body.kod})).status, 200);
    assert.equal(env.db.dej(`pichacky/_kody/seznam/${kod}`), undefined);
  });

  test('tým bez správce: připojení vrátí 409 {bezSpravce}', async () => {
    const env = prostredi(TN);
    const k = await env.zaloz('1000', '123456');
    const {body: {kod}} = await env.volej({a: 'tym-zaloz', cislo: '1000', klic: k, nazev: S('T'), jmeno: S('A')});
    assert.deepEqual((await env.volej({a: 'tym-odejdi', cislo: '1000', klic: k})).body, {ok: true}, 'jediný člen smí odejít');
    const k2 = await env.zaloz('2000', '1234');
    const r = await env.volej({a: 'tym-pripoj', cislo: '2000', klic: k2, kod, jmeno: S('B')});
    assert.deepEqual([r.status, r.body], [409, {bezSpravce: true}]);
  });

  test('strop: 3 založené týmy na profil (odchod ho nesníží)', async () => {
    const env = prostredi(TN);
    const k = await env.zaloz('1000', '123456');
    for (let i = 0; i < 3; i++) {
      assert.equal((await env.volej({a: 'tym-zaloz', cislo: '1000', klic: k, nazev: S(`T${i}`), jmeno: S('A')})).status, 200);
      await env.volej({a: 'tym-odejdi', cislo: '1000', klic: k});
      env.posun(HOD);
    }
    const r = await env.volej({a: 'tym-zaloz', cislo: '1000', klic: k, nazev: S('T4'), jmeno: S('A')});
    assert.equal(r.status, 429);
  });

  test('strop: 200 týmů celkem', async () => {
    const env = prostredi(TN);
    const k = await env.zaloz('1000', '123456'), k2 = await env.zaloz('1001', '123456');
    env.db.poloz('pichacky/_zakladani', {...env.db.dej('pichacky/_zakladani'), tymu: 199});
    assert.equal((await env.volej({a: 'tym-zaloz', cislo: '1000', klic: k, nazev: S('T1'), jmeno: S('A')})).status, 200);
    assert.equal((await env.volej({a: 'tym-zaloz', cislo: '1001', klic: k2, nazev: S('T2'), jmeno: S('B')})).status, 429);
  });

  test('plný tým (100 aktivních členů): 409 {plny}', async () => {
    const env = prostredi(TN);
    const {kod} = await tym(env);
    const tid = env.profil('1000').tym, t = env.db.dej(`pichacky/_tymy/seznam/${tid}`);
    for (let i = 0; i < 98; i++) t.clenove[`9${i}`] = {jmeno: S(`C${i}`), od: OD_LISTOPAD, do: null};
    env.db.poloz(`pichacky/_tymy/seznam/${tid}`, t);
    const k = await env.zaloz('3000', '1234');
    const r = await env.volej({a: 'tym-pripoj', cislo: '3000', klic: k, kod, jmeno: S('C')});
    assert.deepEqual([r.status, r.body], [409, {plny: true}]);
    assert.equal(env.profil('3000').tym, null);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('tým: správce, bývalý člen, poslední správce', () => {
  test('poslední správce nemůže odejít ani se odebrat, dokud jsou v týmu další', async () => {
    const env = prostredi();
    const {kA, kB} = await tym(env);
    const odchod = await env.volej({a: 'tym-odejdi', cislo: '1000', klic: kA});
    assert.deepEqual([odchod.status, odchod.body], [409, {posledni: true}]);
    for (const x of [{spravce: false}, {odeber: true}]) {
      const r = await env.volej({a: 'tym-clen', cislo: '1000', klic: kA, koho: env.id('1000'), ...x});
      assert.deepEqual([r.status, r.body], [409, {posledni: true}], JSON.stringify(x));
    }
    // povýšení člena se slabým PINem nejde
    const slaby = await env.volej({a: 'tym-clen', cislo: '1000', klic: kA, koho: env.id('2000'), spravce: true});
    assert.deepEqual([slaby.status, slaby.body], [412, {pin: true, koho: env.id('2000')}]);
    // po změně PINu na 6 číslic jde, pak smí původní správce odejít
    assert.equal((await env.volej({a: 'pin', cislo: '2000', klic: kB, pin: '246810'})).status, 200);
    assert.equal((await env.volej({a: 'tym-clen', cislo: '1000', klic: kA, koho: env.id('2000'), spravce: true})).status, 200);
    assert.equal((await env.volej({a: 'tym-odejdi', cislo: '1000', klic: kA})).status, 200);
    assert.deepEqual((await env.volej({a: 'tym', cislo: '2000', klic: kB})).body.tym.spravci, [S('Božena')]);
    assert.equal(env.profil('1000').tym, null);
    assert.equal((await prehled(env, '1000', kA, '2026-12')).status, 403, 'bývalý správce už přehled nevidí');
  });

  test('správce se slabým PINem nedostane přehled ani nic neopraví (412); starý profil stačí přihlásit', async () => {
    const env = prostredi();
    const {kA} = await tym(env);
    assert.equal((await prehled(env, '1000', kA, '2026-12')).status, 200);
    const p = env.profil('1000');
    delete p.silny;                     // profil z doby před polem `silny`
    env.db.poloz(`pichacky/${env.id('1000')}`, p);
    const r = await prehled(env, '1000', kA, '2026-12');
    assert.deepEqual([r.status, r.body], [412, {pin: true}]);
    const u = await env.volej({a: 'tym-uprav', cislo: '1000', klic: kA, koho: env.id('2000'), id: null, del: false, start: T0 - 2 * HOD, end: T0 - HOD});
    assert.equal(u.status, 412);
    await env.prihlas('1000', '123456');
    assert.equal((await prehled(env, '1000', kA, '2026-12')).status, 200);
    // zkrácení PINu na 4 číslice z telefonu správce opět zablokuje
    await env.volej({a: 'pin', cislo: '1000', klic: kA, pin: '1234'});
    assert.equal((await prehled(env, '1000', kA, '2026-12')).status, 412);
  });

  test('člen nesmí správcovské akce (403)', async () => {
    const env = prostredi();
    const {kB} = await tym(env);
    assert.equal((await prehled(env, '2000', kB, '2026-12')).status, 403);
    assert.equal((await env.volej({a: 'tym-kod', cislo: '2000', klic: kB})).status, 403);
    assert.equal((await env.volej({a: 'tym-clen', cislo: '2000', klic: kB, koho: env.id('2000'), spravce: true})).status, 403);
    assert.equal((await env.volej({a: 'tym-uprav', cislo: '2000', klic: kB, koho: env.id('1000'), id: null, del: false, start: T0 - 2 * HOD, end: T0 - HOD})).status, 403);
  });

  test('bývalý člen: správce čte jen řádky od..do, opravovat je nemůže (409 byvaly)', async () => {
    const env = prostredi(Date.UTC(2026, 11, 2, 12, 0));
    const {kA, kB} = await tym(env);
    const listopad = Date.UTC(2026, 10, 20, 7, 0), rijen = Date.UTC(2026, 9, 20, 7, 0);
    await env.sync('2000', kB, [R('nov1', listopad, listopad + 8 * HOD, env.ted()), R('rij1', rijen, rijen + 8 * HOD, env.ted()),
      R('pro1', Date.UTC(2026, 11, 1, 7, 0), Date.UTC(2026, 11, 1, 15, 0), env.ted())]);
    env.nastav(Date.UTC(2026, 11, 5, 12, 0));
    const odchod = env.ted();
    assert.equal((await env.volej({a: 'tym-odejdi', cislo: '2000', klic: kB})).status, 200);
    env.nastav(Date.UTC(2026, 11, 12, 12, 0));
    await env.sync('2000', kB, [R('pro10', Date.UTC(2026, 11, 10, 7, 0), Date.UTC(2026, 11, 10, 15, 0), env.ted())]);

    const pro = await prehled(env, '1000', kA, '2026-12');
    const b = radkyClena(pro, '2000', env);
    assert.equal(b.do, odchod);
    assert.deepEqual(b.radky.map((r) => r.id), ['pro1'], 'řádek po odchodu správce nevidí');
    assert.deepEqual(radkyClena(await prehled(env, '1000', kA, '2026-11'), '2000', env).radky.map((r) => r.id), ['nov1']);
    assert.deepEqual(radkyClena(await prehled(env, '1000', kA, '2026-10'), '2000', env).radky, [], 'před připojením nic');

    const oprava = await env.volej({a: 'tym-uprav', cislo: '1000', klic: kA, koho: env.id('2000'), id: 'pro1', u: env.radekDb('2000', 'pro1').u,
      del: false, start: Date.UTC(2026, 11, 1, 7, 0), end: Date.UTC(2026, 11, 1, 14, 0)});
    assert.deepEqual([oprava.status, oprava.body], [409, {byvaly: true}]);
    const hist = await env.volej({a: 'tym-historie', cislo: '1000', klic: kA, koho: env.id('2000'), id: 'pro10'});
    assert.equal(hist.status, 404, 'historie řádku po odchodu je skrytá');
    assert.equal((await env.volej({a: 'tym-historie', cislo: '1000', klic: kA, koho: env.id('2000'), id: 'pro1'})).status, 200);
  });

  test('návrat bývalého člena: nové od = 1. den aktuálního měsíce, staré záznamy správce neuvidí', async () => {
    const env = prostredi(Date.UTC(2026, 10, 20, 12, 0));
    const {kA, kB, kod} = await tym(env);
    const listopad = Date.UTC(2026, 10, 18, 7, 0), prosinec = Date.UTC(2026, 11, 10, 7, 0);
    await env.sync('2000', kB, [R('nov1', listopad, listopad + 8 * HOD, env.ted())]);
    assert.equal((await env.volej({a: 'tym-odejdi', cislo: '2000', klic: kB})).status, 200);
    // mimo tým (prosinec), pak návrat v lednu
    env.nastav(Date.UTC(2026, 11, 12, 12, 0));
    await env.sync('2000', kB, [R('pro1', prosinec, prosinec + 8 * HOD, env.ted())]);
    env.nastav(Date.UTC(2027, 0, 15, 12, 0));
    const OD_LEDEN = Date.UTC(2026, 11, 31, 23, 0); // 1. 1. 2027 0:00 v Praze
    const n = await env.volej({a: 'tym-nahled', cislo: '2000', klic: kB, kod});
    const tid = env.profil('1000').tym;
    assert.deepEqual([n.status, n.body], [200, {tid, nazev: S('Dílna'), spravci: [S('Adam')], spravciId: [env.id('1000')], ja: env.id('2000'),
      kontrola: KONTROLA, od: OD_LEDEN}], 'náhled ukáže stejné od jako připojení');
    assert.equal((await env.volej({a: 'tym-pripoj', cislo: '2000', klic: kB, kod, jmeno: S('Božena')})).status, 200);
    assert.deepEqual(env.db.dej(`pichacky/_tymy/seznam/${tid}`).clenove[env.id('2000')], {jmeno: S('Božena'), tel: S('tel'), od: OD_LEDEN, do: null, poradi: 3});
    assert.equal((await env.volej({a: 'tym', cislo: '2000', klic: kB})).body.tym.od, OD_LEDEN);
    assert.deepEqual(radkyClena(await prehled(env, '1000', kA, '2026-12'), '2000', env).radky, [], 'doba mimo tým je skrytá');
    assert.deepEqual(radkyClena(await prehled(env, '1000', kA, '2026-11'), '2000', env).radky, [], 'staré období se zahodilo');
  });

  test('nový majitel čísla po smazání nezdědí staré od v týmu, kde byl předchozí majitel bývalým členem', async () => {
    const env = prostredi(Date.UTC(2026, 10, 20, 12, 0));
    const {kA, kB, kod} = await tym(env);
    assert.equal((await env.volej({a: 'tym-odejdi', cislo: '2000', klic: kB})).status, 200);
    assert.equal((await env.volej({a: 'smaz', cislo: '2000', klic: kB, pin: '1234'})).status, 200);
    env.nastav(Date.UTC(2027, 0, 15, 12, 0));
    const kN = await env.zaloz('2000', '5678');
    const stary = Date.UTC(2026, 10, 25, 7, 0); // zpětně zadaný řádek z doby předchozího majitele
    await env.sync('2000', kN, [R('cizi', stary, stary + 8 * HOD, env.ted())]);
    assert.equal((await env.volej({a: 'tym-pripoj', cislo: '2000', klic: kN, kod, jmeno: S('Nový')})).status, 200);
    assert.equal((await env.volej({a: 'tym', cislo: '2000', klic: kN})).body.tym.od, Date.UTC(2026, 11, 31, 23, 0));
    assert.deepEqual(radkyClena(await prehled(env, '1000', kA, '2026-11'), '2000', env).radky, []);
  });

  test('odebrání člena správcem: profil člena ztratí tým, záznamy do odchodu zůstanou vidět', async () => {
    const env = prostredi();
    const {kA, kB} = await tym(env);
    const r = await env.volej({a: 'tym-clen', cislo: '1000', klic: kA, koho: env.id('2000'), odeber: true});
    assert.equal(r.status, 200);
    assert.equal(env.profil('2000').tym, null);
    assert.deepEqual((await env.volej({a: 'tym', cislo: '2000', klic: kB})).body, {tym: null});
    assert.equal(radkyClena(await prehled(env, '1000', kA, '2026-12'), '2000', env).do, T0);
  });

  test('přejmenování člena: server uloží šifrový text beze změny, čitelné ani příliš dlouhé jméno nevezme', async () => {
    const env = prostredi();
    const {kA} = await tym(env);
    const r = await env.volej({a: 'tym-clen', cislo: '1000', klic: kA, koho: env.id('2000'), jmeno: S('Zdeněk Novák')});
    assert.equal(r.status, 200);
    const tid = env.profil('1000').tym;
    assert.equal(env.db.dej(`pichacky/_tymy/seznam/${tid}`).clenove[env.id('2000')].jmeno, S('Zdeněk Novák'));
    for (const jmeno of ['Zdeněk Novák', 'A'.repeat(241), S('x') + '/']) {
      const x = await env.volej({a: 'tym-clen', cislo: '1000', klic: kA, koho: env.id('2000'), jmeno});
      assert.equal(x.status, 400, jmeno.slice(0, 20));
    }
    const presne = await env.volej({a: 'tym-clen', cislo: '1000', klic: kA, koho: env.id('2000'), jmeno: 'A'.repeat(240)});
    assert.equal(presne.status, 200, '240 znaků projde');
  });

  test('cizí tým: správce nevidí ani neopraví člověka, který u něj nikdy nebyl (404)', async () => {
    const env = prostredi();
    const {kA} = await tym(env);
    const k3 = await env.zaloz('3000', '654321');
    const {body: {kod}} = await env.volej({a: 'tym-zaloz', cislo: '3000', klic: k3, nazev: S('Sklad'), jmeno: S('Cyril')});
    const k4 = await env.zaloz('4000', '1234');
    await env.volej({a: 'tym-pripoj', cislo: '4000', klic: k4, kod, jmeno: S('Dana')});
    await env.sync('4000', k4, [R('cizi', T0 - 3 * HOD, T0 - 2 * HOD, T0)]);
    const u = env.radekDb('4000', 'cizi').u;
    const pokusy = [
      {a: 'tym-uprav', koho: env.id('4000'), id: 'cizi', u, del: false, start: T0 - 3 * HOD, end: T0 - HOD},
      {a: 'tym-uprav', koho: env.id('4000'), id: 'cizi', u, del: true},
      {a: 'tym-uprav', koho: env.id('4000'), id: null, del: false, start: T0 - 5 * HOD, end: T0 - 4 * HOD},
      {a: 'tym-historie', koho: env.id('4000'), id: 'cizi'},
      {a: 'tym-clen', koho: env.id('4000'), jmeno: S('X')},
      {a: 'tym-clen', koho: env.id('4000'), odeber: true},
      {a: 'tym-clen', koho: env.id('4000'), spravce: true},
    ];
    for (const x of pokusy) {
      const r = await env.volej({...x, cislo: '1000', klic: kA});
      assert.deepEqual([r.status, r.body], [404, {ok: false}], JSON.stringify(x));
    }
    assert.equal(env.radekDb('4000', 'cizi').end, T0 - 2 * HOD);
    const pr = await prehled(env, '1000', kA, '2026-12');
    assert.deepEqual(pr.body.clenove.map((c) => c.id).sort(), [env.id('1000'), env.id('2000')].sort());
    assert.equal(env.profil('4000').tym, env.db.dej(`pichacky/_kody/seznam/${kod}`).tid);
  });

  test('neexistující řádek a neexistující člen: stejná odpověď 404', async () => {
    const env = prostredi();
    const {kA} = await tym(env);
    const a = await env.volej({a: 'tym-historie', cislo: '1000', klic: kA, koho: env.id('2000'), id: 'neniaa'});
    const b = await env.volej({a: 'tym-historie', cislo: '1000', klic: kA, koho: env.id('9999'), id: 'neniaa'});
    assert.deepEqual([a.status, a.body], [404, {ok: false}]);
    assert.deepEqual([b.status, b.body], [404, {ok: false}]);
  });

  test('klíč správy: použití v týmu obnoví jeho čas a zachová zápis akce (limit)', async () => {
    const env = prostredi();
    await tym(env);
    const ks = await env.prihlas('1000', '123456', true);
    env.posun(2 * HOD);
    const r = await env.volej({a: 'tym-uprav', cislo: '1000', klic: ks, koho: env.id('2000'), id: null, del: false, start: T0, end: T0 + HOD});
    assert.equal(r.status, 200);
    const p = env.profil('1000');
    assert.equal(Object.values(p.kliceSpravy)[0], T0 + 2 * HOD);
    assert.equal(p.limit.n, 1);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('tým: opravy správce (tym-uprav) a synchronizace telefonu', () => {
  test('správce založí řádek kolegovi: telefon ho dostane (up s) a vznikne historie', async () => {
    const env = prostredi(T0 + 10 * HOD);
    const {kA, kB} = await tym(env);
    const start = T0, end = T0 + 8 * HOD;
    const r = await env.volej({a: 'tym-uprav', cislo: '1000', klic: kA, koho: env.id('2000'), id: null, del: false, start, end});
    assert.equal(r.status, 200);
    const {id} = r.body.radek;
    assert.match(id, /^[a-z0-9]{16}$/);
    assert.deepEqual(r.body.radek, {id, start, end, est: false, del: false, u: env.ted(), up: 's'});
    const s = await env.sync('2000', kB);
    assert.deepEqual(s.body.radky, [r.body.radek]);
    const h = await env.volej({a: 'tym-historie', cislo: '1000', klic: kA, koho: env.id('2000'), id});
    assert.deepEqual(h.body, {zmeny: [{kdo: S('Adam'), kdoId: env.id('1000'), kdy: env.ted(), pred: null, po: {start, end, est: false, del: false}}]});
    assert.equal(env.profil('1000').limit.n, 1, 'zápis se počítá správci');
  });

  test('chybné časy od správce: konec, budoucnost, délka, období (400 {duvod})', async () => {
    const env = prostredi(T0 + 10 * HOD);
    const {kA} = await tym(env);
    const pripady = [
      [{start: T0, end: T0}, 'konec'],
      [{start: T0, end: T0 - MIN}, 'konec'],
      [{start: T0, end: null}, 'konec'],                       // nový řádek nesmí být otevřený
      [{start: T0, end: T0 + 11 * HOD}, 'budoucnost'],
      [{start: T0 - 2 * DEN, end: T0 - 2 * DEN + 25 * HOD}, 'delka'],
      [{start: OD_LISTOPAD - HOD, end: OD_LISTOPAD + HOD}, 'obdobi'],
    ];
    for (const [casy, duvod] of pripady) {
      const r = await env.volej({a: 'tym-uprav', cislo: '1000', klic: kA, koho: env.id('2000'), id: null, del: false, ...casy});
      assert.deepEqual([r.status, r.body], [400, {duvod}], duvod);
    }
    assert.deepEqual(env.db.dejVsechny(`pichacky/${env.id('2000')}/zaznamy`), {});
  });

  test('překryv: 422 se začátkem kolize, navazující řádek projde, běžící měření taky blokuje', async () => {
    const env = prostredi(T0 + 10 * HOD);
    const {kA, kB} = await tym(env);
    await env.sync('2000', kB, [R('ranni', T0, T0 + 8 * HOD, T0 + 8 * HOD)]);
    const uprav = (start, end) => env.volej({a: 'tym-uprav', cislo: '1000', klic: kA, koho: env.id('2000'), id: null, del: false, start, end});
    const kolize = await uprav(T0 + 7 * HOD, T0 + 9 * HOD);
    assert.deepEqual([kolize.status, kolize.body], [422, {s: {start: T0, end: T0 + 8 * HOD}}]);
    const obali = await uprav(T0 - HOD, T0 + 9 * HOD);
    assert.equal(obali.status, 422);
    assert.equal((await uprav(T0 + 8 * HOD, T0 + 9 * HOD)).status, 200, 'navazuje přesně na konec');
    assert.equal((await uprav(T0 - HOD, T0)).status, 200, 'končí přesně na začátku');
    // stejná minuta (sekundy správce nevidí) je kolize
    assert.equal((await uprav(T0 + 9 * HOD - 30000, T0 + 9 * HOD + 30 * MIN)).status, 422);
    // běžící měření zabírá čas do teď
    await env.sync('2000', kB, [R('bezi', T0 + 9 * HOD + 30 * MIN, null, env.ted())]);
    assert.equal((await uprav(T0 + 9 * HOD + 40 * MIN, T0 + 9 * HOD + 50 * MIN)).status, 422);
    // smazaný řádek nepřekáží
    await env.sync('2000', kB, [R('ranni', T0, T0 + 8 * HOD, env.ted(), {del: true})]);
    assert.equal((await uprav(T0 + HOD, T0 + 2 * HOD)).status, 200);
  });

  test('zapomenuté měření (otevřené přes 14 h) je jen bod a nepřekáží celou dobu', async () => {
    const env = prostredi(T0 + 20 * HOD);
    const {kA, kB} = await tym(env);
    await env.sync('2000', kB, [R('zapom', T0, null, T0)]);
    const r = await env.volej({a: 'tym-uprav', cislo: '1000', klic: kA, koho: env.id('2000'), id: null, del: false, start: T0 + HOD, end: T0 + 2 * HOD});
    assert.equal(r.status, 200);
  });

  test('souběh dvou správců nad stejnou verzí řádku: jeden 200, druhý 409 s aktuálním řádkem', async () => {
    const env = prostredi(T0 + 10 * HOD);
    const {kA, kB, kod} = await tym(env);
    const k3 = await env.zaloz('3000', '654321');
    await env.volej({a: 'tym-pripoj', cislo: '3000', klic: k3, kod, jmeno: S('Cyril')});
    assert.equal((await env.volej({a: 'tym-clen', cislo: '1000', klic: kA, koho: env.id('3000'), spravce: true})).status, 200);
    await env.sync('2000', kB, [R('radek', T0, T0 + 8 * HOD, T0 + 8 * HOD)]);
    const u = env.radekDb('2000', 'radek').u;
    const opakovani = env.db.stats.opakovani;
    const [a, c] = await Promise.all([
      env.volej({a: 'tym-uprav', cislo: '1000', klic: kA, koho: env.id('2000'), id: 'radek', u, del: false, start: T0, end: T0 + 7 * HOD}),
      env.volej({a: 'tym-uprav', cislo: '3000', klic: k3, koho: env.id('2000'), id: 'radek', u, del: false, start: T0, end: T0 + 6 * HOD}),
    ]);
    assert.deepEqual([a.status, c.status].sort(), [200, 409]);
    assert.ok(env.db.stats.opakovani > opakovani, 'souběh se opravdu potkal v transakci');
    const vitez = a.status === 200 ? a : c, porazeny = a.status === 200 ? c : a;
    assert.deepEqual(porazeny.body, {radek: vitez.body.radek}, '409 vrátí verzi vítěze');
    assert.equal(env.radekDb('2000', 'radek').end, vitez.body.radek.end);
    assert.equal(env.zmeny('2000').length, 1, 'jen jedna oprava v historii');
  });

  test('souběh: dva správci zakládají překrývající se řádky naráz, projde jen jeden (422)', async () => {
    const env = prostredi(T0 + 10 * HOD);
    const {kA, kod} = await tym(env);
    const k3 = await env.zaloz('3000', '654321');
    await env.volej({a: 'tym-pripoj', cislo: '3000', klic: k3, kod, jmeno: S('Cyril')});
    await env.volej({a: 'tym-clen', cislo: '1000', klic: kA, koho: env.id('3000'), spravce: true});
    const [a, c] = await Promise.all([
      env.volej({a: 'tym-uprav', cislo: '1000', klic: kA, koho: env.id('2000'), id: null, del: false, start: T0, end: T0 + 4 * HOD}),
      env.volej({a: 'tym-uprav', cislo: '3000', klic: k3, koho: env.id('2000'), id: null, del: false, start: T0 + HOD, end: T0 + 5 * HOD}),
    ]);
    assert.deepEqual([a.status, c.status].sort(), [200, 422]);
    assert.equal(Object.keys(env.db.dejVsechny(`pichacky/${env.id('2000')}/zaznamy`)).length, 1);
  });

  test('souběh: telefon (vychází z původní verze) a oprava správce naráz — nic se tiše neztratí', async () => {
    for (const poradi of [0, 1]) {
      const env = prostredi(T0 + 10 * HOD);
      const {kA, kB} = await tym(env);
      await env.sync('2000', kB, [R('radek', T0, T0 + 8 * HOD, T0 + 8 * HOD)]);
      const u = T0 + 8 * HOD;
      const sprava = () => env.volej({a: 'tym-uprav', cislo: '1000', klic: kA, koho: env.id('2000'), id: 'radek', u, del: false, start: T0, end: T0 + 7 * HOD});
      const telefon = () => env.sync('2000', kB, [R('radek', T0, T0 + 9 * HOD, env.ted(), {z: u})]);
      const [s, t] = poradi ? await Promise.all([sprava(), telefon()]).then(([s, t]) => [s, t])
        : await Promise.all([telefon(), sprava()]).then(([t, s]) => [s, t]);
      assert.equal(t.status, 200);
      const d = env.radekDb('2000', 'radek');
      if (s.status === 200) assert.equal(d.end, T0 + 7 * HOD, 'oprava správce prošla, telefon ji nepřepsal');
      else {
        assert.equal(s.status, 409);
        assert.equal(d.end, T0 + 9 * HOD);
        assert.equal(s.body.radek.end, T0 + 9 * HOD, 'správce dostal verzi telefonu');
      }
    }
  });

  test('souběh dvou telefonů nad stejným řádkem: vyhraje novější u v libovolném pořadí', async () => {
    const env = prostredi();
    const kA = await env.zaloz('5', '1234');
    const kB = await env.prihlas('5', '1234');
    await env.sync('5', kA, [R('aaaa', T0 - 2 * HOD, null, T0 - 2 * HOD)]);
    await Promise.all([
      env.sync('5', kA, [R('aaaa', T0 - 2 * HOD, T0, T0 + 2000)]),
      env.sync('5', kB, [R('aaaa', T0 - 2 * HOD, T0 - HOD, T0 + 1000)]),
    ]);
    assert.equal(env.radekDb('5', 'aaaa').end, T0);
    assert.equal(env.radekDb('5', 'aaaa').u, T0 + 2000);
  });

  test('stejná oprava znovu (ztracená odpověď) je 200 beze změny; opakované smazání taky', async () => {
    const env = prostredi(T0 + 10 * HOD);
    const {kA, kB} = await tym(env);
    await env.sync('2000', kB, [R('radek', T0, T0 + 8 * HOD, T0 + 8 * HOD)]);
    const u = env.radekDb('2000', 'radek').u;
    const smaz = {a: 'tym-uprav', cislo: '1000', klic: kA, koho: env.id('2000'), id: 'radek', u, del: true};
    const a = await env.volej(smaz);
    assert.equal(a.status, 200);
    assert.equal(a.body.radek.del, true);
    const b = await env.volej({...smaz, u: a.body.radek.u});
    assert.deepEqual([b.status, b.body], [200, {radek: a.body.radek}]);
    assert.equal(env.zmeny('2000').length, 1);
    // stará verze (původní u) po smazání = 409
    assert.equal((await env.volej(smaz)).status, 409);
  });

  test('oprava správce se nepřepíše verzí, kterou telefon ještě neviděl (z)', async () => {
    const env = prostredi(T0 + 10 * HOD);
    const {kA, kB} = await tym(env);
    await env.sync('2000', kB, [R('radek', T0, T0 + 8 * HOD, T0 + 8 * HOD)]);
    const puvodni = env.radekDb('2000', 'radek').u;
    const o = await env.volej({a: 'tym-uprav', cislo: '1000', klic: kA, koho: env.id('2000'), id: 'radek', u: puvodni, del: false, start: T0 + HOD, end: T0 + 8 * HOD});
    assert.equal(o.status, 200);
    env.posun(HOD);
    // offline telefon mezitím ručně posunul konec, vychází z původní verze
    const s = await env.sync('2000', kB, [R('radek', T0, T0 + 9 * HOD, env.ted(), {z: puvodni})]);
    assert.equal(s.status, 200);
    assert.deepEqual(s.body.radky.find((r) => r.id === 'radek'), o.body.radek, 'telefon dostane verzi správce');
    const d = env.radekDb('2000', 'radek');
    assert.deepEqual([d.start, d.end, d.up], [T0 + HOD, T0 + 8 * HOD, 's']);
    // telefon, který opravu viděl (z = u správce), ji přepsat smí
    const s2 = await env.sync('2000', kB, [R('radek', T0 + HOD, T0 + 9 * HOD, env.ted() + 1, {z: o.body.radek.u})]);
    assert.equal(s2.status, 200);
    const d2 = env.radekDb('2000', 'radek');
    assert.deepEqual([d2.end, d2.up], [T0 + 9 * HOD, 'r']);
    const kdo = env.zmeny('2000').map((z) => z.kdo).sort();
    assert.deepEqual(kdo, [env.id('1000'), env.id('2000')].sort(), 'historie: oprava správce i vlastní oprava člena v týmu');
  });

  test('offline telefon ukončí měření, které správce mezitím opravil: projde jen chybějící konec', async () => {
    const env = prostredi(T0 + HOD);
    const {kA, kB} = await tym(env);
    await env.sync('2000', kB, [R('bezi', T0, null, T0)]);
    // správce posune začátek běžícího měření
    const o = await env.volej({a: 'tym-uprav', cislo: '1000', klic: kA, koho: env.id('2000'), id: 'bezi', u: T0, del: false, start: T0 - 30 * MIN, end: null});
    assert.equal(o.status, 200);
    env.nastav(T0 + 8 * HOD);
    // telefon pípne odchod (z = verze před opravou, start je jeho původní)
    const s = await env.sync('2000', kB, [R('bezi', T0, T0 + 8 * HOD, env.ted(), {z: T0, kdy: env.ted()})]);
    assert.equal(s.status, 200);
    const d = env.radekDb('2000', 'bezi');
    assert.deepEqual([d.start, d.end, d.up], [T0 - 30 * MIN, T0 + 8 * HOD, 's'], 'začátek od správce, konec z telefonu');
    assert.ok(d.u > o.body.radek.u);
    assert.deepEqual(s.body.radky.find((r) => r.id === 'bezi'), {id: 'bezi', start: T0 - 30 * MIN, end: T0 + 8 * HOD, est: false, del: false, u: d.u, up: 's'});
  });

  test('starý klient bez z: rozhoduje kurzor, bez něj vyhraje správce', async () => {
    const env = prostredi(T0 + 10 * HOD);
    const {kA, kB} = await tym(env);
    await env.sync('2000', kB, [R('radek', T0, T0 + 8 * HOD, T0 + 8 * HOD)]);
    const o = await env.volej({a: 'tym-uprav', cislo: '1000', klic: kA, koho: env.id('2000'), id: 'radek', u: T0 + 8 * HOD, del: false, start: T0, end: T0 + 7 * HOD});
    assert.equal(o.status, 200);
    const sAdmin = env.radekDb('2000', 'radek').s;
    env.posun(HOD);
    const bez = await env.sync('2000', kB, [R('radek', T0, T0 + 9 * HOD, env.ted())]);
    assert.equal(bez.status, 200);
    assert.equal(env.radekDb('2000', 'radek').end, T0 + 7 * HOD, 'bez kurzoru se oprava správce nepřepíše');
    // kurzor v minutovém překryvu: verze mohla vzniknout souběžně se stažením → pořád neviděná
    await env.sync('2000', kB, [R('radek', T0, T0 + 9 * HOD, env.ted() + 1)], {s: sAdmin - 1, id: ''});
    assert.equal(env.radekDb('2000', 'radek').end, T0 + 7 * HOD);
    // kurzor za opravou správce: telefon ji viděl, jeho novější změna vyhraje
    await env.sync('2000', kB, [R('radek', T0, T0 + 9 * HOD, env.ted() + 2)], {s: sAdmin, id: ''});
    assert.equal(env.radekDb('2000', 'radek').end, T0 + 9 * HOD);
  });

  test('odhad konce (est) potvrzený telefonem je oprava, uložení odhadu ne', async () => {
    const env = prostredi(T0 + 20 * HOD);
    const {kB} = await tym(env);
    await env.sync('2000', kB, [R('zapom', T0, null, T0)]);
    await env.sync('2000', kB, [R('zapom', T0, T0 + 8 * HOD, env.ted(), {est: true})]);
    assert.equal(env.radekDb('2000', 'zapom').up, null);
    env.posun(MIN);
    await env.sync('2000', kB, [R('zapom', T0, T0 + 8 * HOD, env.ted())]);
    assert.equal(env.radekDb('2000', 'zapom').up, 'r');
    assert.equal(env.zmeny('2000').length, 1);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('přehled týmu: hranice měsíce v Praze', () => {
  test('zima (UTC+1): 1. 12. 0:30 patří do prosince, 30. 11. 23:30 do listopadu; přelom roku', async () => {
    const env = prostredi(Date.UTC(2027, 0, 2, 8, 0));
    const {kA, kB} = await tym(env);
    await env.sync('2000', kB, [
      R('pro1', Date.UTC(2026, 10, 30, 23, 30), Date.UTC(2026, 11, 1, 0, 30), env.ted()),   // 1. 12. 0:30–1:30
      R('lis30', Date.UTC(2026, 10, 30, 22, 30), Date.UTC(2026, 10, 30, 23, 0), env.ted()), // 30. 11. 23:30–24:00
      R('pro31', Date.UTC(2026, 11, 31, 22, 30), Date.UTC(2026, 11, 31, 23, 30), env.ted()),// 31. 12. 23:30
      R('led1', Date.UTC(2026, 11, 31, 23, 0), Date.UTC(2027, 0, 1, 1, 0), env.ted()),      // 1. 1. 0:00 přesně
    ]);
    assert.equal(env.radekDb('2000', 'pro1').den, '2026-12-01');
    assert.equal(env.radekDb('2000', 'pro1').zacatek, '0:30');
    const ids = async (m) => radkyClena(await prehled(env, '1000', kA, m), '2000', env).radky.map((r) => r.id);
    assert.deepEqual(await ids('2026-11'), ['lis30']);
    assert.deepEqual(await ids('2026-12'), ['pro1', 'pro31']);
    assert.deepEqual(await ids('2027-01'), ['led1']);
  });

  test('léto (UTC+2): 1. 7. 0:30 patří do července, 30. 6. 23:30 do června', async () => {
    const env = prostredi(Date.UTC(2026, 7, 3, 8, 0));
    env.nastav(Date.UTC(2026, 5, 10, 8, 0));
    const kA = await env.zaloz('1000', '123456');
    await env.volej({a: 'tym-zaloz', cislo: '1000', klic: kA, nazev: S('Léto'), jmeno: S('Adam')});
    assert.equal(radkyClena(await prehled(env, '1000', kA, '2026-06'), '1000', env).od, Date.UTC(2026, 4, 31, 22, 0), 'od = 1. 6. 0:00 SELČ');
    env.nastav(Date.UTC(2026, 7, 3, 8, 0));
    await env.sync('1000', kA, [
      R('cer30', Date.UTC(2026, 5, 30, 21, 30), Date.UTC(2026, 5, 30, 21, 59), env.ted()), // 30. 6. 23:30
      R('cec1', Date.UTC(2026, 5, 30, 22, 30), Date.UTC(2026, 5, 30, 23, 0), env.ted()),   // 1. 7. 0:30
      R('cec31', Date.UTC(2026, 6, 31, 21, 30), Date.UTC(2026, 6, 31, 21, 45), env.ted()), // 31. 7. 23:30
      R('srp1', Date.UTC(2026, 6, 31, 22, 0), Date.UTC(2026, 6, 31, 23, 0), env.ted()),    // 1. 8. 0:00
    ]);
    assert.deepEqual([env.radekDb('1000', 'cec1').den, env.radekDb('1000', 'cec1').zacatek], ['2026-07-01', '0:30']);
    const ids = async (m) => radkyClena(await prehled(env, '1000', kA, m), '1000', env).radky.map((r) => r.id);
    assert.deepEqual(await ids('2026-06'), ['cer30']);
    assert.deepEqual(await ids('2026-07'), ['cec1', 'cec31']);
    assert.deepEqual(await ids('2026-08'), ['srp1']);
  });

  test('přehled: běžící měření z minulého měsíce se ukáže s příznakem mimo, smazané ne', async () => {
    const env = prostredi(Date.UTC(2026, 11, 1, 6, 0));
    const {kA, kB} = await tym(env);
    await env.sync('2000', kB, [
      R('bezi', Date.UTC(2026, 10, 30, 20, 0), null, env.ted()),
      R('smaz', Date.UTC(2026, 11, 1, 1, 0), Date.UTC(2026, 11, 1, 2, 0), env.ted(), {del: true}),
    ]);
    const r = await prehled(env, '1000', kA, '2026-12');
    assert.equal(r.status, 200);
    assert.equal(r.body.nazev, S('Dílna'));
    assert.equal(r.body.ja, env.id('1000'));
    assert.equal(r.body.tid, env.profil('1000').tym);
    assert.equal(r.body.kontrola, KONTROLA);
    assert.equal(r.body.ted, env.ted());
    const b = radkyClena(r, '2000', env);
    assert.deepEqual(b.radky, [{id: 'bezi', start: Date.UTC(2026, 10, 30, 20, 0), end: null, est: false, u: env.ted(), up: null, mimo: true}]);
    assert.deepEqual([b.jmeno, b.tel, b.spravce, b.do, b.od], [S('Božena'), S('tel'), false, null, OD_LISTOPAD]);
    assert.equal(b.cislo, undefined, 'telefonní číslo server nemá, vrací jen pseudonym');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Akce `smaz` (smazání profilu z appky): transakce odchodu z týmu + značka {mazani}, pak docisti() po dávkách.
describe('smazání profilu (akce smaz)', () => {
  const smaz = (env, cislo, klic, pin) => env.volej({a: 'smaz', cislo, klic, pin});
  const zbytek = (env, cislo) => Object.keys(env.db.dejVsechny(`pichacky/${env.id(cislo)}`));
  // Naplní profil záznamy a historií oprav přímo v DB (jako by přišly synchronizací)
  function napln(env, cislo, zaznamu, zmen = 0) {
    for (let i = 0; i < zaznamu; i++) {
      const s = T0 - (i + 1) * HOD;
      env.db.poloz(`pichacky/${env.id(cislo)}/zaznamy/r${String(i).padStart(5, '0')}`, {start: s, end: s + 30 * MIN, est: false, del: false, u: s, s, up: null, zalozeno: s});
    }
    for (let i = 0; i < zmen; i++) env.db.poloz(`pichacky/${env.id(cislo)}/zmeny/z${String(i).padStart(5, '0')}`, {zaznam: 'r00000', kdo: env.id(cislo), kdy: T0, pred: null, po: null});
  }
  // Tichý console.error (smaz ho píše při výpadku docisti)
  async function tise(fn) {
    const puvodni = console.error;
    console.error = () => {};
    try { return await fn(); } finally { console.error = puvodni; }
  }

  test('úspěch bez týmu: profil, zaznamy i zmeny jsou pryč', async () => {
    const env = prostredi();
    const k = await env.zaloz('5', '1234');
    assert.equal((await env.sync('5', k, [R('aaaa', T0 - HOD, T0 - 30 * MIN, T0)])).status, 200);
    napln(env, '5', 10, 3);
    const r = await smaz(env, '5', k, '1234');
    assert.deepEqual([r.status, r.body], [200, {ok: true}]);
    assert.equal(env.profil('5'), undefined);
    assert.deepEqual(env.db.dejVsechny(`pichacky/${env.id('5')}`), {});
  });

  test('přes 400 záznamů: víc dávek, žádná transakce nad 500 zápisů, vše smazáno', async () => {
    const env = prostredi();
    const k = await env.zaloz('5', '1234');
    napln(env, '5', 1234, 450);
    env.db.stats.maxZapisuTx = 0;
    const pred = env.db.stats.transakci;
    const r = await smaz(env, '5', k, '1234');
    assert.equal(r.status, 200);
    assert.deepEqual(env.db.dejVsechny(`pichacky/${env.id('5')}`), {});
    assert.equal(env.profil('5'), undefined);
    assert.ok(env.db.stats.maxZapisuTx <= 500, `nejvíc zápisů v transakci: ${env.db.stats.maxZapisuTx}`);
    // 1 transakce značky + ceil(1234/400)=4 + ceil(450/400)=2 dávky + závěrečná (profil)
    assert.ok(env.db.stats.transakci - pred >= 1 + 4 + 2 + 1, `transakcí: ${env.db.stats.transakci - pred}`);
  });

  test('401 se stejnou odpovědí: cizí číslo, neexistující číslo, cizí klíč, klíč správy, už smazaný profil', async () => {
    const env = prostredi();
    const kA = await env.zaloz('5', '123456');
    const kB = await env.zaloz('6', '1234');
    const kS = await env.prihlas('5', '123456', true);
    const pripady = [
      ['6', kA, '1234'],      // klíč čísla 5 na číslo 6 (správný PIN čísla 6)
      ['7', kA, '123456'],    // neexistující číslo
      ['5', 'cizi-klic', '123456'],
      ['5', kS, '123456'],    // klíč správy
    ];
    for (const [c, k, pin] of pripady) {
      const r = await smaz(env, c, k, pin);
      assert.deepEqual([r.status, r.body], [401, {ok: false}], `${c}`);
    }
    // cizí klíč se špatným PINem chybu PINu nepočítá
    assert.equal((await smaz(env, '5', 'cizi-klic', '9999')).status, 401);
    assert.equal(env.profil('5').chyb, 0);
    assert.ok(env.profil('5') && env.profil('6'));
    assert.equal(env.profil('7'), undefined);
    // už smazaný
    assert.equal((await smaz(env, '6', kB, '1234')).status, 200);
    const r = await smaz(env, '6', kB, '1234');
    assert.deepEqual([r.status, r.body], [401, {ok: false}]);
    assert.deepEqual(env.db.dejVsechny(`pichacky/${env.id('6')}`), {});
  });

  test('neplatný vstup (bez PINu, krátký PIN, bez klíče) je 400 a nic nesmaže', async () => {
    const env = prostredi();
    const k = await env.zaloz('5', '1234');
    for (const b of [{a: 'smaz', cislo: '5', klic: k}, {a: 'smaz', cislo: '5', klic: k, pin: '12'},
      {a: 'smaz', cislo: '5', pin: '1234'}, {a: 'smaz', cislo: '5', klic: '', pin: '1234'}, {a: 'smaz', cislo: '5', klic: k, pin: 1234}]) {
      const r = await env.volej(b);
      assert.deepEqual([r.status, r.body], [400, {ok: false}], JSON.stringify(b));
    }
    assert.ok(env.profil('5').pin);
  });

  test('špatný PIN: 403 se zbyva, pátý zamkne, pak 423 i se správným PINem; po zámku jde smazat', async () => {
    const env = prostredi();
    const k = await env.zaloz('5', '1234');
    for (let i = 1; i <= 4; i++) {
      const r = await smaz(env, '5', k, '9999');
      assert.deepEqual([r.status, r.body], [403, {zbyva: 5 - i}]);
    }
    const z = await smaz(env, '5', k, '9999');
    assert.equal(z.status, 403);
    assert.equal(z.body.zbyva, 0);
    assert.ok(z.body.zamcenoDo > env.ted());
    const l = await smaz(env, '5', k, '1234');
    assert.deepEqual([l.status, l.body], [423, {zamcenoDo: z.body.zamcenoDo}]);
    // zámek platí i pro přihlášení (sdílený čítač)
    assert.equal((await env.volej({a: 'prihlas', cislo: '5', pin: '1234'})).status, 423);
    assert.ok(env.profil('5').pin, 'profil zůstal');
    env.posun(16 * MIN);
    assert.equal((await smaz(env, '5', k, '1234')).status, 200);
    assert.deepEqual(env.db.dejVsechny(`pichacky/${env.id('5')}`), {});
  });

  test('poslední správce s dalšími členy dostane 409 posledni, nic se nezmění', async () => {
    const env = prostredi();
    const {kA} = await tym(env);
    napln(env, '1000', 3);
    const tid = env.profil('1000').tym, predTym = env.db.dej(`pichacky/_tymy/seznam/${tid}`), predProfil = env.profil('1000');
    const r = await smaz(env, '1000', kA, '123456');
    assert.deepEqual([r.status, r.body], [409, {posledni: true}]);
    assert.deepEqual(env.db.dej(`pichacky/_tymy/seznam/${tid}`), predTym);
    assert.deepEqual(env.profil('1000'), predProfil);
    assert.equal(Object.keys(env.db.dejVsechny(`pichacky/${env.id('1000')}/zaznamy`)).length, 3);
  });

  test('řadový člen: zmizí z clenove (i jméno), tým a kód zůstanou, správce ho v přehledu nevidí', async () => {
    const env = prostredi();
    const {kA, kB, kod} = await tym(env);
    napln(env, '2000', 5, 2);
    const tid = env.profil('2000').tym;
    const r = await smaz(env, '2000', kB, '1234');
    assert.deepEqual([r.status, r.body], [200, {ok: true}]);
    const t = env.db.dej(`pichacky/_tymy/seznam/${tid}`);
    assert.deepEqual(Object.keys(t.clenove), [env.id('1000')]);
    assert.deepEqual(t.spravci, [env.id('1000')]);
    assert.equal(t.kod, kod);
    assert.deepEqual(env.db.dej(`pichacky/_kody/seznam/${kod}`), {tid});
    assert.deepEqual(env.db.dejVsechny(`pichacky/${env.id('2000')}`), {});
    assert.equal(env.profil('2000'), undefined);
    const p = await prehled(env, '1000', kA, '2026-12');
    assert.equal(p.status, 200);
    assert.equal(radkyClena(p, '2000', env), undefined);
  });

  test('druhý správce: smazání ho odebere z clenove i spravci', async () => {
    const env = prostredi();
    const {kB} = await tym(env);
    const tid = env.profil('2000').tym;
    env.db.uprav(`pichacky/_tymy/seznam/${tid}`, {spravci: [env.id('1000'), env.id('2000')]});
    assert.equal((await smaz(env, '2000', kB, '1234')).status, 200);
    const t = env.db.dej(`pichacky/_tymy/seznam/${tid}`);
    assert.deepEqual(t.spravci, [env.id('1000')]);
    assert.deepEqual(Object.keys(t.clenove), [env.id('1000')]);
  });

  test('jediný (aktivní) člen: tým i _kody jsou pryč', async () => {
    const env = prostredi();
    const {kA, kB, kod} = await tym(env);
    const tid = env.profil('1000').tym;
    assert.equal((await env.volej({a: 'tym-odejdi', cislo: '2000', klic: kB})).status, 200);
    const r = await smaz(env, '1000', kA, '123456');
    assert.deepEqual([r.status, r.body], [200, {ok: true}]);
    assert.equal(env.db.dej(`pichacky/_tymy/seznam/${tid}`), undefined);
    assert.equal(env.db.dej(`pichacky/_kody/seznam/${kod}`), undefined);
    assert.deepEqual(env.db.dejVsechny(`pichacky/${env.id('1000')}`), {});
    // kód už nikam nevede
    const kC = await env.zaloz('3000', '1234');
    assert.equal((await env.volej({a: 'tym-pripoj', cislo: '3000', klic: kC, kod, jmeno: S('C')})).status, 404);
  });

  test('po smazání: sync 401, prihlas 404 novy, zaloz dá čistý profil bez historie', async () => {
    const env = prostredi();
    const k = await env.zaloz('5', '1234');
    assert.equal((await env.sync('5', k, [R('aaaa', T0 - HOD, T0 - 30 * MIN, T0)])).status, 200);
    assert.equal((await smaz(env, '5', k, '1234')).status, 200);
    assert.deepEqual([(await env.sync('5', k)).status], [401]);
    const p = await env.volej({a: 'prihlas', cislo: '5', pin: '1234'});
    assert.deepEqual([p.status, p.body], [404, {novy: true}]);
    const k2 = await env.zaloz('5', '5555');
    const s = await env.sync('5', k2);
    assert.equal(s.status, 200);
    assert.deepEqual(s.body.radky, []);
    assert.equal((await env.sync('5', k)).status, 401, 'starý klíč neplatí');
  });

  test('výpadek uprostřed docisti: odpověď 200, značka mazani, číslo volné; zaloz nejdřív dočistí', async () => {
    const env = prostredi();
    const k = await env.zaloz('5', '1234');
    napln(env, '5', 1000, 10);
    let n = 0;
    env.db.predCommitem = async () => { if (++n === 3) throw Object.assign(new Error('výpadek'), {code: 'unavailable'}); };
    const r = await tise(() => smaz(env, '5', k, '1234'));
    env.db.predCommitem = null;
    assert.deepEqual([r.status, r.body], [200, {ok: true}]);
    assert.ok(env.profil('5').mazani, 'značka zůstala');
    assert.deepEqual(Object.keys(env.profil('5')), ['mazani'], 'žádný PIN ani klíče');
    const zbylo = zbytek(env, '5').length;
    assert.ok(zbylo > 0 && zbylo < 1010, `zbylo ${zbylo}`);
    assert.equal((await env.sync('5', k)).status, 401);
    assert.equal((await smaz(env, '5', k, '1234')).status, 401);
    assert.deepEqual((await env.volej({a: 'prihlas', cislo: '5', pin: '1234'})).body, {novy: true});
    // nový majitel
    const k2 = await env.zaloz('5', '7777');
    const p = env.profil('5');
    assert.ok(p.pin && !p.mazani);
    assert.deepEqual(Object.keys(env.db.dejVsechny(`pichacky/${env.id('5')}/zaznamy`)), []);
    assert.deepEqual(Object.keys(env.db.dejVsechny(`pichacky/${env.id('5')}/zmeny`)), []);
    assert.deepEqual((await env.sync('5', k2)).body.radky, []);
  });

  test('souběh: opožděná dávka docisti nesmaže data nového majitele (zaloz + sync mezi čtením a commitem)', async () => {
    const env = prostredi();
    const k = await env.zaloz('5', '1234');
    napln(env, '5', 900);
    let n = 0, uvnitr = false, k2 = null;
    env.db.predCommitem = async (pokus) => {
      if (uvnitr) return;
      // 3. commit = 2. dávka docisti ze smaz: už přečetla profil se značkou a má připravené mazání
      if (++n === 3 && pokus === 1) {
        uvnitr = true;
        try {
          k2 = await env.zaloz('5', '7777');           // dočistí zbytek a založí nový profil
          const s = await env.sync('5', k2, [R('nova', T0 - HOD, T0 - 30 * MIN, T0)]);
          assert.equal(s.status, 200);
        } finally { uvnitr = false; }
      }
    };
    const r = await smaz(env, '5', k, '1234');
    env.db.predCommitem = null;
    assert.equal(r.status, 200);
    const p = env.profil('5');
    assert.ok(k2, 'souběžné založení proběhlo');
    assert.ok(env.db.stats.opakovani > 0, 'opožděná dávka se musela zopakovat');
    assert.ok(p && p.pin && !p.mazani, 'nový profil zůstal');
    assert.deepEqual(Object.keys(env.db.dejVsechny(`pichacky/${env.id('5')}/zaznamy`)), ['nova']);
    assert.deepEqual(ids((await env.sync('5', k2)).body.radky), ['nova']);
  });

  test('souběh přes Promise.all: smaz a zaloz téhož čísla, nový majitel nemá staré záznamy', async () => {
    const env = prostredi();
    const k = await env.zaloz('5', '1234');
    napln(env, '5', 900, 5);
    const [a, b] = await Promise.all([smaz(env, '5', k, '1234'), (async () => {
      // počkat, až smaz položí značku, pak zakládat
      while (!(env.profil('5') || {}).mazani) await new Promise((x) => setImmediate(x));
      return env.volej({a: 'zaloz', cislo: '5', pin: '7777'});
    })()]);
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    const p = env.profil('5');
    assert.ok(p && p.pin && !p.mazani);
    assert.deepEqual(zbytek(env, '5'), []);
    assert.deepEqual((await env.sync('5', b.body.klic)).body.radky, []);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('provoz (přehled provozovatele přes všechny týmy)', () => {
  const provoz = (env, cislo, klic) => env.volej({a: 'provoz', cislo, klic});

  test('bez dokumentu _provoz 403, číslo mimo seznam 403, slabý PIN 412', async () => {
    const env = prostredi();
    const k = await env.zaloz('9000', '123456');
    assert.deepEqual(Object.values(await provoz(env, '9000', k)).slice(0, 2), [403, {ok: false}]);
    env.db.poloz('pichacky/_provoz', {cisla: [env.id('9001')]});
    assert.deepEqual([(await provoz(env, '9000', k)).status, (await provoz(env, '9000', k)).body], [403, {ok: false}]);
    env.db.poloz('pichacky/_provoz', {cisla: 'nic'});
    assert.equal((await provoz(env, '9000', k)).status, 403, 'pole cisla jiného typu');
    const s = await env.zaloz('9001', '1234');
    env.db.poloz('pichacky/_provoz', {cisla: [env.id('9001')]});
    assert.deepEqual([(await provoz(env, '9001', s)).status, (await provoz(env, '9001', s)).body], [412, {pin: true}]);
  });

  test('cizí klíč, neexistující číslo i chybějící klíč nic neprozradí', async () => {
    const env = prostredi();
    const k = await env.zaloz('9000', '123456');
    const cizi = await env.zaloz('9002', '123456');
    env.db.poloz('pichacky/_provoz', {cisla: [env.id('9000'), env.id('8888')]});
    for (const [c, kl] of [['9000', cizi], ['9000', 'spatny'], ['8888', k], ['8888', 'x']]) {
      const r = await provoz(env, c, kl);
      assert.deepEqual([r.status, r.body], [401, {ok: false}], c);
    }
    assert.equal((await env.volej({a: 'provoz', cislo: '9000'})).status, 400);
  });

  test('správná data: dva týmy, otevřené měření, bývalý člen, dlouho, řazení, souhrn', async () => {
    const env = prostredi();
    const {kA, kB} = await tym(env); // Dílna: 1000 Adam (správce), 2000 Božena
    env.nastav(TN + HOD);
    const kC = await env.zaloz('3000', '654321');
    const z = await env.volej({a: 'tym-zaloz', cislo: '3000', klic: kC, nazev: S('Úklid'), jmeno: S('Cyril')});
    assert.equal(z.status, 200);
    const kD = await env.zaloz('4000', '1234');
    assert.equal((await env.volej({a: 'tym-pripoj', cislo: '4000', klic: kD, kod: z.body.kod, jmeno: S('Dana')})).status, 200);
    env.db.poloz('pichacky/_tymy/seznam/prazdny', {v: 2, nazev: S('Autoservis'), kod: 'AAAAAAAA', spravci: [], clenove: {}});
    // starý tým z doby před pseudonymy (bez v: 2, klíče = čísla): provoz ho přeskočí
    env.db.poloz('pichacky/_tymy/seznam/stary', {nazev: 'Starý', kod: 'CCCCCCCC', spravci: ['12'], clenove: {12: {jmeno: 'Adam', od: 0, do: null}}});
    const kP = await env.zaloz('9000', '123456');
    env.db.poloz('pichacky/_provoz', {cisla: [env.id('9000')]});

    env.nastav(T0 - 20 * HOD); // Cyril zapomněl odejít: běží přes 14 h
    assert.equal((await env.sync('3000', kC, [R('cccc1', T0 - 20 * HOD, null, T0 - 20 * HOD)])).status, 200);
    env.nastav(T0 - 2 * HOD);  // Adam běží od 6:00, k tomu starší uzavřený řádek a smazané otevřené měření
    assert.equal((await env.sync('1000', kA, [R('aaaa0', T0 - 3 * HOD, T0 - 2.5 * HOD, T0 - 2 * HOD), R('aaaa1', T0 - 2 * HOD, null, T0 - 2 * HOD),
      R('aaaa2', T0 - 2 * HOD, null, T0 - 2 * HOD, {del: true})])).status, 200);
    env.nastav(T0 - HOD);
    assert.equal((await env.sync('2000', kB, [R('bbbb1', T0 - HOD, null, T0 - HOD)])).status, 200);
    env.nastav(T0 - 30 * MIN); // Dana běží, odejde z týmu a dál píše: nepočítá se do vPraci ani do naposledy
    assert.equal((await env.sync('4000', kD, [R('dddd1', T0 - 30 * MIN, null, T0 - 30 * MIN)])).status, 200);
    assert.equal((await env.volej({a: 'tym-odejdi', cislo: '4000', klic: kD})).status, 200);
    env.nastav(T0);
    assert.equal((await env.sync('4000', kD, [R('dddd2', T0 - 10 * MIN, T0, T0)])).status, 200);

    const r = await provoz(env, '9000', kP);
    assert.equal(r.status, 200);
    assert.equal(r.body.cas, T0);
    assert.equal(r.body.zkraceno, undefined);
    const tidD = env.profil('1000').tym, tidU = env.profil('3000').tym;
    assert.deepEqual(r.body.tymy.map((x) => x.tid), [tidD, tidU, 'prazdny'], 'podle počtu v práci, starý tým vynechaný');
    const [dilna, uklid, auto] = r.body.tymy;
    // jen počty a časy: žádná jména, názvy, pseudonymy ani čísla lidí
    assert.deepEqual(dilna, {tid: tidD, clenu: 2, aktivnich: 2, spravcu: 1, naposledy: T0 - HOD,
      vPraci: [{od: T0 - 2 * HOD, dlouho: false}, {od: T0 - HOD, dlouho: false}]});
    assert.deepEqual(uklid, {tid: tidU, clenu: 2, aktivnich: 1, spravcu: 1, naposledy: T0 - 20 * HOD, vPraci: [{od: T0 - 20 * HOD, dlouho: true}]});
    assert.deepEqual(auto, {tid: 'prazdny', clenu: 0, aktivnich: 0, spravcu: 0, naposledy: null, vPraci: []});
    assert.deepEqual(r.body.souhrn, {tymu: 3, lidi: 3, vPraci: 3, profilu: 5});
    const text = JSON.stringify(r.body);
    for (const x of [S('Dílna'), S('Adam'), S('tel'), 'p_', '"1000', '"2000', '"3000', 'Starý']) assert.ok(!text.includes(x), x);
  });

  test('klíč správy funguje a zapíše se mu čas použití jako u ostatních akcí týmu', async () => {
    const env = prostredi();
    await env.zaloz('9000', '123456');
    const k = await env.prihlas('9000', '123456', true);
    env.db.poloz('pichacky/_provoz', {cisla: [env.id('9000')]});
    env.posun(2 * HOD);
    const r = await provoz(env, '9000', k);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.souhrn, {tymu: 0, lidi: 0, vPraci: 0, profilu: 1});
    assert.deepEqual(Object.values(env.profil('9000').kliceSpravy), [env.ted()]);
  });

  test('strop 500 členů: dál se nečte a odpověď má zkraceno', async () => {
    const env = prostredi();
    const k = await env.zaloz('9000', '123456');
    env.db.poloz('pichacky/_provoz', {cisla: [env.id('9000')]});
    for (const t of ['t1', 't2']) {
      const clenove = {};
      for (let i = 0; i < 300; i++) clenove[`${t === 't1' ? 1 : 2}${String(i).padStart(4, '0')}`] = {jmeno: S(`C${i}`), od: 0, do: null};
      env.db.poloz(`pichacky/_tymy/seznam/${t}`, {v: 2, nazev: t, kod: 'BBBBBBBB', spravci: [], clenove});
    }
    const pred = env.db.stats.dotazu;
    const r = await provoz(env, '9000', k);
    assert.equal(r.status, 200);
    assert.equal(r.body.zkraceno, true);
    assert.equal(r.body.souhrn.lidi, 600);
    assert.ok(env.db.stats.dotazu - pred <= 2 * 500 + 3, `dotazů ${env.db.stats.dotazu - pred}`);
  });
});
