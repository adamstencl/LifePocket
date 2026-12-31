// LifePocket Service Worker

// Klik na notifikaci: registrovat PŘED Firebase messaging. Notifikaci s payloadem "notification" zobrazí SDK
// (data má pod FCM_MSG) a jeho vlastní handler by jen otevřel odkaz; tenhle běží první a zastaví ho.
self.addEventListener('notificationclick', onNotifClick);

// Push s "notification" (5.20.1): iOS hlásí appku na pozadí (v přepínači aplikací) jako viditelnou, Firebase SDK pak
// notifikaci neukáže, jen ji pošle stránce, a zamrzlá stránka ji zobrazila až po otevření appky. Rozhoduje proto tenhle
// handler (registrovaný před SDK, to už se nespustí): stránka, která je opravdu vidět, odpoví na ping do 1,5 s → zpráva
// jde stránce jako z SDK (onMessage → showForegroundPush), jinak se notifikace ukáže hned (jako SDK na pozadí).
// Datové zprávy bez "notification" dál zpracuje SDK (onBackgroundMessage níž).
self.addEventListener('push', e => {
  let p = null;
  try { p = e.data ? e.data.json() : null; } catch (err) { p = null; }
  if (!p || typeof p !== 'object' || !p.notification || typeof p.notification !== 'object') return;
  e.stopImmediatePropagation();
  e.waitUntil(lpPush(p));
});
const VIS_PING_MS = 1500;
function pingVisible(c) {
  return new Promise(res => {
    const ch = new MessageChannel();
    const done = v => { clearTimeout(t); ch.port1.close(); res(v); };
    const t = setTimeout(() => done(false), VIS_PING_MS);
    ch.port1.onmessage = ev => done(ev.data === true);
    try { c.postMessage({type: 'LP_VIS'}, [ch.port2]); } catch (err) { done(false); }
  });
}
async function lpPush(p) {
  const list = await self.clients.matchAll({type: 'window', includeUncontrolled: true}).catch(() => []);
  const vis = list.filter(c => c.visibilityState === 'visible' && !String(c.url).startsWith('chrome-extension://'));
  if (vis.length && (await Promise.all(vis.map(pingVisible))).some(Boolean)) {
    // stejný tvar jako zpráva SDK (isFirebaseMessaging, messageType 'push-received')
    p.isFirebaseMessaging = true; p.messageType = 'push-received';
    list.forEach(c => { try { c.postMessage(p); } catch (err) {} });
    return;
  }
  // stejně jako SDK: data notifikace pod FCM_MSG (čte je onNotifClick)
  const n = Object.assign({}, p.notification);
  n.data = {FCM_MSG: p};
  await self.registration.showNotification(n.title || 'LifePocket', n);
  const d = p.data || {};
  if (staleHabitPush(d)) await closeStaleHabit(d);
}

// Firebase pro push notifikace — obaleno v try-catch aby SW přežil výpadek CDN
let fmsg = null;
try {
  importScripts('https://www.gstatic.com/firebasejs/10.12.0/firebase-app-compat.js');
  importScripts('https://www.gstatic.com/firebasejs/10.12.0/firebase-messaging-compat.js');
  firebase.initializeApp({
    apiKey:"AIzaSyAwI761FoCCd6vWhXANRbOOQrVih_JDz0w",
    authDomain:"lifepocket-d8f0e.firebaseapp.com",
    projectId:"lifepocket-d8f0e",
    storageBucket:"lifepocket-d8f0e.firebasestorage.app",
    messagingSenderId:"763710336120",
    appId:"1:763710336120:web:84085b690117f605f8918d"
  });
  fmsg = firebase.messaging();
} catch(e) {
  console.warn('[SW] Firebase init failed (push notifikace nebudou fungovat):', e.message);
}

// Zpracování push notifikací na pozadí (appka zavřená)
// Payload s "notification" (webpush.notification ze serveru) zobrazí Firebase SDK samo, včetně tagu, akcí,
// zvuku/vibrace (silent:false, vibrate, renotify) a dat; dřív se tu ihned nahrazovala stejným tagem
// s renotify:false, což na některých Androidech (Samsung) notifikaci ztišilo. Proto se už nenahrazuje.
// Bez "notification" (jen data) ji složíme tady. Handler vždy vrací Promise (iOS ruší subscription u "tichých" pushů,
// u payloadu s notification ji ale SDK zobrazilo samo).
// Místní dnešek zařízení (ne UTC)
function localToday() {
  const n = new Date();
  return n.getFullYear()+'-'+String(n.getMonth()+1).padStart(2,'0')+'-'+String(n.getDate()).padStart(2,'0');
}
// Připomínka návyku pro jiný den než dnes (zpožděné doručení, třeba přes půlnoc) se nemá ukázat (4.96)
function staleHabitPush(d) {
  return !!d && typeof d.habitId === 'string' && d.habitId && typeof d.date === 'string' && d.date !== localToday();
}
// Payload s "notification" zobrazí SDK dřív, než se zavolá tento handler → zastaralou připomínku hned zavřeme.
// Push bez zobrazené notifikace nejde (iOS by zrušil odběr), proto zavřít až po zobrazení.
function closeStaleHabit(d) {
  const tag = typeof d.tag === 'string' && d.tag ? d.tag : 'habit-' + d.habitId;
  const close = () => self.registration.getNotifications({tag}).then(ns => ns.forEach(n => {
    const nd = (n.data && n.data.FCM_MSG && n.data.FCM_MSG.data) || n.data || {};
    if (nd.habitId === d.habitId && nd.date === d.date) n.close();
  })).catch(() => {});
  return close().then(() => new Promise(r => setTimeout(r, 1000))).then(close); // pojistka, kdyby se zobrazila až po handleru
}

if (fmsg) fmsg.onBackgroundMessage(payload => {
  const d = payload.data || {};
  if (payload.notification) return staleHabitPush(d) ? closeStaleHabit(d) : Promise.resolve();
  if (staleHabitPush(d)) return Promise.resolve();
  let actions = [];
  try { actions = d.actions ? JSON.parse(d.actions) : []; } catch(e) { /* neplatné akce — bez tlačítek */ }
  const {tag, actions: _a, ...clickData} = d;
  const opts = {
    body: d.body || '',
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    tag: tag || 'lifepocket',
    // Zvuk a vibrace podle telefonu; souhrn ze skupiny (quiet) při nahrazení nezvoní znovu
    renotify: d.quiet !== '1',
    silent: false,
    vibrate: [200, 100, 200],
    data: clickData,
  };
  if (Array.isArray(actions) && actions.length) { opts.actions = actions; opts.requireInteraction = d.sticky !== '0'; }
  return self.registration.showNotification(d.title || 'LifePocket', opts);
});

const CACHE = 'lifepocket-v161';
// Neměnné soubory z CDN (Firebase SDK s verzí v adrese, soubory fontů): cache-first, přežije update SW (4.74)
const CDN_CACHE = 'lp-cdn-v1';
const isImmutableCdn = u => u.startsWith('https://www.gstatic.com/firebasejs/') || u.startsWith('https://fonts.gstatic.com/');
const OFFLINE_URLS = [
  // '/' ne (5.17.1): navigaci bez zásahu v cache obslouží '/index.html' (fetch níže), dřív se stahovala dvakrát
  '/index.html',
  '/app.js',
  '/i18n.js',
  '/i18n/cs.js',
  '/i18n/en.js', // oba slovníky kvůli přepnutí jazyka offline
  '/i18n/ai-cs.js', // prompty AI (fáze 5)
  '/i18n/ai-en.js',
  '/shopdict.js', // slovník zboží pro našeptávání (5.15), import z app.js
  '/style.css',
  '/pwa.js', // instalace a banner iOS (4.93)
  '/manifest.json',
  '/icon-192.png', // splash smazaného účtu, notifikace
  '/icon-maskable-192.png', // ikona na ploše iOS
  // icon-512 a maskable-512 (600 kB) ne (5.17.1): stránka je nepoužívá, prohlížeč si je při instalaci stáhne sám
  '/img/app-icon.jpg', // ikona na úvodní stránce
  '/img/ln-qr.jpg',    // QR v Nastavení (dřív base64 v index.html)
  // Snímky na úvodní stránce (cs + en, ~200 kB), ať landing offline nemá prázdná místa
  '/img/shot-home-cs.webp',
  '/img/shot-shop-cs.webp',
  '/img/shot-habits-cs.webp',
  '/img/shot-home-en.webp',
  '/img/shot-shop-en.webp',
  '/img/shot-habits-en.webp'
];

// První instalace (5.17.1): offline cache až po načtení stránky (zpráva LP_PRECACHE z index.html, nejdéle 30 s),
// jinak by na pomalé síti stahování ~1,5 MB brzdilo app.js a landing by byl ovladatelný o několik sekund později
const PRECACHE_WAIT = 30000;
let precacheGo = null;
const precacheGate = new Promise(r => { precacheGo = r; });
self.addEventListener('message', e => { if (e.data && e.data.type === 'LP_PRECACHE') precacheGo(); });
// Prázdná cache po nedokončené instalaci (5.17.2) se nepočítá: rozhoduje, jestli je v cache appky index.html
function firstInstall() {
  return caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('lifepocket-v'))
    .map(k => caches.open(k).then(c => c.match('/index.html')).catch(() => null))))
    .then(hits => !hits.some(Boolean)).catch(() => false);
}

self.addEventListener('install', e => {
  // cache:'no-cache' (5.17.1, dřív 'reload' ze 4.84): vždy ověřit u serveru, takže nová verze nepřevezme starý soubor,
  // ale nezměněný soubor, který stránka právě stáhla, se vezme z HTTP cache (304) a nestahuje se podruhé
  e.waitUntil(firstInstall()
    .then(first => first && Promise.race([precacheGate, new Promise(r => setTimeout(r, PRECACHE_WAIT))]))
    .then(() => caches.open(CACHE))
    .then(c => c.addAll(OFFLINE_URLS.map(u => new Request(u, {cache: 'no-cache'})))));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  // 'lp-pending' drží čekající akce z notifikací — nesmí se smazat při updatu SW
  // Smaže i starší CDN cache (lp-cdn-*) kromě aktuální CDN_CACHE (4.75)
  const KEEP = [CACHE, 'lp-pending', CDN_CACHE];
  e.waitUntil(caches.keys().then(keys =>
    Promise.all(keys.filter(k => !KEEP.includes(k)).map(k => caches.delete(k)))
  ));
  self.clients.claim();
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  if (isImmutableCdn(e.request.url)) { e.respondWith(cdnFirst(e.request)); return; }
  // Soubory appky (4.84): no-cache = vždy ověřit u serveru (GitHub Pages drží max-age 10 min) → nová verze hned
  const sameOrigin = new URL(e.request.url).origin === self.location.origin;
  const net = sameOrigin && e.request.mode !== 'navigate' ? fetch(e.request, {cache: 'no-cache'}) : fetch(e.request);
  e.respondWith(net.catch(() => caches.match(e.request).then(res => {
    if (res) return res;
    // Navigace bez cache zásahu — spadni na hlavní stránku appky
    if (e.request.mode === 'navigate') return caches.match('/index.html');
    return new Response('', {status: 503, statusText: 'Offline'});
  })));
});

// Z cache, jinak ze sítě a uložit (jen úspěšnou CORS odpověď, neprůhledné se neukládají)
// Nedostupná Cache API (soukromý režim apod.) nesmí požadavek shodit → rovnou síť
function cdnFirst(req) {
  return caches.open(CDN_CACHE).then(c => c.match(req)).catch(() => null).then(hit => hit || fetch(req).then(res => {
    if (res && res.ok && res.type === 'cors') {
      const copy = res.clone();
      caches.open(CDN_CACHE).then(c => c.put(req, copy)).catch(() => {});
    }
    return res;
  }));
}

// ── Klik na notifikaci nebo její tlačítko (registrováno nahoře, před Firebase) ──
// Okno appky: přednostně viditelné / zaměřené, jinak první
function pickClient(clients) {
  return clients.find(c => c.focused) || clients.find(c => c.visibilityState === 'visible') || clients[0];
}
// Zpráva do běžící appky a fokus, jinak nové okno s parametry v URL
function openInApp(msg, url) {
  return self.clients.matchAll({type: 'window', includeUncontrolled: true}).then(clients => {
    const c = pickClient(clients);
    if (c) {
      if (msg) c.postMessage(msg);
      return c.focus();
    }
    return self.clients.openWindow(url);
  });
}
// Zápis pití přes funkci (4.71): POST s podpisem, pak krátké tiché potvrzení (tag water) a zpráva běžící appce
const WQ_URL = 'https://europe-west1-lifepocket-d8f0e.cloudfunctions.net/waterQuickAdd';
const WQ_TIMEOUT = 5000;  // pak fallback na otevření appky
const WQ_SHOW = 4000;     // potvrzení samo zmizí
function waterQuick(data, ml, at) {
  const ac = typeof AbortController === 'function' ? new AbortController() : null;
  const tm = ac ? setTimeout(() => ac.abort(), WQ_TIMEOUT) : 0;
  return fetch(WQ_URL, {
    method: 'POST', headers: {'Content-Type': 'application/json'}, cache: 'no-store', credentials: 'omit',
    body: JSON.stringify({u: data.u, at, ml, wt: data.wt}), signal: ac ? ac.signal : undefined,
  }).then(r => {
    clearTimeout(tm);
    if (!r.ok) throw new Error('wq ' + r.status);
    const title = typeof data.wtok === 'string' && data.wtok ? data.wtok.slice(0, 80) : '💧 +' + ml + ' ml';
    return self.registration.showNotification(title, {
      tag: 'water', silent: true, renotify: false, icon: '/icon-192.png', badge: '/icon-192.png',
      data: {open: 'water', wq: at},
    }).then(() => self.clients.matchAll({type: 'window', includeUncontrolled: true}))
      .then(clients => {
        // Appka data dostane ze snapshotu; zpráva uloží at do lp_wt_seen (dedup) a ukáže toast
        clients.forEach(c => c.postMessage({type: 'WATER_SYNCED', ml, at}));
        return new Promise(res => setTimeout(res, WQ_SHOW));
      })
      .then(() => self.registration.getNotifications({tag: 'water'}))
      .then(ns => ns.forEach(n => { if (n.data && n.data.wq === at) n.close(); })) // novější připomínku nechat
      .catch(() => {}); // zápis proběhl → potvrzení je jen doplněk, žádný fallback
  }, err => { clearTimeout(tm); throw err; });
}
// Odložení připomínky návyku o 15 min (5.01): s podpisem zapíše server (habitSnooze) a nic se neotevírá;
// bez podpisu nebo při chybě sítě / serveru naplánuje odložení běžící appka (zpráva bez fokusu), jinak nic.
// 4xx (limit, prošlé, podpis) = nic, appka by limit stejně odmítla.
const HS_URL = 'https://europe-west1-lifepocket-d8f0e.cloudfunctions.net/habitSnooze';
function snoozeLocal(hid, date, sn) {
  return self.clients.matchAll({type: 'window', includeUncontrolled: true}).then(clients => {
    const c = pickClient(clients);
    if (c) c.postMessage({type: 'HABIT_SNOOZE', habitId: hid, date, sn});
  });
}
function habitSnooze(data) {
  const hid = typeof data.habitId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(data.habitId) ? data.habitId : '';
  const date = typeof data.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.date) ? data.date : '';
  const sn = /^[0-2]$/.test(String(data.sn)) ? Number(data.sn) : -1;
  if (!hid || !date || sn < 0) return Promise.resolve();
  const at = /^\d{12,14}$/.test(String(data.at)) ? Number(data.at) : 0;
  if (!at || typeof data.st !== 'string' || typeof data.u !== 'string') return snoozeLocal(hid, date, sn);
  const ac = typeof AbortController === 'function' ? new AbortController() : null;
  const tm = ac ? setTimeout(() => ac.abort(), WQ_TIMEOUT) : 0;
  return fetch(HS_URL, {
    method: 'POST', headers: {'Content-Type': 'application/json'}, cache: 'no-store', credentials: 'omit',
    body: JSON.stringify({u: data.u, h: hid, d: date, at, sn, st: data.st}), signal: ac ? ac.signal : undefined,
  }).then(r => {
    clearTimeout(tm);
    if (r.status >= 500) return snoozeLocal(hid, date, sn);
  }, () => { clearTimeout(tm); return snoozeLocal(hid, date, sn); });
}
// Parametry odložení z připomínky návyku (5.02), tvar jako v habitSnooze; sn 3 = limit (panel jen se Splněno).
// Podpis jen celý (u, at, st) a jen při sn < 3, jinak appka nabídne lokální odložení.
function habitNotifSnz(data) {
  const d = typeof data.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.date) ? data.date : '';
  if (!d) return null;
  const nz = {d};
  if (/^[0-3]$/.test(String(data.sn))) nz.sn = Number(data.sn);
  if (nz.sn < 3 && /^\d{12,14}$/.test(String(data.at)) && typeof data.st === 'string' && /^[A-Za-z0-9_-]{43}$/.test(data.st)
    && typeof data.u === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(data.u)) {
    nz.at = Number(data.at); nz.st = data.st; nz.u = data.u;
  }
  return nz;
}
function onNotifClick(e) {
  const raw = e.notification.data || {};
  // Notifikace zobrazená Firebase SDK: data serveru jsou v FCM_MSG.data; SDK handler se nespustí
  const fcm = raw.FCM_MSG;
  if (fcm) e.stopImmediatePropagation();
  const data = (fcm && fcm.data) || raw;
  e.notification.close();
  if (e.action === 'drink') {
    // Tlačítko „+2 dl“ u připomínky pití (4.67): s podpisem zapíše server (waterQuickAdd), jinak appka (zpráva / URL).
    // Tady jen tvar čísel; rozsah (50–1000 ml, max. 6 h zpět, dnešní den) a jednorázovost hlídá server i app.js
    const ml = /^\d{2,4}$/.test(String(data.drink)) ? Number(data.drink) : 0;
    const at = /^\d{12,14}$/.test(String(data.at)) ? Number(data.at) : 0;
    const open = () => openInApp({type: 'WATER_ADD', ml, at}, '/?open=water&drink=' + ml + '&at=' + at);
    // 4.71: s podpisem zapíše waterQuickAdd bez otevření appky; při chybě (offline, timeout, 4xx/5xx, 410 = včerejší) otevře appku
    if (ml && at && typeof data.wt === 'string' && typeof data.u === 'string') e.waitUntil(waterQuick(data, ml, at).catch(open));
    else if (ml && at) e.waitUntil(open());
    else e.waitUntil(openInApp({type: 'OPEN_TARGET', open: 'water', id: ''}, '/?open=water'));
  } else if (e.action === 'snooze') {
    // „⏰ Za 15 min“ u připomínky návyku (5.01): nic se neotevírá
    e.waitUntil(habitSnooze(data).catch(() => {}));
  } else if (e.action === 'done') {
    // Datum z notifikace (den, pro který připomínka platí); jinak lokální dnešek (ne UTC).
    // Tady jen kontrola tvaru, rozsah (ne budoucnost, max. 14 dní) ověří app.js přes validNotifDate().
    const now = new Date();
    const localDate = (typeof data.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.date))
      ? data.date
      : now.getFullYear()+'-'+String(now.getMonth()+1).padStart(2,'0')+'-'+String(now.getDate()).padStart(2,'0');
    const msg = {
      type: 'HABIT_DONE_FROM_NOTIF',
      habitId: data.habitId,
      reminderId: data.reminderId,
      date: localDate
    };
    e.waitUntil(
      self.clients.matchAll({type: 'window', includeUncontrolled: true}).then(clients => {
        const c = pickClient(clients);
        if (c) {
          c.postMessage(msg);
          c.focus();
        } else {
          return caches.open('lp-pending').then(c =>
            c.put('pending-action', new Response(JSON.stringify(msg)))
          );
        }
      })
    );
  } else if (data.open === 'grpfeed' && typeof data.gid === 'string' && /^[A-Z]{3,8}-[A-Z0-9]{4,8}$/.test(data.gid)) {
    // Upozornění ze skupiny → „Co je nového“: otevřené okno dostane zprávu, jinak se otevře s parametry v URL
    const mod = ['shop', 'cal', 'meal', 'check', 'pantry', 'habit', 'goal', 'react', 'challenge', 'note', 'recipe'].includes(data.module) ? data.module : '';
    // Výzva (5.28): cid → appka otevře rovnou detail výzvy
    const cid = mod === 'challenge' && typeof data.cid === 'string' && /^[A-Za-z0-9]{1,40}$/.test(data.cid) ? data.cid : '';
    e.waitUntil(openInApp({type: 'OPEN_GRPFEED', gid: data.gid, module: mod, cid},
      '/?open=grpfeed&gid=' + encodeURIComponent(data.gid) + (mod ? '&m=' + mod : '') + (cid ? '&cid=' + cid : '')));
  } else if (data.open === 'pc') {
    // Výzva měsíce / týdne (4.63) → detail výzvy
    const cid = typeof data.cid === 'string' && /^(m-20\d{2}-(0[1-9]|1[0-2])|w-20\d{2}-W[0-5]\d)$/.test(data.cid) ? data.cid : '';
    e.waitUntil(openInApp({type: 'OPEN_TARGET', open: 'pc', id: cid}, '/?open=pc' + (cid ? '&id=' + encodeURIComponent(cid) : '')));
  } else if (['habit', 'habits', 'cal', 'water', 'pets', 'mealplan', 'tasks', 'goal', 'ask', 'amb', 'adm'].includes(data.open) || (!data.open && typeof data.habitId === 'string' && data.habitId)) {
    // Připomínka návyku → detail návyku, ranní/večerní přehled → Návyky, událost / narozeniny → Kalendář,
    // připomínka pití → Pitný režim, péče o mazlíčka a granule (4.94) → Mazlíček, plánování jídel (5.00) → Jídelníček,
    // připomínka úkolu (5.15) → Domů s kartou Úkoly, cíl na zítra (5.18) → Domů s kartou Cíl dne,
    // dotaz po 10 dnech (5.29.2) → Domů s kartou dotazu, odměna za pozvání → Nastavení → Vzhled,
    // upozornění pro správce (5.29.5) → přehled pro správce (záložka Zprávy / Statistiky)
    const open = data.open || 'habit';
    const id = open === 'habit' && typeof data.habitId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(data.habitId) ? data.habitId
      : open === 'pets' && typeof data.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(data.id) ? data.id
      : open === 'tasks' && typeof data.id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(data.id) ? data.id
      : open === 'adm' && (data.id === 'fb' || data.id === 'stats') ? data.id : '';
    // 5.02: klepnutí na samotnou připomínku návyku nese i parametry odložení (panel v appce, iPhone tlačítka nemá).
    // Podepsané části (u, at, st) v URL jen za # – fragment se na server neposílá.
    const nz = open === 'habit' && id ? habitNotifSnz(data) : null;
    e.waitUntil(openInApp(nz ? {type: 'OPEN_TARGET', open, id, nz} : {type: 'OPEN_TARGET', open, id},
      '/?open=' + open + (id ? '&id=' + encodeURIComponent(id) : '') + (nz ? '#' + new URLSearchParams(nz) : '')));
  } else {
    e.waitUntil(openInApp(null, '/'));
  }
}

// Poznámka: Firebase onBackgroundMessage (výše) již zpracovává všechny FCM push notifikace.
// Ruční 'push' listener zde není potřeba — způsoboval by dvojité notifikace při zavřené appce.
