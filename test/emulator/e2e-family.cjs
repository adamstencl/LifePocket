// Rodina 4 lidí (Adam správce, Jana, Petr, Lenka) + druhá skupina „Parta" (Petr, Lenka) ve skutečné appce proti emulátoru.
// Každý uživatel má vlastní prohlížečový kontext (390×844, cs-CZ, Europe/Prague), všichni běží současně.
// Mechanismus jako e2e.cjs: app.js přes page.route upravený JEN V TESTU na projekt demo-lifepocket + connect*Emulator,
// SDK 10.12.0 z npm, ostatní hosty zablokované. Volání Cloud Functions z appky (claudeProxy, deleteAccount) obslouží test:
// claudeProxy vrací pevnou odpověď (AI se nevolá), deleteAccount běží jako skutečná funkce z functions/index.js
// proti emulátoru (onCall .run). Cron sendScheduledNotifications se spouští přímo s FCM záznamníkem (jako functions.test.mjs).
// Kontroly jsou „měkké": každý scénář sbírá OK/FAIL a pokračuje; na konci souhrn, FAIL → exit 1.
// Snímky problémů: $E2E_SHOTS (výchozí /tmp/lp-e2e-family). Spuštění: bash test/emulator/run-e2e.sh family
'use strict';
const fs = require('fs'), path = require('path');
const {chromium} = require('playwright');

const ROOT = path.join(__dirname, '..', '..');
const PROJECT = 'demo-lifepocket';
const FS_HOST = process.env.FIRESTORE_EMULATOR_HOST, AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST;
if(!FS_HOST || !AUTH_HOST) throw new Error('Spusť přes run-e2e.sh family (emulators:exec s firestore,auth)');
process.env.GCLOUD_PROJECT = PROJECT;
process.env.FIREBASE_CONFIG = JSON.stringify({projectId: PROJECT});
const SHOTS = process.env.E2E_SHOTS || '/tmp/lp-e2e-family';
fs.mkdirSync(SHOTS, {recursive: true});

// ── Functions z repa s FCM záznamníkem (produkční kód beze změny) ──
const FN = path.join(ROOT, 'functions', 'index.js');
const freq = require('module').createRequire(FN);
const sent = [];
const fakeMessaging = {send: async msg => { sent.push(msg); return 'projects/' + PROJECT + '/messages/fake'; }};
const msgPath = freq.resolve('firebase-admin/messaging');
const realMsg = freq('firebase-admin/messaging');
freq.cache[msgPath].exports = {...realMsg, getMessaging: () => fakeMessaging};
const fns = freq(FN);
const {getFirestore, Timestamp} = freq('firebase-admin/firestore');
const {getAuth} = freq('firebase-admin/auth');
const db = getFirestore(), adminAuth = getAuth();

const SDK_DIR = path.join(__dirname, 'node_modules', 'firebase-sdk-app');
const MIME = {'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp'};
const PW = 'test-heslo-123';
const TZ = 'Europe/Prague';
const TODAY = new Intl.DateTimeFormat('sv-SE', {timeZone: TZ}).format(new Date());
const ISO = new Date().toISOString();
const T0 = Date.now();
const USERS = {
  adam: {name: 'Adam', gender: 'm'}, jana: {name: 'Jana', gender: 'f'},
  petr: {name: 'Petr', gender: 'm'}, lenka: {name: 'Lenka', gender: 'f'},
};
const UIDS = Object.keys(USERS);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const J = JSON.stringify;

// ── Úprava app.js jen pro test (stejná jako e2e.cjs) ──
function patchApp(src) {
  const rep = (from, to) => { if(!src.includes(from)) throw new Error('e2e: v app.js chybí ' + from.slice(0, 60)); src = src.replace(from, to); };
  const sdk = /const FB_SDK='https:\/\/www\.gstatic\.com\/firebasejs\/([\d.]+)\/'/.exec(src);
  if(!sdk) throw new Error('e2e: FB_SDK nenalezeno');
  const want = JSON.parse(fs.readFileSync(path.join(SDK_DIR, 'package.json'), 'utf8')).version;
  if(sdk[1] !== want) throw new Error(`e2e: app.js používá SDK ${sdk[1]}, test má ${want}`);
  rep('projectId:"lifepocket-d8f0e"', `projectId:"${PROJECT}"`);
  rep("import{getAuth,", 'import{connectAuthEmulator,getAuth,');
  rep("import{getFirestore,", 'import{connectFirestoreEmulator,getFirestore,');
  rep('const fb=initializeApp(FC),auth=getAuth(fb),gp=new GoogleAuthProvider();',
    `const fb=initializeApp(FC),auth=getAuth(fb),gp=new GoogleAuthProvider();connectAuthEmulator(auth,'http://${AUTH_HOST}',{disableWarnings:true});`);
  rep("catch(e){ console.warn('[LP] cache Firestore:',e?.code||e?.name); db=getFirestore(fb); }",
    `catch(e){ console.warn('[LP] cache Firestore:',e?.code||e?.name); db=getFirestore(fb); }\nconnectFirestoreEmulator(db,'${FS_HOST.split(':')[0]}',${FS_HOST.split(':')[1]});`);
  return src + '\n;window.__ev=s=>eval(s);\n';
}
const APP = patchApp(fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8'));
const local = new Set([FS_HOST, AUTH_HOST]);
const APP_HOST = 'localhost:5199';
const FN_HOST = `europe-west1-${PROJECT}.cloudfunctions.net`;

// ── Výsledky ──
const results = [];   // {scn, name, ok, detail}
let curScn = '';
const check = (name, ok, detail = '') => {
  results.push({scn: curScn, name, ok: !!ok, detail: ok ? '' : String(detail || '')});
  console.log((ok ? 'ok   - ' : 'FAIL - ') + curScn + ' | ' + name + (ok ? '' : ' :: ' + String(detail).slice(0, 400)));
  return !!ok;
};
const note = s => { results.push({scn: curScn, name: s, ok: true, info: true}); console.log('# ' + curScn + ' | ' + s); };

// ── Odpověď Cloud Functions pro appku (callable protokol) ──
const fnCalls = [];
function jwtPayload(h) { try { return JSON.parse(Buffer.from(String(h).replace(/^Bearer /, '').split('.')[1], 'base64url').toString()); } catch(e) { return null; } }
async function handleFn(route) {
  const req = route.request(), u = new URL(req.url());
  const cors = {'access-control-allow-origin': `http://${APP_HOST}`, 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, OPTIONS',
    'access-control-allow-credentials': 'true'};
  if(req.method() === 'OPTIONS') return route.fulfill({status: 204, headers: cors, body: ''});
  const name = u.pathname.slice(1);
  let body = {}; try { body = JSON.parse(req.postData() || '{}'); } catch(e) {}
  const tok = jwtPayload(req.headers()['authorization']);
  const uid = tok && (tok.user_id || tok.sub);
  fnCalls.push({name, uid, data: body.data});
  const reply = (status, obj) => route.fulfill({status, headers: {...cors, 'content-type': 'application/json'}, body: J(obj)});
  try {
    if(name === 'claudeProxy' && body.data?.mode === 'shopParse') {
      // Pevná odpověď „AI" na „mléko, dva rohlíky a máslo" (parsování modelem se netestuje, jen klientská část)
      return reply(200, {result: {items: [{name: 'mléko', quantity: null, unit: null, note: null, unsure: false},
        {name: 'rohlíky', quantity: 2, unit: 'ks', note: null, unsure: false}, {name: 'máslo', quantity: null, unit: null, note: null, unsure: false}], remaining: 49}});
    }
    // Pozvánky (5.29.1): skutečné funkce z functions/index.js proti emulátoru (Auth i Firestore)
    if(name === 'myReferral' || name === 'claimReferral') {
      const r = await fns[name].run({auth: {uid, token: tok}, data: body.data, rawRequest: {headers: {}}});
      return reply(200, {result: r});
    }
    if(name === 'deleteAccount') {
      const r = await fns.deleteAccount.run({auth: {uid, token: tok}, data: body.data, rawRequest: {headers: {}}});
      return reply(200, {result: r});
    }
    return reply(404, {error: {status: 'NOT_FOUND', message: 'test: funkce ' + name + ' není v e2e'}});
  } catch(e) {
    console.error('# fn ' + name + ' chyba:', e.code, e.message);
    return reply(400, {error: {status: String(e.code || 'internal').toUpperCase().replace(/-/g, '_'), message: e.message}});
  }
}

async function wipe() {
  await fetch(`http://${FS_HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, {method: 'DELETE'});
  await fetch(`http://${AUTH_HOST}/emulator/v1/projects/${PROJECT}/accounts`, {method: 'DELETE'});
}
async function seed() {
  await wipe();
  for(const [uid, u] of Object.entries(USERS)) {
    await adminAuth.createUser({uid, email: uid + '@test.local', password: PW, emailVerified: true, displayName: u.name});
    // Bez skupiny: skupinu založí / připojí se přes appku. Falešné FCM tokeny pro cron (push se neposílá, jen zaznamená)
    await db.doc(`users/${uid}/profile/main`).set({prezdivka: u.name, nickname: u.name, avatarId: 'rex', lang: 'cs', tz: TZ,
      gender: u.gender, modules: ['habits', 'shopping', 'calendar', 'goals', 'checklist', 'mealplan', 'cooking', 'finance'],
      healthConsent: {v: 1, at: ISO}, style: 'home',
      fcmTokens: {dev1: {token: 'tok1-' + uid, platform: 'web', updatedAt: ISO}},
      notifSettings: {eveningDigest: false}});
  }
}

async function openUser(browser, uid) {
  const ctx = await browser.newContext({locale: 'cs-CZ', timezoneId: TZ, viewport: {width: 390, height: 844}, serviceWorkers: 'block'});
  const blocked = [], errors = [], logs = [];
  await ctx.route(url => !local.has(url.host), async route => {
    const u = new URL(route.request().url());
    if(u.host === APP_HOST) {
      let p = decodeURIComponent(u.pathname); if(p.endsWith('/')) p += 'index.html';
      if(p === '/app.js') return route.fulfill({status: 200, contentType: 'text/javascript', body: APP});
      const f = path.join(ROOT, p);
      if(!f.startsWith(ROOT) || !fs.existsSync(f)) return route.fulfill({status: 404, body: ''});
      return route.fulfill({status: 200, contentType: MIME[path.extname(f)] || 'application/octet-stream', body: fs.readFileSync(f)});
    }
    if(u.hostname === 'www.gstatic.com' && /^\/firebasejs\/[\d.]+\/firebase-[a-z-]+\.js$/.test(u.pathname)) {
      const f = path.join(SDK_DIR, path.basename(u.pathname));
      if(fs.existsSync(f)) return route.fulfill({status: 200, contentType: 'text/javascript', body: fs.readFileSync(f)});
    }
    if(u.host === FN_HOST) return handleFn(route);
    blocked.push(u.hostname);
    return route.abort();
  });
  const page = await ctx.newPage();
  page.on('console', m => {
    const s = m.text();
    logs.push(m.type() + ': ' + s);
    if(m.type() === 'error' || /permission|denied|insufficient/i.test(s)) errors.push(s);
  });
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('dialog', d => { logs.push('dialog: ' + d.message()); d.accept().catch(() => {}); });
  if(process.env.E2E_DEBUG) page.on('console', m => console.error(`# [${uid}]`, m.type(), m.text().slice(0, 300)));
  await page.goto(`http://${APP_HOST}/`);
  await page.waitForFunction(() => typeof window.__ev === 'function', null, {timeout: 30000});
  // Záznam všech toastů (texty pro kontrolu hlášek)
  await page.evaluate(() => {
    window.__toasts = [];
    const t = document.getElementById('toast');
    if(t) new MutationObserver(() => { if(t.textContent) window.__toasts.push(t.textContent); }).observe(t, {childList: true, characterData: true, subtree: true});
  });
  await page.evaluate(([e, p]) => window.__ev(`signInWithEmailAndPassword(auth, ${JSON.stringify(e)}, ${JSON.stringify(p)})`), [uid + '@test.local', PW]);
  await page.waitForFunction(() => { try { return window.__ev('!!CU && !!prof && !!prof.prezdivka'); } catch(e) { return false; } }, null, {timeout: 30000});
  const usr = {uid, name: USERS[uid].name, ctx, page, blocked, errors, logs,
    ev: s => page.evaluate(x => window.__ev(x), s),
    toasts: () => page.evaluate(() => window.__toasts.slice()),
    clearToasts: () => page.evaluate(() => { window.__toasts.length = 0; })};
  return usr;
}
// Čeká na podmínku v appce; vrací true/false (nevyhazuje)
async function waitEv(u, expr, ms = 15000) {
  try { await u.page.waitForFunction(x => { try { return !!window.__ev(x); } catch(e) { return false; } }, expr, {timeout: ms, polling: 200}); return true; }
  catch(e) { return false; }
}
async function waitFor(fn, ms = 15000) {
  const end = Date.now() + ms;
  for(;;) { try { if(await fn()) return true; } catch(e) {} if(Date.now() > end) return false; await sleep(250); }
}
let shotN = 0;
async function shot(u, label) {
  const f = path.join(SHOTS, `${String(++shotN).padStart(2, '0')}-${u.uid}-${label.replace(/[^a-z0-9-]+/gi, '_').slice(0, 50)}.png`);
  try { await u.page.screenshot({path: f}); console.log('# snímek ' + f); } catch(e) {}
  return f;
}
const permErrs = u => u.errors.filter(e => /permission|insufficient/i.test(e));

// Spuštění cronu (volitelně s posunutým časem: fake Date jen po dobu běhu)
const RealDate = Date;
async function runCron(atMs) {
  await db.doc('config/cronRun').delete();
  const o = [console.log, console.warn, console.error], errs = [];
  console.log = console.warn = () => {}; console.error = (...a) => errs.push(a.join(' '));
  const off = atMs ? atMs - RealDate.now() : 0;
  if(off) {
    global.Date = class extends RealDate {
      constructor(...a) { if(a.length) super(...a); else super(RealDate.now() + off); }
      static now() { return RealDate.now() + off; }
    };
  }
  try { await fns.sendScheduledNotifications.run({scheduleTime: new Date().toISOString()}); }
  catch(e) { errs.push('throw: ' + e.message); }
  finally { global.Date = RealDate; [console.log, console.warn, console.error] = o; }
  return errs;
}
const pushOf = uid => sent.filter(m => String(m.token).endsWith('-' + uid));
const pushTxt = m => (m.data?.title || m.notification?.title || '') + ' | ' + (m.data?.body || m.notification?.body || '');
// Ms pro „dnes HH:MM" v Praze
function pragueMs(hhmm) {
  for(const off of [1, 2]) {
    const ms = RealDate.parse(`${TODAY}T${hhmm}:00Z`) - off * 3600e3;
    const f = new Intl.DateTimeFormat('en-GB', {timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false}).format(new RealDate(ms));
    if(f === hhmm) return ms;
  }
  return null;
}

(async () => {
  await seed();
  const browser = await chromium.launch({args: ['--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessRespectPreflightResults']});
  const U = {};
  let G = '', P = '';          // kód rodiny, kód Party
  const scn = async (name, fn) => {
    curScn = name;
    console.log('\n== ' + name);
    const nFail = results.filter(r => !r.ok).length;
    try { await fn(); }
    catch(e) {
      check('scénář doběhl bez výjimky', false, e && (e.stack || e.message));
      for(const u of Object.values(U)) await shot(u, name.slice(0, 12) + '-vyjimka');
      return;
    }
    if(results.filter(r => !r.ok).length > nFail) for(const u of Object.values(U)) await shot(u, name.slice(0, 14) + '-fail');
  };
  try {
    for(const uid of UIDS) U[uid] = await openUser(browser, uid);
    const {adam, jana, petr, lenka} = U;
    const all = [adam, jana, petr, lenka];
    const gq = () => J(G), pq = () => J(P);

    // ───────────────────────── 1. Skupina ─────────────────────────
    await scn('1 Skupina', async () => {
      const ok = await adam.ev(`createFamily('Rodina')`);
      check('Adam založí skupinu Rodina (createFamily → true)', ok === true, 'vráceno ' + ok + '; toasty ' + J(await adam.toasts()));
      G = await adam.ev('familyId');
      check('kód skupiny má tvar WORD-XXXXXX', /^[A-Z]{4}-[A-HJKMNP-Z2-9]{6}$/.test(G || ''), G);
      // Jana: ruční zadání (malá písmena, mezera místo pomlčky) do pole v Nastavení
      await jana.ev(`sp('settings')`);
      await jana.ev(`(document.getElementById('family-join-form')||{style:{}}).style.display='block'`);
      const typed = G.toLowerCase().replace('-', ' ');
      const hasInp = await jana.ev(`!!document.getElementById('family-code-inp')`);
      check('pole pro kód skupiny v Nastavení existuje', hasInp);
      if(hasInp) { await jana.page.fill('#family-code-inp', typed); }
      const rj = hasInp ? await jana.ev(`joinFamily()`) : await jana.ev(`joinFamily(${gq()})`);
      check(`Jana se připojí ručně zadaným kódem „${typed}"`, rj === true, 'vráceno ' + rj + '; toasty ' + J(await jana.toasts()));
      for(const u of [petr, lenka]) {
        const r = await u.ev(`joinFamily(${gq()})`);
        check(`${u.name} se připojí kódem z pozvánky`, r === true, 'vráceno ' + r + '; ' + J(await u.toasts()));
      }
      for(const u of all) {
        const s = await waitEv(u, `familyId === ${gq()} && Object.keys(groupDataOf(familyId)?.members||{}).length === 4`, 15000);
        check(`${u.name} vidí Rodinu se 4 členy`, s, await u.ev(`JSON.stringify(Object.keys(groupDataOf(familyId)?.members||{}))`).catch(e => e.message));
      }
      const fam = (await db.doc(`families/${G}`).get()).data();
      check('role: Adam admin, ostatní member', fam.members.adam.role === 'admin' && ['jana', 'petr', 'lenka'].every(u => fam.members[u].role === 'member'), J(fam.members));
      check('jména členů ve skupině', ['Adam', 'Jana', 'Petr', 'Lenka'].every((n, i) => fam.members[UIDS[i]].name === n), J(fam.members));
      // Opakované připojení stejného kódu
      await jana.clearToasts();
      const again = await jana.ev(`joinFamily(${gq()})`);
      check('opakované připojení do stejné skupiny odmítnuto (grp.already)', again === false && (await jana.toasts()).some(t => /už|already/i.test(t)), J(await jana.toasts()));
      // Parta: Petr založí jako druhou skupinu (se sdíleným nákupem, aby šlo přepínat seznamy), Lenka se připojí
      const rp = await petr.ev(`createExtraGroup({name:'Parta', flags:{shareShop:true, shareCal:true, shareChecklist:true}})`);
      check('Petr založí druhou skupinu Parta (vrací kód, 5.29)', typeof rp === 'string' && /^[A-Z]{4}-/.test(rp), J(await petr.toasts()));
      P = await petr.ev(`extraGroupIds[extraGroupIds.length-1]`);
      const rl = await lenka.ev(`joinExtraGroup(${pq()})`);
      check('Lenka se připojí do Party', rl === true, J(await lenka.toasts()));
      // Rychlé dvojí klepnutí na připojení (Jana do Party 2× současně)
      const dbl = await jana.ev(`Promise.all([joinExtraGroup(${pq()}), joinExtraGroup(${pq()})])`);
      const jp = await jana.ev(`JSON.stringify(extraGroupIds)`);
      const jprof = (await db.doc('users/jana/profile/main').get()).data();
      check('dvojí rychlé připojení: extraGroupIds bez duplicity', (jprof.extraGroupIds || []).filter(x => x === P).length <= 1 && JSON.parse(jp).filter(x => x === P).length <= 1,
        'vráceno ' + J(dbl) + ', paměť ' + jp + ', profil ' + J(jprof.extraGroupIds));
      const pm = (await db.doc(`families/${P}`).get()).data().members;
      const jt = await jana.toasts();
      note(`dvojí připojení: výsledky ${J(dbl)}, Jana v members Party: ${!!pm.jana}, paměť ${jp}, profil ${J(jprof.extraGroupIds)}, toasty ${J(jt.slice(-3))}`);
      check('dvojí rychlé připojení: žádná chybová hláška, když připojení ve skutečnosti proběhlo', !(pm.jana && jt.some(t => /nepodařilo|chyba|selhal/i.test(t))), J(jt.slice(-3)));
      check('dvojí rychlé připojení: paměť appky odpovídá serveru (Jana je ve skupině ⇔ extraGroupIds obsahuje Partu)', !!pm.jana === JSON.parse(jp).includes(P), `members ${!!pm.jana}, paměť ${jp}`);
      // Jana z Party zase odejde (Parta je jen Petr + Lenka)
      if(pm.jana && !(await jana.ev(`extraGroupIds.includes(${pq()})`))) {
        note('Jana je v Partě, ale appka o tom neví → úklid přes admin (odchod přes UI nejde)');
        await db.doc(`families/${P}`).update({'members.jana': require('module').createRequire(FN)('firebase-admin/firestore').FieldValue.delete()});
        await db.doc('users/jana/profile/main').update({extraGroupIds: require('module').createRequire(FN)('firebase-admin/firestore').FieldValue.arrayRemove(P)});
        await sleep(1500);
      }
      if((await jana.ev(`extraGroupIds.includes(${pq()})`))) {
        await jana.ev(`leaveExtraGroup(${pq()})`);
        await jana.page.waitForSelector('#leave-btn', {timeout: 5000}).catch(() => {});
        await jana.page.check('#m-leavegrp input[value="none"]').catch(() => {});
        await jana.page.click('#leave-btn').catch(() => {});
        await waitEv(jana, `!extraGroupIds.includes(${pq()})`, 10000);
      }
      const party = (await db.doc(`families/${P}`).get()).data();
      check('Parta má přesně Petra (admin) a Lenku', J(Object.keys(party.members).sort()) === J(['lenka', 'petr']) && party.members.petr.role === 'admin', J(party.members));
      check('Lenka má 2 skupiny (myGroupIds)', J(await lenka.ev(`myGroupIds()`)) === J([G, P]), J(await lenka.ev(`myGroupIds()`)));
      // Přepínání skupin v Nákupu (Lenka): Rodina ↔ Parta
      await lenka.ev(`sp('shopping')`);
      await lenka.ev(`setShopView(${pq()})`);
      const v1 = await lenka.ev(`shopGid()`);
      await lenka.ev(`setShopView(${gq()})`);
      const v2 = await lenka.ev(`shopGid()`);
      check('Lenka přepne nákup Parta → Rodina', v1 === P && v2 === G, `po Partě ${v1}, po Rodině ${v2}`);
      // Kód cizí skupiny bez sdílení neexistující: chybný kód
      await adam.clearToasts();
      const bad = await adam.ev(`joinExtraGroup('DOMA-ZZZZZZ')`);
      check('neexistující kód: odmítnuto s hláškou', bad === false && (await adam.toasts()).length > 0, J(await adam.toasts()));
    });

    // Kurzory upozornění od začátku testu (jinak by cron začal „teď" a nic z historie neposlal)
    for(const uid of UIDS) {
      const gs = uid === 'petr' || uid === 'lenka' ? [G, P] : [G];
      const upd = {groupNotif: {challenge: 'instant', react: 'instant', shop: 'instant', cal: 'instant', check: 'instant', quiet: null}};
      upd.groupNotifSent = Object.fromEntries(gs.map(g => [g, {instant: T0 - 60000, q15: T0 - 60000, evening: T0 - 60000}]));
      await db.doc(`users/${uid}/profile/main`).set(upd, {merge: true});
    }

    // ───────────────────────── 2. Nákup ─────────────────────────
    await scn('2 Nákup', async () => {
      for(const u of all) { await u.ev(`sp('shopping')`); await u.ev(`setShopView(${gq()})`); }
      for(const u of all) await waitEv(u, `!!shopGrp[${gq()}]?.loaded`, 10000);
      // Jana píše do pole: „2 rohlíky" → parsování množství
      const prs = await jana.ev(`JSON.stringify(parseShopInput('2 rohlíky'))`);
      check('parseShopInput("2 rohlíky") → rohlíky / 2 ks', prs === J({name: 'rohlíky', qty: '2 ks'}), prs);
      for(const txt of ['Jablka 1,5 kg', 'Šťavnatý ananas', 'Žluťoučký kůň úpěl ďábelské ódy – velmi dlouhá položka nákupu, která má víc než šedesát znaků']) {
        await jana.page.fill('#shop-inp', txt);
        await jana.ev(`addShopItem()`);
        await sleep(150);
      }
      const ok1 = await waitEv(petr, `shopGrpItems(${gq()}).some(i=>i.name==='Jablka' && i.qty==='1,5 kg') && shopGrpItems(${gq()}).some(i=>i.name==='Šťavnatý ananas')`);
      check('Petr vidí Janiny položky (Jablka 1,5 kg, Šťavnatý ananas)', ok1, await petr.ev(`JSON.stringify(shopGrpItems(${gq()}).map(i=>[i.name,i.qty]))`));
      const long = await petr.ev(`shopGrpItems(${gq()}).find(i=>/^Žluťoučký/.test(i.name))?.name||''`);
      check('dlouhá položka uložená (zkrácená na ≤ 60 znaků, diakritika zachovaná)', long.length > 0 && long.length <= 60 && /ďábelské/.test(long), long);
      const by = (await db.collection(`families/${G}/shopItems`).get()).docs.map(d => d.data()).filter(d => d.name === 'Jablka')[0];
      check('položka nese autora addedBy=jana, addedByName=Jana', by && by.addedBy === 'jana' && by.addedByName === 'Jana', J(by));
      // Rychlé dvojí přidání stejné položky
      await jana.page.fill('#shop-inp', 'Chleba');
      await Promise.all([jana.ev(`addShopItem()`), jana.ev(`addShopItem()`)]);
      await sleep(800);
      const nCh = (await db.collection(`families/${G}/shopItems`).where('name', '==', 'Chleba').get()).size;
      check('dvojí rychlé „Přidat" nevytvoří 2× Chleba', nCh === 1, 'počet ' + nCh);
      // Diktování textem (shopParse přes mock AI) → kontrolní list → Přidat
      await jana.ev(`_sd.target='shop'`);
      await jana.ev(`sdSubmit('mléko, dva rohlíky a máslo')`);
      const rev = await jana.page.waitForSelector('#m-sdrev', {timeout: 8000}).then(() => true, () => false);
      check('diktování: otevře se kontrolní list položek', rev, J(await jana.toasts()));
      if(rev) {
        const rows = await jana.ev(`JSON.stringify(_sdRev.rows.map(r=>[r.name,r.quantity,r.unit,r.on,r.dup]))`);
        note('kontrolní list: ' + rows);
        check('kontrolní list: mléko, rohlíky 2 ks, máslo', /mléko/.test(rows) && /rohlíky",2,"ks"/.test(rows) && /máslo/.test(rows), rows);
        await jana.ev(`sdRevOk()`);
        await sleep(500);
      }
      const ok2 = await waitEv(lenka, `['mléko','máslo'].every(n=>shopGrpItems(${gq()}).some(i=>i.name===n && !i.done)) && shopGrpItems(${gq()}).some(i=>i.name==='rohlíky' && i.qty==='2 ks')`);
      check('Lenka vidí nadiktované mléko, rohlíky (2 ks), máslo', ok2, await lenka.ev(`JSON.stringify(shopGrpItems(${gq()}).map(i=>[i.name,i.qty]))`));
      // Petr si vezme „Kdo koupí" u mléka přes úpravu položky
      const mid = await petr.ev(`shopGrpItems(${gq()}).find(i=>i.name==='mléko')?.id`);
      await petr.ev(`openShopItemEdit(${J(mid)})`);
      const hasPick = await petr.page.waitForSelector(`#m-shopedit .grp-pick-row[data-a1="petr"]`, {timeout: 5000}).then(() => true, () => false);
      check('úprava položky nabízí „Kdo koupí" s Petrem', hasPick);
      if(hasPick) await petr.page.click(`#m-shopedit .grp-pick-row[data-a1="petr"]`);
      else await petr.ev(`shopItemAssign(${J(mid)}, 'petr')`);
      const ok3 = await waitEv(jana, `shopGrpItems(${gq()}).find(i=>i.id===${J(mid)})?.assignee==='petr'`);
      check('Jana vidí: mléko koupí Petr', ok3);
      await sleep(300);
      const buyTxt = await jana.ev(`[...document.querySelectorAll('.shop-buy')].map(b=>b.textContent.trim()).join('|')`);
      check('štítek u položky u Jany: „Petr"', /Petr/.test(buyTxt), buyTxt);
      const buyMe = await petr.ev(`[...document.querySelectorAll('.shop-buy')].map(b=>b.textContent.trim()).join('|')`);
      note('štítek u Petra: ' + buyMe);
      // Filtr Moje / Nepřiřazené (Petr)
      await petr.ev(`setShopWho('me')`);
      await sleep(300);
      const mine = await petr.ev(`[...document.querySelectorAll('#shop-list .shop-item, .shop-item')].filter(e=>e.offsetParent).map(e=>e.textContent.replace(/\\s+/g,' ').trim().slice(0,30))`);
      check('filtr Moje u Petra ukazuje jen mléko', mine.length >= 1 && mine.every(s => /mléko/i.test(s)), J(mine));
      const chips = await petr.ev(`[...document.querySelectorAll('.shop-who-chip')].map(b=>b.textContent.replace(/\\s+/g,' ').trim())`);
      note('čipy filtru: ' + J(chips));
      await petr.ev(`setShopWho('none')`);
      await sleep(300);
      const none = await petr.ev(`[...document.querySelectorAll('.shop-item')].filter(e=>e.offsetParent).map(e=>e.textContent.replace(/\\s+/g,' ').trim().slice(0,30))`);
      check('filtr Nepřiřazené neobsahuje mléko', none.length > 0 && !none.some(s => /^mléko/i.test(s)), J(none));
      await petr.ev(`setShopWho('')`);
      // Lenka odškrtne máslo
      const bid = await lenka.ev(`shopGrpItems(${gq()}).find(i=>i.name==='máslo')?.id`);
      await lenka.ev(`toggleShopItem(${J(bid)}, false)`);
      const ok4 = await waitEv(adam, `shopGrpItems(${gq()}).find(i=>i.id===${J(bid)})?.done===true`);
      check('Adam vidí máslo odškrtnuté (Lenka koupila)', ok4);
      // Souběh: Jana i Petr odškrtnou chleba současně
      const cid = await jana.ev(`shopGrpItems(${gq()}).find(i=>i.name==='Chleba')?.id`);
      await Promise.all([jana.ev(`toggleShopItem(${J(cid)}, false)`), petr.ev(`toggleShopItem(${J(cid)}, false)`)]);
      await sleep(1500);
      const chd = (await db.doc(`families/${G}/shopItems/${cid}`).get()).data();
      check('souběžné odškrtnutí 2 lidmi: položka zůstane koupená', chd && chd.done === true, J(chd));
      // Jídelníček → Do nákupu: 2 recepty se společnými surovinami (sčítání množství)
      const rec = [
        {name: 'Palačinky', portions: 4, ingredients: [{name: 'mléko', qty: '500 ml'}, {name: 'vejce', qty: '2 ks'}, {name: 'hladká mouka', qty: '250 g'}]},
        {name: 'Bábovka', portions: 4, ingredients: [{name: 'mléko', qty: '250 ml'}, {name: 'vejce', qty: '4 ks'}, {name: 'máslo', qty: '100 g'}]},
      ];
      for(const [i, r] of rec.entries()) await db.doc(`users/jana/savedRecipes/r${i}`).set({...r, savedAt: new Date(T0 - i * 1000).toISOString()});
      await jana.ev(`subSavedRecipes()`);
      await waitEv(jana, `savedRecipes.length >= 2`);
      await jana.ev(`sp('mealplan')`);
      await jana.ev(`subscribeGroupMeal(${gq()})`);
      await waitEv(jana, `!!mealGrp[${gq()}]?.loaded`);
      check('Jana má jídelníček skupiny (mealGid = Rodina)', (await jana.ev(`mealGid()`)) === G, await jana.ev(`mealGid()`));
      await jana.ev(`setDoc(doc(db,'families',${gq()},'mealplan','week'), {d0:{m1:'Palačinky'}, d1:{m2:'Bábovka'}}, {merge:true})`);
      await waitEv(jana, `mealPlanOf(${gq()}).d1?.m2==='Bábovka'`);
      const before = (await db.collection(`families/${G}/shopItems`).get()).docs.map(d => d.data());
      await jana.clearToasts();
      await jana.ev(`mealplanToShopping()`);
      await sleep(1500);
      const after = (await db.collection(`families/${G}/shopItems`).get()).docs.map(d => d.data());
      const open = n => after.filter(i => i.name === n && !i.done);
      note('Do nákupu toasty: ' + J(await jana.toasts()));
      note('po Do nákupu: ' + J(after.filter(i => !i.done).map(i => [i.name, i.qty])));
      check('vejce sečtena 2 + 4 = 6 ks (jedna položka)', open('vejce').length === 1 && /^6\s*ks$/.test(open('vejce')[0].qty || ''), J(open('vejce')));
      check('mléko: jedna nekoupená položka (bez duplicity s nadiktovaným)', open('mléko').length === 1, J(open('mléko')));
      note('mléko po sčítání: ' + J(open('mléko').map(i => i.qty)) + ' (nadiktované bez množství + 500 ml + 250 ml)');
      check('máslo: odškrtnuté (koupené) se nesčítá, přidá se nové 100 g', open('máslo').length === 1 && /100\s*g/.test(open('máslo')[0].qty || ''), J(after.filter(i => i.name === 'máslo')));
      check('Lenka vidí suroviny z jídelníčku', await waitEv(lenka, `shopGrpItems(${gq()}).some(i=>i.name==='hladká mouka')`));
      // Parta: nákup oddělený
      await lenka.ev(`setShopView(${pq()})`);
      await waitEv(lenka, `!!shopGrp[${pq()}]?.loaded`);
      await lenka.page.fill('#shop-inp', 'Chipsy');
      await lenka.ev(`addShopItem()`);
      check('Petr vidí Chipsy v Partě', await waitEv(petr, `(subscribeGroupShop(${pq()}),shopGrpItems(${pq()}).some(i=>i.name==='Chipsy'))`));
      check('Chipsy nejsou v Rodině', !(await adam.ev(`shopGrpItems(${gq()}).some(i=>i.name==='Chipsy')`)));
      await lenka.ev(`setShopView(${gq()})`);
    });

    // ───────────────────────── 3. Kalendář ─────────────────────────
    await scn('3 Kalendář', async () => {
      for(const u of all) await u.ev(`sp('calendar')`);
      const d1 = await adam.ev(`addDays(toDS(), 2)`);
      // Adam: nová událost přes formulář, sdílená do Rodiny, s odvozem (Kdo veze / Kdo vyzvedne zatím nikdo)
      await adam.ev(`openEvModal()`);
      await adam.page.fill('#ev-name-inp', 'Trénink Kuby ⚽');
      await adam.page.fill('#ev-date-inp', d1);
      await adam.ev(`selEvType('event', document.querySelector('.ev-type-btn[data-t="event"]'))`);
      await adam.page.fill('#ev-time-inp', '16:30').catch(() => {});
      await adam.ev(`(typeof selEvShare!=='undefined') && (selEvShare=true, selEvShareGroupId=${gq()}, updateEvShareUI(true))`);
      await adam.ev(`evMoreOpen(true)`);
      await adam.ev(`evDrvOn(true)`);
      const drvChips = await adam.ev(`[...document.querySelectorAll('#ev-drv-box .lp-chip')].map(b=>b.textContent)`);
      check('formulář odvozu nabízí členy skupiny', ['Jana', 'Petr', 'Lenka'].every(n => drvChips.includes(n)), J(drvChips));
      await adam.ev(`saveEvent()`);
      await sleep(800);
      const evs = (await db.collection(`families/${G}/events`).get()).docs.map(d => ({id: d.id, ...d.data()}));
      const ev = evs.find(e => e.name === 'Trénink Kuby ⚽');
      check('událost uložená ve skupině s drv {to:"", back:""}', ev && ev.drv && ev.drv.to === '' && ev.drv.back === '', J(evs));
      if(!ev) return;
      const pOk = await waitEv(petr, `getAllFamilyEvents().some(e=>e.id===${J(ev.id)})`);
      check('Petr vidí událost', pOk);
      const line = await petr.ev(`drvLine(getAllFamilyEvents().find(e=>e.id===${J(ev.id)}))`);
      check('Petr: text „Kdo veze? Zatím nikdo…"', /nikdo/i.test(line), line);
      const btns = await petr.ev(`drvBtnsHTML(getAllFamilyEvents().find(e=>e.id===${J(ev.id)}))`);
      check('Petr má tlačítka Vezmu to / Vyzvednu', /drvTake/.test(btns) && /data-a2="to"/.test(btns) && /data-a2="back"/.test(btns), btns.slice(0, 200));
      await petr.ev(`drvTake(${gq()}, ${J(ev.id)}, 'to', 1)`);
      const ok = await waitEv(jana, `getAllFamilyEvents().find(e=>e.id===${J(ev.id)})?.drv?.to==='petr'`);
      check('Jana vidí: veze Petr', ok);
      const lj = await jana.ev(`drvLine(getAllFamilyEvents().find(e=>e.id===${J(ev.id)}))`);
      check('Jana: řádek „Veze Petr, vyzvedne zatím nikdo"', /Petr/.test(lj) && /nikdo/i.test(lj), lj);
      const lp = await petr.ev(`drvLine(getAllFamilyEvents().find(e=>e.id===${J(ev.id)}))`);
      check('Petr: řádek s „Vezeš ty"', /ty|Vezeš/i.test(lp), lp);
      // Souběh: Jana a Lenka si obě vezmou vyzvednutí současně → jedna vyhraje, obě vidí stejný stav
      await Promise.all([jana.ev(`drvTake(${gq()}, ${J(ev.id)}, 'back', 1)`), lenka.ev(`drvTake(${gq()}, ${J(ev.id)}, 'back', 1)`)]);
      await sleep(1500);
      const b1 = await jana.ev(`getAllFamilyEvents().find(e=>e.id===${J(ev.id)})?.drv?.back`), b2 = await lenka.ev(`getAllFamilyEvents().find(e=>e.id===${J(ev.id)})?.drv?.back`);
      check('souběh Vyzvednu: Jana i Lenka vidí stejného řidiče', b1 === b2 && (b1 === 'jana' || b1 === 'lenka'), `${b1} / ${b2}`);
      const lt = await jana.toasts(), ll = await lenka.toasts();
      note(`souběh Vyzvednu: vyhrál(a) ${b1}; toasty Jana ${J(lt.slice(-2))}, Lenka ${J(ll.slice(-2))}`);
      const [win, lose] = b1 === 'jana' ? [lt, ll] : [ll, lt];
      check('souběh Vyzvednu: vítěz dostane „Vyzvedáváš ty", druhý „Už vyzvedává …" (5.28.2)',
        win.some(x => /Vyzvedáváš ty/.test(x)) && lose.some(x => new RegExp('Už vyzvedává ' + (b1 === 'jana' ? 'Jana' : 'Lenka')).test(x)) && !lose.slice(-1).some(x => /Vyzvedáváš ty/.test(x)),
        `vítěz ${J(win.slice(-2))}, druhý ${J(lose.slice(-2))}`);
      // Týdenní série (Jana): Kroužek každé úterý 4 týdny
      const s0 = await jana.ev(`addDays(toDS(), 1)`), sU = await jana.ev(`addDays(toDS(), 22)`);
      await jana.ev(`openEvModal()`);
      await jana.page.fill('#ev-name-inp', 'Keramika');
      await jana.page.fill('#ev-date-inp', s0);
      await jana.ev(`selEvShare=true; selEvShareGroupId=${gq()}; updateEvShareUI(true); evMoreOpen(true)`);
      await jana.ev(`document.getElementById('ev-repeat-inp').value='week'; evRepSync()`);
      await jana.page.fill('#ev-until-inp', sU);
      await jana.ev(`saveEvent()`);
      await sleep(1000);
      const ser = (await db.collection(`families/${G}/events`).where('name', '==', 'Keramika').get()).docs.map(d => ({id: d.id, ...d.data()})).sort((a, b) => a.date.localeCompare(b.date));
      check('týdenní série: 4 termíny po 7 dnech se stejným ser.id', ser.length === 4 && new Set(ser.map(e => e.ser?.id)).size === 1 && ser.every((e, i) => e.ser.n === i + 1 && e.ser.of === 4), J(ser.map(e => [e.date, e.ser])));
      if(ser.length !== 4) return;
      const ok5 = await waitEv(adam, `getAllFamilyEvents().filter(e=>e.name==='Keramika').length===4`);
      check('Adam vidí 4 termíny Keramiky', ok5);
      const sl = await adam.ev(`serLabel(getAllFamilyEvents().find(e=>e.id===${J(ser[0].id)}))`);
      check('Adam: popisek série „Každé …"', /každ/i.test(sl), sl);
      // Úprava 2. termínu (Adam = cizí událost): „Jen tento" – změna času
      const editVia = async (u, e, changes, scope) => {
        await u.ev(`openEditEvent(getAllFamilyEvents().find(x=>x.id===${J(e.id)}))`);
        await sleep(200);
        if(changes.name) await u.page.fill('#ev-name-inp', changes.name);
        if(changes.time) await u.page.fill('#ev-time-inp', changes.time).catch(() => {});
        const p = u.ev(`saveEvent()`);
        const asked = await u.page.waitForSelector('#lp-ask [data-v="' + scope + '"]', {timeout: 5000}).then(() => true, () => false);
        if(asked) await u.page.click('#lp-ask [data-v="' + scope + '"]');
        await p;
        await sleep(1000);
        return asked;
      };
      const a1 = await editVia(adam, ser[1], {name: 'Keramika (posunuto)'}, 'one');
      check('úprava termínu ze série se ptá Jen tento / Tento a další', a1);
      const ser2 = (await db.collection(`families/${G}/events`).get()).docs.map(d => ({id: d.id, ...d.data()})).filter(e => e.ser?.id === ser[0].ser.id).sort((a, b) => a.date.localeCompare(b.date));
      check('„Jen tento": změněn jen 2. termín', ser2.map(e => e.name).join('|') === 'Keramika|Keramika (posunuto)|Keramika|Keramika', ser2.map(e => e.name).join('|'));
      const a2 = await editVia(jana, ser[2], {name: 'Keramika – nový ateliér'}, 'next');
      const ser3 = (await db.collection(`families/${G}/events`).get()).docs.map(d => ({id: d.id, ...d.data()})).filter(e => e.ser?.id === ser[0].ser.id).sort((a, b) => a.date.localeCompare(b.date));
      check('„Tento a další": změněn 3. a 4. termín, 1. a 2. beze změny', a2 && ser3.map(e => e.name).join('|') === 'Keramika|Keramika (posunuto)|Keramika – nový ateliér|Keramika – nový ateliér', ser3.map(e => e.name).join('|'));
      const ok6 = await waitEv(petr, `getAllFamilyEvents().filter(e=>e.name==='Keramika – nový ateliér').length===2`);
      check('Petr vidí změnu „Tento a další"', ok6);
      // Odvoz v sérii: každý termín má vlastní
      const ser1drv = ser3[0].drv;
      note('drv 1. termínu série: ' + J(ser1drv));
    });

    // ───────────────────────── 4. Nástěnka ─────────────────────────
    await scn('4 Nástěnka', async () => {
      for(const u of all) await u.ev(`gcEnsure('board')`);
      const write = async (u, txt, pin) => {
        await u.ev(`bdWrite(${gq()})`);
        await u.page.waitForSelector('#bd-txt', {timeout: 5000});
        await u.page.fill('#bd-txt', txt);
        await u.page.dispatchEvent('#bd-txt', 'input');
        if(pin) await u.page.check('#bd-pin').catch(() => {});
        await u.page.click('#bd-save');
        await sleep(300);
      };
      await write(jana, 'Kdo vyzvedne balík na poště? 📦 Díky!');
      await write(petr, 'Večer nebudu doma – přijdu po desáté.');
      const longTxt = 'Ř'.repeat(50) + ' dlouhý vzkaz s diakritikou ěščřžýáíé '.repeat(12);
      await write(lenka, longTxt);
      const ok = await waitEv(adam, `gcList('board', ${gq()}).filter(n=>!n.pend).length===3`);
      check('Adam vidí 3 vzkazy (Jana, Petr, Lenka)', ok, J(await adam.ev(`gcList('board', ${gq()}).map(n=>[n.name,n.text.slice(0,20)])`)));
      const lt = (await db.collection(`families/${G}/board`).where('uid', '==', 'lenka').get()).docs[0]?.data()?.text || '';
      note(`dlouhý vzkaz Lenky: ${longTxt.length} znaků napsáno, uloženo ${lt.length}`);
      const id = n => adam.ev(`gcList('board', ${gq()}).find(x=>x.uid===${J(n)})?.id`);
      const jid = await id('jana'), pid = await id('petr');
      // Palce: Adam a Petr dají palec Janě, Jana sama sobě nesmí
      await adam.ev(`bdLike(${gq()}, ${J(jid)})`);
      await petr.ev(`bdLike(${gq()}, ${J(jid)})`);
      await jana.ev(`bdLike(${gq()}, ${J(jid)})`);
      const ok2 = await waitEv(lenka, `(()=>{const n=gcList('board', ${gq()}).find(x=>x.id===${J(jid)}); return n && n.likes.adam && n.likes.petr && !n.likes.jana})()`);
      check('Lenka vidí 2 palce u Janina vzkazu (vlastní palec nejde)', ok2, J(await lenka.ev(`gcList('board', ${gq()}).find(x=>x.id===${J(jid)})?.likes`)));
      // Rychlé dvojí klepnutí na palec (Lenka) → zůstane vypnutý? (toggle 2×)
      await lenka.ev(`bdLike(${gq()}, ${J(jid)}); bdLike(${gq()}, ${J(jid)})`);
      await sleep(1200);
      const lk = (await db.doc(`families/${G}/board/${jid}`).get()).data().likes;
      check('dvojí rychlý palec Lenky: výsledek konzistentní (palec není)', !lk.lenka, J(lk));
      // Připnutí správcem (Adam připne Petrův vzkaz)
      await adam.ev(`bdPin(${gq()}, ${J(pid)})`);
      const ok3 = await waitEv(jana, `gcList('board', ${gq()}).find(x=>x.id===${J(pid)})?.pin===true`);
      check('Adam (správce) připne Petrův vzkaz, Jana ho vidí připnutý', ok3);
      const first = await jana.ev(`bdSorted(gcList('board', ${gq()}))[0]?.id`);
      check('připnutý vzkaz je u Jany první', first === pid, first);
      // Cizí vzkaz: UI nedovolí (bdCanMod/bdCanEdit), pravidla odmítnou
      const canMod = await jana.ev(`bdCanMod(bdFind(${gq()}, ${J(pid)}))`), canEdit = await jana.ev(`bdCanEdit(bdFind(${gq()}, ${J(pid)}))`);
      check('Jana nemá u Petrova vzkazu menu úprav/smazání (UI)', !canMod && !canEdit, `canMod ${canMod}, canEdit ${canEdit}`);
      await jana.ev(`bdMore(${gq()}, ${J(pid)})`);
      check('bdMore u cizího vzkazu neotevře menu', !(await jana.ev(`!!document.getElementById('m-bdmore')`)));
      const e1 = await jana.ev(`updateDoc(doc(db,'families',${gq()},'board',${J(pid)}),{text:'hack'}).then(()=>'ok',e=>e.code)`);
      const e2 = await jana.ev(`deleteDoc(doc(db,'families',${gq()},'board',${J(pid)})).then(()=>'ok',e=>e.code)`);
      check('pravidla: úprava cizího vzkazu permission-denied', e1 === 'permission-denied', e1);
      check('pravidla: smazání cizího vzkazu permission-denied', e2 === 'permission-denied', e2);
      // Lenka (člen, ne správce) nesmí připnout cizí
      const e3 = await lenka.ev(`updateDoc(doc(db,'families',${gq()},'board',${J(jid)}),{pin:true}).then(()=>'ok',e=>e.code)`);
      check('pravidla: člen nesmí připnout cizí vzkaz', e3 === 'permission-denied', e3);
      // Úprava vlastního (Jana) do 15 min
      await jana.ev(`bdEdit(${gq()}, ${J(jid)})`);
      await jana.page.waitForSelector('#bd-txt', {timeout: 5000}).catch(() => {});
      await jana.page.fill('#bd-txt', 'Balík už mám, díky Adame! 🙏');
      await jana.page.dispatchEvent('#bd-txt', 'input');
      await jana.page.click('#bd-save').catch(() => {});
      const ok4 = await waitEv(petr, `gcList('board', ${gq()}).find(x=>x.id===${J(jid)})?.text==='Balík už mám, díky Adame! 🙏'`);
      check('Jana upraví vlastní vzkaz, Petr vidí novou verzi', ok4);
      const lk2 = (await db.doc(`families/${G}/board/${jid}`).get()).data().likes;
      check('palce po úpravě zůstaly', lk2.adam && lk2.petr, J(lk2));
      // Smazání vlastního + Zpět (Petr), palce/pin se obnoví
      await petr.ev(`bdDel(${gq()}, ${J(pid)})`);
      const gone = await waitEv(jana, `!gcList('board', ${gq()}).some(x=>x.id===${J(pid)})`);
      check('Petr smaže vlastní vzkaz, Jana ho nevidí', gone);
      const undo = await petr.page.waitForSelector('.undo-btn', {timeout: 4000}).then(() => true, () => false);
      check('lišta Zpět po smazání vzkazu', undo);
      if(undo) await petr.page.click('.undo-btn');
      const back = await waitEv(jana, `gcList('board', ${gq()}).find(x=>x.id===${J(pid)})?.pin===true`);
      check('Zpět: vzkaz se vrátí i s připnutím', back, J(await jana.ev(`gcList('board', ${gq()}).find(x=>x.id===${J(pid)})`)));
      // Správce smaže cizí (Adam smaže Lenčin dlouhý vzkaz) – povoleno
      const lid = await id('lenka');
      const canA = await adam.ev(`bdCanMod(bdFind(${gq()}, ${J(lid)}))`);
      check('správce Adam smí moderovat cizí vzkaz (bdCanMod)', canA);
    });

    // ───────────────────────── 5. Služby ─────────────────────────
    await scn('5 Služby', async () => {
      for(const u of all) await u.ev(`gcEnsure('chores')`);
      await adam.ev(`chrEdit(${gq()}, '')`);
      await adam.page.waitForSelector('#chr-name', {timeout: 5000});
      await sleep(300);           // chrEdit po 80 ms přesouvá fokus do názvu (člověk píše pomaleji)
      await adam.page.fill('#chr-name', 'Vynést koš');
      // Dítě bez appky „Kuba" do pořadí
      await adam.page.fill('#chr-addp', 'Kuba');
      await adam.ev(`chrEdAddP()`);
      const ppl = await adam.ev(`JSON.stringify(_chrEd.ppl.map(p=>[p.u||p.n,p.on]))`);
      check('nová služba: všichni 4 členové zapnutí + Kuba', /adam",true/.test(ppl) && /jana",true/.test(ppl) && /petr",true/.test(ppl) && /lenka",true/.test(ppl) && /Kuba",true/.test(ppl), ppl);
      await adam.ev(`chrSave()`);
      await sleep(800);
      const ch = (await db.collection(`families/${G}/chores`).get()).docs.map(d => ({id: d.id, ...d.data()}))[0];
      check('služba uložená: 5 lidí, rot=done, turn=0', ch && ch.ppl.length === 5 && ch.rot === 'done' && ch.turn === 0, J(ch));
      if(!ch) return;
      const order = ch.ppl.map(p => p.u || p.n);
      note('pořadí: ' + order.join(' → '));
      const whoAt = u => u.ev(`(()=>{const c=chrFind(${gq()}, ${J(ch.id)}); const s=c&&chrState(c); return s&&s.who ? (s.who.u||s.who.n) : null})()`);
      for(const u of all) await waitEv(u, `!!chrFind(${gq()}, ${J(ch.id)})`);
      check('na řadě je první (' + order[0] + ') u všech', (await Promise.all(all.map(whoAt))).every(w => w === order[0]), J(await Promise.all(all.map(whoAt))));
      // Splnění: na řadě je order[0]; splní ten, kdo je na řadě (nebo zastoupení)
      const byUid = Object.fromEntries(all.map(u => [u.uid, u]));
      const doneBy = async who => {
        const u = byUid[who] || adam;      // Kuba (bez appky) → odklepne Adam
        await u.ev(`chrDoneTap(${gq()}, ${J(ch.id)})`);
        await sleep(700);
        return (await db.doc(`families/${G}/chores/${ch.id}`).get()).data();
      };
      let d = await doneBy(order[0]);
      check('po splnění: turn 1, last.u = ' + order[0], d.turn === 1 && (d.last?.u || d.last?.n) === (ch.ppl[0].u ? order[0] : ''), J(d));
      const nx = await waitEv(lenka, `(()=>{const c=chrFind(${gq()}, ${J(ch.id)}); return c && c.turn===1})()`);
      check('Lenka vidí posun', nx);
      const st = await lenka.ev(`(()=>{const c=chrFind(${gq()}, ${J(ch.id)}); const s=chrState(c); return {done:s.done, who:s.who&&(s.who.u||s.who.n), next:s.next&&(s.next.u||s.next.n)}})()`);
      note('stav u Lenky po 1. splnění dnes: ' + J(st) + ' (rot „po splnění": dnes hotovo, zítra na řadě další)');
      check('dnes hotovo → druhé splnění dnes nejde', st.done === true, J(st));
      // Zpět (undo lišta u Adama/autora)
      const actor = byUid[order[0]] || adam;
      const undo = await actor.page.waitForSelector('.undo-btn', {timeout: 3000}).then(() => true, () => false);
      check('lišta Zpět po splnění služby', undo);
      if(undo) { await actor.page.click('.undo-btn'); await sleep(1200); }
      d = (await db.doc(`families/${G}/chores/${ch.id}`).get()).data();
      check('Zpět: turn zpět na 0, last null', d.turn === 0 && !d.last, J(d));
      const back = await waitEv(petr, `chrFind(${gq()}, ${J(ch.id)})?.turn===0`);
      check('Petr vidí vrácení', back);
      // Střídání přes všech 5 (posun dne simulovaný úpravou last.d na včera přes admin = „další den")
      const seen = [];
      for(let k = 0; k < 6; k++) {
        const w = await whoAt(adam);
        seen.push(w);
        const who = w;
        await doneBy(who);
        // „další den": posunout last.d do minulosti, ať je dnes znovu na řadě (simulace dní)
        await db.doc(`families/${G}/chores/${ch.id}`).update({'last.d': '2020-01-01'});
        await waitEv(adam, `chrFind(${gq()}, ${J(ch.id)})?.last?.d==='2020-01-01'`);
      }
      check('střídání dokola: ' + order.join('→') + '→' + order[0], J(seen) === J([...order, order[0]]), J(seen));
      // Rychlé dvojí klepnutí Hotovo
      const w0 = await whoAt(jana);
      await Promise.all([jana.ev(`chrDoneTap(${gq()}, ${J(ch.id)})`), jana.ev(`chrDoneTap(${gq()}, ${J(ch.id)})`)]);
      await sleep(800);
      const d2 = (await db.doc(`families/${G}/chores/${ch.id}`).get()).data();
      check('dvojí klepnutí Hotovo posune jen o 1', d2.turn === 7, 'turn ' + d2.turn + ' (čekáno 7), na řadě byl ' + w0);
      // Souběh: Adam a Petr klepnou Hotovo zároveň (transakce: jen jeden projde)
      await db.doc(`families/${G}/chores/${ch.id}`).update({'last.d': '2020-01-01'});
      await waitEv(adam, `chrFind(${gq()}, ${J(ch.id)})?.last?.d==='2020-01-01'`);
      await waitEv(petr, `chrFind(${gq()}, ${J(ch.id)})?.last?.d==='2020-01-01'`);
      await adam.clearToasts(); await petr.clearToasts();
      await Promise.all([adam.ev(`chrDoneTap(${gq()}, ${J(ch.id)})`), petr.ev(`chrDoneTap(${gq()}, ${J(ch.id)})`)]);
      await sleep(1200);
      const d3 = (await db.doc(`families/${G}/chores/${ch.id}`).get()).data();
      check('souběžné Hotovo 2 lidí posune jen o 1 (transakce)', d3.turn === 8, 'turn ' + d3.turn + '; toasty A ' + J(await adam.toasts()) + ' P ' + J(await petr.toasts()));
      CH_ID = ch.id;
    });

    // ───────────────────────── 6. Výzvy ─────────────────────────
    let C = {};
    await scn('6 Výzvy', async () => {
      for(const u of all) await u.ev(`startGroupChallenges(${gq()})`);
      for(const u of all) await waitEv(u, `Array.isArray(chByGroup[${gq()}])`);
      const create = async (u, kind, title, days, target, unit, board) => {
        await u.ev(`openChalNew(${gq()})`);
        await u.page.click('#ch-p-x', {timeout: 5000}).catch(() => {});   // 5.29: vlastní výzva (formulář jen u ní)
        await u.page.waitForSelector('#ch-f-title', {timeout: 5000});
        await u.ev(`chKind(${J(kind)})`);
        await u.page.fill('#ch-f-title', title);
        await u.page.click('#ch-d-' + days);
        if(kind === 'sum') { await u.page.fill('#ch-f-target', String(target)); await u.page.fill('#ch-f-unit', unit); }
        if(board) await u.page.check('#ch-f-board');
        await u.clearToasts();
        await u.page.click('#ch-f-go');
        await sleep(600);
        return (await db.collection(`families/${G}/challenges`).where('title', '==', title).get()).docs[0];
      };
      // Tlačítko „Další výzva" před založením (prázdné) – CTA
      const d1 = await create(adam, 'daily', 'Bez sladkostí 🍫', 14, 0, '', false); // delší než d3 (7): na Domů je plná karta d3 (nejbližší konec)
      check('Adam založí denní výzvu', !!d1, J(await adam.toasts()));
      const d2 = await create(jana, 'sum', 'Kliky 💪', 14, 300, 'x', true);
      check('Jana založí součtovou (300 x, žebříček zapnutý)', !!d2 && d2.data().board === true, J(await jana.toasts()));
      // tlačítko Další výzva na Domů / Společně / detailu
      await adam.ev(`sp('dash'); renderChallengeUI()`);
      const dashMore = await adam.ev(`chDashHTML()`);
      check('Domů: tlačítko „➕ Další výzva" při 2 výzvách', /openChalNew/.test(dashMore) && /Další výzva/.test(dashMore), dashMore.slice(-300));
      const tog = await adam.ev(`(typeof chGroupHTML==='function') ? chGroupHTML(${gq()}) : ''`);
      check('Společně (chGroupHTML): tlačítko Další výzva', /openChalNew/.test(tog), tog.slice(-300));
      await adam.ev(`openChal(${gq()}, ${J(d1.id)})`);
      await sleep(300);
      const det = await adam.ev(`document.getElementById('chal-body')?.innerHTML||''`);
      check('detail výzvy: tlačítko Další výzva', /openChalNew/.test(det), det.slice(-300));
      await adam.ev(`cm('m-chal')`);
      const d3 = await create(petr, 'daily', 'Spánek před 23:00 😴', 7, 0, '', false);
      check('Petr založí třetí výzvu', !!d3, J(await petr.toasts()));
      await waitEv(lenka, `chCurrent(${gq()}).curs.length===3`);
      // 4. výzva odmítnuta (UI)
      await lenka.ev(`openChalNew(${gq()})`);
      await sleep(300);
      const formOpen = await lenka.ev(`!!document.getElementById('ch-f-go')`);
      let d4 = null;
      if(formOpen) d4 = await create(lenka, 'daily', 'Čtvrtá výzva', 7, 0, '', false);
      const lt = await lenka.toasts();
      check('4. výzva odmítnuta klientem (max 3 běžící)', !d4, 'formulář ' + formOpen + ', toasty ' + J(lt));
      note('Lenka u 4. výzvy: formulář otevřen=' + formOpen + ', toasty ' + J(lt));
      const more4 = await lenka.ev(`chDashHTML()`);
      check('při 3 výzvách v Rodině nabízí Další výzva jinou skupinu (Partu), ne Rodinu', !more4.includes(`data-a0="${G}" onclick="openChalNew`) && (!/openChalNew/.test(more4) || /Parta/.test(more4)), more4.slice(-200));
      const moreA = await adam.ev(`chDashHTML()`);
      check('Adam (jen Rodina, plná) nemá tlačítko Další výzva', !/openChalNew/.test(moreA), moreA.slice(-200));
      // Pravidla: 4. výzva přímým zápisem (informativně – limit hlídá jen klient?)
      const r4 = await lenka.ev(`setDoc(doc(collection(db,'families',${gq()},'challenges')), {title:'X', emoji:'📅', kind:'daily', target:3, from:toDS(), to:addDays(toDS(),2), by:'lenka', board:false, createdAt:serverTimestamp(), endAt:Timestamp.fromMillis(chEndMs(addDays(toDS(),2))), expireAt:Timestamp.fromMillis(chEndMs(addDays(toDS(),2))+CH_KEEP_MS)}).then(()=>'ok',e=>e.code)`);
      note('4. výzva přímým zápisem mimo UI: ' + r4 + ' (pravidla limit 3 běžících ' + (r4 === 'ok' ? 'NEHLÍDAJÍ' : 'hlídají') + ')');
      if(r4 === 'ok') {
        const x = (await db.collection(`families/${G}/challenges`).where('title', '==', 'X').get()).docs[0];
        if(x) await x.ref.delete();
      }
      C = {daily: d1.id, sum: d2.id, third: d3.id};
      // Přidání: Jana, Petr, Lenka do denní; Adam, Petr do součtové
      for(const u of [jana, petr, lenka]) await u.ev(`chJoin(${gq()}, ${J(C.daily)})`);
      for(const u of [adam, petr]) await u.ev(`chJoin(${gq()}, ${J(C.sum)})`);
      const ok = await waitEv(adam, `Object.keys(chFind(${gq()}, ${J(C.daily)})?.p||{}).length===4`);
      check('Adam vidí 4 účastníky denní výzvy', ok, J(await adam.ev(`Object.keys(chFind(${gq()}, ${J(C.daily)})?.p||{})`)));
      // Dvojí rychlé přidání (Lenka do součtové 2×)
      await lenka.ev(`chJoin(${gq()}, ${J(C.sum)}); chJoin(${gq()}, ${J(C.sum)})`);
      await sleep(800);
      const sp = (await db.doc(`families/${G}/challenges/${C.sum}`).get()).data().p;
      check('dvojí chJoin: Lenka v součtové jednou, n=0', sp.lenka && sp.lenka.n === 0, J(sp));
      // Plnění dnů: Adam, Jana, Petr splní dnes; Lenka ne
      for(const u of [adam, jana]) await u.ev(`chDay(${gq()}, ${J(C.daily)}, toDS())`);
      await waitEv(petr, `chFind(${gq()}, ${J(C.daily)})?.p?.jana?.n===1 && chFind(${gq()}, ${J(C.daily)})?.p?.adam?.n===1`);
      await petr.ev(`chDay(${gq()}, ${J(C.daily)}, toDS())`);
      await waitEv(lenka, `chFind(${gq()}, ${J(C.daily)})?.p?.petr?.n===1`);
      const th = await lenka.ev(`chTodayHTML(${gq()}, chFind(${gq()}, ${J(C.daily)}), 'sheet')`);
      const thTxt = th.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      check('Lenka: „Dnes: …" se 4 lidmi, 3 ✓ a ty ○', /Dnes/.test(thTxt) && (thTxt.match(/✓/g) || []).length === 3 && /ty/.test(thTxt), thTxt);
      check('Lenka (účastnice) nemá tlačítko Povzbudit u ostatních (už splnili)', !/chCheer\(/.test(th), th.slice(0, 300));
      const thA = await adam.ev(`chTodayHTML(${gq()}, chFind(${gq()}, ${J(C.daily)}), 'sheet')`);
      check('Adam má Povzbudit u Lenky', /data-a2="lenka"[^>]*onclick="chCheer/.test(thA) || (/chCheer/.test(thA) && /lenka/.test(thA)), thA.slice(0, 400));
      check('ještě ne „Dnes jste to dali všichni"', !/ch-allday/.test(thA));
      // Povzbudit jen účastník: v součtové není Jana? Jana je zakladatelka → účastník. Ne-účastník: Jana v 3. výzvě
      await petr.ev(`chDay(${gq()}, ${J(C.third)}, toDS())`);
      await lenka.ev(`chJoin(${gq()}, ${J(C.third)})`);
      await waitEv(jana, `!!chFind(${gq()}, ${J(C.third)})?.p?.lenka`);
      const th3 = await jana.ev(`chTodayHTML(${gq()}, chFind(${gq()}, ${J(C.third)}), 'sheet')`);
      check('Jana (neúčastnice 3. výzvy) nemá Povzbudit', !/chCheer\(/.test(th3), th3.slice(0, 300));
      await jana.ev(`chCheer(${gq()}, ${J(C.third)}, 'lenka')`);
      await sleep(600);
      const rxJ = (await db.collection(`families/${G}/reactions`).where('uid', '==', 'jana').get()).size;
      check('chCheer neúčastnice nic nezapíše', rxJ === 0, 'reakcí ' + rxJ);
      // Pravidla: neúčastnice zapíše povzbuzení přímo
      const target = await jana.ev(`chCheerTarget(${J(C.third)}, toDS(), 'lenka')`);
      const rj = await jana.ev(`setDoc(doc(db,'families',${gq()},'reactions',${J(target)}+'_jana_clap'), {kind:'e', target:${J(target)}, to:'lenka', uid:'jana', em:'clap', ts:serverTimestamp(), expireAt:Timestamp.fromMillis(Date.now()+RX_TTL_MS)}).then(()=>'ok',e=>e.code)`);
      note('pravidla: povzbuzení od neúčastnice přímým zápisem → ' + rj);
      if(rj === 'ok') await db.doc(`families/${G}/reactions/${target}_jana_clap`).delete();
      // Adam povzbudí Lenku (denní výzva)
      await adam.ev(`chCheer(${gq()}, ${J(C.daily)}, 'lenka')`);
      await sleep(400);
      await adam.clearToasts();
      await adam.ev(`chCheer(${gq()}, ${J(C.daily)}, 'lenka')`);
      check('druhé povzbuzení téže osoby dnes: hláška „už jsi povzbudil"', (await adam.toasts()).some(t => /už/i.test(t)), J(await adam.toasts()));
      const thA2 = await adam.ev(`chTodayHTML(${gq()}, chFind(${gq()}, ${J(C.daily)}), 'sheet')`);
      check('Adam po povzbuzení vidí „povzbuzeno" místo tlačítka', /ch-cheered/.test(thA2), thA2.slice(0, 300));
      // Lenka splní → „Dnes jste to dali všichni"
      await lenka.ev(`chDay(${gq()}, ${J(C.daily)}, toDS())`);
      const all4 = await waitEv(jana, `/ch-allday/.test(chTodayHTML(${gq()}, chFind(${gq()}, ${J(C.daily)}), 'sheet'))`);
      check('Jana vidí „Dnes jste to dali všichni"', all4);
      const ad = await jana.ev(`(document.createElement('div').innerHTML=chTodayHTML(${gq()}, chFind(${gq()}, ${J(C.daily)}), 'sheet'), chTodayHTML(${gq()}, chFind(${gq()}, ${J(C.daily)}), 'sheet').replace(/<[^>]+>/g,' ').replace(/\\s+/g,' '))`);
      note('text všichni: ' + ad);
      check('Lenčin toast po splnění jako poslední: všichni', (await lenka.toasts()).some(t => /všichni/i.test(t)), J(await lenka.toasts()));
      // Odškrtnutí zpět a znovu (rychle)
      await jana.ev(`chDay(${gq()}, ${J(C.daily)}, toDS()); chDay(${gq()}, ${J(C.daily)}, toDS())`);
      await sleep(1000);
      const dj = (await db.doc(`families/${G}/challenges/${C.daily}`).get()).data().p.jana;
      check('rychlé odškrtnutí/zaškrtnutí dne: Jana má dnes splněno', dj.n === 1 && dj.d.includes(TODAY), J(dj));
      // Součtová: příspěvky + žebříček
      await jana.ev(`chAdd(${gq()}, ${J(C.sum)}, 40)`);
      await petr.ev(`chAdd(${gq()}, ${J(C.sum)}, 25)`);
      await adam.ev(`chAdd(${gq()}, ${J(C.sum)}, 10)`);
      await lenka.ev(`chAdd(${gq()}, ${J(C.sum)}, 5)`);
      const sumOk = await waitEv(petr, `chStats(chFind(${gq()}, ${J(C.sum)}), groupDataOf(${gq()}).members).sum===80`);
      check('součet 40+25+10+5 = 80 u Petra', sumOk, J(await petr.ev(`chStats(chFind(${gq()}, ${J(C.sum)}), groupDataOf(${gq()}).members)`)));
      const html = (u, cid) => u.ev(`(_chSheet={gid:${gq()},cid:${J(cid)}}, (typeof chCardHTML==='function'? chCardHTML(${gq()}, chFind(${gq()}, ${J(cid)}), 'sheet') : ''))`);
      const strip = h => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      const boardOn = strip(await html(petr, C.sum));
      note('součtová, žebříček zap (Petr): ' + boardOn.slice(0, 400));
      check('žebříček zapnutý: Petr vidí čísla ostatních (40 u Jany)', /Jana[^0-9]{0,40}40|40[^0-9]{0,20}Jana/.test(boardOn), boardOn.slice(0, 400));
      await jana.ev(`chBoard(${gq()}, ${J(C.sum)}, false)`);
      await waitEv(petr, `chFind(${gq()}, ${J(C.sum)})?.board===false`);
      const boardOff = strip(await html(petr, C.sum));
      note('součtová, žebříček vyp (Petr): ' + boardOff.slice(0, 400));
      check('žebříček vypnutý: Petr NEvidí 40 u Jany, jen celek a své číslo', !/\b40\b/.test(boardOff) && /80/.test(boardOff) && /25/.test(boardOff), boardOff.slice(0, 400));
      // Petr (ne správce, ne autor) nesmí měnit board
      const e = await petr.ev(`updateDoc(doc(db,'families',${gq()},'challenges',${J(C.sum)}),{board:true}).then(()=>'ok',e=>e.code)`);
      check('pravidla: Petr nesmí přepnout žebříček cizí výzvy', e === 'permission-denied', e);
      const e2 = await petr.ev(`updateDoc(doc(db,'families',${gq()},'challenges',${J(C.sum)}), new FieldPath('p','jana','n'), 999).then(()=>'ok',e=>e.code)`);
      check('pravidla: Petr nesmí změnit Janin příspěvek', e2 === 'permission-denied', e2);
      await adam.ev(`sp('dash')`);
    });

    // ───────────────────────── 7. Seznamy a finance ─────────────────────────
    await scn('7 Seznamy a finance', async () => {
      await adam.ev(`sp('checklist')`);
      await adam.ev(`ensureCheckSubs()`);
      await waitEv(adam, `checkGroups().every(g=>clGrp[g]?.ready)`);
      const lid = await adam.ev(`(()=>{const l={id:genId(), name:'Na chatu 🏕️', items:[{id:genId(),text:'Spacáky',done:false},{id:genId(),text:'Baterka',done:false},{id:genId(),text:'Šťáva pro děti',done:false}], shared:false, createdAt:Date.now()}; checklists.push(l); saveChecklistDoc(l); return l.id})()`);
      await sleep(500);
      await adam.ev(`shareChecklistTo(${J(lid)}, ${gq()})`);
      for(const u of [jana, petr, lenka]) { await u.ev(`sp('checklist'); ensureCheckSubs()`); }
      const ok = await waitEv(lenka, `clGrp[${gq()}]?.lists?.some(l=>l.id===${J(lid)} && l.items.length===3)`);
      check('Lenka vidí sdílený seznam Na chatu (3 položky)', ok, J(await lenka.ev(`clGrp[${gq()}]?.lists?.map(l=>l.name)`)));
      // Petr a Lenka odškrtnou současně různé položky (transakce)
      const it = await petr.ev(`clGrp[${gq()}].lists.find(l=>l.id===${J(lid)}).items.map(i=>i.id)`);
      const tog = (u, iid) => u.ev(`(()=>{const l={...clGrp[${gq()}].lists.find(l=>l.id===${J(lid)}), _family:true, _gid:${gq()}}; return clSave(l, clOps.set(${J(iid)}, {done:true}))})()`);
      await Promise.all([tog(petr, it[0]), tog(lenka, it[1])]);
      await sleep(1200);
      const cl = (await db.doc(`families/${G}/checklists/${lid}`).get()).data();
      check('souběžné odškrtnutí 2 položek 2 lidmi: obě odškrtnuté', cl.items.filter(i => i.done).length === 2, J(cl.items));
      const ok2 = await waitEv(adam, `clGrp[${gq()}].lists.find(l=>l.id===${J(lid)})?.items.filter(i=>i.done).length===2`);
      check('Adam vidí obě odškrtnutí', ok2);
      // Jana přidá položku
      await jana.ev(`(()=>{const l={...clGrp[${gq()}].lists.find(l=>l.id===${J(lid)}), _family:true, _gid:${gq()}}; return clSave(l, clOps.add({id:genId(), text:'Repelent', done:false}))})()`);
      check('Adam vidí Janinu novou položku Repelent', await waitEv(adam, `clGrp[${gq()}].lists.find(l=>l.id===${J(lid)})?.items.some(i=>i.text==='Repelent')`));
      // Předloha: Adam uloží jako předlohu
      await adam.ev(`activeChecklist=${J(lid)}`);
      await adam.clearToasts();
      await adam.ev(`clSaveAsTpl()`);
      await sleep(800);
      const tpls = (await db.collection('users/adam/clTemplates').get()).docs.map(d => d.data());
      check('Adam uloží sdílený seznam jako předlohu (osobní)', tpls.some(t => t.name === 'Na chatu 🏕️'), J(tpls) + ' ' + J(await adam.toasts()));
      note('předloha obsahuje: ' + J(tpls.map(t => t.items)));
      // 5.28.3: celý sdílený seznam maže jen autor a správce (UI i pravidla)
      const del = await lenka.ev(`deleteDoc(doc(db,'families',${gq()},'checklists',${J(lid)})).then(()=>'ok',e=>e.code)`);
      check('pravidla: Lenka nesmí smazat Adamův sdílený seznam', del === 'permission-denied', del);
      if(del === 'ok') await db.doc(`families/${G}/checklists/${lid}`).set(cl);
      // Jana založí a nasdílí vlastní seznam
      const mkJ = async name => {
        const id = await jana.ev(`(()=>{const l={id:genId(), name:${J(name)}, items:['Stan','Karimatky','Vařič','Mapa'].map(text=>({id:genId(),text,done:false})), shared:false, createdAt:Date.now()}; checklists.push(l); saveChecklistDoc(l); return l.id})()`);
        await sleep(500);
        await jana.ev(`shareChecklistTo(${J(id)}, ${gq()})`);
        return id;
      };
      const delBtn = (u, id) => u.ev(`(()=>{activeChecklist=${J(id)}; renderChecklist(); return !!document.querySelector('[onclick^="deleteChecklist"]')})()`);
      const pe0 = permErrs(jana).length + permErrs(adam).length;
      const jl = await mkJ('Stanování');
      const seen = await Promise.all([adam, petr, lenka].map(u => waitEv(u, `clGrp[${gq()}]?.lists?.some(l=>l.id===${J(jl)})`)));
      check('Adam, Petr a Lenka vidí Janin seznam Stanování', seen.every(Boolean));
      const jd = (await db.doc(`families/${G}/checklists/${jl}`).get()).data();
      check('seznam ve skupině má autora Janu (owner + createdBy)', jd?.owner === 'jana' && jd?.createdBy === 'jana', J(jd));
      check('Lenka nevidí Smazat u Janina seznamu', !(await delBtn(lenka, jl)));
      check('Petr nevidí Smazat u Janina seznamu', !(await delBtn(petr, jl)));
      check('Adam (správce) vidí Smazat u Janina seznamu', await delBtn(adam, jl));
      check('Jana vidí Smazat u svého seznamu', await delBtn(jana, jl));
      await lenka.ev(`deleteChecklist(${J(jl)})`);
      await sleep(600);
      check('deleteChecklist od Lenky seznam nesmaže', (await db.doc(`families/${G}/checklists/${jl}`).get()).exists);
      // Všichni čtyři odškrtnou každý jednu položku ve stejném okamžiku (5.28.4: plný souběh bez chyby)
      const jit = jd.items.map(i => i.id);
      const at = Date.now() + 700; // společný start: každá stránka čeká na stejný čas
      const togJ = (u, iid) => u.ev(`new Promise(r=>setTimeout(r, Math.max(0, ${at} - Date.now()))).then(()=>{const l=clFind(${J(jl)}); return clSave(l, clOps.set(${J(iid)}, {done:true}))})`).then(() => 'ok', e => e?.code || String(e));
      const tr = await Promise.all([togJ(adam, jit[0]), togJ(jana, jit[1]), togJ(petr, jit[2]), togJ(lenka, jit[3])]);
      const all4 = await waitFor(async () => ((await db.doc(`families/${G}/checklists/${jl}`).get()).data()?.items || []).filter(i => i.done).length === 4);
      check('všichni 4 odškrtnou položku v Janině seznamu naráz, bez chyby', all4 && tr.every(x => x === 'ok'), J(tr));
      check('souběh 4 lidí: žádná položka se neztratila (4 položky, každá jednou)', ((await db.doc(`families/${G}/checklists/${jl}`).get()).data()?.items || []).length === 4);
      // Lenka přidá položku a dá Začít znovu
      await lenka.ev(`(()=>{const l=clFind(${J(jl)}); return clSave(l, clOps.add({id:genId(), text:'Baterky', done:false}))})()`);
      await lenka.ev(`(()=>{const l=clFind(${J(jl)}); const pm={}; l.items.forEach(i=>{ if(i.done) pm[i.id]={done:false, doneAt:undefined}; }); return clSave(l, clOps.setMany(pm))})()`);
      const rs = await waitFor(async () => { const it = (await db.doc(`families/${G}/checklists/${jl}`).get()).data()?.items || []; return it.length === 5 && it.every(i => !i.done); });
      check('Lenka přidá položku a začne seznam znovu', rs);
      // Jana smaže svůj seznam (UI) + Zpět
      await jana.clearToasts();
      await jana.ev(`deleteChecklist(${J(jl)})`);
      const jGone = await waitFor(async () => !(await db.doc(`families/${G}/checklists/${jl}`).get()).exists);
      check('Jana smaže svůj sdílený seznam', jGone);
      const jUndo = await jana.page.waitForSelector('.undo-btn', {timeout: 4000}).then(() => true, () => false);
      if(jUndo) await jana.page.click('.undo-btn');
      const jBack = await waitFor(async () => (await db.doc(`families/${G}/checklists/${jl}`).get()).data()?.createdBy === 'jana');
      check('Zpět: Janin seznam se vrátí i s autorem', jUndo && jBack, J(await jana.toasts()));
      // Adam (správce) smaže Janin seznam + Zpět
      await waitEv(adam, `clGrp[${gq()}]?.lists?.some(l=>l.id===${J(jl)})`);
      await adam.ev(`deleteChecklist(${J(jl)})`);
      const aGone = await waitFor(async () => !(await db.doc(`families/${G}/checklists/${jl}`).get()).exists);
      check('Adam (správce) smaže Janin seznam', aGone);
      const aUndo = await adam.page.waitForSelector('.undo-btn', {timeout: 4000}).then(() => true, () => false);
      if(aUndo) await adam.page.click('.undo-btn');
      const aBack = await waitFor(async () => (await db.doc(`families/${G}/checklists/${jl}`).get()).data()?.createdBy === 'jana');
      check('Zpět správcem: Janin seznam se vrátí s autorem Janou', aUndo && aBack);
      check('žádné nové permission chyby u Jany a Adama (seznamy)', permErrs(jana).length + permErrs(adam).length === pe0, J([...permErrs(jana), ...permErrs(adam)].slice(-4)));
      // Finance: rozpočet skupiny (sdílení přes finShare/finMoveGo) – jen ověření, zda je funkce dostupná
      const finOk = await adam.ev(`typeof finMoveGo==='function' && typeof finShare==='function'`);
      note('finance skupiny: finShare/finMoveGo ' + (finOk ? 'existují' : 'chybí') + ' – podrobně netestováno (průvodce rozpočtem má mnoho kroků)');
    });

    // ───────────────────────── 8. Upozornění (cron) ─────────────────────────
    await scn('8 Upozornění', async () => {
      // Rod v textu „splnila": Jana se přidá ke Spánku a splní dnešek (Lenka zatím ne) → Petr (po nočním klidu) dostane „Jana dnes splnila"
      await jana.ev(`chJoin(${gq()}, ${J(C.third)})`);
      await sleep(300);
      await jana.ev(`chDay(${gq()}, ${J(C.third)}, toDS())`);
      for(const u of all) await u.ev(`flushAllGroupActivity()`);
      await sleep(1500);
      // Lenka vypne všechna upozornění skupin v UI (setGroupNotif), Petr má noční klid přes „teď"
      for(const k of ['shop', 'cal', 'meal', 'check', 'pantry', 'habit', 'goal', 'react', 'challenge', 'note', 'recipe']) await lenka.ev(`setGroupNotif(${J(k)}, 'off')`);
      const nowP = new Intl.DateTimeFormat('en-GB', {timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false}).format(new Date(Date.now() + 3 * 60000));
      const [hh, mm] = nowP.split(':').map(Number);
      const fmt = m => String(Math.floor(((m + 1440) % 1440) / 60)).padStart(2, '0') + ':' + String(((m % 60) + 60) % 60).padStart(2, '0');
      await petr.ev(`saveGroupNotif({quiet:{from:${J(fmt(hh * 60 + mm - 60))}, to:${J(fmt(hh * 60 + mm + 60))}}})`);
      await sleep(1000);
      const lp = (await db.doc('users/lenka/profile/main').get()).data().groupNotif;
      check('Lenka: vypnutí uloženo v profilu', lp.challenge === 'off' && lp.shop === 'off', J(lp));
      const acts = (await db.collection(`families/${G}/activity`).get()).docs.map(d => d.data());
      note(`aktivita Rodiny: ${acts.length} záznamů: ` + J(acts.map(a => `${a.uid}:${a.module}/${a.action}${a.ref ? '@' + a.ref : ''}`)).slice(0, 1500));
      check('aktivita: Jana má g:"f" (rod)', acts.filter(a => a.uid === 'jana').every(a => a.g === 'f'), J(acts.filter(a => a.uid === 'jana' && a.g !== 'f')));
      check('aktivita: Lenka má g:"f"', acts.filter(a => a.uid === 'lenka').every(a => a.g === 'f'), J(acts.filter(a => a.uid === 'lenka' && a.g !== 'f')));
      sent.length = 0;
      const errs = await runCron(Date.now() + 3 * 60000);
      check('cron bez chyb', errs.length === 0, errs.join(' | '));
      const by = Object.fromEntries(UIDS.map(u => [u, pushOf(u).map(pushTxt)]));
      for(const u of UIDS) note(`push ${u} (${by[u].length}): ` + J(by[u]));
      check('Lenka (vše vypnuto) nedostala nic', by.lenka.length === 0, J(by.lenka));
      check('Petr (noční klid teď) nedostal nic', by.petr.length === 0, J(by.petr));
      check('Adam dostal upozornění', by.adam.length > 0);
      check('Jana dostala upozornění', by.jana.length > 0);
      const allTxt = sent.map(pushTxt).join('\n');
      check('rod: žádné „Jana/Lenka … splnil/přidal/založil" v mužském rodě', !/(Jana|Lenka)( dnes)? (splnil|přidal|založil|přispěl|upravil)\b(?!a)/.test(allTxt), allTxt.slice(0, 1500));
      // „Jana založila“ jen pokud pozvánka ke Klikům někomu šla (kdo už se přidal, ji od 5.28.2 nedostane; rod hlídá i unit test)
      check('rod: Jana „přidala", případně „založila"', /Jana přidala/.test(allTxt) && (!/Jana založil/.test(allTxt) || /Jana založila/.test(allTxt)), allTxt.slice(0, 1500));
      check('rod: „Petr … splnil"', /Petr[^\n]{0,30}splnil\b(?!a)/.test(allTxt) || !/Petr[^\n]{0,30}splnil/.test(allTxt), allTxt.slice(0, 1500));
      check('rod: „Jana se přidala" / „Lenka se přidala", „Petr se přidal"', !/(Jana|Lenka) se přidal\b(?!a)/.test(allTxt) && !/Petr se přidala/.test(allTxt), allTxt.slice(0, 1500));
      check('žádný vlastní čin v pushi sobě (Adam neví o „Adam …")', !pushOf('adam').some(m => /\bAdam (splnil|se přidal|přidal|založil)/.test(pushTxt(m))), J(by.adam));
      for(const m of sent) if(m.data?.tag !== m.webpush?.notification?.tag) { check('data.tag = webpush.notification.tag', false, J(m)); break; }
      const tagsDup = UIDS.map(u => { const tg = pushOf(u).map(m => m.data?.tag); return tg.filter((x, i) => tg.indexOf(x) !== i); }).flat();
      const dupDetail = UIDS.map(u => pushOf(u).filter(m => tagsDup.includes(m.data?.tag)).map(m => u + ': [' + m.data.tag.slice(0, 12) + '] ' + pushTxt(m))).flat();
      check('jeden uživatel nedostane v jednom běhu 2 pushe se stejným tagem (druhý by první na telefonu nahradil)', tagsDup.length === 0, J(dupDetail));
      const inv = UIDS.flatMap(u => pushOf(u).filter(m => /Přidáš se\?/.test(pushTxt(m))).map(m => [u, m.data?.cid, pushTxt(m)]));
      const chDocs = Object.fromEntries((await db.collection(`families/${G}/challenges`).get()).docs.map(d => [d.id, d.data()]));
      const invBad = inv.filter(([u, cid]) => chDocs[cid]?.p?.[u]);
      check('pozvánka „… založil výzvu X. Přidáš se?" nejde tomu, kdo už ve výzvě je', invBad.length === 0, J(invBad));
      check('texty česky (bez anglických slov joined/completed)', !/joined|completed|cheers/i.test(allTxt), allTxt.slice(0, 800));
      check('Lenka povzbuzena od Adama – ale má vypnuto, nic', !pushOf('lenka').some(m => /povzbuz/i.test(pushTxt(m))));
      // Druhý běh: nic znovu
      const n1 = sent.length;
      await runCron(Date.now() + 4 * 60000);
      check('druhý běh nic neopakuje', sent.length === n1, J(sent.slice(n1).map(m => m.token + ' ' + pushTxt(m))));
      // Po skončení nočního klidu Petrovi dorazí (kurzor stál)
      await db.doc('users/petr/profile/main').set({groupNotif: {quiet: null}}, {merge: true});
      const n2 = sent.length;
      await runCron(Date.now() + 5 * 60000);
      const pAfter = sent.slice(n2).filter(m => String(m.token).endsWith('-petr')).map(pushTxt);
      note('Petr po konci nočního klidu: ' + J(pAfter));
      check('Petr po nočním klidu dostane čekající změny', pAfter.length > 0, J(pAfter));
      check('rod: Petr dostane „Jana dnes splnila"', pAfter.some(s => /Jana dnes splnila/.test(s)), J(pAfter));
      check('rod: Jana se přidala (jednotné č.) nebo „Lenka a Jana se přidaly" (množné č., obě ženy)', pAfter.some(s => /Jana se přidala|(Lenka a Jana|Jana a Lenka) se přidaly/.test(s)), J(pAfter.filter(s => /Spánek/.test(s))));
      // Šťouchnutí 19:30: Lenka zapne výzvy, dnes ještě nesplnila 3. výzvu (Spánek), Petr ano
      // Zapnutí v appce (setGroupNotif z „Vypnuto“ zapíše groupNotifOn.challenge, 5.28.2)
      await lenka.ev(`saveGroupNotif({quiet: null})`);
      await lenka.ev(`setGroupNotif('challenge', 'instant')`);
      await sleep(1000);
      const lon = (await db.doc('users/lenka/profile/main').get()).data();
      check('Lenka: zapnutí z Vypnuto zapsalo groupNotifOn.challenge', lon.groupNotif?.challenge === 'instant' && !!lon.groupNotifOn?.challenge?.toMillis, J(lon.groupNotifOn));
      {
        const n5 = sent.length;
        await runCron(Date.now() + 6 * 60000);
        const lOld = sent.slice(n5).filter(m => String(m.token).endsWith('-lenka')).map(pushTxt);
        check('Lenka hned po zapnutí: žádná stará fronta výzev', lOld.length === 0, J(lOld));
      }
      const at = pragueMs('19:31');
      if(at && at > Date.now()) {
        const n3 = sent.length;
        const errs2 = await runCron(at);
        const nud = sent.slice(n3).map(m => m.token.replace('tok1-', '') + ': ' + pushTxt(m));
        note('běh 19:31: ' + J(nud));
        check('cron 19:31 bez chyb', errs2.length === 0, errs2.join(' | '));
        check('šťouchnutí 19:30: Lenka dostane připomínku výzvy Spánek (Petr a Jana splnili)', nud.some(s => /^lenka:.*Spánek.*Dáš to taky/.test(s)), J(nud));
        check('šťouchnutí: text jmenuje Petra a Janu', nud.some(s => /^lenka:.*Petr a Jana|^lenka:.*Jana a Petr/.test(s)), J(nud));
        check('šťouchnutí: Petr (splnil) nedostane šťouchnutí za Spánek', !nud.some(s => /^petr:.*Spánek.*Dáš to taky/.test(s)), J(nud));
        check('šťouchnutí: denní výzva, kterou dnes splnili všichni, nikoho nešťouchne', !nud.some(s => /Bez sladkostí.*Dáš to taky/.test(s)), J(nud));
        const stale = nud.filter(s => /^lenka:/.test(s) && !/Dáš to taky/.test(s));
        check('Lenka po znovuzapnutí nedostane staré zprávy z doby vypnutí', stale.length === 0, J(stale));
        const n4 = sent.length;
        await runCron(at + 60000);
        check('šťouchnutí jen jednou za den', sent.slice(n4).filter(m => /Spánek/.test(pushTxt(m))).length === 0, J(sent.slice(n4).map(pushTxt)));
      } else note('19:31 Praha už dnes proběhlo – šťouchnutí netestováno');
      // Domů (5.28.6), až po kontrolách cronu (Adamovo přidání by změnilo texty upozornění):
      // Adam má denní splněnou (d1, řádek), denní nesplněnou (3. výzva, plná karta) a součtovou (řádek)
      // Jana a Petr si d1 odškrtnou zpět → řádek d1 „👏 Povzbudit" (víc lidí → detail), po Petrově splnění povzbudí rovnou Janu
      for(const u of [jana, petr]) await u.ev(`chDay(${gq()}, ${J(C.daily)}, toDS())`);
      await adam.ev(`chJoin(${gq()}, ${J(C.third)})`);
      await waitEv(adam, `!!chFind(${gq()}, ${J(C.third)})?.p?.adam`);
      const okW = await waitEv(adam, `(()=>{const p=chFind(${gq()}, ${J(C.daily)})?.p; return !p?.jana?.d?.includes(toDS()) && !p?.petr?.d?.includes(toDS())})()`);
      await adam.ev(`cm('m-chal'); sp('dashboard'); renderChallengeUI()`);
      await sleep(300);
      const dashH = () => adam.ev(`document.getElementById('ch-dash')?.innerHTML||''`);
      const btnOf = (h, cid) => (h.match(new RegExp('<button[^>]*ch-rbtn[^>]*data-a1="' + cid + '"[^>]*>.*?</button>|<button[^>]*ch-btn[^>]*data-a1="' + cid + '"[^>]*>.*?</button>', 'g')) || []).join(' ');
      const rowOf = (h, cid) => { const i = h.indexOf('data-a1="' + cid + '" onclick="openChal(this.dataset.a0,this.dataset.a1)"><span class="ch-name">'); return i < 0 ? '' : h.slice(i, h.indexOf('</div>', i)); };
      const card = h => h.slice(0, h.indexOf('class="ch-row'));
      const dh0 = await dashH();
      check('Domů: nikde „Přispět"', !/Přispět/.test(dh0), dh0.slice(0, 200));
      check('Domů: nesplněná denní = „Splnit dnešek" (chDay, primární)', /btn-p[^>]*onclick="chDay[^>]*>Splnit dnešek</.test(btnOf(dh0, C.third)), btnOf(dh0, C.third));
      check('Domů: součtová = „Přidat" (otevře detail)', /openChal[^>]*>➕ Přidat</.test(btnOf(dh0, C.sum)), btnOf(dh0, C.sum));
      check('plná karta: řádek „Dnes" bez tlačítek, bez avatarů „přispěli", dění max 1 řádek', /ch-today/.test(card(dh0)) && !/chCheer|ch-cheered/.test(card(dh0).split('ch-today')[1].split('</div>')[0]) && !/ch-avs/.test(card(dh0)) && (card(dh0).match(/<li><span class="ch-live-d"/g) || []).length <= 1, card(dh0).slice(0, 900));
      check('plná karta: před mým splněním bez „Ještě chybí"', !/ch-nudge/.test(card(dh0)));
      check('řádek d1: Jana a Petr chybí → „👏 Povzbudit" (Povzbudit ostatní → detail), meta „chybí 2"', okW && /aria-label="Povzbudit ostatní"[^>]*openChal/.test(btnOf(dh0, C.daily)) && /chybí 2/.test(rowOf(dh0, C.daily)), btnOf(dh0, C.daily) + ' | ' + rowOf(dh0, C.daily));
      check('řádek: název otevře detail (tam jde zrušit)', /ch-rlink/.test(dh0) && rowOf(dh0, C.daily) !== '');
      await petr.ev(`chDay(${gq()}, ${J(C.daily)}, toDS())`);
      await waitEv(adam, `chFind(${gq()}, ${J(C.daily)})?.p?.petr?.d?.includes(toDS())`);
      await adam.ev(`renderChallengeUI()`);
      const dh = await dashH();
      check('řádek d1: chybí jen Jana → povzbudí rovnou, meta „dnes 3/4 · chybí Jana"', /aria-label="Povzbudit: Jana"[^>]*onclick="chCheer/.test(btnOf(dh, C.daily)) && /dnes 3\/4 · chybí Jana/.test(rowOf(dh, C.daily)), btnOf(dh, C.daily) + ' | ' + rowOf(dh, C.daily));
      const shots = async tag => {
        for(const st of ['clean', 'modern']) for(const w of [390, 320]) {
          await adam.ev(`applyStyle(${J(st)}, {silent: true, local: true}); renderChallengeUI()`);
          await adam.page.setViewportSize({width: w, height: 844});
          await sleep(300);
          await adam.page.locator('#ch-dash').scrollIntoViewIfNeeded().catch(() => {});
          await sleep(250);
          const f = path.join(SHOTS, `v2-${tag}-${st}-${w}.png`);
          await adam.page.screenshot({path: f}).then(() => console.log('# snímek ' + f), () => {});
        }
        await adam.page.setViewportSize({width: 390, height: 844});
      };
      await shots('1-pred');
      await adam.clearToasts();
      await adam.page.click(`#ch-dash button.ch-rbtn[data-a1="${C.daily}"]`);
      const rxT = await adam.ev(`chCheerTarget(${J(C.daily)}, toDS(), 'jana')`);
      const rxOk = await waitFor(async () => (await db.doc(`families/${G}/reactions/${rxT}_adam_clap`).get()).exists);
      check('„👏 Povzbudit" z řádku na Domů zapíše reakci (Adam → Jana) a ukáže toast', rxOk && (await adam.toasts()).some(t => /Jana/.test(t)), rxT + ' ' + J(await adam.toasts()));
      const dh1 = await dashH();
      check('po povzbuzení řádek: „✓ Splněno" (tlumené), meta dál „chybí Jana"', /ch-btn--done[^>]*aria-pressed="true"[^>]*openChal[^>]*>✓ Splněno</.test(btnOf(dh1, C.daily)) && /chybí Jana/.test(rowOf(dh1, C.daily)), btnOf(dh1, C.daily));
      check('fokus po povzbuzení na tlačítku řádku', await adam.ev(`document.activeElement?.classList?.contains('ch-rbtn') && document.activeElement.dataset.a1 === ${J(C.daily)}`));
      await adam.clearToasts();
      await adam.page.click(`#ch-dash button[data-a1="${C.third}"][onclick^="chDay"]`);
      const dOk = await waitEv(adam, `chFind(${gq()}, ${J(C.third)})?.p?.adam?.d?.includes(toDS())`);
      await sleep(600);
      const ad3 = (await db.doc(`families/${G}/challenges/${C.third}`).get()).data().p.adam;
      check('Splnit dnešek na Domů: den zapsaný v DB', dOk && ad3?.d?.includes(TODAY) && ad3.n === 1, J(ad3));
      const dh2 = await dashH();
      check('po Splnit dnešek: „✓ Dnes splněno" (tlumené, aria-pressed, otevře detail)', /btn-s[^"]*ch-btn--done[^>]*aria-pressed="true"[^>]*openChal[^>]*>✓ Dnes splněno</.test(btnOf(dh2, C.third)), btnOf(dh2, C.third));
      check('po Splnit dnešek: toast „Dnešek máš splněný"', (await adam.toasts()).some(t => /splněn/i.test(t)), J(await adam.toasts()));
      const ng = (card(dh2).match(/<div class="ch-nudge".*?<\/div>/) || [''])[0];
      check('po Splnit dnešek: „Ještě chybí: 👏 Lenka" (aria-live, čip chCheer)', /aria-live="polite"/.test(ng) && /Ještě chybí:/.test(ng) && /data-a2="lenka"[^>]*onclick="chCheer[^>]*>.*Lenka/.test(ng), ng);
      await shots('2-po-splneni');
      await adam.page.click(`#ch-dash .ch-nudge button.ch-chip[data-a2="lenka"]`);
      const rxL = await adam.ev(`chCheerTarget(${J(C.third)}, toDS(), 'lenka')`);
      const rxLOk = await waitFor(async () => (await db.doc(`families/${G}/reactions/${rxL}_adam_clap`).get()).exists);
      check('čip „👏 Lenka" na Domů zapíše reakci (Adam → Lenka)', rxLOk, rxL);
      const ng2 = (card(await dashH()).match(/<div class="ch-nudge".*?<\/div>/) || [''])[0];
      check('po povzbuzení všech: „Povzbuzení odeslané, teď je to na nich", fokus na popisku', /Povzbuzení odeslané/.test(ng2) && await adam.ev(`document.activeElement?.classList?.contains('ch-nudge-l')`), ng2);
      await shots('3-povzbuzeno');
      // 5.29.7: hlavička plné karty otevře detail (ne celá karta)
      const hl = await adam.ev(`document.querySelector('#ch-dash .ch-card .ch-hlink')?.outerHTML||''`);
      check('plná karta: hlavička je tlačítko s aria-label „Otevřít výzvu …" (openChal)', /^<button type="button" class="ch-top ch-hlink" aria-label="Otevřít výzvu [^"]+"[^>]*onclick="openChal/.test(hl), hl.slice(0, 300));
      const hlCid = await adam.ev(`document.querySelector('#ch-dash .ch-card .ch-hlink')?.dataset.a1||''`);
      const hlH = await adam.ev(`document.querySelector('#ch-dash .ch-card .ch-hlink')?.getBoundingClientRect().height||0`);
      check('hlavička: výška aspoň 44 px', hlH >= 44, String(hlH));
      await adam.page.click('#ch-dash .ch-card .ch-hlink');
      const hlOpen = await waitEv(adam, `document.getElementById('m-chal')?.classList.contains('open') && _chSheet?.cid === ${J(hlCid)}`, 5000);
      check('klepnutí na hlavičku karty otevře detail té výzvy', hlOpen, hlCid);
      await adam.ev(`cm('m-chal')`);
      // 5.29.7: včerejšek ve výzvách (Adam: 3. výzva a d1 posunuté o den dřív, přidaný od včera, včera nesplněno)
      const Y = await adam.ev(`addDays(toDS(), -1)`);
      check('Domů bez karty „Včera nemáš odškrtnuto", když včerejšek není ve výzvě', !/ch-yd/.test(await dashH()));
      for(const cid of [C.third, C.daily]) await db.doc(`families/${G}/challenges/${cid}`).update({from: Y, 'p.adam.j': Y});
      await waitEv(adam, `chFind(${gq()}, ${J(C.third)})?.from === ${J(Y)} && chFind(${gq()}, ${J(C.daily)})?.from === ${J(Y)}`);
      await adam.ev(`renderChallengeUI()`);
      const yd0 = await dashH();
      const ydBox = (yd0.match(/<div class="dw ch-yd".*?(?=<div class="dw ch-dw")/s) || [''])[0];
      check('karta „Včera nemáš odškrtnuto" nad výzvami se 2 výzvami', /Včera nemáš odškrtnuto/.test(ydBox) && yd0.indexOf('ch-yd') < yd0.indexOf('ch-dw') && (ydBox.match(/class="ch-yd-r"/g) || []).length === 2, ydBox.slice(0, 600));
      check('karta: tlačítka Splnil jsem / Nesplnil s aria-label podle výzvy', /data-a2="y" aria-label="Splnil[^"]*včera: [^"]+"[^>]*onclick="chYdYes/.test(ydBox) && /data-a2="n" aria-label="Nesplnil[^"]*včera: [^"]+"[^>]*onclick="chYdNo/.test(ydBox), ydBox.slice(0, 900));
      await shots('4-vcera');
      // Klepnutí na ranní push (data.cid) → Domů s kartou, fokus na Splnil jsem té výzvy
      await adam.ev(`sp('habits'); chOpenNow(${gq()}, ${J(C.daily)})`);
      await sleep(200);
      const pf = await adam.ev(`({dash: document.getElementById('p-dashboard')?.classList.contains('active'), f: document.activeElement?.classList?.contains('ch-yd-b') && document.activeElement.dataset.a1 === ${J(C.daily)}, sheet: document.getElementById('m-chal')?.classList.contains('open')})`);
      check('push včerejšku otevře Domů s kartou (fokus na tlačítku výzvy, bez detailu)', pf.dash && pf.f && !pf.sheet, J(pf));
      await adam.clearToasts();
      await adam.page.click(`#ch-dash .ch-yd-b[data-a1="${C.third}"][data-a2="y"]`);
      const yOk = await waitFor(async () => ((await db.doc(`families/${G}/challenges/${C.third}`).get()).data().p.adam?.d || []).includes(Y));
      const ad3y = (await db.doc(`families/${G}/challenges/${C.third}`).get()).data().p.adam;
      check('Splnil jsem zapíše včerejšek (d obsahuje včera i dnešek, n = 2, j beze změny)', yOk && ad3y.d.includes(TODAY) && ad3y.n === 2 && ad3y.j === Y, J(ad3y));
      check('Splnil jsem: toast „Včerejšek máš odškrtnutý"', (await adam.toasts()).some(t => /Včerejšek máš odškrtnutý/.test(t)), J(await adam.toasts()));
      const yd1 = await dashH();
      check('po Splnil jsem: v kartě zůstane jen druhá výzva', (yd1.match(/class="ch-yd-r"/g) || []).length === 1 && !new RegExp('ch-yd-b[^>]*data-a1="' + C.third + '"').test(yd1), (yd1.match(/<div class="dw ch-yd".*?(?=<div class="dw ch-dw")/s) || [''])[0].slice(0, 400));
      check('fokus po Splnil jsem na tlačítku karty', await adam.ev(`document.activeElement?.classList?.contains('ch-yd-b')`));
      await adam.page.click(`#ch-dash .ch-yd-b[data-a1="${C.daily}"][data-a2="n"]`);
      await sleep(300);
      const yd2 = await dashH();
      const add = (await db.doc(`families/${G}/challenges/${C.daily}`).get()).data().p.adam;
      check('Nesplnil skryje kartu, nic nezapíše', !/ch-yd/.test(yd2) && !(add?.d || []).includes(Y), J(add));
      check('Nesplnil: skrytí jen v zařízení pro dnešek (lp_chyd)', await adam.ev(`(()=>{const s=lsGet('lp_chyd',{}); return s.u===CU.uid && s.d===toDS() && s.k.includes(${J(G + ':' + C.daily)})})()`));
      await adam.ev(`renderChallengeUI()`);
      check('po překreslení karta zůstane skrytá', !/ch-yd/.test(await dashH()));
      await adam.ev(`applyStyle('home', {silent: true, local: true})`);
    });

    // ───────────────────────── 9. Odchod a smazání účtu ─────────────────────────
    await scn('9 Odchod a smazání', async () => {
      // Petr odejde z Rodiny (hlavní skupina) přes dialog, volba „nic nekopírovat"
      await petr.ev(`leaveFamily()`);
      const dlg = await petr.page.waitForSelector('#leave-btn', {timeout: 5000}).then(() => true, () => false);
      check('dialog odchodu z Rodiny', dlg);
      await petr.page.check('#m-leavegrp input[value="none"]').catch(() => {});
      await petr.page.click('#leave-btn').catch(() => {});
      const left = await waitEv(petr, `familyId!==${gq()}`, 15000);
      check('Petr odešel z Rodiny', left, J(await petr.toasts()));
      const toastP = await petr.toasts();
      check('toast po odchodu (rod: „Odešel")', toastP.some(t => /odešel|opustil/i.test(t)) && !toastP.some(t => /odešla/i.test(t)), J(toastP));
      const fam = (await db.doc(`families/${G}`).get()).data();
      check('Petr není v members', !fam.members.petr, J(Object.keys(fam.members)));
      const ok = await waitEv(jana, `!groupDataOf(familyId)?.members?.petr`);
      check('Jana vidí 3 členy', ok);
      const bd = (await db.collection(`families/${G}/board`).where('uid', '==', 'petr').get()).size;
      check('Petrovy vzkazy z nástěnky smazané', bd === 0, 'zbylo ' + bd);
      const chs = (await db.collection(`families/${G}/challenges`).get()).docs.map(d => ({id: d.id, ...d.data()}));
      check('Petrovy příspěvky ve výzvách pryč', chs.every(c => !c.p?.petr), J(chs.map(c => [c.title, Object.keys(c.p || {})])));
      const third = chs.find(c => c.id === C.third);
      note('výzva založená Petrem po odchodu: ' + (third ? `zůstala (by=${third.by}, účastníci ${J(Object.keys(third.p || {}))})` : 'smazána'));
      const likes = (await db.collection(`families/${G}/board`).get()).docs.map(d => d.data().likes || {});
      check('Petrovy palce u cizích vzkazů smazané', likes.every(l => !l.petr), J(likes));
      // Pořadí služeb: Petr se přeskočí
      const st = await adam.ev(`(()=>{const c=chrFind(${gq()}, ${J(CH_ID)}); return c ? {act: chrAct(c, chrMem(${gq()})).map(p=>p.u||p.n), ppl: c.ppl.map(p=>p.u||p.n)} : null})()`);
      check('služby: Petr v aktivním pořadí není (přeskočí se)', st && !st.act.includes('petr'), J(st));
      note('pořadí služby po odchodu Petra (uložené ppl): ' + J(st?.ppl));
      const cal = await jana.ev(`(()=>{const e=getAllFamilyEvents().find(e=>e.name==='Trénink Kuby ⚽'); return e ? drvLine(e) : ''})()`);
      note('odvoz po odchodu Petra (Jana): ' + cal);
      check('odvoz po odchodu: jméno Petra zůstane zobrazené (toN)', /Petr/.test(cal), cal);
      const sh = await jana.ev(`shopGrpItems(${gq()}).find(i=>i.name==='mléko')`);
      const tag = await jana.ev(`shopWhoName(${gq()}, 'petr', 'Petr')`);
      note('nákup: mléko po odchodu Petra assignee=' + sh?.assignee + ', štítek „' + tag + '"');
      check('Petr zůstává v Partě', (await petr.ev(`myGroupIds()`)).includes(P));
      check('Petr nemá chyby permission-denied po odchodu', permErrs(petr).length === 0, permErrs(petr).slice(-5).join(' | '));
      // Lenka smaže účet (deleteAccount z appky; funkce běží z functions/index.js proti emulátoru)
      const rx0 = (await db.collection(`families/${G}/reactions`).where('to', '==', 'lenka').get()).size;
      note('reakce pro Lenku před smazáním: ' + rx0);
      // Přes UI: Nastavení → Smazat účet → napsat slovo → Smazat (funkce deleteAccount z repa proti emulátoru)
      await lenka.ev(`sp('settings'); openDeleteAccount()`);
      await lenka.page.waitForSelector('#delacc-inp', {timeout: 5000});
      const word = await lenka.ev(`t('acc.word')`);
      await lenka.page.fill('#delacc-inp', word);
      await lenka.page.dispatchEvent('#delacc-inp', 'input');
      await sleep(300);
      const fresh = await lenka.ev(`authFreshSync()`);
      note('Lenka: přihlášení čerstvé pro smazání (bez reauth) = ' + fresh);
      LENKA_ERR0 = lenka.errors.length;
      await lenka.page.click('#delacc-btn');
      const gone = await waitEv(lenka, `_accDeleted === true`, 30000);
      const dst = await lenka.ev(`document.getElementById('delacc-st')?.textContent || (document.getElementById('s-deleted')?.offsetParent ? 's-deleted' : '')`).catch(e => e.message);
      check("smazání účtu přes UI doběhlo (obrazovka „smazáno“)", gone, dst);
      if(!gone) await shot(lenka, 'smazani-uctu');
      const fam2 = (await db.doc(`families/${G}`).get()).data();
      check('Lenka odebraná z Rodiny', !fam2.members.lenka, J(Object.keys(fam2.members)));
      const pa = (await db.doc(`families/${P}`).get());
      check('Lenka odebraná z Party', pa.exists && !pa.data().members.lenka, pa.exists ? J(Object.keys(pa.data().members)) : 'Parta smazána');
      const bd2 = (await db.collection(`families/${G}/board`).where('uid', '==', 'lenka').get()).size;
      check('Lenčiny vzkazy smazané', bd2 === 0, bd2);
      const likes2 = (await db.collection(`families/${G}/board`).get()).docs.map(d => d.data().likes || {});
      check('Lenčiny palce smazané', likes2.every(l => !l.lenka), J(likes2));
      const chs2 = (await db.collection(`families/${G}/challenges`).get()).docs.map(d => d.data());
      check('Lenčiny příspěvky ve výzvách smazané', chs2.every(c => !c.p?.lenka), J(chs2.map(c => [c.title, Object.keys(c.p || {})])));
      const rx = (await db.collection(`families/${G}/reactions`).where('to', '==', 'lenka').get()).size + (await db.collection(`families/${G}/reactions`).where('uid', '==', 'lenka').get()).size;
      check('reakce od/pro Lenku smazané', rx === 0, rx);
      const act = (await db.collection(`families/${G}/activity`).where('uid', '==', 'lenka').get()).size;
      check('aktivita Lenky smazaná', act === 0, act);
      await sleep(3000);
      const prof = await db.doc('users/lenka/profile/main').get();
      check('profil Lenky smazaný (a po 3 s nevznikl znovu)', !prof.exists, prof.exists ? 'profil znovu existuje s klíči ' + J(Object.keys(prof.data())) : '');
      const left2 = await db.collection('users/lenka/profile').listDocuments().then(x => x.map(d => d.id)).catch(() => []);
      const sub = await db.doc('users/lenka').listCollections().then(c => c.map(x => x.id));
      check('po smazání nezůstaly žádné podkolekce users/lenka', sub.length === 0, J(sub) + ' ' + J(left2));
      const au = await adminAuth.getUser('lenka').then(() => true, () => false);
      check('Auth účet Lenky smazaný', !au);
      const shL = (await db.collection(`families/${G}/shopItems`).where('addedBy', '==', 'lenka').get()).size;
      note('nákupní položky přidané Lenkou zůstaly ve skupině: ' + shL + ' (podle privacy obsah zůstává)');
      const chr = (await db.collection(`families/${G}/chores`).get()).docs.map(d => d.data())[0];
      note('pořadí služby po smazání Lenky (uložené): ' + J(chr?.ppl));
      const st2 = await adam.ev(`(()=>{const c=chrFind(${gq()}, ${J(CH_ID)}); return c ? chrAct(c, chrMem(${gq()})).map(p=>p.u||p.n) : null})()`);
      check('služby: aktivní pořadí Adam, Jana, Kuba', J(st2) === J(['adam', 'jana', 'Kuba']) || (st2 && st2.length === 3 && !st2.includes('lenka') && !st2.includes('petr')), J(st2));
      const okA = await waitEv(adam, `Object.keys(groupDataOf(familyId)?.members||{}).length===2`);
      check('Adam vidí 2 členy (Adam, Jana)', okA);
      const okP = await waitEv(petr, `Object.keys(groupDataOf(${pq()})?.members||{}).length===1`);
      check('Petr vidí v Partě jen sebe', okP);
      // Lenčina appka po smazání
      await sleep(1500);
      const lerr = lenka.errors.filter(e => /permission|insufficient/i.test(e));
      note('Lenka po smazání – chyb v konzoli: ' + lerr.length + (lerr.length ? ' (' + lerr.slice(-3).join(' | ') + ')' : ''));
      // Výzva s Lenkou v denní: „Dnes" u Jany po smazání
      const thJ = await jana.ev(`chTodayHTML(${gq()}, chFind(${gq()}, ${J(C.daily)}), 'sheet').replace(/<[^>]+>/g,' ').replace(/\\s+/g,' ')`);
      note('Jana „Dnes" po odchodu Petra a smazání Lenky: ' + thJ);
    });

    // ───────────────────────── 10. Výzva s kamarádem (5.29) ─────────────────────────
    // Adam vyzve přes předlohu „Bez sladkostí“ na 7 dní → nová skupina „Výzva: …“, odkaz → nový účet Petr ho otevře → je ve skupině i výzvě
    await scn('10 Výzva s kamarádem', async () => {
      await adam.ev(`sp('dashboard'); openChalNew('')`);   // Rodina má 3 běžící výzvy → bez skupiny, jen Vyzvi kamaráda
      await adam.page.click('#ch-p-sweets', {timeout: 5000});
      await adam.page.click('#ch-d-7');
      await shot(adam, 'vyzva-predloha');
      await adam.page.click('#ch-f-inv');
      await adam.page.waitForSelector('#ch-step2 input[value="new"]:checked', {timeout: 5000});
      await adam.page.click('#ch-inv-go');
      const ready = await waitEv(adam, `!!document.querySelector('#chal-body .ch-ready') && !!_chInv`, 25000);
      check('Adam: obrazovka „Pozvánka je připravená“', ready, J(await adam.toasts()));
      const inv = JSON.parse(await adam.ev(`JSON.stringify(_chInv)`) || 'null');
      const url = await adam.ev(`chInviteUrl(_chInv)`);
      note('odkaz: ' + url);
      check('nová skupina „Výzva: Bez sladkostí“, nic nesdílí, emoji 🎉', !!inv && await waitFor(async () => {
        const f = (await db.doc(`families/${inv.gid}`).get()).data();
        return f && f.groupName === 'Výzva: Bez sladkostí' && f.emoji === '🎉' && !f.shareShop && !f.shareCal && !f.shareMeal && f.shareChecklist === false;
      }), inv && J((await db.doc(`families/${inv.gid}`).get()).data()));
      const TMRW = new Date(Date.parse(TODAY + 'T12:00:00Z') + 864e5).toISOString().slice(0, 10);
      const chd = inv && await waitFor(async () => (await db.doc(`families/${inv.gid}/challenges/${inv.cid}`).get()).exists) ? (await db.doc(`families/${inv.gid}/challenges/${inv.cid}`).get()).data() : null;
      check('výzva začíná zítra, 7 dní, denní, Bez sladkostí 🍫', chd && chd.from === TMRW && chd.kind === 'daily' && chd.target === 7 && chd.title === 'Bez sladkostí' && chd.emoji === '🍫', J(chd));
      check('odkaz nese join, od, vc, vp=sweets, vd=7', inv && url.includes('join=' + inv.gid) && url.includes('vc=' + inv.cid) && /vp=sweets/.test(url) && /vd=7/.test(url) && /od=Adam/.test(url), url);
      // Osobní kód (5.29.1): Adam ho má z myReferral (initApp), odkaz ho nese
      const aCode = (await db.doc('referrals/adam').get()).data()?.code;
      check('odkaz nese Adamův osobní kód (&r=, myReferral)', !!aCode && url.includes('&r=' + aCode), J({aCode, url}));
      // Nový účet Petr (bez skupiny) otevře odkaz před přihlášením
      await adminAuth.createUser({uid: 'novy', email: 'novy@test.local', password: PW, emailVerified: true, displayName: 'Petr'});
      await db.doc('users/novy/profile/main').set({prezdivka: 'Petr', nickname: 'Petr', avatarId: 'rex', lang: 'cs', tz: TZ, gender: 'm',
        modules: ['habits', 'shopping', 'calendar'], healthConsent: {v: 1, at: ISO}, style: 'home', notifSettings: {eveningDigest: false}});
      const ctx = await browser.newContext({locale: 'cs-CZ', timezoneId: TZ, viewport: {width: 390, height: 844}, serviceWorkers: 'block'});
      const nv = {uid: 'novy', name: 'Petr (nový)', ctx, errors: [], logs: [], blocked: []};
      const nvRoute = async route => {
        const u = new URL(route.request().url());
        if(u.host === APP_HOST) {
          let pth = decodeURIComponent(u.pathname); if(pth.endsWith('/')) pth += 'index.html';
          if(pth === '/app.js') return route.fulfill({status: 200, contentType: 'text/javascript', body: APP});
          const f = path.join(ROOT, pth);
          if(!f.startsWith(ROOT) || !fs.existsSync(f)) return route.fulfill({status: 404, body: ''});
          return route.fulfill({status: 200, contentType: MIME[path.extname(f)] || 'application/octet-stream', body: fs.readFileSync(f)});
        }
        if(u.hostname === 'www.gstatic.com' && /^\/firebasejs\/[\d.]+\/firebase-[a-z-]+\.js$/.test(u.pathname)) {
          const f = path.join(SDK_DIR, path.basename(u.pathname));
          if(fs.existsSync(f)) return route.fulfill({status: 200, contentType: 'text/javascript', body: fs.readFileSync(f)});
        }
        if(u.host === FN_HOST) return handleFn(route);
        nv.blocked.push(u.hostname); return route.abort();
      };
      await ctx.route(url => !local.has(url.host), nvRoute);
      nv.page = await ctx.newPage();
      nv.page.on('console', m => { const t = m.text(); nv.logs.push(t); if(m.type() === 'error' || /permission|denied|insufficient/i.test(t)) nv.errors.push(t); });
      nv.page.on('pageerror', e => nv.errors.push('pageerror: ' + e.message));
      nv.ev = x => nv.page.evaluate(y => window.__ev(y), x);
      await nv.page.goto(url.replace('https://lifepocket.app/', `http://${APP_HOST}/`));
      await nv.page.waitForFunction(() => typeof window.__ev === 'function', null, {timeout: 30000});
      await sleep(800);
      const h1 = await nv.page.evaluate(() => [document.getElementById('lp-hero-t')?.textContent, document.getElementById('lp-sub-t')?.textContent, document.getElementById('lp-start-btn')?.textContent]);
      check('landing příjemce: „Adam tě vyzývá 🍫“, 7 dní bez sladkostí, Přijmout výzvu', /Adam tě vyzývá 🍫/.test(h1[0]) && /7 dní bez sladkostí/.test(h1[1]) && /Přijmout výzvu/.test(h1[2]), J(h1));
      await shot(nv, 'vyzva-landing');
      const pend = await nv.page.evaluate(() => localStorage.getItem('lp_pending_join'));
      check('pozvánka uložená i s výzvou (vc, vp, vd)', pend && pend.includes(inv.cid) && /"vp":"sweets"/.test(pend) && /"vd":7/.test(pend), pend);
      check('parametry z adresy pryč', !/[?&](join|vc|vp|vd|od|r)=/.test(await nv.page.evaluate(() => location.search)), await nv.page.evaluate(() => location.search));
      const lref = await nv.page.evaluate(() => localStorage.getItem('lp_ref'));
      check('osobní odkaz uložený (lp_ref: kód, via ch, pre sweets)', !!lref && lref.includes(aCode) && /"via":"ch"/.test(lref) && /"pre":"sweets"/.test(lref), lref);
      await nv.ev(`signInWithEmailAndPassword(auth, 'novy@test.local', ${J(PW)})`);
      const modal = await nv.page.waitForSelector('#join-invite-modal .jinv-t', {timeout: 30000}).then(() => true, () => false);
      const mt = modal ? await nv.page.textContent('#join-invite-modal .jinv-t') : '';
      check('dialog: „Adam tě vyzývá: bez sladkostí 🍫“ + Jdu do toho', /Adam tě vyzývá: bez sladkostí 🍫/.test(mt) && /Jdu do toho/.test(await nv.page.textContent('#join-invite-modal').catch(() => '')), mt);
      if(modal) await nv.page.click('#join-invite-modal .btn-p');
      const inG = await waitFor(async () => !!(await db.doc(`families/${inv.gid}`).get()).data()?.members?.novy, 20000);
      check('Petr je ve skupině výzvy', inG);
      const inC = await waitFor(async () => !!(await db.doc(`families/${inv.gid}/challenges/${inv.cid}`).get()).data()?.p?.novy, 20000);
      const pe = (await db.doc(`families/${inv.gid}/challenges/${inv.cid}`).get()).data()?.p?.novy;
      check('Petr je ve výzvě od zítřka (j = zítra)', inC && pe?.j === TMRW && pe?.n === 0, J(pe));
      const sheet = await waitEv(nv, `document.getElementById('m-chal')?.classList.contains('open') && /Začínáte zítra/.test(document.getElementById('chal-body')?.textContent||'')`, 15000);
      check('Petr vidí detail výzvy „Začínáte zítra“', sheet, await nv.ev(`document.getElementById('chal-body')?.textContent||''`).catch(e => e.message));
      await shot(nv, 'vyzva-detail-prijemce');
      // Oprava 5.29.2: součtová výzva od zítřka – v detailu „Začínáte zítra“, bez rychlých tlačítek a pole pro přidání
      const SUMC = 'sumTmrwE2eTest000000';
      await db.doc(`families/${inv.gid}/challenges/${SUMC}`).set({...chd, kind: 'sum', target: 500, unit: 'kliků', title: 'Kliky', emoji: '💪', p: {novy: {n: 0}}});
      await waitEv(nv, `!!chFind(${J(inv.gid)}, ${J(SUMC)})`, 15000);
      await nv.ev(`window.openChal(${J(inv.gid)}, ${J(SUMC)})`);
      const sumSoon = await waitEv(nv, `/Začínáte zítra/.test(document.getElementById('chal-body')?.textContent||'') && !document.querySelector('#chal-body .ch-q, #chal-body #ch-add-n')`, 10000);
      check('součtová výzva od zítřka: „Začínáte zítra“, bez +1/+5 a pole', sumSoon, await nv.ev(`document.getElementById('chal-body')?.innerHTML.slice(0, 400)||''`).catch(e => e.message));
      check('součtová výzva od zítřka: chAdd nic nezapíše', await nv.ev(`(chAdd(${J(inv.gid)}, ${J(SUMC)}, 5), chPartN(chFind(${J(inv.gid)}, ${J(SUMC)}), chFind(${J(inv.gid)}, ${J(SUMC)}).p.novy))`) === 0);
      await db.doc(`families/${inv.gid}/challenges/${SUMC}`).delete();
      await waitEv(nv, `!chFind(${J(inv.gid)}, ${J(SUMC)})`, 10000); await sleep(1000);   // ať snapshot nepřijde během testu timeoutu
      await nv.page.evaluate(() => { window.__toasts = []; const t = document.getElementById('toast');
        if(t) new MutationObserver(() => { if(t.textContent) window.__toasts.push(t.textContent); }).observe(t, {childList: true, characterData: true, subtree: true}); });
      // Oprava 5.29.2: první snapshot nedorazí do 10 s → „nepodařilo načíst“, ne „skončila“, a uživatel zůstane ve skupině
      const lf = await nv.ev(`(() => { const g = ${J(inv.gid)}, s = chByGroup[g]; delete chByGroup[g]; window.__toasts.length = 0; chAfterInviteJoin(g, ${J(inv.cid)});
        return new Promise(r => setTimeout(() => { chByGroup[g] = s; r({t: window.__toasts.slice(), inG: myGroupIds().includes(g)}); }, 10800)); })()`);
      check('pozvánka do výzvy: timeout snapshotu → „Výzvu se nepodařilo načíst“, zůstává ve skupině', lf.inG && lf.t.some(x => /nepodařilo načíst/.test(x)) && !lf.t.some(x => /skončila/.test(x)), J(lf));
      const gn = await nv.ev(`(() => { window.__toasts.length = 0; chAfterInviteJoin(${J(inv.gid)}, 'neexistujeE2e0000000'); return new Promise(r => setTimeout(() => r(window.__toasts.slice()), 300)); })()`);
      check('pozvánka do výzvy: výzva neexistuje → „Výzva už skončila“', gn.some(x => /skončila/.test(x)), J(gn));
      await nv.ev(`cm('m-chal')`).catch(() => {});
      // Oprava 5.29.2: neplatné vp / vd v odkazu – landing (index.html i app.js) i dialog bez čísel a bez předlohy
      check('pendingChParams: neplatná vp → x; neplatná vd u předlohy → x bez délky', await nv.ev(`JSON.stringify([pendingChParams(${J(inv.cid)}, 'hack', '7'), pendingChParams(${J(inv.cid)}, 'pushups', '99'), pendingChParams(${J(inv.cid)}, 'x', '3')])`)
        === J([{vc: inv.cid, vp: 'x', vd: 7}, {vc: inv.cid, vp: 'x'}, {vc: inv.cid, vp: 'x'}]));
      const ctx2 = await browser.newContext({locale: 'cs-CZ', timezoneId: TZ, viewport: {width: 390, height: 844}, serviceWorkers: 'block'});
      await ctx2.route(url => !local.has(url.host), nvRoute);
      await ctx2.addInitScript(() => {
        window.__lpTxt = [];
        new MutationObserver(() => { const h = document.getElementById('lp-hero-t'), s = document.getElementById('lp-sub-t');
          if(h && s) { const v = h.textContent + ' | ' + s.textContent; if(window.__lpTxt[window.__lpTxt.length - 1] !== v) window.__lpTxt.push(v); } })
          .observe(document, {subtree: true, childList: true, characterData: true});
      });
      for(const [vp, vd] of [['pushups', '99'], ['hack', '14'], ['pushups', '']]) {
        const pg = await ctx2.newPage();
        const bad = `http://${APP_HOST}/?join=${inv.gid}&od=Adam&vc=${inv.cid}&vp=${vp}` + (vd ? `&vd=${vd}` : '');
        await pg.goto(bad);
        await pg.waitForFunction(() => typeof window.__ev === 'function', null, {timeout: 30000});
        await sleep(800);
        const tx = (await pg.evaluate(() => window.__lpTxt.slice())).filter(x => /vyzývá|výzv/.test(x));   // bez výchozího landingu
        const last = tx[tx.length - 1] || '';
        const okDays = vd === '14' ? /na 14 dní/.test(last) : !/\d/.test(last);
        check(`landing s vp=${vp}, vd=${vd || '-'}: obecná výzva „Adam tě vyzývá na společnou výzvu“, ${vd === '14' ? '14 dní' : 'bez čísel'}, boot = appka`,
          /Adam tě vyzývá na společnou výzvu/.test(last) && okDays && !/kliků|500|💪/.test(tx.join(' ')) && new Set(tx.map(x => x.replace(/\s+/g, ' '))).size === 1, J(tx));
        await pg.close();
      }
      await ctx2.close();
      const pp = (await db.doc('users/novy/profile/main').get()).data();
      check('skupina výzvy je u Petra hlavní (neměl žádnou)', pp.familyId === inv.gid, J(pp.familyId));
      // claimReferral (initApp + 4 s): Adamovi se připíše pozvání, odznak a barva (profile.amb), lp_ref u Petra pryč
      const cl = await waitFor(async () => (await db.doc('referrals/novy').get()).data()?.by === 'adam', 20000);
      const rn = (await db.doc('referrals/novy').get()).data(), ra = (await db.doc('referrals/adam').get()).data();
      check('claimReferral: Petr připsaný Adamovi (via ch, s odměnou, bez předlohy u účtu), Adam n = 1', cl && rn.via === 'ch' && !('pre' in rn) && !('pre' in (ra || {})) && rn.rewarded === true && ra?.n === 1, J({rn, ra}));
      const sr = (await db.collection('config/stats_ref/days').get()).docs.map(d => d.data());
      check('předloha jen v anonymním denním počtu (config/stats_ref, sweets ≥ 1)', sr.some(x => x.pre?.sweets >= 1), J(sr));
      const amb = (await db.doc('users/adam/profile/main').get()).data()?.amb;
      check('Adam: profile.amb.n = 1 (odznak Ambasador, fialová barva)', amb?.n === 1, J(amb));
      check('Petr: lp_ref po připsání smazaný', await waitEv(nv, `localStorage.getItem('lp_ref')===null`, 5000));
      const pe2 = nv.errors.filter(e => /permission|insufficient|^pageerror/i.test(e));
      check('Petr (nový): žádné permission-denied ani pád', pe2.length === 0, pe2.slice(0, 5).join(' | '));
      U.novy = nv;
      await adam.ev(`cm('m-chal')`);
    });

    // ───────────────────────── Konzole ─────────────────────────
    curScn = 'Konzole';
    for(const u of all) {
      // Lenka: po smazání účtu listenery skupin ještě chvíli hlásí permission-denied (už není členkou) – počítá se jen do smazání
      const pe = (u.uid === 'lenka' && LENKA_ERR0 >= 0 ? u.errors.slice(0, LENKA_ERR0) : u.errors).filter(e => /permission|insufficient/i.test(e));
      if(u.uid === 'lenka' && LENKA_ERR0 >= 0) note('Lenka: permission-denied po smazání účtu (šum listenerů): ' + u.errors.slice(LENKA_ERR0).filter(e => /permission/i.test(e)).length);
      check(`${u.name}: žádné permission-denied v konzoli`, pe.length === 0, pe.slice(0, 8).join(' | '));
      const pg = u.errors.filter(e => /^pageerror/.test(e));
      check(`${u.name}: žádný pád stránky (pageerror)`, pg.length === 0, pg.slice(0, 5).join(' | '));
      const other = u.errors.filter(e => !/permission|insufficient|^pageerror/i.test(e));
      if(other.length) note(`${u.name}: další chyby v konzoli (${other.length}): ` + J([...new Set(other)].slice(0, 6)));
    }
    const blocked = [...new Set(all.flatMap(u => u.blocked))].sort();
    note('zablokované hosty: ' + (blocked.join(', ') || '-'));
    check('appka nezkoušela ostrý Firestore/Auth', !blocked.some(h => /firestore\.googleapis\.com|identitytoolkit|securetoken/.test(h)), blocked.join(', '));
    note('volání funkcí: ' + J(fnCalls.map(c => c.name + ':' + c.uid)));
    // Snímky všech na konci
    for(const u of all) await shot(u, 'konec');
  } catch(e) {
    console.error('not ok - ' + (e && (e.stack || e.message)));
    process.exitCode = 1;
  } finally {
    const fails = results.filter(r => !r.ok);
    console.log('\n# ===== Souhrn =====');
    const by = {};
    for(const r of results) { if(r.info) continue; (by[r.scn] = by[r.scn] || {ok: 0, fail: 0}); by[r.scn][r.ok ? 'ok' : 'fail']++; }
    for(const [s, v] of Object.entries(by)) console.log(`# ${v.fail ? 'FAIL' : 'OK  '} ${s}: ${v.ok} ok, ${v.fail} fail`);
    for(const f of fails) console.log(`# FAIL ${f.scn} | ${f.name} :: ${f.detail.slice(0, 600)}`);
    fs.writeFileSync(path.join(SHOTS, 'results.json'), J(results, null, 1));
    if(fails.length) process.exitCode = 1;
    await browser.close();
    await db.terminate();
  }
})();
let CH_ID = '', LENKA_ERR0 = -1;
