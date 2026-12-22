/* LifePocket – směr „Tech“: čárové ikony pro mockupy (docs/design, do appky se nenačítá).
   Kresba ve stylu Lucide (ISC licence), mřížka 24×24, tah 1.75, round caps.
   Použití v mockupu: <i data-i="home"></i> → inline <svg class="t-ic">.
   Parametry stránky: ?light = světlý režim, ?acc=lime = limetkový akcent, ?embed = bez lišt (náhled v telefonu). */
(function(){
var I={
 home:'<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6.5H9V21H4a1 1 0 0 1-1-1z"/>',
 spark:'<path d="M12 3.5 14 10l6.5 2-6.5 2-2 6.5-2-6.5L3.5 12 10 10z"/>',
 flame:'<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.07-2.14-.22-4.05 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.15.43-2.29 1-3 0 1.4 1.1 2.5 2.5 2.5z"/>',
 calendar:'<rect x="3" y="4.5" width="18" height="16.5" rx="2"/><path d="M16 2.5v4M8 2.5v4M3 10h18"/>',
 grid:'<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>',
 cart:'<circle cx="8.5" cy="20" r="1.2"/><circle cx="18" cy="20" r="1.2"/><path d="M2.5 3h2.2l2.5 11.6a1.8 1.8 0 0 0 1.8 1.4h9a1.8 1.8 0 0 0 1.8-1.4L21.5 7H5.6"/>',
 check:'<path d="M20 6 9 17l-5-5"/>',
 plus:'<path d="M12 5v14M5 12h14"/>',
 mic:'<rect x="9" y="2.5" width="6" height="12" rx="3"/><path d="M19 10.5v.5a7 7 0 0 1-14 0v-.5M12 18v3.5"/>',
 share:'<path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7M16 6.5l-4-4-4 4M12 2.5V15"/>',
 chev:'<path d="m9 18 6-6-6-6"/>',
 bell:'<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
 target:'<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
 utensils:'<path d="M4 2.5V9a2 2 0 0 0 2 2h2a2 2 0 0 0 2-2V2.5M7 2.5V21.5M20 15V2.5a5 5 0 0 0-5 5V13a2 2 0 0 0 2 2h3zm0 0v6.5"/>',
 repeat:'<path d="m17 2.5 3.5 3.5-3.5 3.5"/><path d="M3.5 11v-1a4 4 0 0 1 4-4h13"/><path d="m7 21.5-3.5-3.5L7 14.5"/><path d="M20.5 13v1a4 4 0 0 1-4 4h-13"/>',
 users:'<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
 lock:'<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
 clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
 more:'<circle cx="5" cy="12" r="1.1"/><circle cx="12" cy="12" r="1.1"/><circle cx="19" cy="12" r="1.1"/>',
 box:'<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><path d="M3.3 7 12 12l8.7-5M12 22V12"/>',
 arrow:'<path d="M5 12h14M13 5l7 7-7 7"/>',
 tasks:'<path d="m3 17 2 2 4-4M3 7l2 2 4-4M13 6h8M13 12h8M13 18h8"/>',
 sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
 moon:'<path d="M20.5 14.5A8.5 8.5 0 1 1 9.5 3.5a7 7 0 0 0 11 11z"/>',
 book:'<path d="M2.5 4h6a3.5 3.5 0 0 1 3.5 3.5V21a2.6 2.6 0 0 0-2.6-2.6H2.5zM21.5 4h-6A3.5 3.5 0 0 0 12 7.5V21a2.6 2.6 0 0 1 2.6-2.6h6.9z"/>',
 pen:'<path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/>',
 wallet:'<rect x="3" y="6" width="18" height="14" rx="2"/><path d="M3 10h18M16 15h2"/><path d="M6 6V5a2 2 0 0 1 2-2h9"/>',
 heart:'<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>',
 shield:'<path d="M12 21.5s8-3.5 8-10V5l-8-2.5L4 5v6.5c0 6.5 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',
 zap:'<path d="M13 2.5 4 14h7l-1 7.5L19 10h-7z"/>',
 drop:'<path d="M12 21.5a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5s-3.5-4-4-6.5c-.5 2.5-2 4.9-4 6.5-2 1.6-3 3.5-3 5.5a7 7 0 0 0 7 7z"/>',
 x:'<path d="M18 6 6 18M6 6l12 12"/>',
 search:'<circle cx="11" cy="11" r="7"/><path d="m20.5 20.5-4.3-4.3"/>',
 star:'<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3l-5.6 2.9 1.1-6.2L3 9.6l6.2-.9z"/>',
 trend:'<path d="m22 7-8.5 8.5-5-5L2 17"/><path d="M16 7h6v6"/>',
 logo:'<rect x="3" y="3" width="18" height="18" rx="5"/><path d="M3 12.5h18"/><path d="M9 12.5v2.5a3 3 0 0 0 6 0v-2.5"/>'
};
window.TECH_ICONS=I;
var q=new URLSearchParams(location.search),d=document.documentElement;
d.setAttribute('data-theme',q.has('light')?'light':'dark');
if(q.get('acc'))d.setAttribute('data-acc',q.get('acc'));
if(q.has('embed'))d.classList.add('t-embed');
function render(){
 document.querySelectorAll('i[data-i]').forEach(function(el){
  var n=el.getAttribute('data-i');
  var s='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false" class="t-ic '+(el.className||'')+'">'+(I[n]||'')+'</svg>';
  el.insertAdjacentHTML('beforebegin',s);el.remove();
 });
 document.querySelectorAll('iframe[data-src]').forEach(function(f){f.src=f.getAttribute('data-src')+(q.has('light')?'&light':'')+(q.get('acc')?'&acc='+q.get('acc'):'');});
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',render);else render();
})();
