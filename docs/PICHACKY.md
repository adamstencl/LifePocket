# Píchačky: předávací dokument

Samostatná malá PWA na odpracované hodiny, postavená v chatu na claude.ai (17.–19. 12. 2026). Tady je všechno, co je potřeba vědět, aby se dalo pokračovat v Claude Code. S LifePocketem sdílí jen doménu, Firebase projekt a GitHub repo; kód ani data se nemíchají.

## Stav (19. 12. 2026)
- Nasazeno a funkční. Adam to zkouší sám na sobě, pípá NFC čipem (SONOFF NTAG215) a QR kódem.
- Zatím jen Adam. Směr a plán viz „Směr produktu“ a „Plán práce“ níže.

## Jak se to používá
- **Píchačky:** https://lifepocket.app/pichacky/ . Přihlášení číslem a PINem (4–8 číslic, správce aspoň 6).
- **Pípnutí:** NFC čip nebo QR kód s odkazem `https://lifepocket.app/pichacky/#pichnout`. První pípnutí spustí měření, další ho ukončí. Přes celou obrazovku se ukáže potvrzení: modré „Docházka spuštěna“, žluté „Docházka ukončena“, šedé „Už zapsáno“ (druhé načtení do minuty se ignoruje, NFC čte čip často dvakrát). Za den jde pípnout kolikrát chce (oběd = odchod + příchod).
- **Velké tlačítko** Začít/Skončit dělá totéž bez potvrzení přes obrazovku. Druhé ťuknutí (i opakovaný Enter) do 2 s po předchozím se ignoruje a tlačítko je na tu chvíli ztlumené (`PAUZA`, `klid()`; ne `disabled`, ať neuteče fokus).
- **Jak pípnout čipem:** odkaz pod velkým tlačítkem (s modrou tečkou, dokud ho člověk jednou neotevře) a řádek v účtu otevřou spodní panel `#jakDlg`: kde má telefon anténu (Android střed zad, iPhone horní hrana) a co dělat, když se čip nenačte.
- **Nálepka k čipu:** v sekci „QR kód a nálepka k čipu“ tlačítko `#pngNfc` stáhne `pichacky-nalepka-cip.png` (60 × 80 mm při 300 dpi, „Přilož telefon sem“), čip se lepí doprostřed terče. Čip nelepit přímo na kov (zárubeň, rozvaděč, lednice): anti-metal čip, nebo podložka aspoň 3–5 mm (plast, dřevo, pěna), ve výšce, kam se pohodlně přiloží telefon.
- **Smazání profilu:** v účtu „Smazat profil a všechny záznamy“, dvoustupňově s PINem. Profil jen v telefonu (nebo s propadlým přihlášením) se smaže jen z telefonu.
- **Správa týmu:** https://lifepocket.app/pichacky-sprava/ . Správce vidí, kdo je v práci, hodiny za měsíc, co je k opravě (chybí konec, odhad, překryv), opravuje záznamy s historií změn a stahuje výkaz CSV. Kolega se připojí sám pozvánkou `…/pichacky/#tym-KOD` a předem vidí, kdo jeho hodiny uvidí.

## Soubory
| Soubor | Co to je |
|---|---|
| `pichacky/index.html` | Celá appka v jednom souboru (HTML, CSS, JS), bez SDK, jen `fetch` na funkci. |
| `pichacky/sw.js` | Vlastní service worker se scope `/pichacky/`, cache-first s obnovou na pozadí, `CACHE=PRE+'v6'`. Při změně souborů Píchaček zvednout verzi. Obsluhuje i `notificationclick`. |
| `pichacky/manifest.webmanifest` | `id`, `start_url`, `scope` = `/pichacky/`. Nikdy nepoužívat `"id":"./"`: id se počítá od kořene domény a koliduje s LifePocketem (`id:"/"`), Android pak chce LifePocket nahradit. |
| `pichacky/qrcode.js`, písma `*.woff2`, ikony | Knihovna qrcode-generator a písma Sofia Sans / Extra Condensed lokálně. |
| `pichacky-sprava/index.html` | Stránka správce, jeden soubor, bez service workeru, `noindex`. Písma a `qrcode.js` bere z `/pichacky/`. |
| `functions/pichacky.js` | Server: `createHandler(db, deps)`, testovatelný v node s falešnou DB. |
| `functions/index.js` | Na konci `exports.pichacky` (europe-west1, `invoker: public`, `cors: WQ_ORIGINS`, maxInstances 5). |

Kořenové soubory LifePocketu (app.js, sw.js, index.html, verze, CHANGELOG) se Píchaček netýkají a změna Píchaček je nemění. `firestore.rules` se neměnily: kolekce `pichacky` nemá žádné pravidlo, takže klient do ní nesmí (výchozí zákaz). Vše jde přes funkci.

## Vzhled (od 22. 12. 2026)
Neutrální šedé pozadí a bílé karty, barva nese význam: modrá = běží / spustit, jantarová = ukončit / ukončeno, upozornění (odhad, chybí konec, k opravě) tmavě jantarová `--warn`, červená jen mazání a chyby. Stav měření je jeden panel (`.panel`), který se při měření přebarví na modro; velké tlačítko má 96 px. Barvy jsou tokeny v `:root` a tmavý režim přes `@media (prefers-color-scheme:dark)`, **ne `light-dark()`** (Safari ho umí až od iOS 17.5). Tokeny a základ CSS jsou v obou souborech stejné (`<style id="ds">`), při změně upravit obě kopie. Ikony jsou SVG `data:` URI v CSS maskách, nic externího. `prefers-reduced-motion` vypíná animace (tep, odpočet na potvrzení).

## Data ve Firestore (kolekce `pichacky`)
- `pichacky/{cislo}`: profil. `pin {s,h}` (scrypt + sůl), `klice {sha256(klic): použito}` (telefony), `kliceSpravy` (stránka správce, nepočítají se jako další zařízení, propadnou po 30 dnech nepoužívání), `chyb`, `zamcenoDo`, `silny` (PIN ≥ 6), `tym`, `tymuZalozil`, `limit {d,n}`.
- `pichacky/{cislo}/zaznamy/{id}`: `{start, end, est, del, u, s, up, uPred, zalozeno}` + čitelná pole pro konzoli `den`, `zacatek`, `konec`, `hodin` (Praha; u smazaných null). `u` = čas změny od klienta (novější vyhrává), `s` = čas zápisu serverem (kurzor synchronizace), `up` = `null | 'r'` (ručně opravil sám) `| 's'` (opravil správce).
- `pichacky/{cislo}/zmeny/{id}`: historie skutečných oprav jen u lidí v týmu `{zaznam, kdo, kdy, pred, po}`.
- `pichacky/_tymy/seznam/{tid}`: `{nazev, kod, spravci[], clenove {cislo: {jmeno, od, do}}}`. `od` = 1. den měsíce připojení (Praha), `do` = odchod (bývalý člen: správce jeho záznamy od..do jen čte). Návrat bývalého člena (`tym-pripoj`) staré od..do přepíše novým `od` = 1. den aktuálního měsíce, jako u nového člena; `tym-nahled` ukazuje totéž `od`. Správce tak nevidí dobu mimo tým ani záznamy předchozího majitele čísla, které po smazání profilu v týmu zůstal jako bývalý člen. Staré období po návratu správce už nevidí (záměr). Návrat ve stejném měsíci jako odchod odkryje i dny mezi odchodem a návratem.
- `pichacky/_kody/seznam/{kod}`: `{tid}`.
- `pichacky/_zakladani`: stropy zakládání profilů a týmů.
- `pichacky/_provoz`: `{cisla: [string]}` = čísla profilů provozovatele služby (akce `provoz`). Zakládá Adam ručně v konzoli Firebase: Firestore → kolekce `pichacky` → Přidat dokument, ID `_provoz`, pole `cisla` typu array a v něm string se svým číslem (např. `"777123456"`). Profil musí mít PIN aspoň 6 číslic. Bez dokumentu akce vrací 403. Klient do kolekce nesmí, pravidla se kvůli tomu neměnila.
- Profil `{mazani: čas}` = rozpracované smazání (viz akce `smaz`). Číslo se tváří jako volné, žádný klíč ani PIN neplatí.

Smazání profilu jde z appky (akce `smaz`). Ručně v konzoli: smazat dokument i podkolekce `zaznamy` a `zmeny` a člena z týmu, jinak by historii viděl ten, kdo číslo založí znovu.

## Akce serveru (POST JSON, pole `a`)
- Profil: `prihlas` (`sprava:true` pro stránku správce), `zaloz`, `sync`, `pin` (s klíčem správy vyžaduje `stary`), `odhlas`, `smaz`.
- `smaz` `{cislo, klic, pin}`: jen klíč telefonu (klíč správy 401) a správný PIN (chyby do zámku, 403 `{zbyva}`, 423). Poslední správce týmu s dalšími členy 409 `{posledni}`. Postup: (1) transakce odebere člena z týmu úplně i se jménem (byl-li poslední aktivní, smaže tým i jeho kód) a profil přepíše na značku `{mazani}`; (2) `docisti()` maže `zaznamy` a `zmeny` po 400 v samostatných transakcích (každá znovu ověří značku) a nakonec dokument profilu. Když (2) spadne, vrací se přesto 200 (profil už nejde použít) a zbytek dočistí `zaloz` téhož čísla dřív, než ho dostane nový majitel. `prihlas` na značku odpoví 404 `{novy}`.
- Tým: `tym`, `tym-zaloz`, `tym-nahled`, `tym-pripoj`, `tym-odejdi`, `tym-prehled`, `tym-uprav`, `tym-historie`, `tym-clen`, `tym-kod`.
- `provoz` `{cislo, klic}` (klíč telefonu i správy): přehled provozovatele přes všechny týmy, kdo je právě v práci. Číslo mimo `_provoz.cisla` (nebo bez dokumentu) 403, slabý PIN 412 `{pin}`, cizí klíč 401. Odpověď `{cas, tymy: [{tid, nazev, clenu, aktivnich, vPraci: [{cislo, jmeno, od, dlouho}], naposledy, spravci: [jmeno]}], souhrn: {tymu, lidi, vPraci, profilu}, zkraceno?}`; týmy podle počtu v práci sestupně, pak názvu. `vPraci` = otevřené měření ve stejném dotazu jako `tym-prehled` (jen v období člena, `dlouho` = běží přes 14 h), `naposledy` = nejvyšší `s` záznamů aktivních členů (jednopolní řazení, bez nového indexu), bývalí členové se nepočítají. Ověření v transakci (jako `clen`, i zápis času klíče správy), samotné čtení mimo ni. Čtení: 3–4 dokumenty + seznam týmů (nejvýš 50) + 2 dotazy na aktivního člena (prázdný dotaz se účtuje jako 1 čtení), strop 500 členů, nad ním `zkraceno: true`. Při 100 lidech asi 210 čtení na obnovu.
- Každá akce běží v transakci, čtení před zápisy (`provoz` jen ověření). Cizí nebo neexistující číslo vrací stejnou odpověď (nic neprozradí). Hodnoty z klienta se přísně validují, PIN ani obsah se nelogují.
- Stropy (konstanty na začátku `functions/pichacky.js`): zámek po 5 chybných PINech 15 min a dál dvojnásobek až 24 h, 10 klíčů, 200 změn v požadavku, 2000 zápisů na profil a den, 10 nových profilů za hodinu a 200 celkem, týmy 3 na profil, 5 za hodinu, 50 celkem, 100 členů, 20 pokusů o kód za hodinu.

## Klíčová rozhodnutí (nerozbít)
- **Telefon je první:** pípnutí se zapíše hned do localStorage a funguje bez signálu, synchronizace běží na pozadí. Klíče localStorage: `pichacky-cislo`, `pichacky-zaznamy-<n>`, `pichacky-klic-<n>`, `pichacky-od-<n>`, `pichacky-vice-<n>`, `pichacky-sken-<n>` (čekající sken, než se vyhodnotí), `pichacky-pozvanka`, `pichacky-jak` (nápověda „Jak pípnout čipem“ už otevřená, zmizí modrá tečka u odkazu).
- **Sloučení:** novější `u` vyhrává; telefon posílá `z` (verze ze serveru, ze které změna vychází) a `kdy` (čas skutečného pípnutí). Oprava správce se nepřepíše verzí, kterou telefon ještě neviděl; doplní se jen chybějící konec. Bez `z` (starý klient) rozhoduje server konzervativně ve prospěch správce.
- **Víc zařízení (`vice`):** při pípnutí se čeká na synchronizaci nejvýš 8 s, aby druhé zařízení poznalo běžící měření. Klik nese záměr z nápisu tlačítka; když nesedí se stavem, nic se nezapíše.
- **Zapomenutý odchod:** měření otevřené přes 14 h se při dalším pípnutí uzavře odhadem 8 h (`est:true`) a ukáže se to.
- **Potvrzení přes obrazovku** se ukáže až po uložení v telefonu, nikdy jako falešný úspěch.
- **Správce** musí mít PIN aspoň 6 číslic (`silny`). Starý profil s dlouhým PINem stačí jednou přihlásit, nemusí PIN měnit.

## Testy
Testy běžely jako node simulace s falešnou Firestore v paměti (transakce se souběhem, stropy, časová pásma) a jako průchody v Chromiu. Serverová část je teď v `functions/test/` (viz níže), průchody v prohlížeči ne. Scénáře, které mají testy pokrývat:
- pípnutí: první, druhé do minuty, bez signálu, v už otevřené stránce (hashchange), dvě zařízení, odložený sken po zavření appky, sken před přihlášením, zapomenutý odchod;
- synchronizace: ztracená odpověď, výpadek uprostřed dávky, změna během synchronizace, staré řádky bez `u`, přesun pod jiné číslo, odhlášení s neodeslaným;
- tým: cizí tým, bývalý člen, poslední správce, slabý PIN, souběh dvou správců (409), překryv (422), oprava správce proti offline telefonu kolegy, hranice měsíce v zimě i v létě;
- zpětná kompatibilita: starší verze telefonu proti novému serveru.
- smazání profilu: cizí klíč / klíč správy (401), špatný PIN a zámek, poslední správce (409), jediný člen (tým i kód pryč), výpadek uprostřed mazání a pak `zaloz` téhož čísla (nový majitel nesmí vidět staré záznamy), přes 500 záznamů;
- dvojité ťuknutí a držený Enter na velkém tlačítku do 2 s.

Testy serveru jsou v `functions/test/` (falešná Firestore, bez závislostí): `node --test functions/test/`. Běží v CI (krok „Testy serveru Píchaček“), s funkcemi se nenahrávají (`firebase.json` ignore `test`) a samotná změna testů nespouští nasazení funkcí (`!functions/test/**`).

Nasazení: nejdřív server (push změn ve `functions/**`, nasadí se sám přes GitHub Actions, asi 2 min), pak stránky.

## Známá omezení (backlog)
- Android nenainstaluje Píchačky jako samostatnou aplikaci, protože jsou uvnitř scope LifePocketu (`/`). Zatím „Vytvořit zástupce“. Řešení je vlastní adresa, viz níže.
- Dvě zařízení bez signálu, obě spustí měření: po připojení můžou zůstat dvě otevřená měření, jedno se smaže ručně.
- Smazání záznamu v okně úplně první verze appky (bez PINu) se na server nedostane.
- Přehled týmu čte při každé obnově celý měsíc všech členů (u 100 lidí asi 4 000 čtení, obnova co 5 min v otevřeném okně správce).
- Nedokončené smazání (výpadek uprostřed `docisti`) nechá zbytek záznamů pod značkou `mazani`, dokud stejné číslo někdo nezaloží. Případně doplnit noční úklid.
- Smazání profilu neodebere jméno z týmů, které člověk dřív opustil (profil na ně nemá odkaz); jeho záznamy jsou ale pryč. Dokud se nový majitel téhož čísla do takového týmu nepřipojí, správce by viděl jeho zpětně zadané řádky spadající do starého od..do (málo pravděpodobné; řešení: při `smaz` projít týmy, nebo uložit `zalozeno` profilu a v přehledu brát max(od, zalozeno)).

## Směr produktu (rozhodnuto 19. 12. 2026)
Píchačky nebudou pro Empolas. Adam je chce nabízet malým firmám (do 10 lidí), které pracují u zákazníků: úklid, řemesla, údržba, ostraha. Předplatné kolem 290 Kč měsíčně za firmu. Analýza (SWOT, Lean Canvas, ekonomika, segmenty) je v Claude Docs „Píchačky: SWOT a Lean Canvas“.

**Hlavní argument: čip na místě + vlastní telefon.** Čip u zákazníka dokládá, kde člověk byl, a jeho pípnutí nejde zkopírovat. Vlastní telefon dokládá, kdo to byl: kartu jde půjčit, telefon nikdo nepůjčí. Dvě věci najednou, které klasické systémy (karta u terminálu, GPS) nemají pohromadě.

## Plán práce
1. **Doména a značka** (rozhoduje a kupuje Adam), samostatný Firebase projekt, nový repo s Pages a `CNAME`, adresa do CORS funkce. Ze starých `/pichacky/` a `/pichacky-sprava/` přesměrovat i s `#pichnout`. Musí být hotové dřív, než se čipy rozdají, protože adresa se do čipu zapisuje.
2. **Čipy NTAG 424 DNA se SUN** (objednáno 19. 12., dorazí kolem 30. 12.; po doručení ověřit aplikací NXP TagInfo, že jde opravdu o NTAG 424 DNA):
   - čip při každém přiložení otevře adresu s šifrovaným UID, počítadlem a CMAC; server ji ověří klíčem čipu a odmítne opakované počítadlo;
   - klíče čipů jen na serveru (odvozené z hlavního klíče podle UID), nikdy v klientovi ani v repu;
   - bez signálu telefon uschová podepsanou adresu a server ji ověří při synchronizaci; záznam dostane příznak „ověřeno čipem“ (čas ze serveru) nebo „ověřeno se zpožděním“ (čas z telefonu);
   - **místa:** správce zaregistruje čip a pojmenuje ho (objekt zákazníka), pípnutí nese místo, výkaz jde filtrovat podle místa;
   - nastavení tým: „docházka jen čipem“ vypne QR a velké tlačítko, ruční zápis zůstane jako výjimka označená správci;
   - skript na nastavení čipů přes USB čtečku (ACR1252U nebo ACR122U), kterou Adam kupuje.
3. **Jeden telefon na člověka** (zavře mezeru „přihlásím se na telefonu kolegy“): ve firemním týmu jde účet používat na jednom zařízení, nové přihlášení vyžaduje schválení správce a správce dostane upozornění. Stránka správce (`kliceSpravy`) se nepočítá.
4. **Výkaz pro klienta** podle místa (PDF nebo CSV pro přílohu faktury).
5. Zásady ochrany soukromí, obchodní podmínky, smlouva o zpracování osobních údajů (Adam je zpracovatel pro firmy). Platby až po prvních platících firmách. Do zásad a smlouvy uvést, že provozovatel (akce `provoz`) vidí napříč firmami jména lidí, kteří jsou právě v práci, od kdy, a čas poslední změny záznamů týmu (kvůli podpoře a provozu služby); hodiny ani historii záznamů nevidí.

Pořadí: nejdřív ověřit zájem u 5–10 úklidových firem a pilot se 2–3 z nich, nové funkce podle pilotu.

### Backlog z revize akce `provoz` (22. 12. 2026)
- `vPraci` vrací i `cislo` lidí z cizích firem: až bude UI, zvážit vypuštění (stačí jméno a `od`), nebo uvést v zásadách.
- Povolit `provoz` jen s klíčem správy (propadá po 30 dnech) nebo přidat strop frekvence; klient obnovovat nejvýš jednou za minutu.
- `naposledy` = poslední synchronizace člena (i řádky mimo období v týmu).
- UI přehledu: `jmeno`, `nazev`, `spravci` do HTML jen přes `esc()`/`textContent`.
