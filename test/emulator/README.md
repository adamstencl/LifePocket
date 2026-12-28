# Testy ve Firebase emulátoru

Testují skutečná `firestore.rules` a cron `sendScheduledNotifications` proti místnímu emulátoru Firestore a Auth.
Projekt je `demo-lifepocket`: prefix `demo-` znamená jen emulátor, bez přihlášení a bez spojení s ostrým projektem
`lifepocket-d8f0e`. Data, účty i push tokeny jsou vymyšlené a po skončení zmizí. Nic se nenasazuje.

## Spuštění

```bash
bash test/emulator/run.sh        # pravidla + cron (node:test)
bash test/emulator/run-e2e.sh    # volitelně: 2 uživatelé v prohlížeči (Playwright)
```

Potřeba: Node 20+, Java 21 (firebase-tools 15) nebo Java 25 (firebase-tools 16+), firebase-tools
(z PATH, z `$FIREBASE_BIN`, jinak `npx firebase-tools@15`). Skript sám doinstaluje `node_modules`
v `test/emulator/` a `functions/`. Emulátor si při prvním spuštění stáhne jar (`firebase setup:emulators:firestore`).
Porty: Firestore 8080, Auth 9099 (sekce `emulators` ve `firebase.json`, deploy ji nečte).

## Co se testuje

- `rules.test.mjs`: zápisy přesně ve tvaru z app.js (bdSave, bdLike, bdDel + Zpět, chrSave, chrDoneTap, chrUndo,
  chCreate, chJoin, chDay, chAdd, chLeave, chCheer, flushGroupActivity, joinFamily, createFamily …).
  `users/{uid}/**` jen vlastník; `config` zavřeno (kromě get `config/admins` pro admina); `rateLimits` jen čtení;
  `families` get/list, nové skupiny jen `WORD-XXXXXX`, starý kód jen pro členy, max. 8 členů, práva člena a správce;
  nástěnka, služby, společné výzvy, aktivita skupiny, reakce a komentáře.
- `functions.test.mjs`: spustí exportovaný cron (`sendScheduledNotifications.run`) s daty 3 lidí (Adam, Jana, Kuba)
  a ověří, kdo dostane jaký push: přidání k výzvě, splnění dne, povzbuzení, nová výzva, příspěvek do součtu;
  druhý běh nic neopakuje, mrtvý token se smaže, vypnutá upozornění a ne-člen nedostanou nic.
  FCM se neposílá: `firebase-admin/messaging` se v testu nahradí záznamníkem v `require.cache`
  (produkční kód beze změny).
- `e2e.cjs`: skutečná appka v Chromiu, Adam a Jana přihlášení přes Auth emulátor: vzkaz na nástěnce přes UI, palec,
  zamítnutá úprava cizího vzkazu, přidání k výzvě, odškrtnutí dne, povzbuzení. `app.js` se servíruje přes `page.route`
  a jen v testu se přepne na emulátor (`connect*Emulator`, projekt `demo-lifepocket`); SDK 10.12.0 je z npm
  (`firebase-sdk-app`), všechny ostatní hosty test zablokuje. Při změně verze SDK v app.js uprav alias v `package.json`.

Testy čtou pravidla z repa, ale nenasazují je. Nasazení pravidel dál jen ručně (viz CLAUDE.md).
