// Smazání účtu: úklid stop uživatele ve skupinách (statická kontrola zdroje, index.js se bez emulátoru nenačte)
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
const body = (() => {
  const i = src.indexOf('async function deleteUserActivity(');
  assert.ok(i >= 0, 'deleteUserActivity chybí');
  return src.slice(i, src.indexOf('\n}\n', i));
})();

test('deleteUserActivity maže vzkazy na nástěnce podle uid (5.26)', () => {
  assert.match(body, /deleteWhere\(db\.collection\(`families\/\$\{gid\}\/board`\), 'uid', uid\)/);
});

test('deleteUserActivity se volá pro všechny skupiny včetně opuštěných a odebraných', () => {
  assert.match(src, /cleanOnly = \[\.\.\.formerGroupIds\(prof\), \.\.\.removedGroupIds\(prof\)\]/);
  assert.match(src, /for \(const \[gid, trusted\] of all\)[\s\S]{0,600}deleteUserActivity\(gid, uid\)/);
});

test('deleteAccount: opuštěná skupina bez dokumentu (missing, !trusted) uklidí jen jeho stopy (5.27)', () => {
  assert.match(src, /if \(outcome !== 'sole' && \(outcome !== 'missing' \|\| !trusted\)\)/);
});

// Behaviorálně nad falešnou Firestore: deleteWhere + deleteUserActivity vyjmuté ze zdroje
test('deleteUserActivity: jeho vzkazy pryč, jeho palce u cizích vzkazů pryč, ostatní palce zůstanou (5.27)', async () => {
  const {FakeFirestore, FakeFieldValue, FakeFieldPath} = require('./fake-firestore');
  const db = new FakeFirestore();
  const i0 = src.indexOf('const ACT_DELETE_BATCH');
  const code = src.slice(i0, src.indexOf('\n}\n', src.indexOf('async function deleteUserActivity(')) + 2);
  const fn = new Function('db', 'FieldPath', 'FieldValue', code + '\nreturn deleteUserActivity;')(db, FakeFieldPath, FakeFieldValue);
  const g = 'DOMA-ABCDEF';
  await db.doc(`families/${g}/board/a`).set({uid: 'u1', text: 'můj', likes: {u2: true}});
  await db.doc(`families/${g}/board/b`).set({uid: 'u2', text: 'cizí', likes: {u1: true, u3: true}});
  await db.doc(`families/${g}/board/c`).set({uid: 'u3', text: 'cizí 2', likes: {u1: true}});
  await db.doc(`families/${g}/board/d`).set({uid: 'u3', text: 'bez palce', likes: {}});
  await fn(g, 'u1');
  const a = await db.doc(`families/${g}/board/a`).get();
  const b = await db.doc(`families/${g}/board/b`).get();
  const c = await db.doc(`families/${g}/board/c`).get();
  const d = await db.doc(`families/${g}/board/d`).get();
  assert.strictEqual(a.exists, false);
  assert.deepStrictEqual(b.data().likes, {u3: true});
  assert.deepStrictEqual(c.data().likes, {});
  assert.deepStrictEqual(d.data().likes, {});
  assert.strictEqual(b.data().text, 'cizí');
});

test('deleteUserActivity: chyba jednoho kroku nezastaví úklid výzev (5.27)', async () => {
  const {FakeFirestore, FakeFieldValue, FakeFieldPath} = require('./fake-firestore');
  const db = new FakeFirestore();
  const i0 = src.indexOf('const ACT_DELETE_BATCH');
  const code = src.slice(i0, src.indexOf('\n}\n', src.indexOf('async function deleteUserActivity(')) + 2);
  const g = 'DOMA-ABCDEF';
  await db.doc(`families/${g}/challenges/c1`).set({p: {u1: {n: 3}, u2: {n: 1}}});
  // nástěnka „spadne“ (třeba chybějící index)
  const orig = db.collection.bind(db);
  const dbx = Object.create(db);
  dbx.collection = p => { if (p.endsWith('/board')) throw Object.assign(new Error('x'), {code: 9}); return orig(p); };
  const err = console.error; const logs = []; console.error = m => logs.push(String(m));
  try {
    const fn = new Function('db', 'FieldPath', 'FieldValue', code + '\nreturn deleteUserActivity;')(dbx, FakeFieldPath, FakeFieldValue);
    await fn(g, 'u1');
  } finally { console.error = err; }
  const c = await db.doc(`families/${g}/challenges/c1`).get();
  assert.deepStrictEqual(c.data().p, {u2: {n: 1}});
  assert.ok(logs.some(l => /deleteUserActivity board: 9/.test(l)) && logs.some(l => /likes/.test(l)));
  assert.ok(!logs.some(l => /u1|DOMA/.test(l)), 'log bez uid a kódu skupiny');
});
