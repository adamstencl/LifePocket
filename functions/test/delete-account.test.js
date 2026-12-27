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
  assert.match(src, /for \(const \[gid, trusted\] of all\)[\s\S]{0,400}deleteUserActivity\(gid, uid\)/);
});
