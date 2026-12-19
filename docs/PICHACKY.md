# Píchačky: předávací dokument

Samostatná malá PWA na odpracované hodiny, postavená v chatu na claude.ai (17.–19. 12. 2026). Tady je všechno, co je potřeba vědět, aby se dalo pokračovat v Claude Code. S LifePocketem sdílí jen doménu, Firebase projekt a GitHub repo; kód ani data se nemíchají.

## Stav (19. 12. 2026)
- Nasazeno a funkční. Adam to zkouší sám na sobě, pípá NFC čipem (SONOFF NTAG215) a QR kódem.
- Kolegové to zatím nepoužívají. Před ostrým provozem viz „Než to dostanou kolegové“.

## Jak se to používá
- **Píchačky:** https://lifepocket.app/pichacky/ . Přihlášení číslem a PINem (4–8 číslic, správce aspoň 6).
- **Pípnutí:** NFC čip nebo QR kód s odkazem `https://lifepocket.app/pichacky/#pichnout`. První pípnutí spustí měření, další ho ukončí. Přes celou obrazovku se ukáže potvrzení: modré „Docházka spuštěna“, žluté „Docházka ukončena“, šedé „Už zapsáno“ (druhé načtení do minuty se ignoruje, NFC čte čip často dvakrát). Za den jde pípnout kolikrát chce (oběd = odchod + příchod).
- **Velké tlačítko** Začít/Skončit dělá totéž bez potvrzení přes obrazovku.
- **Správa týmu:** https://lifepocket.app/pichacky-sprava/ . Správce vidí, kdo je v práci, hodiny za měsíc, co je k opravě (chybí konec, odhad, překryv), opravuje záznamy s historií změn a stahuje výkaz CSV. Kolega se připojí sám pozvánkou `…/pichacky/#tym-KOD` a předem vidí, kdo jeho hodiny uvidí.

## Soubory
| Soubor | Co to je |
|---|---|
| `pichacky/index.html` | Celá appka v jednom souboru (HTML, CSS, JS), bez SDK, jen `fetch` na funkci. |
| `pichacky/sw.js` | Vlastní service worker se scope `/pichacky/`, cache-first s obnovou na pozadí, `CACHE=PRE+'v4'`. Při změně souborů Píchaček zvednout verzi. Obsluhuje i `notificationclick`. |
| `pichacky/manifest.webmanifest` | `id`, `start_url`, `scope` = `/pichacky/`. Nikdy nepoužívat `"id":"./"`: id se počítá od kořene domény a koliduje s LifePocketem (`id:"/"`), Android pak chce LifePocket nahradit. |
| `pichacky/qrcode.js`, písma `*.woff2`, ikony | Knihovna qrcode-generator a písma Sofia Sans / Extra Condensed lokálně. |
| `pichacky-sprava/index.html` | Stránka správce, jeden soubor, bez service workeru, `noindex`. Písma a `qrcode.js` bere z `/pichacky/`. |
| `functions/pichacky.js` | Server: `createHandler(db, deps)`, testovatelný v node s falešnou DB. |
| `functions/index.js` | Na konci `exports.pichacky` (europe-west1, `invoker: public`, `cors: WQ_ORIGINS`, maxInstances 5). |

Kořenové soubory LifePocketu (app.js, sw.js, index.html, verze, CHANGELOG) se Píchaček netýkají a změna Píchaček je nemění. `firestore.rules` se neměnily: kolekce `pichacky` nemá žádné pravidlo, takže klient do ní nesmí (výchozí zákaz). Vše jde přes funkci.

## Data ve Firestore (kolekce `pichacky`)
- `pichacky/{cislo}`: profil. `pin {s,h}` (scrypt + sůl), `klice {sha256(klic): použito}` (telefony), `kliceSpravy` (stránka správce, nepočítají se jako další zařízení, propadnou po 30 dnech nepoužívání), `chyb`, `zamcenoDo`, `silny` (PIN ≥ 6), `tym`, `tymuZalozil`, `limit {d,n}`.
- `pichacky/{cislo}/zaznamy/{id}`: `{start, end, est, del, u, s, up, uPred, zalozeno}` + čitelná pole pro konzoli `den`, `zacatek`, `konec`, `hodin` (Praha; u smazaných null). `u` = čas změny od klienta (novější vyhrává), `s` = čas zápisu serverem (kurzor synchronizace), `up` = `null | 'r'` (ručně opravil sám) `| 's'` (opravil správce).
- `pichacky/{cislo}/zmeny/{id}`: historie skutečných oprav jen u lidí v týmu `{zaznam, kdo, kdy, pred, po}`.
- `pichacky/_tymy/seznam/{tid}`: `{nazev, kod, spravci[], clenove {cislo: {jmeno, od, do}}}`. `od` = 1. den měsíce připojení, `do` = odchod (bývalý člen: správce jeho záznamy od..do jen čte).
- `pichacky/_kody/seznam/{kod}`: `{tid}`.
- `pichacky/_zakladani`: stropy zakládání profilů a týmů.

Smazání profilu ručně v konzoli: smazat dokument i podkolekce `zaznamy` a `zmeny` a člena z týmu, jinak by historii viděl ten, kdo číslo založí znovu.

## Akce serveru (POST JSON, pole `a`)
- Profil: `prihlas` (`sprava:true` pro stránku správce), `zaloz`, `sync`, `pin` (s klíčem správy vyžaduje `stary`), `odhlas`.
- Tým: `tym`, `tym-zaloz`, `tym-nahled`, `tym-pripoj`, `tym-odejdi`, `tym-prehled`, `tym-uprav`, `tym-historie`, `tym-clen`, `tym-kod`.
- Každá akce běží v transakci, čtení před zápisy. Cizí nebo neexistující číslo vrací stejnou odpověď (nic neprozradí). Hodnoty z klienta se přísně validují, PIN ani obsah se nelogují.
- Stropy (konstanty na začátku `functions/pichacky.js`): zámek po 5 chybných PINech 15 min a dál dvojnásobek až 24 h, 10 klíčů, 200 změn v požadavku, 2000 zápisů na profil a den, 10 nových profilů za hodinu a 200 celkem, týmy 3 na profil, 5 za hodinu, 50 celkem, 100 členů, 20 pokusů o kód za hodinu.

## Klíčová rozhodnutí (nerozbít)
- **Telefon je první:** pípnutí se zapíše hned do localStorage a funguje bez signálu, synchronizace běží na pozadí. Klíče localStorage: `pichacky-cislo`, `pichacky-zaznamy-<n>`, `pichacky-klic-<n>`, `pichacky-od-<n>`, `pichacky-vice-<n>`, `pichacky-sken-<n>` (čekající sken, než se vyhodnotí), `pichacky-pozvanka`.
- **Sloučení:** novější `u` vyhrává; telefon posílá `z` (verze ze serveru, ze které změna vychází) a `kdy` (čas skutečného pípnutí). Oprava správce se nepřepíše verzí, kterou telefon ještě neviděl; doplní se jen chybějící konec. Bez `z` (starý klient) rozhoduje server konzervativně ve prospěch správce.
- **Víc zařízení (`vice`):** při pípnutí se čeká na synchronizaci nejvýš 8 s, aby druhé zařízení poznalo běžící měření. Klik nese záměr z nápisu tlačítka; když nesedí se stavem, nic se nezapíše.
- **Zapomenutý odchod:** měření otevřené přes 14 h se při dalším pípnutí uzavře odhadem 8 h (`est:true`) a ukáže se to.
- **Potvrzení přes obrazovku** se ukáže až po uložení v telefonu, nikdy jako falešný úspěch.
- **Správce** musí mít PIN aspoň 6 číslic (`silny`). Starý profil s dlouhým PINem stačí jednou přihlásit, nemusí PIN měnit.

## Testy
Testy běžely jako node simulace s falešnou Firestore v paměti (transakce se souběhem, stropy, časová pásma) a jako průchody v Chromiu. V repu zatím nejsou, zůstaly v pracovním prostoru chatu. Když se bude Píchaček něco měnit, ať tester napíše simulace znovu podle těchto scénářů:
- pípnutí: první, druhé do minuty, bez signálu, v už otevřené stránce (hashchange), dvě zařízení, odložený sken po zavření appky, sken před přihlášením, zapomenutý odchod;
- synchronizace: ztracená odpověď, výpadek uprostřed dávky, změna během synchronizace, staré řádky bez `u`, přesun pod jiné číslo, odhlášení s neodeslaným;
- tým: cizí tým, bývalý člen, poslední správce, slabý PIN, souběh dvou správců (409), překryv (422), oprava správce proti offline telefonu kolegy, hranice měsíce v zimě i v létě;
- zpětná kompatibilita: starší verze telefonu proti novému serveru.

Nasazení: nejdřív server (push změn ve `functions/**`, nasadí se sám přes GitHub Actions, asi 2 min), pak stránky.

## Známá omezení (backlog)
- Android nenainstaluje Píchačky jako samostatnou aplikaci, protože jsou uvnitř scope LifePocketu (`/`). Zatím „Vytvořit zástupce“. Řešení je vlastní adresa, viz níže.
- Rychlé dvojité ťuknutí na „Začít“ spustí a hned ukončí měření (u pípnutí to hlídá minutová pojistka).
- Dvě zařízení bez signálu, obě spustí měření: po připojení můžou zůstat dvě otevřená měření, jedno se smaže ručně.
- Smazání záznamu v okně úplně první verze appky (bez PINu) se na server nedostane.
- Přehled týmu čte při každé obnově celý měsíc všech členů (u 100 lidí asi 4 000 čtení, obnova co 5 min v otevřeném okně správce).
- Profil nejde smazat z appky, jen v konzoli.

## Než to dostanou kolegové
1. Domluvit s vedením Empolasu: jde o údaje zaměstnanců v Adamově soukromém projektu.
2. Vlastní adresa `pichacky.lifepocket.app`: nový GitHub repo `pichacky` s Pages a souborem `CNAME`, záznam DNS `CNAME pichacky → adamstencl.github.io` u správce domény (dělá Adam), přidat novou adresu do `WQ_ORIGINS` ve `functions/index.js`. Ze starých adres `/pichacky/` a `/pichacky-sprava/` přesměrovat na novou i s `#pichnout`, ať vytištěné QR a zapsané čipy fungují dál. Historie se na nové adrese obnoví přihlášením číslem a PINem.
3. Zvážit samostatný Firebase projekt jen pro Píchačky (data oddělená od LifePocketu, dají se předat firmě).
4. Zásady ochrany soukromí: kdo co vidí, jak dlouho se data drží, smazání profilu z appky. `privacy.html` Píchačky zatím nezmiňuje.
