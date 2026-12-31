// Falešná Firestore v paměti pro testy serveru Píchaček (bez závislostí, jen node).
// Napodobuje tu část Admin SDK, kterou používá functions/pichacky.js, a hlídá pravidla skutečné Firestore,
// na kterých by kód v provozu spadl:
//   - hodnota `undefined` v zapisovaných datech (projekt nemá ignoreUndefinedProperties) → chyba,
//   - čtení v transakci po zápisu → chyba,
//   - cesta dokumentu musí mít sudý počet částí, kolekce lichý,
//   - nerovnost ve `where` bez prvního `orderBy` na stejném poli → chyba,
//   - batch i transakce nad 500 zápisů → chyba, `update` neexistujícího dokumentu → chyba (NOT_FOUND).
// Transakce jsou optimistické: zápisy se drží v bufferu a při commitu se ověří, že žádný přečtený dokument
// ani přečtená kolekce (dotaz) se mezitím nezměnily. Při souběhu se celá funkce zopakuje (max 5 pokusů,
// stejně jako Admin SDK), takže jdou testovat souběžné požadavky přes Promise.all.
// Každé čtení odevzdá řízení (setImmediate), aby se souběžné požadavky opravdu prokládaly.
'use strict';

const DOC_ID = '__name__';
const pauza = () => new Promise((r) => setImmediate(r));
const klon = (v) => (v === undefined ? undefined : structuredClone(v));
const casti = (p) => String(p).split('/').filter(Boolean);
const rodic = (p) => casti(p).slice(0, -1).join('/');

class FakeFieldValue {
  constructor(typ, hodnota) { this.typ = typ; this.hodnota = hodnota; }
  static delete() { return new FakeFieldValue('delete'); }
  static increment(n) { return new FakeFieldValue('increment', n); }
  static serverTimestamp() { return new FakeFieldValue('serverTimestamp'); }
  static arrayUnion(...v) { return new FakeFieldValue('arrayUnion', v); }
  static arrayRemove(...v) { return new FakeFieldValue('arrayRemove', v); }
}

class FakeFieldPath {
  constructor(...segmenty) { this.segmenty = segmenty; }
  static documentId() { return DOC_ID; }
}

function chyba(code, zprava) {
  const e = new Error(zprava);
  e.code = code;
  return e;
}

// Kontrola dat před zápisem: žádné undefined (ani vnořené), jen JSON-like hodnoty
function zkontroluj(v, cesta = 'data') {
  if (v === undefined) throw chyba('invalid-argument', `Cannot use "undefined" as a Firestore value (found in field "${cesta}")`);
  if (v instanceof FakeFieldValue) return;
  if (typeof v === 'number' && !Number.isFinite(v)) return; // NaN/Infinity Firestore bere
  if (typeof v === 'function' || typeof v === 'symbol' || typeof v === 'bigint') throw chyba('invalid-argument', `Neplatná hodnota v ${cesta}`);
  if (Array.isArray(v)) {
    v.forEach((x, i) => {
      if (Array.isArray(x)) throw chyba('invalid-argument', `Vnořené pole v ${cesta}[${i}]`);
      zkontroluj(x, `${cesta}[${i}]`);
    });
  } else if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) zkontroluj(x, `${cesta}.${k}`);
  }
}

// Použití FieldValue v datech (set/update)
function vyres(nove, stare) {
  if (nove instanceof FakeFieldValue) {
    switch (nove.typ) {
      case 'increment': return (typeof stare === 'number' ? stare : 0) + nove.hodnota;
      case 'serverTimestamp': return Date.now();
      case 'arrayUnion': return [...(Array.isArray(stare) ? stare : []), ...nove.hodnota.filter((x) => !(stare || []).includes(x))];
      case 'arrayRemove': return (Array.isArray(stare) ? stare : []).filter((x) => !nove.hodnota.includes(x));
      default: throw chyba('invalid-argument', `FieldValue.${nove.typ} tady nejde použít`);
    }
  }
  if (nove && typeof nove === 'object' && !Array.isArray(nove)) {
    const ven = {};
    for (const [k, x] of Object.entries(nove)) {
      if (x instanceof FakeFieldValue && x.typ === 'delete') continue;
      ven[k] = vyres(x, stare && typeof stare === 'object' ? stare[k] : undefined);
    }
    return ven;
  }
  return klon(nove);
}

function sloucit(stare, nove) {
  const ven = {...(stare || {})};
  for (const [k, x] of Object.entries(nove)) {
    if (x instanceof FakeFieldValue && x.typ === 'delete') delete ven[k];
    else if (x && typeof x === 'object' && !Array.isArray(x) && !(x instanceof FakeFieldValue)) ven[k] = sloucit(ven[k] && typeof ven[k] === 'object' ? ven[k] : {}, x);
    else ven[k] = vyres(x, ven[k]);
  }
  return ven;
}

// update(): pole s tečkou = vnořená cesta; FieldPath = segmenty
function aplikujUpdate(stare, zmeny) {
  const ven = klon(stare);
  for (const [cesta, x] of zmeny) {
    let o = ven;
    for (const s of cesta.slice(0, -1)) {
      if (!o[s] || typeof o[s] !== 'object' || Array.isArray(o[s])) o[s] = {};
      o = o[s];
    }
    const posl = cesta[cesta.length - 1];
    if (x instanceof FakeFieldValue && x.typ === 'delete') delete o[posl];
    else o[posl] = vyres(x, o[posl]);
  }
  return ven;
}
function parsujUpdate(args) {
  if (args.length === 1 && args[0] && typeof args[0] === 'object' && !(args[0] instanceof FakeFieldPath)) {
    return Object.entries(args[0]).map(([k, v]) => [k.split('.'), v]);
  }
  if (args.length % 2) throw chyba('invalid-argument', 'update(pole, hodnota, ...) chce sudý počet argumentů');
  const ven = [];
  for (let i = 0; i < args.length; i += 2) {
    const k = args[i];
    ven.push([k instanceof FakeFieldPath ? k.segmenty : String(k).split('.'), args[i + 1]]);
  }
  return ven;
}

// Řazení hodnot podle Firestore: null < boolean < číslo < text < ostatní
function typRad(v) {
  if (v === null) return 0;
  if (typeof v === 'boolean') return 1;
  if (typeof v === 'number') return 2;
  if (typeof v === 'string') return 3;
  return 4;
}
function porovnej(a, b) {
  const ta = typRad(a), tb = typRad(b);
  if (ta !== tb) return ta - tb;
  if (a === b) return 0;
  if (ta === 4) return JSON.stringify(a) < JSON.stringify(b) ? -1 : 1;
  return a < b ? -1 : 1;
}
const hodnotaPole = (snap, pole) => {
  if (pole === DOC_ID) return snap.id;
  let o = snap._data;
  for (const s of String(pole).split('.')) {
    if (!o || typeof o !== 'object' || !Object.prototype.hasOwnProperty.call(o, s)) return undefined;
    o = o[s];
  }
  return o;
};

class DocSnapshot {
  constructor(ref, data) { this.ref = ref; this.id = ref.id; this._data = data === undefined ? undefined : klon(data); }
  get exists() { return this._data !== undefined; }
  data() { return this._data === undefined ? undefined : klon(this._data); }
  get(pole) { return klon(hodnotaPole(this, pole)); }
}

class QuerySnapshot {
  constructor(docs) { this.docs = docs; }
  get size() { return this.docs.length; }
  get empty() { return this.docs.length === 0; }
  forEach(fn) { this.docs.forEach(fn); }
}

class DocRef {
  constructor(db, path) {
    const c = casti(path);
    if (!c.length || c.length % 2) throw chyba('invalid-argument', `Cesta dokumentu musí mít sudý počet částí: "${path}"`);
    this._db = db;
    this.path = c.join('/');
    this.id = c[c.length - 1];
  }
  get parent() { return new Query(this._db, rodic(this.path)); }
  collection(sub) { return this._db.collection(`${this.path}/${sub}`); }
  async get() { await pauza(); return this._db._snap(this); }
  async set(data, opts) { const b = this._db.batch(); b.set(this, data, opts); await b.commit(); }
  async create(data) { const b = this._db.batch(); b.create(this, data); await b.commit(); }
  async update(...args) { const b = this._db.batch(); b.update(this, ...args); await b.commit(); }
  async delete() { const b = this._db.batch(); b.delete(this); await b.commit(); }
  async listCollections() {
    const pref = `${this.path}/`, jmena = new Set();
    for (const p of this._db._docs.keys()) if (p.startsWith(pref)) jmena.add(p.slice(pref.length).split('/')[0]);
    return [...jmena].sort().map((j) => this.collection(j));
  }
  isEqual(o) { return o instanceof DocRef && o.path === this.path; }
}

const NEROVNOSTI = new Set(['<', '<=', '>', '>=', '!=', 'not-in']);
const OPERATORY = new Set(['<', '<=', '==', '>', '>=', '!=', 'in', 'not-in', 'array-contains', 'array-contains-any']);

class Query {
  constructor(db, path, stav = {}) {
    const c = casti(path);
    if (!c.length || c.length % 2 === 0) throw chyba('invalid-argument', `Cesta kolekce musí mít lichý počet částí: "${path}"`);
    this._db = db;
    this.path = c.join('/');
    this.id = c[c.length - 1];
    this._s = {filtry: [], razeni: [], limit: null, kurzor: null, ...stav};
  }
  _dalsi(zmena) { return new Query(this._db, this.path, {...this._s, ...zmena}); }
  doc(id) {
    if (id === undefined) id = Array.from({length: 20}, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(Math.random() * 36)]).join('');
    return new DocRef(this._db, `${this.path}/${id}`);
  }
  async add(data) { const r = this.doc(); await r.set(data); return r; }
  where(pole, op, hodnota) {
    if (pole instanceof FakeFieldPath) pole = pole.segmenty.join('.');
    if (!OPERATORY.has(op)) throw chyba('invalid-argument', `Neznámý operátor ${op}`);
    if (hodnota === undefined) throw chyba('invalid-argument', 'where s hodnotou undefined');
    return this._dalsi({filtry: [...this._s.filtry, {pole, op, hodnota}]});
  }
  orderBy(pole, smer = 'asc') {
    if (pole instanceof FakeFieldPath) pole = pole.segmenty.join('.');
    if (smer !== 'asc' && smer !== 'desc') throw chyba('invalid-argument', `Neplatný směr ${smer}`);
    if (this._s.kurzor) throw chyba('invalid-argument', 'orderBy po startAfter');
    return this._dalsi({razeni: [...this._s.razeni, {pole, smer}]});
  }
  limit(n) {
    if (!Number.isInteger(n) || n < 0) throw chyba('invalid-argument', 'limit musí být celé nezáporné číslo');
    return this._dalsi({limit: n});
  }
  _kurzor(typ, hodnoty) {
    if (hodnoty.length === 1 && hodnoty[0] instanceof DocSnapshot) {
      const s = hodnoty[0];
      hodnoty = this._s.razeni.map((r) => hodnotaPole(s, r.pole));
      if (!this._s.razeni.some((r) => r.pole === DOC_ID)) hodnoty.push(s.id);
    }
    if (hodnoty.length > this._s.razeni.length + 1) throw chyba('invalid-argument', 'Kurzor má víc hodnot než orderBy');
    if (hodnoty.length > this._s.razeni.length) throw chyba('invalid-argument', 'Kurzor má víc hodnot než orderBy');
    return this._dalsi({kurzor: {typ, hodnoty}});
  }
  startAfter(...h) { return this._kurzor('startAfter', h); }
  startAt(...h) { return this._kurzor('startAt', h); }
  count() { const q = this; return {get: async () => { const s = await q.get(); return {data: () => ({count: s.size})}; }}; }
  // Projekce polí se nesimuluje (vrací celé dokumenty); stačí pro kód, který čte jen vybraná pole
  select() { return this._dalsi({}); }

  _overSemantiku() {
    const nerovnosti = [...new Set(this._s.filtry.filter((f) => NEROVNOSTI.has(f.op)).map((f) => f.pole))];
    if (nerovnosti.length && this._s.razeni.length && !nerovnosti.includes(this._s.razeni[0].pole)) {
      throw chyba('failed-precondition', `První orderBy musí být na poli s nerovností (${nerovnosti.join(', ')})`);
    }
  }
  // Výsledek nad daným stavem dokumentů
  _vyhodnot() {
    this._overSemantiku();
    const pref = `${this.path}/`;
    let docs = [];
    for (const [p, d] of this._db._docs) {
      if (this._s.skupina) { const c = p.split('/'); if (c.length < 2 || c[c.length - 2] !== this._s.skupina) continue; }
      else if (!p.startsWith(pref) || p.slice(pref.length).includes('/')) continue;
      docs.push(new DocSnapshot(new DocRef(this._db, p), d.data));
    }
    const sedi = (s, f) => {
      const v = hodnotaPole(s, f.pole);
      if (v === undefined) return false; // chybějící pole Firestore nevrátí
      switch (f.op) {
        case '==': return porovnej(v, f.hodnota) === 0 && typRad(v) === typRad(f.hodnota);
        case '!=': return v !== null && porovnej(v, f.hodnota) !== 0;
        case '<': return typRad(v) === typRad(f.hodnota) && porovnej(v, f.hodnota) < 0;
        case '<=': return typRad(v) === typRad(f.hodnota) && porovnej(v, f.hodnota) <= 0;
        case '>': return typRad(v) === typRad(f.hodnota) && porovnej(v, f.hodnota) > 0;
        case '>=': return typRad(v) === typRad(f.hodnota) && porovnej(v, f.hodnota) >= 0;
        case 'in': return f.hodnota.some((x) => porovnej(v, x) === 0);
        case 'not-in': return v !== null && !f.hodnota.some((x) => porovnej(v, x) === 0);
        case 'array-contains': return Array.isArray(v) && v.some((x) => porovnej(x, f.hodnota) === 0);
        case 'array-contains-any': return Array.isArray(v) && v.some((x) => f.hodnota.some((y) => porovnej(x, y) === 0));
        default: return false;
      }
    };
    docs = docs.filter((s) => this._s.filtry.every((f) => sedi(s, f)));
    // Řazení: zadaná pole, pak id dokumentu (jako Firestore); dokument bez řazeného pole vypadne
    const razeni = [...this._s.razeni];
    if (!razeni.some((r) => r.pole === DOC_ID)) razeni.push({pole: DOC_ID, smer: razeni.length ? razeni[razeni.length - 1].smer : 'asc'});
    docs = docs.filter((s) => razeni.every((r) => hodnotaPole(s, r.pole) !== undefined));
    const cmp = (a, b) => {
      for (const r of razeni) {
        const c = porovnej(hodnotaPole(a, r.pole), hodnotaPole(b, r.pole));
        if (c) return r.smer === 'desc' ? -c : c;
      }
      return 0;
    };
    docs.sort(cmp);
    if (this._s.kurzor) {
      const {typ, hodnoty} = this._s.kurzor;
      const vuciKurzoru = (s) => {
        for (let i = 0; i < hodnoty.length; i++) {
          const r = razeni[i], c = porovnej(hodnotaPole(s, r.pole), hodnoty[i]);
          if (c) return r.smer === 'desc' ? -c : c;
        }
        return 0;
      };
      docs = docs.filter((s) => (typ === 'startAfter' ? vuciKurzoru(s) > 0 : vuciKurzoru(s) >= 0));
    }
    if (this._s.limit !== null) docs = docs.slice(0, this._s.limit);
    return new QuerySnapshot(docs);
  }
  async get() { await pauza(); this._db.stats.dotazu++; return this._vyhodnot(); }
}

class WriteBatch {
  constructor(db, max = 500) { this._db = db; this._ops = []; this._max = max; this._hotovo = false; }
  _pridej(op) {
    if (this._hotovo) throw chyba('failed-precondition', 'Batch už byl odeslán');
    if (!(op.ref instanceof DocRef)) throw chyba('invalid-argument', 'Zápis chce DocumentReference');
    this._ops.push(op);
    return this;
  }
  set(ref, data, opts = {}) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw chyba('invalid-argument', 'set chce objekt');
    zkontroluj(data);
    return this._pridej({typ: 'set', ref, data: klon(data), merge: !!(opts && opts.merge)});
  }
  create(ref, data) { zkontroluj(data); return this._pridej({typ: 'create', ref, data: klon(data)}); }
  update(ref, ...args) {
    const zmeny = parsujUpdate(args);
    zmeny.forEach(([c, v]) => zkontroluj(v, c.join('.')));
    return this._pridej({typ: 'update', ref, zmeny});
  }
  delete(ref) { return this._pridej({typ: 'delete', ref}); }
  async commit() {
    if (this._ops.length > this._max) throw chyba('invalid-argument', `Batch má ${this._ops.length} operací, Firestore povolí nejvýš ${this._max}`);
    this._hotovo = true;
    await pauza();
    this._db._aplikuj(this._ops);
    this._db.stats.batchu++;
    return this._ops.map(() => ({}));
  }
}

class Transaction {
  constructor(db) {
    this._db = db;
    this._cteno = new Map();  // cesta dokumentu → verze při čtení
    this._dotazy = new Map(); // cesta kolekce → verze kolekce při čtení
    this._ops = [];
  }
  _hlidej() { if (this._ops.length) throw chyba('failed-precondition', 'Firestore transactions require all reads to be executed before all writes.'); }
  _zapamatuj(ref) { if (!this._cteno.has(ref.path)) this._cteno.set(ref.path, this._db._verze(ref.path)); }
  async get(x) {
    this._hlidej();
    await pauza();
    if (x instanceof DocRef) { this._zapamatuj(x); this._db.stats.cteni++; return this._db._snap(x); }
    if (x instanceof Query) {
      if (!this._dotazy.has(x.path)) this._dotazy.set(x.path, this._db._verzeKolekce(x.path));
      const s = x._vyhodnot();
      s.docs.forEach((d) => this._zapamatuj(d.ref));
      this._db.stats.cteni += Math.max(1, s.size);
      this._db.stats.dotazu++;
      return s;
    }
    throw chyba('invalid-argument', 'tx.get chce DocumentReference nebo Query');
  }
  async getAll(...refs) {
    this._hlidej();
    if (!refs.length) throw chyba('invalid-argument', 'getAll() chce aspoň jeden dokument');
    await pauza();
    return refs.map((r) => { this._zapamatuj(r); this._db.stats.cteni++; return this._db._snap(r); });
  }
  set(ref, data, opts = {}) { zkontroluj(data); this._ops.push({typ: 'set', ref, data: klon(data), merge: !!(opts && opts.merge)}); return this; }
  create(ref, data) { zkontroluj(data); this._ops.push({typ: 'create', ref, data: klon(data)}); return this; }
  update(ref, ...args) {
    const zmeny = parsujUpdate(args);
    zmeny.forEach(([c, v]) => zkontroluj(v, c.join('.')));
    this._ops.push({typ: 'update', ref, zmeny});
    return this;
  }
  delete(ref) { this._ops.push({typ: 'delete', ref}); return this; }
  _platne() {
    for (const [p, v] of this._cteno) if (this._db._verze(p) !== v) return false;
    for (const [p, v] of this._dotazy) if (this._db._verzeKolekce(p) !== v) return false;
    return true;
  }
}

class FakeFirestore {
  constructor() {
    this._docs = new Map();     // cesta → {data, verze}
    this._smazane = new Map();  // cesta → verze po smazání (ať se pozná souběh i u smazaného)
    this._kolekce = new Map();  // cesta kolekce → verze
    this._citac = 0;
    this.stats = {transakci: 0, opakovani: 0, cteni: 0, dotazu: 0, batchu: 0, maxZapisuTx: 0};
    // Háček pro testy: async (pokus) => {} se zavolá těsně před commitem každé transakce
    this.predCommitem = null;
  }
  doc(path) { return new DocRef(this, path); }
  collection(path) { return new Query(this, path); }
  // Skupina kolekcí: všechny kolekce s tímto ID v libovolné hloubce
  collectionGroup(id) { return new Query(this, id, {skupina: id}); }
  batch() { return new WriteBatch(this); }
  bulkWriter() { throw chyba('unimplemented', 'bulkWriter falešná Firestore neumí'); }

  async runTransaction(fn, {maxAttempts = 5} = {}) {
    this.stats.transakci++;
    for (let pokus = 1; pokus <= maxAttempts; pokus++) {
      const tx = new Transaction(this);
      const vysledek = await fn(tx);
      if (this.predCommitem) await this.predCommitem(pokus, tx);
      if (tx._ops.length > 500) throw chyba('invalid-argument', `Transakce má ${tx._ops.length} zápisů, Firestore povolí nejvýš 500`);
      if (tx._platne()) {
        this.stats.maxZapisuTx = Math.max(this.stats.maxZapisuTx, tx._ops.length);
        this._aplikuj(tx._ops);
        return vysledek;
      }
      this.stats.opakovani++;
    }
    throw chyba('aborted', 'Transakce se ani po opakování nepodařila (souběh)');
  }

  // Smaže dokument i všechny podkolekce (jako db.recursiveDelete), nebo celou kolekci
  async recursiveDelete(ref) {
    await pauza();
    const pref = `${ref.path}/`;
    const ops = [...this._docs.keys()].filter((p) => p === ref.path || p.startsWith(pref)).map((p) => ({typ: 'delete', ref: new DocRef(this, p)}));
    this._aplikuj(ops);
  }

  _snap(ref) { const d = this._docs.get(ref.path); return new DocSnapshot(ref, d ? d.data : undefined); }
  _verze(p) { const d = this._docs.get(p); return d ? d.verze : (this._smazane.get(p) || 0); }
  _verzeKolekce(p) { return this._kolekce.get(p) || 0; }
  _aplikuj(ops) {
    // Nejdřív ověřit všechno (atomicky: buď vše, nebo nic)
    const stav = new Map();
    const ted = (p) => (stav.has(p) ? stav.get(p) : this._docs.has(p) ? this._docs.get(p).data : undefined);
    for (const op of ops) {
      const p = op.ref.path, stare = ted(p);
      if (op.typ === 'set') stav.set(p, op.merge ? sloucit(stare, op.data) : vyres(op.data, undefined));
      else if (op.typ === 'create') {
        if (stare !== undefined) throw chyba('already-exists', `Dokument ${p} už existuje`);
        stav.set(p, vyres(op.data, undefined));
      } else if (op.typ === 'update') {
        if (stare === undefined) throw chyba('not-found', `No document to update: ${p}`);
        stav.set(p, aplikujUpdate(stare, op.zmeny));
      } else if (op.typ === 'delete') stav.set(p, undefined);
    }
    for (const [p, data] of stav) {
      const verze = ++this._citac;
      if (data === undefined) { this._docs.delete(p); this._smazane.set(p, verze); }
      else this._docs.set(p, {data, verze});
      this._kolekce.set(rodic(p), verze);
    }
  }

  // ── Pomůcky pro testy (mimo API Firestore) ──
  dej(path) { const d = this._docs.get(casti(path).join('/')); return d ? klon(d.data) : undefined; }
  dejVsechny(prefix) {
    const pref = casti(prefix).join('/') + '/', ven = {};
    for (const [p, d] of this._docs) if (p.startsWith(pref)) ven[p.slice(pref.length)] = klon(d.data);
    return ven;
  }
  // Přímý zápis mimo transakce (příprava dat, „ruční zásah v konzoli")
  poloz(path, data) { zkontroluj(data); this._aplikuj([{typ: 'set', ref: this.doc(path), data: klon(data), merge: false}]); }
  uprav(path, zmeny) { this._aplikuj([{typ: 'update', ref: this.doc(path), zmeny: parsujUpdate([zmeny])}]); }
}

module.exports = {FakeFirestore, FakeFieldValue, FakeFieldPath, DOC_ID};
