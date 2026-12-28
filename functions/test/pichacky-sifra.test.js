// Klientské šifrování Píchaček (pichacky/sifra.js) v node přes WebCrypto (globalThis.crypto.subtle).
'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const S = require('../../pichacky/sifra.js');
const CR = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const A = 'p_aaaaaaaaaaaaaaaaaaaaaaaaaa', B = 'p_bbbbbbbbbbbbbbbbbbbbbbbbbb'; // pseudonymy dvou členů

test('zašifruje a dešifruje; jiný klíč, jiné pole nebo poškozený text = null', async () => {
  const k = S.novyKlic();
  assert.ok(S.platny(k));
  assert.equal(k.length, 43);
  for (const t of ['Úklid Novák s.r.o.', 'Šéf', 'a', '777123456', 'Žluťoučký kůň 😀']) {
    const c = await S.zasifruj(k, t, 'jmeno', A);
    assert.match(c, S.SIFRA_RE);
    if (t.length > 2) assert.ok(!c.includes(t));
    assert.equal(await S.desifruj(k, c, 'jmeno', A), t);
    assert.equal(await S.desifruj(k, c, 'nazev', A), null, 'jiný druh pole');
    assert.equal(await S.desifruj(k, c, 'jmeno', B), null, 'jiný člen (prohozené šifry)');
    assert.equal(await S.desifruj(k, c, 'jmeno'), null, 'bez id');
    assert.equal(await S.desifruj(S.novyKlic(), c, 'jmeno', A), null, 'jiný klíč');
    const x = c.slice(0, 20) + (c[20] === 'A' ? 'B' : 'A') + c.slice(21);
    assert.equal(await S.desifruj(k, x, 'jmeno', A), null, 'poškozený');
  }
  assert.notEqual(await S.zasifruj(k, 'Šéf', 'jmeno', A), await S.zasifruj(k, 'Šéf', 'jmeno', A), 'náhodné iv');
  assert.equal(await S.desifruj('kratky', 'x'.repeat(50), 'jmeno', A), null);
  await assert.rejects(S.zasifruj(k, 'Šéf', 'jmeno'), 'bez id nešifruje');
  await assert.rejects(S.zasifruj(k, 'Šéf', 'jmeno', 'X:Y'), 'id jen [a-z0-9_]');
  // název vázaný na tid
  const n = await S.zasifruj(k, 'Dílna', 'nazev', 'tid0000000000001');
  assert.equal(await S.desifruj(k, n, 'nazev', 'tid0000000000001'), 'Dílna');
  assert.equal(await S.desifruj(k, n, 'nazev', 'tid0000000000002'), null);
});

test('dešifrovaný text se čistí jako vstup: bez RLO a neviditelných znaků, ZWJ zůstane, délka oříznutá', async () => {
  const k = S.novyKlic();
  // cizí klient zašifruje cokoli: RLO, nulová šířka, řídicí znaky, přes 40 grafémů
  const c = await S.zasifruj(k, '\u202eAdam\u200b\u0007 👩\u200d🔧', 'jmeno', A);
  assert.equal(await S.desifruj(k, c, 'jmeno', A), 'Adam 👩\u200d🔧');
  const d = await S.zasifruj(k, 'x'.repeat(45), 'jmeno', A);
  assert.equal(await S.desifruj(k, d, 'jmeno', A), 'x'.repeat(40));
  assert.equal(await S.desifruj(k, await S.zasifruj(k, '\u202e\u200b', 'jmeno', A), 'jmeno', A), null, 'jen neviditelné = nic');
});

test('čištění textu a limit délky: nejdelší povolený text se vejde do 240 znaků serveru', async () => {
  const k = S.novyKlic();
  assert.equal(S.cisti('  Ada\u0301m\u200b\tNovák \n', 40), 'Adám Novák');
  assert.equal(S.cisti('   ', 40), '');
  assert.equal(S.cisti('x'.repeat(41), 40), '');
  assert.equal(S.cisti('😀'.repeat(40), 40), '', 'přes 150 bajtů');
  assert.equal(S.cisti('Jana \u202eNová', 40), 'Jana Nová', 'bez RLO');
  assert.equal(S.cisti('Jana 👩\u200d🔧', 40), 'Jana 👩\u200d🔧', 'ZWJ v emoji zůstane');
  assert.equal(S.cisti('👩\u200d🔧'.repeat(13), 40), '👩\u200d🔧'.repeat(13), '13 grafémů (143 B) projde');
  const dlouhy = S.cisti('Ř'.repeat(60), 60);
  assert.ok((await S.zasifruj(k, dlouhy, 'nazev', 'tid0000000000001')).length <= 240);
  // nejdelší AAD nemění délku šifry; i 150 B se vejde
  assert.ok((await S.zasifruj(k, S.cisti('ř'.repeat(75), 75), 'jmeno', 'p_' + 'a'.repeat(26))).length <= 240);
});

test('kontrola klíče: stálá pro klíč, jiná pro jiný', async () => {
  const k = S.novyKlic(), kk = await S.kontrola(k);
  assert.match(kk, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(kk, await S.kontrola(k));
  assert.notEqual(kk, await S.kontrola(S.novyKlic()));
});

test('kód pro obnovu tam a zpět; překlep i prohozené znaky se poznají', async () => {
  // pevné klíče (ne náhodné), ať test nikdy náhodou nepropadne na 1 : 32768 shodě kontrolních znaků
  for (let i = 0; i < 100; i++) {
    const k = Buffer.from(Array.from({length: 32}, (_, x) => (x * 7 + i * 13 + x * i) & 255)).toString('base64url'), kod = await S.kodObnovy(k);
    assert.match(kod, /^([0-9A-HJKMNP-TV-Z]{5}-){10}[0-9A-HJKMNP-TV-Z]{5}$/);
    assert.equal((await S.zKodu(kod)).klic, k);
    assert.equal((await S.zKodu(' ' + kod.toLowerCase().replace(/-/g, ' '))).klic, k, 'malá písmena a mezery');
    assert.equal((await S.zKodu(kod.replace(/0/g, 'O').replace(/1/g, 'l'))).klic, k, 'O a l místo 0 a 1');
    const s = kod.replace(/-/g, ''), j = i % 55, jiny = CR[(CR.indexOf(s[j]) + 1 + (i % 31)) % 32];
    assert.equal((await S.zKodu(s.slice(0, j) + jiny + s.slice(j + 1))).chyba, 'preklep', `překlep na ${j}`);
    if (j < 54 && s[j] !== s[j + 1]) assert.equal((await S.zKodu(s.slice(0, j) + s[j + 1] + s[j] + s.slice(j + 2))).chyba, 'preklep', 'prohozené');
  }
  assert.deepEqual(await S.zKodu('ABC'), {chyba: 'delka'});
  assert.deepEqual(await S.zKodu('U'.repeat(55)), {chyba: 'znak'});
});

test('orez pole formuláře počítá grafémy: emoji se nerozdělí', () => {
  assert.equal(S.orez('x'.repeat(45), 40), 'x'.repeat(40));
  assert.equal(S.orez('👩\u200d🔧'.repeat(41), 40), '👩\u200d🔧'.repeat(40));
  assert.equal(S.orez('Žofie 👩\u200d🔧', 40), 'Žofie 👩\u200d🔧');
});
