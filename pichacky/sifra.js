/* Píchačky: koncové šifrování jmen (WebCrypto AES-GCM 256). Klíč týmu vznikne v prohlížeči správce
   a dostanou ho jen členové (ve fragmentu odkazu pozvánky #tym-KOD.KLIC, ten k serveru nedojde).
   Server drží jen šifrový text a kontrolu = HMAC-SHA256(klíč, 'kontrola'), klíč nikdy.
   Šifrový text = base64url(iv 12 B + AES-GCM), přidaná data 'pichacky:' + druh ('nazev' | 'jmeno' | 'tel') + ':' + id
   (název = tid týmu, jméno a telefon = pseudonym člena), takže text nejde přesunout k jinému členovi ani do jiného pole.
   Kód pro obnovu = klíč v base32 Crockford (52 znaků) + 3 kontrolní znaky (SHA-256), po 5 znacích. */
(function(g){
'use strict';
const C=g.crypto, S=C.subtle, enc=new TextEncoder(), dec=new TextDecoder('utf-8',{fatal:true});
const KLIC_RE=/^[A-Za-z0-9_-]{43}$/, SIFRA_RE=/^[A-Za-z0-9_-]{39,240}$/, BAJTU_MAX=150;
const b64u=u=>{let s='';for(const x of u)s+=String.fromCharCode(x);return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')};
const zB64u=s=>{try{const b=atob(s.replace(/-/g,'+').replace(/_/g,'/'));return Uint8Array.from(b,c=>c.charCodeAt(0))}catch{return null}};
const platny=k=>typeof k==='string'&&KLIC_RE.test(k)&&zB64u(k)?.length===32;
const klice=new Map(); /* klíč → Promise<CryptoKey> */
const aes=k=>{if(!klice.has(k))klice.set(k,S.importKey('raw',zB64u(k),'AES-GCM',false,['encrypt','decrypt']));return klice.get(k)};
const ID_RE=/^[a-z0-9_]{4,40}$/, DELKA={nazev:60,jmeno:40,tel:20};
const aad=(d,id)=>{if(typeof id!=='string'||!ID_RE.test(id))throw Error('id');return enc.encode('pichacky:'+d+':'+id)};
/* grafémy (👩‍🔧 = 1), bez Intl.Segmenter kódové body */
const seg=typeof Intl==='object'&&Intl.Segmenter?new Intl.Segmenter('cs',{granularity:'grapheme'}):null;
const grafemy=x=>seg?Array.from(seg.segment(x),s=>s.segment):[...x];
/* bez řídicích a neviditelných znaků (RLO a spol.) kromě ZWJ, který skládá emoji; NFC, oříznutý */
const holy=v=>v.replace(/(?!\u200D)[\p{Cf}\p{Cs}]/gu,'').replace(/[\p{Cc}\s]+/gu,' ').normalize('NFC').trim();

/* text před zašifrováním; nevyhovující délka = '' */
function cisti(v,max){
  if(typeof v!=='string')return'';
  const x=holy(v),n=grafemy(x).length;
  return n>=1&&n<=max&&enc.encode(x).length<=BAJTU_MAX?x:'';
}
/* pole formuláře: nejvýš max grafémů (maxlength v HTML počítá UTF-16, emoji by uťal) */
const orez=(v,max)=>{const g=grafemy(v);return g.length>max?g.slice(0,max).join(''):v};
const omez=(el,max)=>el.addEventListener('input',()=>{const v=orez(el.value,max);if(v!==el.value)el.value=v});
const novyKlic=()=>b64u(C.getRandomValues(new Uint8Array(32)));
async function zasifruj(k,text,druh,id){
  const a=aad(druh,id),iv=C.getRandomValues(new Uint8Array(12)),ct=new Uint8Array(await S.encrypt({name:'AES-GCM',iv,additionalData:a},await aes(k),enc.encode(text)));
  const u=new Uint8Array(12+ct.length);u.set(iv);u.set(ct,12);return b64u(u);
}
/* null = jiný klíč, poškozený text, jiný druh pole nebo jiný člen/tým; výsledek se čistí stejně jako vstup (cizí klient) */
async function desifruj(k,s,druh,id){
  if(!platny(k)||typeof s!=='string'||!SIFRA_RE.test(s))return null;
  const u=zB64u(s);if(!u||u.length<29)return null;
  let x;
  try{x=holy(dec.decode(await S.decrypt({name:'AES-GCM',iv:u.slice(0,12),additionalData:aad(druh,id)},await aes(k),u.slice(12))))}catch{return null}
  return grafemy(x).slice(0,DELKA[druh]||40).join('').trim()||null;
}
async function kontrola(k){
  const h=await S.importKey('raw',zB64u(k),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  return b64u(new Uint8Array(await S.sign('HMAC',h,enc.encode('kontrola'))));
}

/* kód pro obnovu: 32 B → 52 znaků (256 bitů + 4 nulové) + 3 znaky z SHA-256 klíče (15 bitů) = 55, skupiny po 5 */
const CR='0123456789ABCDEFGHJKMNPQRSTVWXYZ';
function b32(u,n){let v=0,b=0,o='';for(const x of u){v=(v<<8)|x;b+=8;while(b>=5){b-=5;o+=CR[(v>>>b)&31]}v&=255}if(b)o+=CR[(v<<(5-b))&31];return o.slice(0,n)}
async function kontrolni(u){return b32(new Uint8Array(await S.digest('SHA-256',u)),3)}
async function kodObnovy(k){
  const u=zB64u(k),s=b32(u,52)+await kontrolni(u);
  return s.match(/.{5}/g).join('-');
}
/* opsaný kód → {klic} nebo {chyba: 'delka' | 'znak' | 'preklep'}; malá písmena, mezery, pomlčky, O/I/L jdou */
async function zKodu(t){
  const s=String(t||'').toUpperCase().replace(/[\s\-–.]/g,'').replace(/O/g,'0').replace(/[IL]/g,'1');
  if(s.length!==55)return{chyba:'delka'};
  if([...s].some(c=>!CR.includes(c)))return{chyba:'znak'};
  let v=0,b=0;const u=new Uint8Array(32);let i=0;
  for(const c of s.slice(0,52)){v=(v<<5)|CR.indexOf(c);b+=5;if(b>=8){b-=8;if(i<32)u[i++]=(v>>>b)&255}v&=255}
  if(v&((1<<b)-1)||await kontrolni(u)!==s.slice(52))return{chyba:'preklep'};
  return{klic:b64u(u)};
}
g.Sifra={platny,cisti,orez,omez,novyKlic,zasifruj,desifruj,kontrola,kodObnovy,zKodu,SIFRA_RE};
if(typeof module==='object'&&module.exports)module.exports=g.Sifra;
})(typeof self!=='undefined'?self:globalThis);
