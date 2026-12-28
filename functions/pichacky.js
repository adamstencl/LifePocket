// ── Píchačky (lifepocket.app/pichacky/): číslo + PIN a záloha odpracovaných hodin ──
// Samostatná kolekce `pichacky`, s daty LifePocketu nesouvisí. Klient do ní nemůže (žádné pravidlo na ni nesedí),
// čte a zapisuje jen tahle funkce. PIN ani klíč se nikdy neloguje, v databázi jsou jen jejich otisky.
// Soukromí od návrhu: telefonní číslo se nikde neukládá ani neloguje. Hned na vstupu se z něj spočítá pseudonym
//   id = 'p_' + base32(HMAC-SHA256(pepř, 'pichacky:' + číslo)) zkrácené na 26 znaků a dál se pracuje jen s ním
//   (cesta profilu, členové a správci týmu, kdo opravil, _provoz). Pepř vygeneruje server sám do pichacky/_pepr.
//   Názvy týmů, jména a telefonní čísla členů šifruje klient klíčem týmu (AES-GCM), server drží jen šifrový text
//   a s ním nepracuje (validuje jen tvar). Klíč týmu server nikdy nedostane.
//   pichacky/{id}                  {pin: {s, h}, silny, klice: {sha256(klíč): naposledy ms}, kliceSpravy: {totéž}, chyb, zamcenoDo, zalozeno, limit: {d, n}, tym: tid|null, pokusy: {h, n}, tymuZalozil}
//                                  nebo jen {mazani: čas} = profil se právě maže (viz akce smaz), tváří se jako volné číslo
//                                  kliceSpravy = přihlášení na stránce správce: nepočítá se do `vice` (telefon kvůli němu nečeká se skenem),
//                                  po 30 dnech bez použití neplatí a změna PINu s ním chce i starý PIN
//   pichacky/{id}/zaznamy/{zid}    {start, end, est, del, u, s, up, zalozeno} + den, zacatek, konec, hodin (čitelně do konzole Firebase, u smazaných null)
//                                  up: null | 'r' ručně opravil sám | 's' opravil správce (pak i uPred = u verze, ze které správce vycházel)
//   pichacky/{id}/zmeny/{zid}      {zaznam, kdo (id), kdy, pred, po} (jen opravy a jen u lidí v týmu; id od nejnovější)
//   pichacky/_tymy/seznam/{tid}    {v: 2, nazev, kod, zalozeno, kontrola, spravci: [id], clenove: {[id]: {jmeno, tel, od, do, poradi}}}
//                                  nazev, jmeno, tel = šifrový text (base64url), kontrola = HMAC(klíč týmu, 'kontrola') od klienta;
//                                  přidaná data šifry: název váže na tid, jméno a tel na pseudonym člena; poradi = stálé pořadí přidání (1, 2, …);
//                                  týmy bez v: 2 jsou z doby před pseudonymy (klíče = čísla), nový kód je nevidí
//   pichacky/_kody/seznam/{kod}    {tid}
//   pichacky/_zakladani            {hodina, n, celkem, tymu, tymHodina, tymuHodina} (brzda zakládání profilů a týmů)
//   pichacky/_provoz               {cisla: [id]} pseudonymy provozovatelů (akce moje-id) služby (akce provoz), zakládá se ručně v konzoli
//   pichacky/_push                 {verejny, soukromy, zalozeno} klíče VAPID pro oznámení push; vygeneruje je server sám
//                                  při první akci push-klic, nikdo je nekopíruje, soukromý se nikdy neloguje ani nevrací
//   pichacky/_pepr                 {pepr, zalozeno} tajný klíč pseudonymů; vygeneruje ho server sám při první akci s číslem,
//                                  nikdy se neloguje ani nevrací (smazání = všechny profily se tváří jako nové)
// Dokumenty pichacky/{číslo} (bez p_) a týmy bez v: 2 jsou stará data před pseudonymy: nic je nečte, nemaže ani nemigruje.
// Profil navíc: push {sha256(endpoint): {sub: {endpoint, keys: {p256dh, auth}}, u, k: sha256(klíč telefonu)}} (nejvýš 5),
//   bezi = start nejnovějšího otevřeného měření nebo null (přepočítá sync a oprava správce), pripomenuto = bezi,
//   ke kterému už odešla připomínka „Pořád měříš?“ (createPripominky, plánovaná funkce každých 15 min)
// Správce = je v `spravci`, je aktivní člen a má PIN aspoň na 6 číslic. Vidí a opravuje jen řádky, které začínají v od..do člena.
// Akce smaz (klíč telefonu + PIN) smaže profil, jeho záznamy, historii oprav a členství v týmu.
// Odpověď: 200 | 400 vstup {duvod} | 401 klíč | 403 {zbyva}, není správce | 404 {novy}, kód, člen nebo řádek | 405 metoda
//   | 409 číslo existuje, {nazev} jiný tým, {plny}, {bezSpravce}, {posledni}, {radek}, {byvaly} | 412 slabý PIN {pin} | 422 překryv {s}
//   | 423 {zamcenoDo} | 429 strop | 500
'use strict';
const crypto = require('crypto');
const scrypt = require('util').promisify(crypto.scrypt);

const MINUTA = 60000, HODINA = 60 * MINUTA, DEN = 24 * HODINA;
const CISLO_RE = /^\d{1,10}$/, PID_RE = /^p_[a-z2-7]{26}$/, PIN_RE = /^\d{4,8}$/, ID_RE = /^[a-z0-9]{4,40}$/;
const KOD_ZNAKY = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', ID_ZNAKY = 'abcdefghijklmnopqrstuvwxyz0123456789';
const KOD_RE = /^[A-HJKMNP-Z2-9]{8}$/, MESIC_RE = /^20[2-9]\d-(0[1-9]|1[0-2])$/;
const KLICU_MAX = 10;              // zařízení na profil i se správou, nejstarší vypadne
const CHYB_MAX = 5;                // chybné PINy do zámku
const ZAMEK = 15 * MINUTA;         // první zámek, každý další dvojnásobek
const ZAMEK_MAX = DEN;
const NOVYCH_ZA_HODINU = 60, NOVYCH_CELKEM = 1000; // globální brzda služby; 60/h = celá firma na jedné schůzce
const ZMEN_MAX = 200;              // změn v jednom požadavku
const ZAPISU_DEN = 2000;           // zápisů na profil a pražský den
const STRANKA = 500;
const OD_KDY = Date.UTC(2020, 0, 1);
const DELKA_MAX = 7 * DEN;
const U_DOPREDU = 5 * MINUTA;      // tolerance hodin telefonu
const PREKRYV = MINUTA;            // kurzor o kus zpět, ať neuteče souběžný zápis
const VICE_DNI = 30 * DEN;
const SILNY_PIN = 6;               // číslic, které musí mít PIN správce
const VRATIT = 2 * MINUTA;         // smazání čerstvého začátku (tlačítko Vrátit) není oprava
const RUCNE = HODINA;              // konec zapsaný o víc než tohle později není sken, ale ruční doplnění
const BEZI_MAX = 14 * HODINA;      // delší otevřené měření je zapomenutý odchod, stejně jako v telefonu
const TYMU_CELKEM = 200, TYMU_ZA_HODINU = 5, TYMU_NA_PROFIL = 3, CLENU_MAX = 100, POKUSU_HODINA = 20, ZMEN_HISTORIE = 50;
const SIFRA_RE = /^[A-Za-z0-9_-]{39,240}$/; // AES-GCM: 12 B iv + aspoň 1 B textu + 16 B tag, base64url
const KONTROLA_RE = /^[A-Za-z0-9_-]{43}$/;  // HMAC-SHA256, base64url
const TID_RE = /^[a-z0-9]{16}$/;             // id týmu, volí ho klient při zakládání
const DAVKA_LIDI = 20;             // členů najednou v přehledu týmu
const RADKU_MESIC = 500, OTEVRENYCH = 20; // strop čtení na člena
const MAZAT_DAVKA = 400, MAZAT_KOL = 100; // smazání profilu: dokumentů v jedné transakci (strop 500 zápisů), nejvýš kol
const PROVOZ_LIDI = 500;           // přehled provozovatele: nejvýš členů, u kterých se čte stav
const PROVOZ_TYMU = 200;           // přehled provozovatele: nejvýš týmů v seznamu (čtení na obnovu)
const UPOZORNIT = 10 * HODINA;     // otevřené měření déle než tohle: připomínka „Pořád měříš?“ (telefon ukáže panel)
const PRIPOMINAT = DEN;            // starší měření už se nepřipomíná (dotaz bere jen okno UPOZORNIT..DEN, nejnovější první)
const PRIPOMINEK = 200;            // profilů v jednom běhu plánované funkce
const SHRNUTI_LIDI = 1000;         // profilů s měřením bez konce v ranním shrnutí správcům
const PUSH_MAX = 5;                // odběrů oznámení na profil, nejstarší vypadne
const PUSH_TTL = 4 * 3600;         // s, jak dlouho push služba drží nedoručenou připomínku
const PUSH_HOSTY = ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com'];
const PUSH_DOMENY = ['.notify.windows.com', '.push.apple.com'];

const jeObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const celeC = (v) => Number.isSafeInteger(v) && v >= 0;
const ma = (o, k) => jeObj(o) && Object.prototype.hasOwnProperty.call(o, k);
const tvar = (v, re) => typeof v === 'string' && re.test(v);
const nahodne = (znaky, n) => Array.from({length: n}, () => znaky[crypto.randomInt(znaky.length)]).join('');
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
// Začátek měsíce 'YYYY-MM' v Praze (dalsi = o kolik měsíců dál); čas se nikdy nemění prvního, posun z té noci tedy platí
function mesicOd(mesic, dalsi = 0) {
  const [rok, m] = mesic.split('-').map(Number), utc = Date.UTC(rok, m - 1 + dalsi, 1);
  return utc - parseInt(praha(utc).cas, 10) * HODINA;
}

// Šifrový text jména, názvu nebo telefonu od klienta (server ho nečte), jinak null
const sifra = (v) => tvar(v, SIFRA_RE) ? v : null;

// Pseudonym čísla: 'p_' + 26 znaků base32 (130 bitů) z HMAC-SHA256(pepř, 'pichacky:' + číslo)
const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
function pseudonym(pepr, cislo) {
  const h = crypto.createHmac('sha256', pepr).update('pichacky:' + cislo, 'utf8').digest();
  let bity = 0, n = 0, ven = '';
  for (const x of h) {
    n = (n << 8) | x; bity += 8;
    while (bity >= 5 && ven.length < 26) { bity -= 5; ven += B32[(n >>> bity) & 31]; }
    n &= 0xff;
  }
  return 'p_' + ven;
}
// Pepř z pichacky/_pepr v transakci (souběžné první volání ho vygeneruje jen jednou).
// Nový jen když dokument chybí; poškozený se nikdy nepřepisuje (všechny profily by se tvářily jako nové), akce pak vrací 500.
const nactiPepr = (db, now) => db.runTransaction(async (tx) => {
  const ref = db.doc('pichacky/_pepr'), snap = await tx.get(ref);
  if (snap.exists) {
    const d = snap.data(), b = d && typeof d.pepr === 'string' && /^[A-Za-z0-9_-]{43,}$/.test(d.pepr) ? Buffer.from(d.pepr, 'base64url') : null;
    if (!b || b.length < 32) throw Object.assign(new Error('pepr'), {code: 'pepr'});
    return b;
  }
  const pepr = crypto.randomBytes(32);
  tx.set(ref, {pepr: pepr.toString('base64url'), zalozeno: now()});
  return pepr;
});

// Záznam od klienta → očištěný, nebo null. Volitelně z = u verze ze serveru, ze které změna vychází,
// kdy = čas akce v telefonu (sken, ťuknutí); neplatné hodnoty se berou jako neposlané.
function zaznam(x, t) {
  if (!jeObj(x) || typeof x.id !== 'string' || !ID_RE.test(x.id)) return null;
  if (!celeC(x.start) || x.start < OD_KDY || x.start > t + DEN) return null;
  if (x.end !== null && (!celeC(x.end) || x.end < x.start || x.end > x.start + DELKA_MAX)) return null;
  if (typeof x.est !== 'boolean' || typeof x.del !== 'boolean' || !celeC(x.u) || x.u === 0) return null;
  return {id: x.id, start: x.start, end: x.end, est: x.est, del: x.del, u: x.u > t + U_DOPREDU ? t : x.u,
    z: celeC(x.z) ? x.z : undefined, kdy: celeC(x.kdy) ? x.kdy : undefined};
}
const stejny = (a, b) => a.u === b.u && a.start === b.start && (a.end ?? null) === b.end && !!a.est === b.est && !!a.del === b.del;
const obsah = (d) => ({start: d.start, end: d.end ?? null, est: !!d.est, del: !!d.del});
const ven = (id, d) => ({id, ...obsah(d), u: d.u, up: d.up ?? null});

// Řádek do databáze; smazaný v konzoli bez časů
function radek(z, s) {
  const a = z.del ? null : praha(z.start), maKonec = !z.del && z.end !== null;
  return {...obsah(z), u: z.u, s, up: z.up, ...(z.zalozeno ? {zalozeno: z.zalozeno} : {}), ...(z.uPred ? {uPred: z.uPred} : {}),
    den: a && a.den, zacatek: a && a.cas, konec: maKonec ? praha(z.end).cas : null,
    hodin: maKonec ? Math.round((z.end - z.start) / HODINA * 100) / 100 : null};
}
// Je změna uloženého řádku ruční oprava? Běžné je ukončit (skenem nebo odhadem), vrátit vlastní konec a hned vzít zpět nový začátek.
function jeOprava(a, b, t) {
  if (b.del) return !a.del && (a.up === 's' || t - (a.zalozeno || 0) > VRATIT);
  if (a.del || a.start !== b.start) return true;
  const konec = a.end ?? null;
  if (b.end === null) return konec !== null && a.up === 's'; // konec od správce zrušený
  if (konec === null) return !b.est && kdyAkce(b, t) - b.end > RUCNE;
  return konec !== b.end || (!!a.est && !b.est); // i potvrzení odhadu
}
// Kdy v telefonu vznikla změna: `kdy` od klienta (oříznuté na start..teď), jinak `u` (uTel = `u` před sloučením s opravou správce)
const kdyAkce = (b, t) => b.kdy !== undefined ? Math.min(t, Math.max(b.start, b.kdy)) : b.uTel || b.u;
// Viděl telefon uloženou verzi `b`? Nový klient to říká v `z`. U starého rozhoduje kurzor; řádky v jeho minutovém
// překryvu (viz konec sync) mohly vzniknout souběžně se stažením, berou se proto jako neviděné.
const videl = (od, z, b) => z.z !== undefined ? z.z === b.u : !!od && (od.id ? b.s < od.s || (b.s === od.s && z.id <= od.id) : b.s <= od.s);
// Zápisy dne včetně nových, nebo null nad stropem
function strop(p, t, kolik) {
  const d = praha(t).den, n = (jeObj(p.limit) && p.limit.d === d ? p.limit.n || 0 : 0) + kolik;
  return n > ZAPISU_DEN ? null : {d, n};
}

// Odběr oznámení od prohlížeče (PushSubscription.toJSON) → {endpoint, keys: {p256dh, auth}}, nebo null.
// Jen https, bez portu a přihlašovacích údajů, jen známé push služby (jinak by server posílal požadavky kamkoli).
const B64U = /^[A-Za-z0-9_-]+={0,2}$/;
function endpoint(v) {
  if (typeof v !== 'string' || v.length < 20 || v.length > 1000 || /\s/.test(v)) return null;
  let u;
  try { u = new URL(v); } catch { return null; }
  const h = u.hostname.toLowerCase();
  if (u.protocol !== 'https:' || u.port || u.username || u.password) return null;
  return PUSH_HOSTY.includes(h) || PUSH_DOMENY.some(d => h.endsWith(d) && h.length > d.length) ? v : null;
}
function odber(s) {
  if (!jeObj(s) || Object.keys(s).some(k => !['endpoint', 'keys', 'expirationTime'].includes(k))) return null;
  if (s.expirationTime !== undefined && s.expirationTime !== null && !celeC(s.expirationTime)) return null;
  const e = endpoint(s.endpoint), k = s.keys;
  if (!e || !jeObj(k) || Object.keys(k).length !== 2 || typeof k.p256dh !== 'string' || typeof k.auth !== 'string') return null;
  if (!B64U.test(k.p256dh) || k.p256dh.length < 80 || k.p256dh.length > 100) return null;
  if (!B64U.test(k.auth) || k.auth.length < 16 || k.auth.length > 32) return null;
  return {endpoint: e, keys: {p256dh: k.p256dh, auth: k.auth}};
}
// Uložené odběry profilu (jen platný tvar); s klice jen ty, jejichž telefon je pořád přihlášený
const odbery = (p, klice) => Object.fromEntries(Object.entries(jeObj(p.push) ? p.push : {})
  .filter(([, x]) => jeObj(x) && jeObj(x.sub) && typeof x.sub.endpoint === 'string' && celeC(x.u) && (!klice || ma(klice, x.k))));
// Start nejnovějšího otevřeného měření z dotazu na otevřené řádky a právě zapisovaných změn [[id, řádek]], nebo null
function nejnovejsi(docs, zmenene) {
  const m = new Map();
  for (const d of docs) { const x = d.data(); if (!x.del && (x.end ?? null) === null && celeC(x.start)) m.set(d.id, x.start); }
  for (const [id, z] of zmenene) if (!z.del && z.end === null) m.set(id, z.start); else m.delete(id);
  return m.size ? Math.max(...m.values()) : null;
}
const otevreneQ = (db, cislo) => db.collection(`pichacky/${cislo}/zaznamy`).where('end', '==', null).where('del', '==', false).limit(OTEVRENYCH);
// Klíče VAPID z pichacky/_push v transakci (souběžné první volání je vygeneruje jen jednou); bez generátoru null, když chybí
async function nactiVapid(db, now, novy) {
  const ref = db.doc('pichacky/_push');
  return db.runTransaction(async (tx) => {
    const d = (await tx.get(ref)).data();
    if (d && typeof d.verejny === 'string' && typeof d.soukromy === 'string') return {verejny: d.verejny, soukromy: d.soukromy};
    if (!novy) return null;
    const k = novy();
    if (!k || typeof k.publicKey !== 'string' || typeof k.privateKey !== 'string') throw Object.assign(new Error('vapid'), {code: 'vapid'});
    tx.set(ref, {verejny: k.publicKey, soukromy: k.privateKey, zalozeno: now()});
    return {verejny: k.publicKey, soukromy: k.privateKey};
  });
}

// Tým: člen včetně bývalých, aktivní člen, platní správci
const novy = (tym) => !!tym && tym.v === 2; // tým s pseudonymy (starší týmy nový kód nevidí)
const clovek = (tym, c) => ma(tym.clenove, c) ? tym.clenove[c] : null;
const aktivni = (tym, c) => !!clovek(tym, c) && (tym.clenove[c].do ?? null) === null;
const aktivnich = (tym) => Object.keys(tym.clenove || {}).filter(c => aktivni(tym, c)).length;
const spravci = (tym) => (Array.isArray(tym.spravci) ? tym.spravci : []).filter(c => aktivni(tym, c));
const jmenaSpravcu = (tym) => spravci(tym).map(c => tym.clenove[c].jmeno);
const jePosledni = (tym, c) => spravci(tym).length === 1 && spravci(tym)[0] === c;
// Stálé pořadí přidání do týmu (klient podle něj čísluje „Člen N“ bez klíče); i návrat bývalého člena je nové přidání
const dalsiPoradi = (tym) => Math.max(0, ...Object.values(tym.clenove || {}).map(m => celeC(m && m.poradi) ? m.poradi : 0)) + 1;
const vObdobi = (m, start) => start >= m.od && ((m.do ?? null) === null || start <= m.do);

// Co je špatně na časech od správce, nebo null
function chybaCasu(z, ted, m, t) {
  if (z.start > t || z.end > t) return 'budoucnost';
  if (!vObdobi(m, z.start)) return 'obdobi';
  if (z.end === null) return ted && (ted.end ?? null) === null ? null : 'konec';
  return z.end <= z.start ? 'konec' : z.end - z.start > DEN ? 'delka' : null;
}
// Minuty, které řádek zabírá (sekundy správce nevidí); zapomenuté měření je jen bod
function minuty(r, t) {
  const a = Math.floor(r.start / MINUTA), konec = r.end ?? (t - r.start <= BEZI_MAX ? t : r.start);
  return [a, Math.max(a + 1, Math.floor(konec / MINUTA))];
}

// docId = FieldPath.documentId(); '__name__' je totéž textem (ať jde modul testovat bez Firebase)
// novyVapid = () => {publicKey, privateKey} (web-push generateVAPIDKeys), volá se jen při úplně prvním push-klic
function createHandler(db, {now = Date.now, docId = '__name__', novyVapid = null} = {}) {
  const profil = (cislo) => db.doc(`pichacky/${cislo}`);
  const zaznamRef = (cislo, id) => db.doc(`pichacky/${cislo}/zaznamy/${id}`);
  const tymRef = (tid) => db.doc(`pichacky/_tymy/seznam/${tid}`);
  const kodRef = (kod) => db.doc(`pichacky/_kody/seznam/${kod}`);
  const data = (snap) => snap.exists ? snap.data() || {} : null;
  const klice = (p) => jeObj(p.klice) ? p.klice : {};
  // Druh platného klíče: telefon platí, dokud ho nevytlačí jiný; správa 30 dní od posledního použití
  const druh = (p, k, t) => ma(klice(p), k) ? 'klice' : ma(p.kliceSpravy, k) && t - p.kliceSpravy[k] < VICE_DNI ? 'kliceSpravy' : null;
  const maKlic = (p, k, t) => !!p && !!druh(p, k, t);
  // Přidá nový klíč zařízení, nad limit vypadne nejdéle nepoužitý; kvůli správě nejdřív jiný klíč správy
  function pridejKlic(p, t, sprava) {
    const klic = crypto.randomBytes(32).toString('base64url'), mapy = {klice: {}, kliceSpravy: {}};
    const stare = ['klice', 'kliceSpravy'].flatMap((d, i) => Object.entries(jeObj(p[d]) ? p[d] : {}).map(([k, kdy]) => ({d, i, k, kdy})))
      .filter(x => !x.i || t - x.kdy < VICE_DNI).sort((a, b) => (sprava ? a.i - b.i : 0) || b.kdy - a.kdy).slice(0, KLICU_MAX - 1);
    for (const x of stare) mapy[x.d][x.k] = x.kdy;
    mapy[sprava ? 'kliceSpravy' : 'klice'][sha(klic)] = t;
    return {klic, mapy};
  }

  // Tvar vstupu; platnost klíče se ověřuje až v transakci
  const klicOk = (k) => typeof k === 'string' && k.length > 0 && k.length <= 100;
  const odOk = (od) => od === null || od === undefined
    || (jeObj(od) && celeC(od.s) && typeof od.id === 'string' && (od.id === '' || ID_RE.test(od.id)));

  const NE = {ok: false};
  let vapid = null; // klíče VAPID, po prvním načtení v paměti instance
  let pepr = null;  // Promise pepře, po prvním načtení v paměti instance; nikdy se neloguje ani nevrací
  const peprP = () => pepr ||= nactiPepr(db, now).catch((e) => { pepr = null; throw e; });

  // Chybný PIN se počítá do zámku: každá pátá chyba zamkne, další zámek je dvojnásobný
  function chybnyPin(tx, ref, p, t) {
    const chyb = (p.chyb || 0) + 1, zamek = chyb % CHYB_MAX === 0;
    const zamcenoDo = zamek ? t + Math.min(ZAMEK_MAX, ZAMEK * 2 ** (chyb / CHYB_MAX - 1)) : 0;
    tx.set(ref, {...p, chyb, zamcenoDo});
    return [403, zamek ? {zbyva: 0, zamcenoDo} : {zbyva: CHYB_MAX - chyb % CHYB_MAX}];
  }

  // Akce týmu v transakci: ověří klíč a načte tým volajícího (null = v žádném není); fn(tx, p, tym, t)
  // Klíči správy se tu zapíše čas použití (nejvýš jednou za hodinu), ať po 30 dnech nepropadne, když se používá.
  const clen = (b, fn) => klicOk(b.klic) && db.runTransaction(async (tx) => {
    const t = now(), ref = profil(b.cislo), k = sha(b.klic), p = data(await tx.get(ref)), d = p && druh(p, k, t);
    if (!d) return [401, NE];
    const tym = p.tym ? data(await tx.get(tymRef(p.tym))) : null, muj = novy(tym) && aktivni(tym, b.cislo) ? tym : null;
    if (d !== 'kliceSpravy' || t - p.kliceSpravy[k] < HODINA) return fn(tx, p, muj, t);
    let psano = false;
    const tx2 = {get: (...a) => tx.get(...a), getAll: (...a) => tx.getAll(...a), delete: (...a) => tx.delete(...a),
      set: (r, ...a) => { psano ||= r.path === ref.path; return tx.set(r, ...a); }};
    const r = await fn(tx2, {...p, kliceSpravy: {...p.kliceSpravy, [k]: t}}, muj, t);
    if (!psano) tx.set(ref, {...p, kliceSpravy: {...p.kliceSpravy, [k]: t}});
    return r;
  });
  const spravce = (b, fn) => clen(b, (tx, p, tym, t) => !tym || !spravci(tym).includes(b.cislo) ? [403, NE]
    : p.silny !== true ? [412, {pin: true}] : fn(tx, p, tym, t));

  // Tým podle kódu, null nad stropem pokusů; počítá se každý pokus
  async function podleKodu(tx, p, kod, t) {
    const h = Math.floor(t / HODINA), n = jeObj(p.pokusy) && p.pokusy.h === h ? p.pokusy.n || 0 : 0;
    if (n >= POKUSU_HODINA) return null;
    const k = data(await tx.get(kodRef(kod))), tym = k && data(await tx.get(tymRef(k.tid)));
    return {pokusy: {h, n: n + 1}, tid: k && k.tid, tym: novy(tym) && tym.kod === kod ? tym : null};
  }
  // Proč se kódem připojit nejde, nebo null (muj = tým, ve kterém volající už je)
  const prekazka = (p, muj, k) => !k.tym ? [404, NE] : muj && p.tym !== k.tid ? [409, {nazev: muj.nazev, tid: p.tym}]
    : !spravci(k.tym).length ? [409, {bezSpravce: true}] : null;
  async function novyKod(tx) {
    for (;;) {
      const kod = nahodne(KOD_ZNAKY, 8);
      if (!(await tx.get(kodRef(kod))).exists) return kod;
    }
  }
  // Odkdy správce řádky uvidí: 1. den aktuálního měsíce v Praze. Platí i pro návrat bývalého člena (staré od..do se zahodí),
  // ať správce nevidí záznamy z doby mimo tým ani záznamy předchozího majitele čísla
  const odKdy = (t) => mesicOd(praha(t).den.slice(0, 7));
  // Odchod: řádky do teď správce dál vidí
  function odchod(tx, tid, tym, cislo, p, t) {
    tx.set(tymRef(tid), {...tym, spravci: spravci(tym).filter(c => c !== cislo),
      clenove: {...tym.clenove, [cislo]: {...tym.clenove[cislo], do: t}}});
    if (p && p.tym === tid) tx.set(profil(cislo), {...p, tym: null});
  }
  // Historie opravy; id od nejnovější, ať ji jde číst bez řazení a bez složeného indexu
  const zapisZmenu = (tx, cislo, zaznam, kdo, kdy, a, b) => tx.set(db.doc(`pichacky/${cislo}/zmeny/${1e13 - kdy}-${nahodne(ID_ZNAKY, 8)}`),
    {zaznam, kdo, kdy, pred: a ? obsah(a) : null, po: obsah(b)});

  // Dočištění profilu se značkou `mazani`: záznamy a historie po dávkách, nakonec dokument profilu.
  // Každá dávka je transakce, která znovu čte profil: když mezitím číslo někdo založil (značka zmizela), nesmaže nic.
  // Zápisy jen tx.delete a čtení dotazu přes tx.get, jako jinde v souboru (žádné db.batch).
  async function docisti(cislo) {
    for (let i = 0; i < MAZAT_KOL; i++) {
      const hotovo = await db.runTransaction(async (tx) => {
        const p = data(await tx.get(profil(cislo)));
        if (!p || !p.mazani) return true;
        for (const c of ['zaznamy', 'zmeny']) {
          const {docs} = await tx.get(db.collection(`pichacky/${cislo}/${c}`).limit(MAZAT_DAVKA));
          if (docs.length) { for (const d of docs) tx.delete(db.doc(`pichacky/${cislo}/${c}/${d.id}`)); return false; }
        }
        tx.delete(profil(cislo));
        return true;
      });
      if (hotovo) return;
    }
    throw Object.assign(new Error('docisteni'), {code: 'docisteni'});
  }

  // Založení v transakci; null = číslo má značku `mazani` a je potřeba ho nejdřív dočistit
  const zalozit = (b) => db.runTransaction(async (tx) => {
    const t = now(), ref = profil(b.cislo), brzda = db.doc('pichacky/_zakladani'), p = data(await tx.get(ref));
    if (p) return p.mazani ? null : [409, {ok: false}];
    const z = data(await tx.get(brzda)) || {}, hodina = Math.floor(t / HODINA);
    const n = z.hodina === hodina ? z.n || 0 : 0, celkem = z.celkem || 0;
    if (n >= NOVYCH_ZA_HODINU || celkem >= NOVYCH_CELKEM) return [429, {ok: false}];
    const k = pridejKlic({}, t), pin = await novyPin(b.pin);
    tx.set(ref, {pin, silny: b.pin.length >= SILNY_PIN, ...k.mapy, chyb: 0, zamcenoDo: 0, zalozeno: t, limit: {d: praha(t).den, n: 0}, tym: null});
    tx.set(brzda, {...z, hodina, n: n + 1, celkem: celkem + 1});
    return [200, {klic: k.klic}];
  });

  const akce = {
    // Celé v transakci: souběžné pokusy se seřadí a každý se započítá
    prihlas: (b) => PIN_RE.test(b.pin) && (b.sprava === undefined || typeof b.sprava === 'boolean') && db.runTransaction(async (tx) => {
      const t = now(), ref = profil(b.cislo), p = data(await tx.get(ref));
      if (!p || p.mazani) return [404, {novy: true}];
      if (p.zamcenoDo > t) return [423, {zamcenoDo: p.zamcenoDo}];
      if (!await pinSedi(b.pin, p.pin)) return chybnyPin(tx, ref, p, t);
      const n = pridejKlic(p, t, b.sprava);
      tx.set(ref, {...p, silny: b.pin.length >= SILNY_PIN, ...n.mapy, chyb: 0, zamcenoDo: 0});
      return [200, {klic: n.klic}];
    }),

    // Číslo s nedokončeným smazáním (značka `mazani`) se nejdřív dočistí, nový majitel nesmí dostat cizí záznamy
    zaloz: (b) => PIN_RE.test(b.pin) && (async () => {
      for (let i = 0; i < 2; i++) {
        const r = await zalozit(b);
        if (r) return r;
        await docisti(b.cislo);
      }
      return [409, {ok: false}];
    })(),

    // S klíčem správy (počítač, který může zůstat přihlášený) chce i starý PIN a chyby se počítají do zámku
    pin: (b) => PIN_RE.test(b.pin) && klicOk(b.klic) && (b.stary === undefined || tvar(b.stary, PIN_RE)) && db.runTransaction(async (tx) => {
      const t = now(), ref = profil(b.cislo), k = sha(b.klic), p = data(await tx.get(ref)), d = p && druh(p, k, t);
      if (!d) return [401, {ok: false}];
      const sprava = d === 'kliceSpravy';
      if (sprava && b.stary === undefined) return [400, {ok: false}];
      if (sprava && p.zamcenoDo > t) return [423, {zamcenoDo: p.zamcenoDo}];
      if (sprava && !await pinSedi(b.stary, p.pin)) return chybnyPin(tx, ref, p, t);
      tx.set(ref, {...p, ...(sprava ? {chyb: 0, zamcenoDo: 0} : {}), pin: await novyPin(b.pin), silny: b.pin.length >= SILNY_PIN,
        klice: {}, kliceSpravy: {}, [d]: {[k]: t}});
      return [200, {ok: true}];
    }),

    // Neplatný klíč = už je odhlášeno, taky 200
    odhlas: (b) => klicOk(b.klic) && db.runTransaction(async (tx) => {
      const ref = profil(b.cislo), k = sha(b.klic), p = data(await tx.get(ref)), t = now();
      if (maKlic(p, k, t)) {
        const d = druh(p, k, t), zbyle = {...p[d]}, push = odbery(p);
        delete zbyle[k];
        for (const [id, x] of Object.entries(push)) if (x.k === k) delete push[id]; // oznámení odhlášeného telefonu
        tx.set(ref, {...p, [d]: zbyle, ...(jeObj(p.push) ? {push} : {})});
      }
      return [200, {ok: true}];
    }),

    // Smazání profilu: jen klíč telefonu (správa ne) a správný PIN, chyby se počítají do zámku jako u přihlášení.
    // 1) transakce: odchod z týmu (poslední člen tým smaže i s kódem) a profil se přepíše na značku {mazani},
    //    takže hned neplatí žádný klíč ani PIN a číslo se tváří jako volné; 2) docisti() smaže záznamy, historii a profil.
    // Spadne-li krok 2 uprostřed, značka zůstane a zbytek dočistí `zaloz` téhož čísla dřív, než ho dostane nový majitel.
    smaz: (b) => PIN_RE.test(b.pin) && klicOk(b.klic) && (async () => {
      const r = await db.runTransaction(async (tx) => {
        const t = now(), ref = profil(b.cislo), p = data(await tx.get(ref));
        if (!p || p.mazani || druh(p, sha(b.klic), t) !== 'klice') return [401, NE];
        if (p.zamcenoDo > t) return [423, {zamcenoDo: p.zamcenoDo}];
        const tid = p.tym, tym = tid ? data(await tx.get(tymRef(tid))) : null; // čtení před zápisy
        if (!await pinSedi(b.pin, p.pin)) return chybnyPin(tx, ref, p, t);
        if (tym && clovek(tym, b.cislo)) {
          if (jePosledni(tym, b.cislo) && aktivnich(tym) > 1) return [409, {posledni: true}];
          if (!Object.keys(tym.clenove).some(c => c !== b.cislo && aktivni(tym, c))) {
            tx.delete(tymRef(tid));
            if (tym.kod) tx.delete(kodRef(tym.kod));
          } else {
            const clenove = {...tym.clenove};
            delete clenove[b.cislo]; // i jméno: záznamy po smazání správce stejně neuvidí
            tx.set(tymRef(tid), {...tym, spravci: spravci(tym).filter(c => c !== b.cislo), clenove});
          }
        }
        tx.set(ref, {mazani: t});
        return null;
      });
      if (r) return r;
      try { await docisti(b.cislo); } catch (e) { // profil už nejde použít, zbytek dočistí `zaloz`
        console.error('[LP] pichacky: smaz', (e && (e.code || e.name)) || 'chyba');
      }
      return [200, {ok: true}];
    })(),

    sync: (b) => klicOk(b.klic) && Array.isArray(b.zmeny) && b.zmeny.length <= ZMEN_MAX && odOk(b.od) && sync(b),

    // ja a spravciId: šifrová jména jsou vázaná na pseudonym (přidaná data), klient ho potřebuje k dešifrování
    tym: (b) => clen(b, (tx, p, tym) => [200, {tym: tym && {tid: p.tym, nazev: tym.nazev, jmeno: tym.clenove[b.cislo].jmeno, od: tym.clenove[b.cislo].od,
      spravce: spravci(tym).includes(b.cislo), spravci: jmenaSpravcu(tym), spravciId: spravci(tym), ja: b.cislo, kontrola: tym.kontrola}}]),

    // Pseudonym vlastního čísla (provozovatel si ho zapíše do pichacky/_provoz.cisla); jen s platným klíčem
    'moje-id': (b) => klicOk(b.klic) && (async () => {
      const p = data(await profil(b.cislo).get());
      return p && !p.mazani && maKlic(p, sha(b.klic), now()) ? [200, {id: b.cislo}] : [401, NE];
    })(),

    // tid volí klient (název je šifrovaný vázaně na tid, musí ho znát předem); obsazený = 409
    'tym-zaloz': (b) => {
      const nazev = sifra(b.nazev), jmeno = sifra(b.jmeno), tel = sifra(b.tel);
      return !!nazev && !!jmeno && !!tel && tvar(b.kontrola, KONTROLA_RE) && tvar(b.tid, TID_RE) && clen(b, async (tx, p, muj, t) => {
        if (muj) return [409, {nazev: muj.nazev, tid: p.tym}];
        if (p.silny !== true) return [412, {pin: true}];
        const brzda = db.doc('pichacky/_zakladani'), z = data(await tx.get(brzda)) || {}, tymu = z.tymu || 0;
        const hodina = Math.floor(t / HODINA), zaHodinu = z.tymHodina === hodina ? z.tymuHodina || 0 : 0, moje = p.tymuZalozil || 0;
        if (tymu >= TYMU_CELKEM || zaHodinu >= TYMU_ZA_HODINU || moje >= TYMU_NA_PROFIL) return [429, NE];
        const tid = b.tid;
        if ((await tx.get(tymRef(tid))).exists) return [409, {obsazeno: true}];
        const kod = await novyKod(tx);
        tx.set(tymRef(tid), {v: 2, nazev, kod, zalozeno: t, kontrola: b.kontrola, spravci: [b.cislo],
          clenove: {[b.cislo]: {jmeno, tel, od: mesicOd(praha(t).den.slice(0, 7)), do: null, poradi: 1}}});
        tx.set(kodRef(kod), {tid});
        tx.set(profil(b.cislo), {...p, tym: tid, tymuZalozil: moje + 1}); // za život profilu, odchod ho nesníží
        tx.set(brzda, {...z, tymu: tymu + 1, tymHodina: hodina, tymuHodina: zaHodinu + 1});
        return [200, {kod, tid}];
      });
    },

    'tym-nahled': (b) => tvar(b.kod, KOD_RE) && clen(b, async (tx, p, muj, t) => {
      const k = await podleKodu(tx, p, b.kod, t);
      if (!k) return [429, NE];
      tx.set(profil(b.cislo), {...p, pokusy: k.pokusy});
      return prekazka(p, muj, k) || [200, {tid: k.tid, nazev: k.tym.nazev, spravci: jmenaSpravcu(k.tym), spravciId: spravci(k.tym), ja: b.cislo,
        kontrola: k.tym.kontrola, od: odKdy(t),
        ...(muj ? {muj: true} : {})}];
    }),

    // Kdo už v týmu je, dostane 200 beze změny (opakovaný požadavek po výpadku)
    'tym-pripoj': (b) => {
      const jmeno = sifra(b.jmeno), tel = sifra(b.tel);
      return !!jmeno && !!tel && tvar(b.kod, KOD_RE) && clen(b, async (tx, p, muj, t) => {
        const k = await podleKodu(tx, p, b.kod, t);
        if (!k) return [429, NE];
        const ne = prekazka(p, muj, k) || (!muj && aktivnich(k.tym) >= CLENU_MAX ? [409, {plny: true}] : null), pridat = !ne && !muj;
        tx.set(profil(b.cislo), {...p, pokusy: k.pokusy, ...(pridat ? {tym: k.tid} : {})});
        if (pridat) tx.set(tymRef(k.tid), {...k.tym, clenove: {...k.tym.clenove, [b.cislo]: {jmeno, tel, od: odKdy(t), do: null, poradi: dalsiPoradi(k.tym)}}});
        return ne || [200, {ok: true, tid: k.tid}];
      });
    },

    'tym-odejdi': (b) => clen(b, (tx, p, tym, t) => {
      if (tym && jePosledni(tym, b.cislo) && aktivnich(tym) > 1) return [409, {posledni: true}];
      if (tym) odchod(tx, p.tym, tym, b.cislo, p, t);
      return [200, {ok: true}];
    }),

    // Veřejný klíč VAPID pro pushManager.subscribe (bez přihlášení); soukromý nikdy neodchází
    'push-klic': async () => {
      vapid ||= await nactiVapid(db, now, novyVapid);
      return [200, {verejny: vapid.verejny}];
    },

    // Odběr oznámení telefonu: sub = PushSubscription.toJSON(), nebo null + endpoint = zrušit. Jen klíč telefonu.
    push: (b) => {
      if (!klicOk(b.klic) || !ma(b, 'sub')) return false;
      const sub = b.sub === null ? null : odber(b.sub), konec = b.sub === null ? endpoint(b.endpoint) : sub && sub.endpoint;
      return !!konec && db.runTransaction(async (tx) => {
        const t = now(), ref = profil(b.cislo), k = sha(b.klic), p = data(await tx.get(ref));
        if (!p || p.mazani || druh(p, k, t) !== 'klice') return [401, NE];
        const id = sha(konec), ted = odbery(p);
        delete ted[id];
        if (sub) ted[id] = {sub, u: t, k};
        tx.set(ref, {...p, push: Object.fromEntries(Object.entries(ted).sort((x, y) => y[1].u - x[1].u).slice(0, PUSH_MAX))});
        return [200, {ok: true}];
      });
    },

    'tym-prehled': (b) => tvar(b.mesic, MESIC_RE) && prehled(b),
    provoz: (b) => provoz(b),
    'tym-uprav': (b) => uprav(b),

    'tym-historie': (b) => tvar(b.koho, PID_RE) && tvar(b.id, ID_RE) && spravce(b, async (tx, p, tym) => {
      const m = clovek(tym, b.koho), r = m && data(await tx.get(zaznamRef(b.koho, b.id)));
      if (!r || !vObdobi(m, r.start)) return [404, NE];
      const {docs} = await tx.get(db.collection(`pichacky/${b.koho}/zmeny`).where('zaznam', '==', b.id).limit(ZMEN_HISTORIE));
      // kdo: null = správce jiného týmu, ve kterém byl člověk dřív
      // kdoId kvůli dešifrování jména (vázané na pseudonym)
      return [200, {zmeny: docs.map(d => d.data()).map(x => {
        const m = clovek(tym, x.kdo);
        return {kdo: m ? m.jmeno : null, kdoId: m ? x.kdo : null, kdy: x.kdy, pred: x.pred, po: x.po};
      })}];
    }),

    'tym-clen': (b) => {
      const jmeno = b.jmeno === undefined ? null : sifra(b.jmeno);
      const platne = !!jmeno || b.odeber === true || typeof b.spravce === 'boolean';
      const jedno = [b.jmeno, b.odeber, b.spravce].filter(x => x !== undefined).length === 1;
      return tvar(b.koho, PID_RE) && platne && jedno && spravce(b, async (tx, p, tym, t) => {
        const m = clovek(tym, b.koho), je = aktivni(tym, b.koho), uz = spravci(tym).includes(b.koho), ref = tymRef(p.tym);
        if (!m || (b.spravce === true && !je)) return [404, NE];
        if (jmeno) tx.set(ref, {...tym, clenove: {...tym.clenove, [b.koho]: {...m, jmeno}}});
        else if (b.spravce === true) {
          if ((data(await tx.get(profil(b.koho))) || {}).silny !== true) return [412, {pin: true, koho: b.koho}];
          if (!uz) tx.set(ref, {...tym, spravci: [...spravci(tym), b.koho]});
        } else {
          if (jePosledni(tym, b.koho)) return [409, {posledni: true}];
          if (b.odeber && je) odchod(tx, p.tym, tym, b.koho, b.koho === b.cislo ? p : data(await tx.get(profil(b.koho))), t);
          else if (uz) tx.set(ref, {...tym, spravci: spravci(tym).filter(c => c !== b.koho)});
        }
        return [200, {ok: true}];
      });
    },

    'tym-kod': (b) => spravce(b, async (tx, p, tym) => {
      const kod = await novyKod(tx);
      tx.delete(kodRef(tym.kod));
      tx.set(kodRef(kod), {tid: p.tym});
      tx.set(tymRef(p.tym), {...tym, kod});
      return [200, {kod}];
    }),
  };

  // Docházka týmu za pražský měsíc. Dotazy jen na jednopolní indexy (dvě rovnosti Firestore sloučí sám).
  async function prehled(b) {
    const r = await spravce(b, (tx, p, tym) => ({tym, tid: p.tym}));
    if (!r || !r.tym) return r;
    const tym = r.tym, t = now(), od = mesicOd(b.mesic), konec = mesicOd(b.mesic, 1);
    const jeden = async ([cislo, m]) => {
      const col = db.collection(`pichacky/${cislo}/zaznamy`), je = aktivni(tym, cislo);
      const a = Math.max(od, m.od), z = je ? konec : Math.min(konec, m.do + 1);
      const [mesic, otevrene] = await Promise.all([
        a < z ? col.where('start', '>=', a).where('start', '<', z).orderBy('start').limit(RADKU_MESIC).get() : {docs: []},
        je ? col.where('end', '==', null).where('del', '==', false).limit(OTEVRENYCH).get() : {docs: []},
      ]);
      const radky = new Map();
      for (const d of [...mesic.docs, ...otevrene.docs]) {
        const {del, ...x} = ven(d.id, d.data());
        if (!del && vObdobi(m, x.start)) radky.set(x.id, {...x, ...(x.start < od || x.start >= konec ? {mimo: true} : {})});
      }
      return {id: cislo, jmeno: m.jmeno, tel: m.tel ?? null, od: m.od, do: m.do ?? null, poradi: celeC(m.poradi) ? m.poradi : null, spravce: spravci(tym).includes(cislo),
        radky: [...radky.values()].sort((x, y) => x.start - y.start), ...(mesic.docs.length === RADKU_MESIC ? {necele: true} : {})};
    };
    const lide = Object.entries(tym.clenove), clenove = [];
    for (let i = 0; i < lide.length; i += DAVKA_LIDI) clenove.push(...await Promise.all(lide.slice(i, i + DAVKA_LIDI).map(jeden)));
    return [200, {tid: r.tid, nazev: tym.nazev, kod: tym.kod, kontrola: tym.kontrola, ja: b.cislo, ted: t, clenove}];
  }

  // Provozovatel služby: kolik lidí je právě v práci ve všech týmech. Oprávnění = pseudonym v pichacky/_provoz.cisla a silný PIN.
  // Jen čtení mimo transakci; stejné dotazy na jednopolní indexy jako přehled týmu (žádný collectionGroup).
  // Odpověď nemá jména, názvy ani pseudonymy lidí (provozovatel je nepotřebuje), jen počty a časy; staré týmy bez v: 2 se přeskočí.
  async function provoz(b) {
    const r = await clen(b, async (tx, p) => {
      const z = data(await tx.get(db.doc('pichacky/_provoz')));
      if (!z || !Array.isArray(z.cisla) || !z.cisla.includes(b.cislo)) return [403, NE];
      return p.silny !== true ? [412, {pin: true}] : {ok: true};
    });
    if (!r || !r.ok) return r;
    const t = now();
    const [seznam, brzda] = await Promise.all([db.collection('pichacky/_tymy/seznam').limit(PROVOZ_TYMU).get(),
      db.doc('pichacky/_zakladani').get()]);
    const tymy = seznam.docs.map(d => ({tid: d.id, tym: d.data() || {}})).filter(x => novy(x.tym)).sort((a, b) => (a.tid < b.tid ? -1 : 1));
    let zbyva = PROVOZ_LIDI, zkraceno = false;
    const lidi = new Set(), ukoly = [];
    for (const {tid, tym} of tymy) {
      for (const c of Object.keys(jeObj(tym.clenove) ? tym.clenove : {}).filter(c => aktivni(tym, c))) {
        lidi.add(c);
        if (zbyva > 0) { zbyva--; ukoly.push({tid, cislo: c, m: tym.clenove[c]}); } else zkraceno = true;
      }
    }
    // Otevřené měření jako v přehledu týmu; poslední změna = nejvyšší `s` (jednopolní řazení, bez složeného indexu)
    const jeden = async ({tid, cislo, m}) => {
      const col = db.collection(`pichacky/${cislo}/zaznamy`);
      const [otevrene, posl] = await Promise.all([col.where('end', '==', null).where('del', '==', false).limit(OTEVRENYCH).get(),
        col.orderBy('s', 'desc').limit(1).get()]);
      const bezi = otevrene.docs.map(d => d.data()).filter(x => !x.del && celeC(x.start) && vObdobi(m, x.start))
        .sort((x, y) => y.start - x.start)[0];
      const s = posl.docs.length ? posl.docs[0].data().s : null;
      return {tid, bezi: bezi ? bezi.start : null, s: celeC(s) ? s : null};
    };
    const stav = [];
    for (let i = 0; i < ukoly.length; i += DAVKA_LIDI) stav.push(...await Promise.all(ukoly.slice(i, i + DAVKA_LIDI).map(jeden)));
    const ven = tymy.map(({tid, tym}) => {
      const moji = stav.filter(x => x.tid === tid), sCasy = moji.map(x => x.s).filter(x => x !== null);
      return {tid, clenu: Object.keys(jeObj(tym.clenove) ? tym.clenove : {}).length, aktivnich: aktivnich(tym),
        vPraci: moji.filter(x => x.bezi !== null).sort((x, y) => x.bezi - y.bezi).map(x => ({od: x.bezi, dlouho: t - x.bezi > BEZI_MAX})),
        naposledy: sCasy.length ? Math.max(...sCasy) : null, spravcu: spravci(tym).length};
    }).sort((a, b) => b.vPraci.length - a.vPraci.length || (a.tid < b.tid ? -1 : 1));
    const zal = data(brzda);
    return [200, {cas: t, tymy: ven, souhrn: {tymu: ven.length, lidi: lidi.size, vPraci: ven.reduce((n, x) => n + x.vPraci.length, 0),
      profilu: zal && celeC(zal.celkem) ? zal.celkem : null}, ...(zkraceno ? {zkraceno: true} : {})}];
  }

  // Správce založí (id null), opraví nebo smaže řádek kolegy; telefon kolegy ho dostane přes sync
  function uprav(b) {
    const novy = b.id === null, del = b.del;
    if (!tvar(b.koho, PID_RE) || typeof del !== 'boolean' || (novy ? del : !tvar(b.id, ID_RE) || !celeC(b.u))) return false;
    if (!del && (!celeC(b.start) || (b.end !== null && !celeC(b.end)))) return false;
    return spravce(b, async (tx, p, tym, t) => {
      const m = clovek(tym, b.koho), id = novy ? nahodne(ID_ZNAKY, 16) : b.id, ref = zaznamRef(b.koho, id);
      if (!m) return [404, NE];
      if (!aktivni(tym, b.koho)) return [409, {byvaly: true}]; // souhlas slibuje jen, že správce dál uvidí
      const ted = novy ? null : data(await tx.get(ref));
      if (!novy && (!ted || !vObdobi(m, ted.start))) return [404, NE];
      if (ted && ted.u !== b.u) return [409, {radek: ven(id, ted)}];
      const z = {...obsah(del ? ted : b), est: false, del, u: Math.max(t, ted ? ted.u + 1 : 0), up: 's', zalozeno: ted ? ted.zalozeno : t,
        uPred: ted && (ted.uPred || ted.u)}; // víc oprav za sebou: telefon zná verzi před první z nich
      if (ted && (del ? ted.del : stejny({...ted, u: z.u}, z))) return [200, {radek: ven(id, ted)}]; // beze změny
      if (!del) {
        const duvod = chybaCasu(z, ted, m, t);
        if (duvod) return [400, {duvod}];
        const [za, zk] = minuty(z, t);
        const okoli = await tx.get(db.collection(`pichacky/${b.koho}/zaznamy`).where('start', '>=', z.start - DELKA_MAX)
          .where('start', '<', zk * MINUTA).orderBy('start', 'desc').limit(STRANKA));
        const kolize = okoli.docs.filter(d => d.id !== id).map(d => d.data()).filter(r => !r.del && za < minuty(r, t)[1]);
        if (kolize.length) {
          const s = kolize.find(r => vObdobi(m, r.start)); // řádek mimo období správce nevidí, jen se dozví, že překáží
          return [422, {s: s ? {start: s.start, end: s.end ?? null} : null}];
        }
      }
      // Měření bez konce u kolegy (profil.bezi) podle opravy; čtení před zápisy
      const jaSam = b.koho === b.cislo, pk = jaSam ? p : data(await tx.get(profil(b.koho)));
      const bezi = pk && !pk.mazani ? nejnovejsi((await tx.get(otevreneQ(db, b.koho))).docs, [[id, z]]) : null;
      const limit = strop(p, t, 1);
      if (!limit) return [429, NE];
      tx.set(ref, radek(z, t));
      zapisZmenu(tx, b.koho, id, b.cislo, t, ted, z);
      tx.set(profil(b.cislo), {...p, limit, ...(jaSam ? {bezi} : {})});
      if (!jaSam && pk && !pk.mazani && (!ma(pk, 'bezi') || pk.bezi !== bezi)) tx.set(profil(b.koho), {...pk, bezi});
      return [200, {radek: ven(id, z)}];
    });
  }

  // Zápis změn telefonu (novější `u` vyhrává) a vrácení všeho, co se na serveru změnilo od kurzoru
  async function sync({cislo, klic, zmeny, od}) {
    const ref = profil(cislo), k = sha(klic);
    const zapis = await db.runTransaction(async (tx) => {
      const t = now(), p = data(await tx.get(ref)); // čas až uvnitř: při opakování transakce musí `s` odpovídat zápisu
      if (!maKlic(p, k, t)) return {kod: 401};
      const odmitnuto = [], platne = [];
      for (const x of zmeny) {
        const z = zaznam(x, t);
        if (z) platne.push(z);
        else odmitnuto.push(jeObj(x) && typeof x.id === 'string' ? x.id.slice(0, 100) : null);
      }
      const ids = [...new Set(platne.map(z => z.id))], refy = ids.map(id => zaznamRef(cislo, id));
      const bylo = new Map((refy.length ? await tx.getAll(...refy) : []).map((s, i) => [ids[i], data(s)])), stav = new Map(bylo);
      const psat = new Set(), novejsi = new Set();
      for (const z of platne) {
        const ted = stav.get(z.id), b = bylo.get(z.id);
        // Telefon zapisuje sken dřív, než si stáhne změny. Opravu správce, kterou ještě neviděl, proto nepřepíše
        // ani s novějším `u`; projde jen konec, který v ní chybí.
        if (b && b.up === 's' && !videl(od, z, b)) {
          const x = z.u > (b.uPred || b.u) && !ted.del && (ted.end ?? null) === null && !z.del && z.end !== null
            && zaznam({...z, start: b.start, u: Math.max(z.u, b.u + 1)}, t);
          if (x) { stav.set(z.id, {...x, uTel: z.u}); psat.add(z.id); }
          else if (!stejny(ted, z)) novejsi.add(z.id);
          continue;
        }
        if (ted && ted.u > z.u) { novejsi.add(z.id); continue; }
        if (ted && stejny(ted, z)) continue; // po přihlášení chodí celá historie znovu: beze změny nepsat a nepočítat
        stav.set(z.id, z);
        psat.add(z.id);
      }
      const limit = strop(p, t, psat.size);
      if (psat.size && !limit) return {kod: 429};
      // Měření bez konce (profil.bezi) pro připomínku: dotaz jen při zápisu, nebo jednou u profilu, který pole ještě nemá
      const bezi = psat.size || !ma(p, 'bezi')
        ? nejnovejsi((await tx.get(otevreneQ(db, cislo))).docs, [...psat].map(id => [id, stav.get(id)])) : p.bezi;
      for (const id of psat) {
        const a = bylo.get(id), z = stav.get(id), oprava = !!a && jeOprava(a, z, t);
        stav.set(id, {...z, up: oprava ? 'r' : a ? a.up ?? null : null, zalozeno: a ? a.zalozeno : t});
        tx.set(zaznamRef(cislo, id), radek(stav.get(id), t));
        if (oprava && p.tym) zapisZmenu(tx, cislo, id, cislo, t, a, z); // nejvýš 2 zápisy na řádek, 401 na dávku
      }
      const d = druh(p, k, t), pouziti = t - p[d][k] >= HODINA; // čas použití klíče nejvýš jednou za hodinu
      if (psat.size || pouziti || !ma(p, 'bezi') || p.bezi !== bezi) {
        tx.set(ref, {...p, ...(psat.size ? {limit} : {}), ...(pouziti ? {[d]: {...p[d], [k]: t}} : {}), bezi});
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
      || !Object.prototype.hasOwnProperty.call(akce, b.a) || (b.a !== 'push-klic' && !tvar(b.cislo, CISLO_RE))
      || (b.pin !== undefined && typeof b.pin !== 'string')) {
      res.status(400).json({ok: false}); return;
    }
    try {
      // Od teď je b.cislo pseudonym: telefonní číslo dál nikam nejde (do databáze, odpovědi ani logu)
      const vstup = b.a === 'push-klic' ? b : {...b, cislo: pseudonym(await peprP(), b.cislo)};
      const r = await akce[b.a](vstup); // false = neplatný vstup akce
      if (r) res.status(r[0]).json(r[1]); else res.status(400).json({ok: false});
    } catch (e) {
      console.error('[LP] pichacky:', (e && (e.code || e.name)) || 'chyba');
      res.status(500).json({ok: false});
    }
  };
}

// Plánovaná funkce (každých 15 min): připomínka zapomenutého konce směny a ranní shrnutí správcům.
// posli(sub, zprava, {ttl, vapid}) → Promise; chyba se statusCode 404/410 = odběr už neplatí (smaže se).
// Loguje jen počty; nic o lidech. Zápisy do profilů a týmů v transakcích, čtení před zápisy.
function createPripominky(db, {now = Date.now, posli} = {}) {
  let vapid = null;
  const profil = (cislo) => db.doc(`pichacky/${cislo}`);
  const mrtvy = (e) => !!e && (e.statusCode === 404 || e.statusCode === 410);
  // Pošle zprávu na všechny odběry profilu (jen přihlášené telefony): {mrtve: id neplatných, odeslano: kolik prošlo, zbyva: platných po úklidu}
  async function rozesli(p, zprava, ven) {
    const mrtve = [], vse = Object.entries(odbery(p, jeObj(p.klice) ? p.klice : {}));
    let odeslano = 0;
    await Promise.all(vse.map(async ([id, x]) => {
      try { await posli(x.sub, zprava, {ttl: PUSH_TTL, vapid}); odeslano++; ven.odeslano++; } catch (e) { if (mrtvy(e)) mrtve.push(id); else ven.chyb++; }
    }));
    return {mrtve, odeslano, zbyva: vse.length - mrtve.length};
  }
  // Po odeslání: pryč neplatné odběry a odběry odhlášených telefonů, volitelně pripomenuto
  const uklid = (cislo, mrtve, pripomenuto, ven) => db.runTransaction(async (tx) => {
    const p = (await tx.get(profil(cislo))).data();
    if (!p || p.mazani) return;
    const push = odbery(p, jeObj(p.klice) ? p.klice : {});
    for (const id of mrtve) delete push[id];
    const smazano = Object.keys(odbery(p)).length - Object.keys(push).length;
    if (!smazano && (pripomenuto === undefined || p.pripomenuto === pripomenuto)) return;
    tx.set(profil(cislo), {...p, push, ...(pripomenuto !== undefined ? {pripomenuto} : {})});
    ven.smazano += smazano;
  });
  const lide = (n) => n === 1 ? '1 člověk má' : n < 5 ? `${n} lidé mají` : `${n} lidí má`;
  const odKdy = (bezi, t) => {
    const a = praha(bezi), [r, m, d] = a.den.split('-').map(Number);
    return a.den === praha(t).den ? a.cas : a.den === praha(t - DEN).den ? `včera ${a.cas}` : `${d}. ${m}. ${a.cas}`;
  };

  return async function pripominky() {
    const t = now(), ven = {pripominek: 0, odeslano: 0, chyb: 0, smazano: 0, tymu: 0};
    const ok = (d) => PID_RE.test(d.id); // jen profily s pseudonymem, staré pod číslem se přeskočí
    // Okno UPOZORNIT..PRIPOMINAT od nejnovějších: jen jednopolní index na `bezi` (automatický), žádný složený
    const {docs} = await db.collection('pichacky').where('bezi', '>', t - PRIPOMINAT).where('bezi', '<=', t - UPOZORNIT)
      .orderBy('bezi', 'desc').limit(PRIPOMINEK).get();
    const komu = docs.filter(ok).map(d => ({cislo: d.id, p: d.data() || {}}))
      .filter(({p}) => celeC(p.bezi) && p.bezi > 0 && p.pripomenuto !== p.bezi && Object.keys(odbery(p, jeObj(p.klice) ? p.klice : {})).length);
    if (komu.length) vapid ||= await nactiVapid(db, now, null);
    if (vapid) {
      for (let i = 0; i < komu.length; i += DAVKA_LIDI) {
        await Promise.all(komu.slice(i, i + DAVKA_LIDI).map(async ({cislo, p}) => {
          const {mrtve, odeslano, zbyva} = await rozesli(p, {title: 'Pořád měříš?', body: `Od ${odKdy(p.bezi, t)}, už ${Math.floor((t - p.bezi) / HODINA)} h. Ťukni a ukonči směnu.`,
            tag: 'pichacky-konec', url: '/pichacky/#konec'}, ven);
          ven.pripominek++;
          // pripomenuto jen když aspoň jedna odešla, nebo už nezbyl žádný platný odběr; jinak (jen přechodné chyby, 5xx a spol.)
          // to další běh zkusí znovu, nejdéle do PRIPOMINAT od začátku měření
          await uklid(cislo, mrtve, odeslano || !zbyva ? p.bezi : undefined, ven);
        }));
      }
    }
    // Ranní shrnutí správcům jednou denně v 7:00–7:14 Praha (cron běží v :00, :15, …)
    const ted = praha(t), [h, min] = ted.cas.split(':').map(Number);
    if (h === 7 && min < 15) await shrnuti(t, ted.den, ven);
    return ven;
  };

  async function shrnuti(t, den, ven) {
    const {docs} = await db.collection('pichacky').where('bezi', '<=', t - BEZI_MAX).limit(SHRNUTI_LIDI).get();
    const poTymech = new Map();
    for (const d of docs) {
      const p = d.data() || {};
      if (!PID_RE.test(d.id) || typeof p.tym !== 'string' || !celeC(p.bezi) || !p.bezi) continue;
      if (!poTymech.has(p.tym)) poTymech.set(p.tym, []);
      poTymech.get(p.tym).push({cislo: d.id, bezi: p.bezi});
    }
    for (const [tid, kdo] of [...poTymech].slice(0, TYMU_CELKEM)) {
      // Zápis `shrnuto` dřív než odeslání: radši vynechat než poslat dvakrát
      const r = await db.runTransaction(async (tx) => {
        const ref = db.doc(`pichacky/_tymy/seznam/${tid}`), tym = (await tx.get(ref)).data();
        if (!novy(tym) || tym.shrnuto === den) return null;
        const n = kdo.filter(x => aktivni(tym, x.cislo) && vObdobi(tym.clenove[x.cislo], x.bezi)).length;
        if (!n) return null;
        tx.set(ref, {...tym, shrnuto: den});
        return {n, spravci: spravci(tym)};
      });
      if (!r || !r.spravci.length) continue;
      vapid ||= await nactiVapid(db, now, null);
      if (!vapid) return;
      ven.tymu++;
      const zprava = {title: `${lide(r.n)} měření bez konce`, body: `Otevři správu a oprav ${r.n === 1 ? 'ho' : 'je'}.`,
        tag: 'pichacky-sprava', url: '/pichacky-sprava/'};
      for (const c of r.spravci) {
        const p = (await profil(c).get()).data();
        if (!p || p.mazani || p.silny !== true) continue; // jen správce se silným PINem, stejně jako ve správě
        const {mrtve} = await rozesli(p, zprava, ven);
        if (mrtve.length) await uklid(c, mrtve, undefined, ven);
      }
    }
  }
}

module.exports = {createHandler, createPripominky};
