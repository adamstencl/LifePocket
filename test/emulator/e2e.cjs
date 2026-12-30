// Scénář 2 uživatelů (Adam, Jana) ve skutečné appce proti Firebase emulátoru, Playwright (Chromium headless).
// app.js se servíruje přes page.route a JEN V TESTU se upraví: projekt demo-lifepocket + connect*Emulator.
// Firebase SDK 10.12.0 se bere z npm (balíček firebase-sdk-app), ne z CDN. Všechny ostatní hosty jsou zablokované,
// takže se appka k ostrému projektu nedostane ani při chybě úpravy. Spuštění: bash test/emulator/run-e2e.sh
'use strict';
const fs = require('fs'), path = require('path'), assert = require('assert/strict');
const {chromium} = require('playwright');

const ROOT = path.join(__dirname, '..', '..');
const PROJECT = 'demo-lifepocket';
const FS_HOST = process.env.FIRESTORE_EMULATOR_HOST, AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST;
if(!FS_HOST || !AUTH_HOST) throw new Error('Spusť přes run-e2e.sh (emulators:exec s firestore,auth)');
process.env.GCLOUD_PROJECT = PROJECT;
const freq = require('module').createRequire(path.join(ROOT, 'functions', 'index.js'));
const {initializeApp} = freq('firebase-admin/app');
const {getFirestore, Timestamp} = freq('firebase-admin/firestore');
const {getAuth} = freq('firebase-admin/auth');
initializeApp({projectId: PROJECT});
const db = getFirestore(), adminAuth = getAuth();

const SDK_DIR = path.join(__dirname, 'node_modules', 'firebase-sdk-app');
const MIME = {'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp'};
const G = 'DOMA-ABC234', PW = 'test-heslo-123';
const TZ = 'Europe/Prague';
const TODAY = new Intl.DateTimeFormat('sv-SE', {timeZone: TZ}).format(new Date());
const addDS = (ds, n) => new Date(Date.parse(ds + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const ISO = new Date().toISOString();
const USERS = {adam: {name: 'Adam', role: 'admin'}, jana: {name: 'Jana', role: 'member'}};

// Úprava app.js jen pro test; každá náhrada musí proběhnout, jinak konec (nikdy nepustit appku na ostrý projekt)
function patchApp(src) {
  const rep = (from, to) => { assert.ok(src.includes(from), 'e2e: v app.js chybí ' + from.slice(0, 60)); src = src.replace(from, to); };
  const sdk = /const FB_SDK='https:\/\/www\.gstatic\.com\/firebasejs\/([\d.]+)\/'/.exec(src);
  assert.ok(sdk, 'e2e: FB_SDK nenalezeno');
  const want = JSON.parse(fs.readFileSync(path.join(SDK_DIR, 'package.json'), 'utf8')).version;
  assert.equal(sdk[1], want, `e2e: app.js používá SDK ${sdk[1]}, test má ${want} (uprav firebase-sdk-app v package.json)`);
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
// Fiktivní místní origin (nikdo na něm neposlouchá, vše obslouží page.route): místní → emulátor na 127.0.0.1 Chromium pustí
const APP_HOST = 'localhost:5199';

async function seed() {
  await fetch(`http://${FS_HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, {method: 'DELETE'});
  await fetch(`http://${AUTH_HOST}/emulator/v1/projects/${PROJECT}/accounts`, {method: 'DELETE'});
  const members = {};
  for(const [uid, u] of Object.entries(USERS)) {
    await adminAuth.createUser({uid, email: uid + '@test.local', password: PW, emailVerified: true, displayName: u.name});
    members[uid] = {name: u.name, avatar: 'rex', joinedAt: ISO, role: u.role};
    await db.doc(`users/${uid}/profile/main`).set({prezdivka: u.name, nickname: u.name, avatarId: 'rex', lang: 'cs', tz: TZ,
      gender: uid === 'jana' ? 'f' : 'm', modules: ['checklist', 'habits'], familyId: G, healthConsent: {v: 1, at: ISO}, style: 'home'});
  }
  await db.doc(`families/${G}`).set({groupName: 'Doma', createdBy: 'adam', createdAt: ISO, code: G, members,
    shareShop: true, shareCal: true, shareMeal: true, shareChecklist: true});
  // Návyky s časem pro kartu Dnes (5.29.3): splněný, k nesplnění v testu, nevyřízený, přeskočený
  const hc = TODAY + 'T00:30:00.000Z'; // založené dnes: bez nabídky Doplň včerejšek přes snímek
  const HB = [['h1', 'Železo', '06:20'], ['h2', 'Vstát do 6:00', '06:30'], ['h3', 'Čtení', '12:00'], ['h4', 'Meditace', '21:00']];
  for(const [id, name, reminderTime] of HB) await db.doc(`users/adam/habits/${id}`).set({name, emoji: '🎯', type: 'yn', goal: 1,
    freq: {type: 'daily'}, group: 'day', reminderTime, order: +id.slice(1), createdAt: hc});
  await db.doc(`users/adam/habitLogs/h1_${TODAY}`).set({habitId: 'h1', date: TODAY, done: true, value: 1});
  await db.doc(`users/adam/habitLogs/h4_${TODAY}`).set({habitId: 'h4', date: TODAY, done: false, skipped: true, value: 0});
  const endAt = Timestamp.fromMillis(Date.parse(addDS(TODAY, 7) + 'T12:00:00Z'));
  await db.doc(`families/${G}/challenges/ch1`).set({title: 'Pitný režim', emoji: '💧', kind: 'daily', target: 7, from: TODAY, to: addDS(TODAY, 6),
    by: 'adam', board: false, createdAt: Timestamp.now(), endAt, expireAt: Timestamp.fromMillis(endAt.toMillis() + 30 * 864e5),
    p: {adam: {n: 0, d: [], j: TODAY}}});
}

async function openUser(browser, uid) {
  const ctx = await browser.newContext({locale: 'cs-CZ', timezoneId: TZ, viewport: {width: 390, height: 844}, serviceWorkers: 'block'});
  const blocked = [], errors = [];
  // Požadavky na emulátor jdou mimo route (intercept rozbíjí CORS preflight); vše ostatní obslouží nebo zablokuje handler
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
    blocked.push(u.hostname);
    return route.abort();
  });
  const page = await ctx.newPage();
  page.on('console', m => { if(m.type() === 'error' || /permission|denied/i.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  if(process.env.E2E_DEBUG) page.on('console', m => console.error('# console', m.type(), m.text().slice(0, 300)));
  if(process.env.E2E_DEBUG) page.on('requestfailed', r => console.error('# requestfailed', r.url().slice(0, 120), r.failure()?.errorText));
  await page.goto(`http://${APP_HOST}/`);
  await page.waitForFunction(() => typeof window.__ev === 'function', null, {timeout: 30000});
  await page.evaluate(([e, p]) => window.__ev(`signInWithEmailAndPassword(auth, ${JSON.stringify(e)}, ${JSON.stringify(p)})`), [uid + '@test.local', PW]);
  await page.waitForFunction(g => { try { return window.__ev(`!!CU && familyId === ${JSON.stringify(g)} && !!groupDataOf(familyId)?.members`); } catch(e) { return false; } }, G, {timeout: 30000});
  return {ctx, page, blocked, errors, ev: s => page.evaluate(x => window.__ev(x), s)};
}
const waitEv = (u, expr, ms = 20000) => u.page.waitForFunction(x => { try { return !!window.__ev(x); } catch(e) { return false; } }, expr, {timeout: ms});

(async () => {
  await seed();
  // Testovací prohlížeč: vypnout kontrolu Local Network Access (stránka z page.route by jinak nesměla na 127.0.0.1)
  const browser = await chromium.launch({args: ['--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessRespectPreflightResults']});
  const steps = [];
  const step = async (name, fn) => { await fn(); steps.push(name); console.log('ok - ' + name); };
  let adam, jana;
  try {
    adam = await openUser(browser, 'adam');
    jana = await openUser(browser, 'jana');
    await step('oba přihlášení přes Auth emulátor, skupina načtená', async () => {});

    await step('Adam napíše vzkaz přes UI nástěnky (bdWrite → bdSave), Jana ho vidí', async () => {
      await adam.ev(`gcEnsure('board'); gcSub('board', ${JSON.stringify(G)}); bdWrite(${JSON.stringify(G)})`);
      await adam.page.fill('#bd-txt', 'Večer pizza 🍕');
      await adam.page.dispatchEvent('#bd-txt', 'input');
      await adam.page.click('#bd-save');
      await jana.ev(`gcEnsure('board'); gcSub('board', ${JSON.stringify(G)})`);
      await waitEv(jana, `gcList('board', ${JSON.stringify(G)}).some(n => n.text === 'Večer pizza 🍕' && n.uid === 'adam' && !n.pend)`);
      const snap = await db.collection(`families/${G}/board`).get();
      assert.equal(snap.size, 1);
      const d = snap.docs[0].data();
      assert.equal(d.uid, 'adam'); assert.equal(d.text, 'Večer pizza 🍕'); assert.ok(d.ts instanceof Timestamp);
    });

    await step('Jana dá palec (bdLike), Adam ho vidí; Jana nesmí upravit cizí vzkaz', async () => {
      const id = await jana.ev(`gcList('board', ${JSON.stringify(G)})[0].id`);
      await jana.ev(`bdLike(${JSON.stringify(G)}, ${JSON.stringify(id)})`);
      await waitEv(adam, `gcList('board', ${JSON.stringify(G)})[0]?.likes?.jana === true`);
      const err = await jana.page.evaluate(([g, i]) => window.__ev(`updateDoc(doc(db,'families',${JSON.stringify(g)},'board',${JSON.stringify(i)}),{text:'hack'}).then(()=>'ok',e=>e.code)`), [G, id]);
      assert.equal(err, 'permission-denied');
    });

    await step('Jana se přidá k výzvě (chJoin) a odškrtne dnešek (chDay); Adam vidí příspěvek', async () => {
      await jana.ev(`startGroupChallenges(${JSON.stringify(G)})`);
      await adam.ev(`startGroupChallenges(${JSON.stringify(G)})`);
      await waitEv(jana, `(chByGroup[${JSON.stringify(G)}] || []).some(c => c.id === 'ch1')`);
      await jana.ev(`chJoin(${JSON.stringify(G)}, 'ch1')`);
      await jana.ev(`chDay(${JSON.stringify(G)}, 'ch1', toDS())`);
      await waitEv(adam, `(chByGroup[${JSON.stringify(G)}] || []).find(c => c.id === 'ch1')?.p?.jana?.n === 1`);
      const p = (await db.doc(`families/${G}/challenges/ch1`).get()).data().p;
      assert.deepEqual(p.jana, {n: 1, d: [TODAY], j: TODAY});
    });

    await step('Jana povzbudí Adama (chCheer) → reakce + aktivita přidání, dne a povzbuzení', async () => {
      await jana.ev(`chCheer(${JSON.stringify(G)}, 'ch1', 'adam')`);
      await jana.ev('flushAllGroupActivity()');
      const rid = `s_chn_ch1_${TODAY}_adam_jana_clap`;
      for(let i = 0; i < 40 && !(await db.doc(`families/${G}/reactions/${rid}`).get()).exists; i++) await new Promise(r => setTimeout(r, 250));
      assert.ok((await db.doc(`families/${G}/reactions/${rid}`).get()).exists, 'reakce povzbuzení chybí');
      await adam.ev('flushAllGroupActivity()');
      for(let i = 0; i < 40; i++) {
        const acts = (await db.collection(`families/${G}/activity`).get()).docs.map(d => d.data());
        if(acts.some(a => a.module === 'react' && a.to === 'adam') && acts.some(a => a.module === 'challenge' && a.ref === `ch1:${TODAY}:j`)) break;
        await new Promise(r => setTimeout(r, 250));
      }
      const acts = (await db.collection(`families/${G}/activity`).get()).docs.map(d => d.data());
      assert.ok(acts.some(a => a.module === 'challenge' && a.action === 'add' && a.ref === `ch1:${TODAY}:j` && a.uid === 'jana'), 'aktivita přidání chybí');
      assert.ok(acts.some(a => a.module === 'challenge' && a.action === 'done' && /^ch1:\d{4}-\d{2}-\d{2}:[da]$/.test(a.ref)), 'aktivita dne chybí');
      assert.ok(acts.some(a => a.module === 'react' && a.to === 'adam' && a.ref === `s_chn_ch1_${TODAY}_adam`), 'aktivita povzbuzení chybí');
    });

    await step('Domů, karta Dnes: nesplněný návyk má ✕ a do „Hotovo X z Y“ se nepočítá, přeskočený ⏭', async () => {
      await waitEv(adam, `habits.length === 4 && _subReady.has('habitLogs') && hDone('h1', toDS())`);
      await adam.ev(`failHabitDay('h2', toDS())`);
      await waitEv(adam, `hLog('h2_' + toDS())?.failed === true`);
      await adam.ev(`applyStyle('clean', {silent: true, local: true}); sp('dashboard')`);
      await adam.page.waitForSelector('#dw-today .td-tl');
      const r = await adam.page.evaluate(() => {
        const row = n => [...document.querySelectorAll('#dw-today .td-it')].find(li => li.querySelector('.td-tt')?.textContent === n);
        const info = n => { const li = row(n), b = li?.querySelector('.td-row'), cb = li?.querySelector('.td-cb');
          return li && {li: li.className, cb: cb.className, mark: cb.textContent, aria: b.getAttribute('aria-label'), role: b.getAttribute('role')}; };
        return {cnt: document.querySelector('#dw-today .td-cnt')?.textContent || '', fail: info('Vstát do 6:00'), skip: info('Meditace'), open: info('Čtení'), done: info('Železo')};
      });
      assert.equal(r.cnt, 'Hotovo 1 z 2', 'počítadlo: ' + r.cnt);
      assert.ok(/\bfail\b/.test(r.fail.cb) && r.fail.mark === '✕' && /, Nesplněno\b/.test(r.fail.aria) && !/\bdone\b/.test(r.fail.li), 'nesplněno: ' + JSON.stringify(r.fail));
      assert.ok(/\bskip\b/.test(r.skip.cb) && r.skip.mark === '⏭' && r.skip.role === null, 'přeskočeno: ' + JSON.stringify(r.skip));
      assert.ok(r.open.mark === '' && r.open.role === 'checkbox' && r.done.mark === '✓', 'běžné řádky: ' + JSON.stringify([r.open, r.done]));
      if(process.env.E2E_SHOT) { await adam.page.evaluate(() => document.getElementById('dw-today').scrollIntoView({block: 'center'})); await adam.page.screenshot({path: process.env.E2E_SHOT, fullPage: false}); }
      await adam.page.click('#dw-today .td-it.td-fail .td-row'); // klepnutí jako kroužek v Návycích: nesplněno → splněno
      await waitEv(adam, `hDone('h2', toDS())`);
      assert.equal(await adam.page.textContent('#dw-today .td-cnt'), 'Hotovo 2 z 3');
    });

    for(const [n, u] of [['Adam', adam], ['Jana', jana]]) {
      const perm = u.errors.filter(e => /permission|insufficient/i.test(e));
      assert.deepEqual(perm, [], n + ': zamítnuté zápisy v konzoli: ' + perm.join(' | '));
    }
    const blocked = [...new Set([...adam.blocked, ...jana.blocked])].sort();
    console.log('# zablokované hosty (očekávané, appka mimo emulátor nesmí): ' + (blocked.join(', ') || '-'));
    assert.ok(!blocked.some(h => /firestore\.googleapis\.com|identitytoolkit|securetoken/.test(h)), 'appka zkoušela ostrý Firestore/Auth: ' + blocked.join(', '));
    console.log(`# e2e: ${steps.length} kroků ok`);
  } catch(e) {
    console.error('not ok - ' + (e && e.message));
    for(const [n, u] of [['Adam', adam], ['Jana', jana]]) if(u) console.error(`# ${n} konzole:`, u.errors.slice(-10).join(' | '));
    process.exitCode = 1;
  } finally {
    await browser.close();
    await db.terminate();
  }
})();
