// Píchačky: nejdřív z telefonu (rychlý start i bez signálu), na pozadí se stáhne novější verze
const PRE='pichacky-', CACHE=PRE+'c30c20b2';
const FILES=["./", "icon-192.png", "icon-512.png", "manifest.webmanifest", "qrcode.js", "sofia-latin-400.woff2", "sofia-latin-600.woff2", "sofia-latin-800.woff2", "sofia-latin-ext-400.woff2", "sofia-latin-ext-600.woff2", "sofia-latin-ext-800.woff2", "sofia-xc-latin-800.woff2"];
self.addEventListener('install',e=>{self.skipWaiting();e.waitUntil(caches.open(CACHE).then(c=>c.addAll(FILES.map(u=>new Request(u,{cache:'no-cache'})))))});
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x.startsWith(PRE)&&x!==CACHE).map(x=>caches.delete(x)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET'||!e.request.url.startsWith(self.registration.scope))return;
  const key=e.request.mode==='navigate'?self.registration.scope:e.request;
  const net=fetch(e.request.url,{cache:'no-cache'}).then(async r=>{if(r.ok)await(await caches.open(CACHE)).put(key,r.clone());return r});
  e.waitUntil(net.catch(()=>{}));
  e.respondWith(caches.open(CACHE).then(c=>c.match(key)).then(hit=>hit||net));
});
