// Píchačky: nejdřív z telefonu (rychlý start i bez signálu), na pozadí se stáhne novější verze
const PRE='pichacky-', CACHE=PRE+'v6';
const FILES=["./", "icon-192.png", "icon-512.png", "manifest.webmanifest", "qrcode.js", "sofia-latin-400.woff2", "sofia-latin-600.woff2", "sofia-latin-800.woff2", "sofia-latin-ext-400.woff2", "sofia-latin-ext-600.woff2", "sofia-latin-ext-800.woff2", "sofia-xc-latin-800.woff2"];
self.addEventListener('install',e=>{self.skipWaiting();e.waitUntil(caches.open(CACHE).then(c=>c.addAll(FILES.map(u=>new Request(u,{cache:'no-cache'})))))});
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x.startsWith(PRE)&&x!==CACHE).map(x=>caches.delete(x)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{
  const url=e.request.url.split(/[?#]/)[0], doma=self.registration.scope;
  if(e.request.method!=='GET'||!url.startsWith(doma))return;
  // stránka má v cache jediný klíč i s parametry v adrese; ostatní soubory otevřené přímo ji nesmí přepsat
  const key=e.request.mode==='navigate'&&(url===doma||url===doma+'index.html')?doma:e.request;
  const net=fetch(e.request.url,{cache:'no-cache'}).then(async r=>{if(r.ok)await(await caches.open(CACHE)).put(key,r.clone());return r});
  e.waitUntil(net.catch(()=>{}));
  e.respondWith(caches.open(CACHE).then(c=>c.match(key)).then(hit=>hit||net));
});
// ťuknutí na oznámení otevře appku bez #pichnout, nic tedy nepíchne
self.addEventListener('notificationclick',e=>{
  const doma=self.registration.scope, otevri=()=>self.clients.openWindow(doma);
  e.notification.close();
  e.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(a=>{
    const okno=a.find(c=>c.url.startsWith(doma));
    return okno?okno.focus().catch(otevri):otevri();
  }));
});
