// ── Píchačky (lifepocket.app/pichacky/): číslo + PIN a záloha odpracovaných hodin ──
// Samostatná kolekce `pichacky`, s daty LifePocketu nesouvisí. Klient do ní nemůže (žádné pravidlo na ni nesedí),
// čte a zapisuje jen tahle funkce. PIN ani klíč se nikdy neloguje, v databázi jsou jen jejich otisky.
//   pichacky/{cislo}               {pin: {s, h}, klice: {sha256(klíč): naposledy ms}, chyb, zamcenoDo, zalozeno, limit: {d, n}}
//   pichacky/{cislo}/zaznamy/{id}  {start, end, est, del, u, s} + den, zacatek, konec, hodin (čitelně do konzole Firebase, u smazaných null)
//   pichacky/_zakladani            {hodina, n, celkem} (brzda zakládání profilů)
// Odpověď: 200 | 400 vstup | 401 klíč | 403 {zbyva} | 404 {novy} | 405 metoda | 409 číslo existuje | 423 {zamcenoDo} | 429 strop | 500
'use strict';
const crypto = require('crypto');
const scrypt = require('util').promisify(crypto.scrypt);

const MINUTA = 60000, HODINA = 60 * MINUTA, DEN = 24 * HODINA;
const CISLO_RE = /^\d{1,10}$/, PIN_RE = /^\d{4,8}$/, ID_RE = /^[a-z0-9]{4,40}$/;
const KLICU_MAX = 10;              // zařízení na profil, nejstarší vypadne
const CHYB_MAX = 5;                // chybné PINy do zámku
const ZAMEK = 15 * MINUTA;         // první zámek, každý další dvojnásobek
const ZAMEK_MAX = DEN;
const NOVYCH_ZA_HODINU = 10, NOVYCH_CELKEM = 200;
const ZMEN_MAX = 200;              // změn v jednom požadavku
const ZAPISU_DEN = 2000;           // zápisů na profil a pražský den
const STRANKA = 500;
const OD_KDY = Date.UTC(2020, 0, 1);
const DELKA_MAX = 7 * DEN;
const U_DOPREDU = 5 * MINUTA;      // tolerance hodin telefonu
const PREKRYV = MINUTA;            // kurzor o kus zpět, ať neuteče souběžný zápis
const VICE_DNI = 30 * DEN;

const jeObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const celeC = (v) => Number.isSafeInteger(v) && v >= 0;
const sha = (v) => crypto.createHash('sha256').update(v, 'utf8').digest('hex');
const otisk = async (pin, s) => (await scrypt(pin, Buffer.from(s, 'base64url'), 32)).toString('base64url');
async function novyPin(pin) {
  const s = crypto.randomBytes(16).toString('base64url');
  return {s, h: await otisk(pin, s)};
}
async function pinSedi(pin, ulozeny) {
  if (!jeObj(ulozeny) || typeof ulozeny.s !== 'string' || typeof ulozeny.h !== 'string') return false;
  const a = Buffer.from(await otisk(pin, ulozeny.s), 'base64url'), b = Buffer.from(ulozeny.h, 'base64url');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Čitelný čas v Praze: {den: '2026-12-17', cas: '8:02'}
const PRAHA = new Intl.DateTimeFormat('en-GB', {timeZone: 'Europe/Prague', hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'});
function praha(t) {
  const p = {};
  for (const x of PRAHA.formatToParts(new Date(t))) p[x.type] = x.value;
  return {den: `${p.year}-${p.month}-${p.day}`, cas: `${Number(p.hour)}:${p.minute}`};
}

// Záznam od klienta → očištěný, nebo null
function zaznam(x, t) {
  if (!jeObj(x) || typeof x.id !== 'string' || !ID_RE.test(x.id)) return null;
  if (!celeC(x.start) || x.start < OD_KDY || x.start > t + DEN) return null;
  if (x.end !== null && (!celeC(x.end) || x.end < x.start || x.end > x.start + DELKA_MAX)) return null;
  if (typeof x.est !== 'boolean' || typeof x.del !== 'boolean' || !celeC(x.u) || x.u === 0) return null;
  return {id: x.id, start: x.start, end: x.end, est: x.est, del: x.del, u: x.u > t + U_DOPREDU ? t : x.u};
}
const stejny = (a, b) => a.u === b.u && a.start === b.start && (a.end ?? null) === b.end && !!a.est === b.est && !!a.del === b.del;
const ven = (id, d) => ({id, start: d.start, end: d.end ?? null, est: !!d.est, del: !!d.del, u: d.u});

// docId = FieldPath.documentId(); '__name__' je totéž textem (ať jde modul testovat bez Firebase)
function createHandler(db, {now = Date.now, docId = '__name__'} = {}) {
  const profil = (cislo) => db.doc(`pichacky/${cislo}`);
  const data = (snap) => snap.exists ? snap.data() || {} : null;
  const klice = (p) => jeObj(p.klice) ? p.klice : {};
  const maKlic = (p, k) => !!p && Object.prototype.hasOwnProperty.call(klice(p), k);
  // Přidá nový klíč zařízení, nad limit vypadne nejdéle nepoužitý
  function pridejKlic(p, t) {
    const klic = crypto.randomBytes(32).toString('base64url');
    const stare = Object.entries(klice(p)).sort((a, b) => b[1] - a[1]).slice(0, KLICU_MAX - 1);
    return {klic, klice: {...Object.fromEntries(stare), [sha(klic)]: t}};
  }

  // Tvar vstupu; platnost klíče se ověřuje až v transakci
  const klicOk = (k) => typeof k === 'string' && k.length > 0 && k.length <= 100;
  const odOk = (od) => od === null || od === undefined
    || (jeObj(od) && celeC(od.s) && typeof od.id === 'string' && (od.id === '' || ID_RE.test(od.id)));

  const akce = {
    // Celé v transakci: souběžné pokusy se seřadí a každý se započítá
    prihlas: (b) => PIN_RE.test(b.pin) && db.runTransaction(async (tx) => {
      const t = now(), ref = profil(b.cislo), p = data(await tx.get(ref));
      if (!p) return [404, {novy: true}];
      if (p.zamcenoDo > t) return [423, {zamcenoDo: p.zamcenoDo}];
      if (!await pinSedi(b.pin, p.pin)) {
        const chyb = (p.chyb || 0) + 1, zamek = chyb % CHYB_MAX === 0;
        const zamcenoDo = zamek ? t + Math.min(ZAMEK_MAX, ZAMEK * 2 ** (chyb / CHYB_MAX - 1)) : 0;
        tx.set(ref, {...p, chyb, zamcenoDo});
        return [403, zamek ? {zbyva: 0, zamcenoDo} : {zbyva: CHYB_MAX - chyb % CHYB_MAX}];
      }
      const n = pridejKlic(p, t);
      tx.set(ref, {...p, klice: n.klice, chyb: 0, zamcenoDo: 0});
      return [200, {klic: n.klic}];
    }),

    zaloz: (b) => PIN_RE.test(b.pin) && db.runTransaction(async (tx) => {
      const t = now(), ref = profil(b.cislo), brzda = db.doc('pichacky/_zakladani');
      if ((await tx.get(ref)).exists) return [409, {ok: false}];
      const z = data(await tx.get(brzda)) || {}, hodina = Math.floor(t / HODINA);
      const n = z.hodina === hodina ? z.n || 0 : 0, celkem = z.celkem || 0;
      if (n >= NOVYCH_ZA_HODINU || celkem >= NOVYCH_CELKEM) return [429, {ok: false}];
      const k = pridejKlic({}, t), pin = await novyPin(b.pin);
      tx.set(ref, {pin, klice: k.klice, chyb: 0, zamcenoDo: 0, zalozeno: t, limit: {d: praha(t).den, n: 0}});
      tx.set(brzda, {hodina, n: n + 1, celkem: celkem + 1});
      return [200, {klic: k.klic}];
    }),

    pin: (b) => PIN_RE.test(b.pin) && klicOk(b.klic) && db.runTransaction(async (tx) => {
      const ref = profil(b.cislo), k = sha(b.klic), p = data(await tx.get(ref));
      if (!maKlic(p, k)) return [401, {ok: false}];
      tx.set(ref, {...p, pin: await novyPin(b.pin), klice: {[k]: now()}});
      return [200, {ok: true}];
    }),

    // Neplatný klíč = už je odhlášeno, taky 200
    odhlas: (b) => klicOk(b.klic) && db.runTransaction(async (tx) => {
      const ref = profil(b.cislo), k = sha(b.klic), p = data(await tx.get(ref));
      if (maKlic(p, k)) {
        const zbyle = {...klice(p)};
        delete zbyle[k];
        tx.set(ref, {...p, klice: zbyle});
      }
      return [200, {ok: true}];
    }),

    sync: (b) => klicOk(b.klic) && Array.isArray(b.zmeny) && b.zmeny.length <= ZMEN_MAX && odOk(b.od) && sync(b),
  };

  // Zápis změn telefonu (novější `u` vyhrává) a vrácení všeho, co se na serveru změnilo od kurzoru
  async function sync({cislo, klic, zmeny, od}) {
    const ref = profil(cislo), k = sha(klic);
    const zapis = await db.runTransaction(async (tx) => {
      const t = now(), p = data(await tx.get(ref)); // čas až uvnitř: při opakování transakce musí `s` odpovídat zápisu
      if (!maKlic(p, k)) return {kod: 401};
      const odmitnuto = [], platne = [];
      for (const x of zmeny) {
        const z = zaznam(x, t);
        if (z) platne.push(z);
        else odmitnuto.push(jeObj(x) && typeof x.id === 'string' ? x.id.slice(0, 100) : null);
      }
      const ids = [...new Set(platne.map(z => z.id))], refy = ids.map(id => db.doc(`pichacky/${cislo}/zaznamy/${id}`));
      const stav = new Map((refy.length ? await tx.getAll(...refy) : []).map((s, i) => [ids[i], data(s)]));
      const psat = new Set(), novejsi = new Set();
      for (const z of platne) {
        const ted = stav.get(z.id);
        if (ted && ted.u > z.u) { novejsi.add(z.id); continue; }
        if (ted && stejny(ted, z)) continue; // po přihlášení chodí celá historie znovu: beze změny nepsat a nepočítat
        stav.set(z.id, z);
        psat.add(z.id);
      }
      const den = praha(t).den, n = (jeObj(p.limit) && p.limit.d === den ? p.limit.n || 0 : 0) + psat.size;
      if (psat.size && n > ZAPISU_DEN) return {kod: 429};
      for (const id of psat) {
        const z = stav.get(id), a = z.del ? null : praha(z.start), maKonec = !z.del && z.end !== null; // smazaný v konzoli bez časů
        tx.set(refy[ids.indexOf(id)], {start: z.start, end: z.end, est: z.est, del: z.del, u: z.u, s: t,
          den: a && a.den, zacatek: a && a.cas, konec: maKonec ? praha(z.end).cas : null,
          hodin: maKonec ? Math.round((z.end - z.start) / HODINA * 100) / 100 : null});
      }
      const pouziti = t - klice(p)[k] >= HODINA; // čas použití klíče nejvýš jednou za hodinu
      if (psat.size || pouziti) {
        tx.set(ref, {...p, ...(psat.size ? {limit: {d: den, n}} : {}), ...(pouziti ? {klice: {...klice(p), [k]: t}} : {})});
      }
      return {odmitnuto, novejsi: [...novejsi].map(id => ven(id, stav.get(id))),
        vice: Object.entries(klice(p)).some(([x, kdy]) => x !== k && t - kdy < VICE_DNI)};
    });
    if (zapis.kod) return [zapis.kod, {ok: false}];

    let q = db.collection(`pichacky/${cislo}/zaznamy`).orderBy('s').orderBy(docId);
    // Kurzor bez id = od času s včetně; prázdné id Firestore nebere, '~' je za všemi platnými id
    if (od) q = od.id ? q.startAfter(od.s, od.id) : q.startAfter(od.s - 1, '~');
    const docs = (await q.limit(STRANKA).get()).docs;
    const dalsi = docs.length === STRANKA, radky = docs.map(d => ven(d.id, d.data())), videt = new Set(docs.map(d => d.id));
    let kam = od ? {s: od.s, id: od.id} : {s: 0, id: ''};
    if (docs.length) { const x = docs[docs.length - 1]; kam = {s: x.data().s, id: x.id}; }
    // Poslední stránka: kurzor o minutu zpět. Kurzor bez id už posunutý je, dál by jen couval.
    if (!dalsi && kam.id) kam = {s: Math.max(0, kam.s - PREKRYV), id: ''};
    return [200, {radky: [...zapis.novejsi.filter(z => !videt.has(z.id)), ...radky], odmitnuto: zapis.odmitnuto, od: kam, dalsi, vice: zapis.vice}];
  }

  return async (req, res) => {
    if (req.method !== 'POST') { res.status(405).json({ok: false}); return; }
    const b = req.body, typ = req.headers && req.headers['content-type'];
    if (!jeObj(b) || (typ && !/^application\/json\b/i.test(typ)) || typeof b.a !== 'string'
      || !Object.prototype.hasOwnProperty.call(akce, b.a) || typeof b.cislo !== 'string' || !CISLO_RE.test(b.cislo)
      || (b.pin !== undefined && typeof b.pin !== 'string')) {
      res.status(400).json({ok: false}); return;
    }
    try {
      const r = await akce[b.a](b); // false = neplatný vstup akce
      if (r) res.status(r[0]).json(r[1]); else res.status(400).json({ok: false});
    } catch (e) {
      console.error('[LP] pichacky:', (e && (e.code || e.name)) || 'chyba');
      res.status(500).json({ok: false});
    }
  };
}

module.exports = {createHandler};
