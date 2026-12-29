// testPush (5.28.7): při nedoručení vrací details {code, n, plats} — bez textu chyby FCM a bez tokenů
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
const fnSrc = name => {
  const i = src.indexOf(`function ${name}(`);
  assert.ok(i >= 0, name + ' chybí');
  return src.slice(i, src.indexOf('\n}\n', i) + 2);
};
const tokenPlatforms = new Function(fnSrc('collectTokens') + fnSrc('tokenPlatforms') + '\nreturn tokenPlatforms;')();
const body = (() => {
  const i = src.indexOf('exports.testPush');
  return src.slice(i, src.indexOf('\n});\n', i));
})();

test('tokenPlatforms: platformy z mapy, legacy bez mapy, bez duplicit', () => {
  const prof = {
    fcmTokens: {d1: {token: 'A', platform: 'ios'}, d2: {token: 'B', platform: 'android'}, d3: {token: 'C'}},
    fcmToken: 'A',
  };
  assert.deepStrictEqual(tokenPlatforms(prof), ['ios', 'android', '?']);
  assert.deepStrictEqual(tokenPlatforms({fcmToken: 'X'}), ['legacy']);
  assert.deepStrictEqual(tokenPlatforms({}), []);
});

test('testPush: HttpsError nese details.code, n a plats', () => {
  assert.match(body, /new HttpsError\('internal', tS\(L, 'err\.fcm'\), \{code, n: plats\.length, plats\}\)/);
  assert.match(body, /const code = \(lastError && typeof lastError\.code === 'string'\) \? lastError\.code\.slice\(0, 80\) : '\?'/);
  // platformy se zjistí před odesláním (mrtvé tokeny se při něm mažou)
  assert.ok(body.indexOf('tokenPlatforms(prof)') < body.indexOf('sendPushToUser('));
});

test('testPush: details neobsahují message chyby ani token', () => {
  const i = body.indexOf("new HttpsError('internal'");
  const line = body.slice(i, body.indexOf('\n', i));
  assert.doesNotMatch(line, /message|token/i);
});
