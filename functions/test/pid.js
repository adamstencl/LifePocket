// Pomůcky testů Píchaček: pseudonym čísla (nezávisle na serveru, stejný předpis) a falešný šifrový text.
'use strict';
const crypto = require('crypto');
const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
// 'p_' + prvních 130 bitů HMAC-SHA256(pepř, 'pichacky:' + číslo) v base32; bez pepře v DB pseudonym, který nikde není
function pid(db, cislo) {
  const d = db.dej('pichacky/_pepr');
  if (!d) return 'p_bezpepre';
  const h = crypto.createHmac('sha256', Buffer.from(d.pepr, 'base64url')).update('pichacky:' + cislo).digest('hex');
  let v = BigInt('0x' + h) >> 126n, s = '';
  for (let i = 0; i < 26; i++) { s = B32[Number(v & 31n)] + s; v >>= 5n; }
  return 'p_' + s;
}
// Šifrový text, jak ho posílá klient (base64url, 39–240 znaků); v testech čitelný přes zS
const S = (t) => Buffer.from('sifra|' + t + '|' + '.'.repeat(30)).toString('base64url');
const zS = (s) => typeof s === 'string' ? Buffer.from(s, 'base64url').toString().split('|')[1] : s;
module.exports = {pid, S, zS};
