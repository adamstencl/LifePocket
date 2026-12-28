# Píchačky: předávací dokument

Samostatná malá PWA na odpracované hodiny, postavená v chatu na claude.ai (17.–19. 12. 2026). Tady je všechno, co je potřeba vědět, aby se dalo pokračovat v Claude Code. S LifePocketem sdílí jen doménu, Firebase projekt a GitHub repo; kód ani data se nemíchají.

## Stav (19. 12. 2026)
- Nasazeno a funkční. Adam to zkouší sám na sobě, pípá NFC čipem (SONOFF NTAG215) a QR kódem.
- Zatím jen Adam. Směr a plán viz „Směr produktu“ a „Plán práce“ níže.

## Jak se to používá
- **Píchačky:** https://lifepocket.app/pichacky/ . Přihlášení číslem a PINem (4–8 číslic, správce aspoň 6).
- **Číslo = vlastní telefon:** číslo profilu je globální přes všechny firmy, proto se doporučuje vlastní telefonní číslo (9 číslic bez předvolby), slouží jen jako přihlašovací jméno. Pole se jmenuje „Telefonní číslo“ (`inputmode="tel"`, `autocomplete="username"` kvůli správci hesel). Klient před validací odstraní mezery, pomlčky, závorky a předvolbu `+420`/`00420` před 9 číslicemi (`cisloZ`: „+420 777 123 456“ → „777123456“). Server dál bere 1–10 číslic, staré krátké profily (např. 12) fungují.
- **Pípnutí:** NFC čip nebo QR kód s odkazem `https://lifepocket.app/pichacky/#pichnout`. První pípnutí spustí měření, další ho ukončí. Přes celou obrazovku se ukáže potvrzení: žluté „Docházka spuštěna“, černé „Docházka ukončena“, šedé „Už zapsáno“ (druhé načtení do minuty se ignoruje, NFC čte čip často dvakrát). Za den jde pípnout kolikrát chce (oběd = odchod + příchod).
- **Velké tlačítko** Začít/Skončit dělá totéž bez potvrzení přes obrazovku. Druhé ťuknutí (i opakovaný Enter) do 2 s po předchozím se ignoruje a tlačítko je na tu chvíli ztlumené (`PAUZA`, `klid()`; ne `disabled`, ať neuteče fokus).
- **Jak pípnout čipem:** odkaz pod velkým tlačítkem (s tečkou, dokud ho člověk jednou neotevře) a řádek v účtu otevřou spodní panel `#jakDlg`: kde má telefon anténu (Android střed zad, iPhone horní hrana) a co dělat, když se čip nenačte.
- **Nálepka k čipu:** v sekci „QR kód a nálepka k čipu“ tlačítko `#pngNfc` stáhne `pichacky-nalepka-cip.png` (60 × 80 mm při 300 dpi, „Přilož telefon sem“), čip se lepí doprostřed terče. Čip nelepit přímo na kov (zárubeň, rozvaděč, lednice): anti-metal čip, nebo podložka aspoň 3–5 mm (plast, dřevo, pěna), ve výšce, kam se pohodlně přiloží telefon.
- **Smazání profilu:** v účtu „Smazat profil a všechny záznamy“, dvoustupňově s PINem. Profil jen v telefonu (nebo s propadlým přihlášením) se smaže jen z telefonu.
- **Přehled provozu:** https://lifepocket.app/pichacky-provoz/ (jen provozovatel služby, viz „Stránka provozu“).
- **Správa týmu:** https://lifepocket.app/pichacky-sprava/ . Správce vidí, kdo je v práci, hodiny za měsíc, co je k opravě (chybí konec, odhad, překryv), opravuje záznamy s historií změn a stahuje výkaz CSV. Kolega se připojí sám pozvánkou `…/pichacky/#tym-KOD` a předem vidí, kdo jeho hodiny uvidí.

## Soubory
| Soubor | Co to je |
|---|---|
| `pichacky/index.html` | Celá appka v jednom souboru (HTML, CSS, JS), bez SDK, jen `fetch` na funkci. |
| `pichacky/sw.js` | Vlastní service worker se scope `/pichacky/`, cache-first s obnovou na pozadí, `CACHE=PRE+'v9'` (v `FILES` i písma z `fonts/`). Při změně souborů Píchaček zvednout verzi. Obsluhuje `push` (připomínky ze serveru, `data.url` jen `/pichacky…` a nikdy `#pichnout`) a `notificationclick` (otevře nebo zaměří `data.url`, otevřenému oknu pošle `postMessage({url})`). |
| `pichacky/manifest.webmanifest` | `id`, `start_url`, `scope` = `/pichacky/`. Nikdy nepoužívat `"id":"./"`: id se počítá od kořene domény a koliduje s LifePocketem (`id:"/"`), Android pak chce LifePocket nahradit. |
| `pichacky/qrcode.js`, `pichacky/fonts/`, ikony | Knihovna qrcode-generator; písma Barlow 400/600/700 a Barlow Condensed 600/700 (latin + latin-ext, woff2 z npm `@fontsource/barlow` a `@fontsource/barlow-condensed` 5.3.1, licence `fonts/OFL.txt`). |
| `pichacky-sprava/index.html` | Stránka správce, jeden soubor, bez service workeru, `noindex`. Písma (`/pichacky/fonts/`) a `qrcode.js` bere z `/pichacky/`. |
| `pichacky-provoz/index.html` | Přehled provozovatele (akce `provoz`), jeden soubor, bez service workeru, `noindex`, písma z `/pichacky/fonts/`. |
| `functions/pichacky.js` | Server: `createHandler(db, deps)`, testovatelný v node s falešnou DB. |
| `functions/index.js` | Na konci `exports.pichacky` (europe-west1, `invoker: public`, `cors: WQ_ORIGINS`, maxInstances 5) a `exports.pichackyPripominky` (plánovaná, viz „Připomínky“). Knihovna `web-push` se načítá až při použití. |

Kořenové soubory LifePocketu (app.js, sw.js, index.html, verze, CHANGELOG) se Píchaček netýkají a změna Píchaček je nemění. `firestore.rules` se neměnily: kolekce `pichacky` nemá žádné pravidlo, takže klient do ní nesmí (výchozí zákaz). Vše jde přes funkci.

## Vzhled „reflexní vesta“ (od 22. 12. 2026)
Bílá, inkoust `#111` a jediná reflexní žlutá `#E4F222` (`--vesta`), která znamená **měří se / v práci**. Mimo měření je žluté jen velké tlačítko Začít (132 px, „nebo přilož telefon k čipu“ je `::after`, text tlačítka JS čte jako záměr, proto do něj nic nepřidávat). Při měření se horní pás (lišta + panel) přes celou šířku přebarví na žlutou (`box-shadow` + `clip-path` na `#hero.on .top, .panel`), stav je černá pilulka s tepající žlutou tečkou a Skončit je černé (96 px) se žlutým čtvercem. Potvrzení po pípnutí `#potvrz`: spuštěno celé žluté, ukončeno černé (žlutá by tvrdila, že se dál měří), už zapsáno šedé; vlevo zarovnané, velký nadpis v Barlow Condensed, dole Hotovo a pruh odpočtu. Upozornění (odhad, chybí konec, k opravě, přes 14 h) tmavě oranžová `--warn` (`#a33a00`, na bílé 6,6 : 1), červená jen mazání a chyby. Bez stínů a přechodů (stíny jsou tokeny `none`). Logo = černý zaoblený čtverec se žlutým čtverečkem (SVG `data:` v tokenu `--logo`), ikony PNG a manifest se neměnily.
- Písmo Barlow (text) a Barlow Condensed (čísla, velké nadpisy) **lokálně** v `/pichacky/fonts/`, `@font-face` s `font-display:swap` a `unicode-range` (latin + latin-ext kvůli češtině). Řez 500 není, místo něj 400.
- Tokeny a základ CSS (`<style id="ds">` až po `[hidden]`/`prefers-reduced-motion`) jsou stejné v `pichacky`, `pichacky-sprava` a `pichacky-provoz` (liší se jen cesta k písmům), při změně upravit všechny tři kopie.
- Tmavý režim přes `@media (prefers-color-scheme:dark)`, **ne `light-dark()`** (Safari ho umí až od iOS 17.5): papír `#111`, inkoust `#f2f2f2`, primární tlačítka se prohodí (světlá s tmavým písmem), žlutá zůstává signálem a nese vždy tmavé písmo.
- Kontrast textu WCAG AA (nejnižší `--warn` na podbarvení 5,9 : 1), dotykové plochy ≥ 44 px, 320 px bez přetečení, safe-area. `prefers-reduced-motion` vypíná animace (tep, odpočet na potvrzení).
- Nálepka k čipu (`#pngNfc`, PNG k tisku): černá na bílé, žlutý jen terč (černobíle vyjde světle šedý, text čitelný).

## Stránka provozu (`/pichacky-provoz/`)
Přehled provozovatele přes všechny firmy z akce `provoz`. Přihlášení jako ve správě: číslo + PIN → `prihlas` se `sprava:true` (klíč správy), klíč v localStorage pod `provoz-cislo` / `provoz-klic` (Píchaček ani správy se nedotýká). Stavy: 401 = přihlásit znovu, 403 „Tento účet nemá přístup k přehledu provozu.“, 412 = PIN aspoň 6 číslic (odkaz do správy, kde jde PIN změnit). Ukazuje žlutý pás „N lidí je právě v práci“, čísla Firmy / Lidé ve firmách / V práci (z `souhrn`; příjem ani počet pípnutí API nevrací, proto nejsou), „Právě v práci“ po firmách (jméno, od kdy, přes 14 h oranžově), „Potřebuje pozornost“ odvozené jen z dat odpovědi (měření přes 14 h, firma bez správce, poslední záznam starší než 7 dní) a tabulku firem (název, aktivních členů, v práci, poslední aktivita relativně, správci), na šířce do 640 px jako karty. Telefonní čísla (`vPraci[].cislo`) se nezobrazují. Obnova ručně a automaticky nejvýš jednou za minutu, jen při viditelné stránce. Uživatelský text jen přes `esc()`. Kdo má přístup: dokument `pichacky/_provoz` (postup založení viz „Data ve Firestore“).

## Data ve Firestore (kolekce `pichacky`)
- `pichacky/{cislo}`: profil. `pin {s,h}` (scrypt + sůl), `klice {sha256(klic): použito}` (telefony), `kliceSpravy` (stránka správce, nepočítají se jako další zařízení, propadnou po 30 dnech nepoužívání), `chyb`, `zamcenoDo`, `silny` (PIN ≥ 6), `tym`, `tymuZalozil`, `limit {d,n}`.
- `pichacky/{cislo}/zaznamy/{id}`: `{start, end, est, del, u, s, up, uPred, zalozeno}` + čitelná pole pro konzoli `den`, `zacatek`, `konec`, `hodin` (Praha; u smazaných null). `u` = čas změny od klienta (novější vyhrává), `s` = čas zápisu serverem (kurzor synchronizace), `up` = `null | 'r'` (ručně opravil sám) `| 's'` (opravil správce).
- `pichacky/{cislo}/zmeny/{id}`: historie skutečných oprav jen u lidí v týmu `{zaznam, kdo, kdy, pred, po}`.
- `pichacky/_tymy/seznam/{tid}`: `{nazev, kod, spravci[], clenove {cislo: {jmeno, od, do}}}`. `od` = 1. den měsíce připojení (Praha), `do` = odchod (bývalý člen: správce jeho záznamy od..do jen čte). Návrat bývalého člena (`tym-pripoj`) staré od..do přepíše novým `od` = 1. den aktuálního měsíce, jako u nového člena; `tym-nahled` ukazuje totéž `od`. Správce tak nevidí dobu mimo tým ani záznamy předchozího majitele čísla, které po smazání profilu v týmu zůstal jako bývalý člen. Staré období po návratu správce už nevidí (záměr). Návrat ve stejném měsíci jako odchod odkryje i dny mezi odchodem a návratem.
- `pichacky/_kody/seznam/{kod}`: `{tid}`.
- `pichacky/_zakladani`: stropy zakládání profilů a týmů.
- `pichacky/_provoz`: `{cisla: [string]}` = čísla profilů provozovatele služby (akce `provoz`). Zakládá Adam ručně v konzoli Firebase: Firestore → kolekce `pichacky` → Přidat dokument, ID `_provoz`, pole `cisla` typu array a v něm string se svým číslem (např. `"777123456"`). Profil musí mít PIN aspoň 6 číslic. Bez dokumentu akce vrací 403. Klient do kolekce nesmí, pravidla se kvůli tomu neměnila.
- Profil `{mazani: čas}` = rozpracované smazání (viz akce `smaz`). Číslo se tváří jako volné, žádný klíč ani PIN neplatí.
- Profil navíc: `push {sha256(endpoint): {sub: {endpoint, keys: {p256dh, auth}}, u, k}}` = odběry oznámení (nejvýš 5, nejstarší vypadne; `k` = sha256 klíče telefonu, odběr odhlášeného telefonu se nepoužije), `bezi` = start nejnovějšího otevřeného měření nebo `null` (přepočítá `sync` při zápisu a `tym-uprav` u kolegy, profil bez pole ho dostane při první synchronizaci), `pripomenuto` = `bezi`, ke kterému už odešla připomínka.
- `pichacky/_push`: `{verejny, soukromy, zalozeno}` = klíče VAPID. **Generuje je server sám** při první akci `push-klic` (v transakci, souběh vygeneruje jednou). Nikdo je nekopíruje do kódu ani repa, soukromý se nikdy neloguje ani nevrací. Smazání dokumentu = všechny odběry přestanou fungovat (telefony se musí přihlásit k odběru znovu, viz `pichacky-push-klic`).
- Tým navíc `shrnuto: 'YYYY-MM-DD'` = den, kdy správci dostali ranní shrnutí.

Smazání profilu jde z appky (akce `smaz`). Ručně v konzoli: smazat dokument i podkolekce `zaznamy` a `zmeny` a člena z týmu, jinak by historii viděl ten, kdo číslo založí znovu.

## Akce serveru (POST JSON, pole `a`)
- Profil: `prihlas` (`sprava:true` pro stránku správce), `zaloz`, `sync`, `pin` (s klíčem správy vyžaduje `stary`), `odhlas`, `smaz`.
- `smaz` `{cislo, klic, pin}`: jen klíč telefonu (klíč správy 401) a správný PIN (chyby do zámku, 403 `{zbyva}`, 423). Poslední správce týmu s dalšími členy 409 `{posledni}`. Postup: (1) transakce odebere člena z týmu úplně i se jménem (byl-li poslední aktivní, smaže tým i jeho kód) a profil přepíše na značku `{mazani}`; (2) `docisti()` maže `zaznamy` a `zmeny` po 400 v samostatných transakcích (každá znovu ověří značku) a nakonec dokument profilu. Když (2) spadne, vrací se přesto 200 (profil už nejde použít) a zbytek dočistí `zaloz` téhož čísla dřív, než ho dostane nový majitel. `prihlas` na značku odpoví 404 `{novy}`.
- Tým: `tym`, `tym-zaloz`, `tym-nahled`, `tym-pripoj`, `tym-odejdi`, `tym-prehled`, `tym-uprav`, `tym-historie`, `tym-clen`, `tym-kod`.
- `push-klic` (bez čísla i přihlášení): `{verejny}`. `push` `{cislo, klic, sub}`: jen klíč telefonu (správa a cizí 401); `sub` = `PushSubscription.toJSON()` (jen `endpoint`, `keys {p256dh, auth}`, volitelně `expirationTime`; endpoint https bez portu a přihlášení, jen `fcm.googleapis.com`, `updates.push.services.mozilla.com`, `*.notify.windows.com`, `web.push.apple.com`, `*.push.apple.com`), jinak 400. `sub: null` + `endpoint` odběr smaže. `odhlas` smaže odběry svého klíče, `smaz` celý profil.
- `provoz` `{cislo, klic}` (klíč telefonu i správy): přehled provozovatele přes všechny týmy, kdo je právě v práci. Číslo mimo `_provoz.cisla` (nebo bez dokumentu) 403, slabý PIN 412 `{pin}`, cizí klíč 401. Odpověď `{cas, tymy: [{tid, nazev, clenu, aktivnich, vPraci: [{cislo, jmeno, od, dlouho}], naposledy, spravci: [jmeno]}], souhrn: {tymu, lidi, vPraci, profilu}, zkraceno?}`; týmy podle počtu v práci sestupně, pak názvu. `vPraci` = otevřené měření ve stejném dotazu jako `tym-prehled` (jen v období člena, `dlouho` = běží přes 14 h), `naposledy` = nejvyšší `s` záznamů aktivních členů (jednopolní řazení, bez nového indexu), bývalí členové se nepočítají. Ověření v transakci (jako `clen`, i zápis času klíče správy), samotné čtení mimo ni. Čtení: 3–4 dokumenty + seznam týmů (nejvýš `PROVOZ_TYMU` = 200) + 2 dotazy na aktivního člena (prázdný dotaz se účtuje jako 1 čtení), strop 500 členů, nad ním `zkraceno: true`. Při 100 lidech asi 210 čtení na obnovu.
- Každá akce běží v transakci, čtení před zápisy (`provoz` jen ověření). Cizí nebo neexistující číslo vrací stejnou odpověď (nic neprozradí). Hodnoty z klienta se přísně validují, PIN ani obsah se nelogují.
- Stropy (konstanty na začátku `functions/pichacky.js`): zámek po 5 chybných PINech 15 min a dál dvojnásobek až 24 h, 10 klíčů, 200 změn v požadavku, 2000 zápisů na profil a den, 60 nových profilů za hodinu a 1000 celkem (globální brzda celé služby, ať projde celá firma registrovaná na jedné schůzce; při 429 vidí uživatel „Teď se registruje hodně lidí, zkus to za chvíli.“), týmy 3 na profil, 5 za hodinu, 200 celkem (za život služby, smazání týmu ho nesníží), 100 členů, 20 pokusů o kód za hodinu.

## Klíčová rozhodnutí (nerozbít)
- **Telefon je první:** pípnutí se zapíše hned do localStorage a funguje bez signálu, synchronizace běží na pozadí. Klíče localStorage: `pichacky-cislo`, `pichacky-zaznamy-<n>`, `pichacky-klic-<n>`, `pichacky-od-<n>`, `pichacky-vice-<n>`, `pichacky-sken-<n>` (čekající sken, než se vyhodnotí), `pichacky-pozvanka`, `pichacky-jak` (nápověda „Jak pípnout čipem“ už otevřená, zmizí tečka u odkazu).
- **Sloučení:** novější `u` vyhrává; telefon posílá `z` (verze ze serveru, ze které změna vychází) a `kdy` (čas skutečného pípnutí). Oprava správce se nepřepíše verzí, kterou telefon ještě neviděl; doplní se jen chybějící konec. Bez `z` (starý klient) rozhoduje server konzervativně ve prospěch správce.
- **Víc zařízení (`vice`):** při pípnutí se čeká na synchronizaci nejvýš 8 s, aby druhé zařízení poznalo běžící měření. Klik nese záměr z nápisu tlačítka; když nesedí se stavem, nic se nezapíše.
- **Zapomenutý odchod:** měření otevřené přes 14 h se při dalším pípnutí uzavře odhadem 8 h (`est:true`) a potvrzení přes obrazovku ukáže „Včerejší (Předchozí) měření bylo bez konce, uzavřeli jsme ho odhadem.“ s tlačítkem **Opravit konec**.
- **Kdy jsi skončil?** (`#konDlg`): měření přes `UPOZORNIT` = 10 h ukáže spodní panel při otevření a každou minutu (stejné měření znovu nejdřív za 3 h), po ťuknutí na Skončit a z připomínky (`#konec` v adrese nebo zpráva od SW). Panel se sám ukazuje jen v hlavním pohledu (ne nad účtem a týmem, přechod na ně ho zavře). Volby: „V obvyklém čase“ = medián posledního konce každého dne (den = den začátku; z ukončených neodhadnutých záznamů) za nejvýš 10 posledních jiných dnů (aspoň 3), na den začátku; když vychází před začátek (noční směna), na další den; skrytá, když by délka byla přes 14 h nebo čas v budoucnu; „Teď“ = běžné ukončení (jen do 14 h, ne u odhadu); „Jiný čas…“ = dialog opravy s předvyplněným koncem. Oprava (i běžná z přehledu): konec před začátkem se bere jako další den jen do 14 h délky (noční směna), jinak chyba „Konec je dřív než začátek.“ Po ukončení měření se zavře oznámení s tagem `pichacky-konec`. Obvyklý a jiný čas se zapíší jako oprava záznamu (`update({end, est:false})`), server je podle `RUCNE` označí `up:'r'`; konec do hodiny od teď je běžné ukončení.
- **Připomínky push:** odběr až po povolení oznámení a s klíčem telefonu (`pushManager.subscribe` na registraci `/pichacky/`), při vypnutí oznámení `push` se `sub:null` a odhlášení odběru v prohlížeči. localStorage `pichacky-push-<n>` = otisk (sha256, 16 hex znaků) `endpoint|klíč` naposledy odeslaného na server, nikdy klíč telefonu sám (při změně se pošle znovu), `pichacky-push-kdy-<n>` = kdy; při vstupu nejvýš jednou za 7 dní znovu `push-klic` a `push` (obnoví odběr, který server mohl smazat), a když se veřejný klíč změnil, odběr v prohlížeči se zruší a založí znovu. `pichacky-push-klic` = veřejný klíč serveru. iPhone dostane push jen z appky přidané na plochu (iOS 16.4+); jinak účet ukáže větu „Na iPhonu přidej Píchačky na plochu…“.
- **Potvrzení přes obrazovku** se ukáže až po uložení v telefonu, nikdy jako falešný úspěch.
- **Správce** musí mít PIN aspoň 6 číslic (`silny`). Starý profil s dlouhým PINem stačí jednou přihlásit, nemusí PIN měnit.

## Připomínky (plánovaná funkce `pichackyPripominky`)
- Cron `*/15 * * * *`, Europe/Prague, europe-west1, maxInstances 1, timeout 300 s; logika v `createPripominky(db, {now, posli})` (testovatelná s falešnou DB a odesílačem). Loguje jen počty.
- Připomínka: dotaz `pichacky` `where bezi > teď−24 h, bezi <= teď−10 h, orderBy bezi desc, limit 200` (jednopolní index, automatický, žádný složený ani collectionGroup). Komu `pripomenuto !== bezi` a má odběr přihlášeného telefonu: „Pořád měříš?“ / „Od 7:32, už 10 h. Ťukni a ukonči směnu.“ (čas v Praze), `tag: 'pichacky-konec'`, `url: '/pichacky/#konec'`, TTL 4 h; pak v transakci `pripomenuto = bezi`, ale jen když aspoň jedna připomínka odešla, nebo po smazání neplatných (404/410) nezbyl žádný odběr (pak by se zkoušelo zbytečně). Když selžou všechny jen přechodně (5xx, síť), `pripomenuto` se nezapíše a další běh to zkusí znovu, nejdéle do 24 h od začátku měření. Odběr s HTTP 404/410 se smaže, jiné chyby se jen počítají. Měření starší než den se už nepřipomíná.
- Ranní shrnutí správcům v běhu 7:00–7:14 Praha (i v létě): dotaz `where bezi <= teď−14 h, limit 1000`, seskupení podle `profil.tym`, v transakci týmu se spočítají aktivní členové s `bezi` v jejich období; pokud > 0, zapíše se `shrnuto` (dřív než odeslání: radši vynechat než poslat dvakrát) a každý správce se silným PINem (`silny === true`, stejně jako přístup do správy) dostane „2 lidé mají měření bez konce“ / „Otevři správu a oprav je.“, `url: '/pichacky-sprava/'`.
- Náklady: běh bez kandidátů = 1 čtení (prázdný dotaz), tedy asi 100 čtení denně; s kandidáty + profil na připomínku a 1 transakce. Sync se zápisem čte navíc dotaz na otevřená měření (nejvýš 20 dokumentů, obvykle 1), oprava správce profil kolegy + tentýž dotaz.
- Správa (`/pichacky-sprava/`) ukáže nad přehledem výrazný řádek „N lidí má měření bez konce“ (zapomenuté přes 14 h u aktivních členů), ťuknutí sjede na prvního z nich.

## Testy
Testy běžely jako node simulace s falešnou Firestore v paměti (transakce se souběhem, stropy, časová pásma) a jako průchody v Chromiu. Serverová část je teď v `functions/test/` (viz níže), průchody v prohlížeči ne. Scénáře, které mají testy pokrývat:
- pípnutí: první, druhé do minuty, bez signálu, v už otevřené stránce (hashchange), dvě zařízení, odložený sken po zavření appky, sken před přihlášením, zapomenutý odchod;
- synchronizace: ztracená odpověď, výpadek uprostřed dávky, změna během synchronizace, staré řádky bez `u`, přesun pod jiné číslo, odhlášení s neodeslaným;
- tým: cizí tým, bývalý člen, poslední správce, slabý PIN, souběh dvou správců (409), překryv (422), oprava správce proti offline telefonu kolegy, hranice měsíce v zimě i v létě;
- zpětná kompatibilita: starší verze telefonu proti novému serveru.
- smazání profilu: cizí klíč / klíč správy (401), špatný PIN a zámek, poslední správce (409), jediný člen (tým i kód pryč), výpadek uprostřed mazání a pak `zaloz` téhož čísla (nový majitel nesmí vidět staré záznamy), přes 500 záznamů;
- dvojité ťuknutí a držený Enter na velkém tlačítku do 2 s.

Testy serveru jsou v `functions/test/` (falešná Firestore, bez závislostí): `node --test functions/test/`. Připomínky a odběry v `pichacky-push.test.js` (generátor VAPID a odesílač jsou falešné, žádná síť). Běží v CI (krok „Testy serveru Píchaček“), s funkcemi se nenahrávají (`firebase.json` ignore `test`) a samotná změna testů nespouští nasazení funkcí (`!functions/test/**`).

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

### Backlog z připomínek (22. 12. 2026)
- Dotaz připomínek bere nejvýš 200 profilů v okně 10–24 h (nejnovější první), už připomenuté zabírají místo; při víc než 200 souběžných dlouhých měřeních by nejstarší nedostali nic.
- Potvrzení s „Opravit konec“ zmizí po 5 s; pak jde konec opravit ťuknutím na záznam v přehledu.
- Push na iOS jen z plochy; na Androidu závisí doručení na úspoře baterie výrobce.
- Směny delší než 12–14 h (ostraha, 24h služby): hranice 10 h (připomínka) a 14 h (odhad, noční přes půlnoc) jsou pevné; do budoucna nastavení týmu (délka směny).
- Ranní shrnutí nemá retry: `shrnuto` se zapíše před odesláním, při výpadku push služby ten den správce nic nedostane.
- GDPR: do zásad ochrany soukromí uvést odběry oznámení (endpoint push služby a klíče odběru u profilu, mažou se s odhlášením, vypnutím oznámení a smazáním profilu).
- Při změně veřejného klíče VAPID zůstane na serveru starý odběr telefonu, dokud nevypadne (strop 5) nebo nevrátí 404/410.

### Backlog z revize akce `provoz` (22. 12. 2026)
- `vPraci` vrací i `cislo` lidí z cizích firem: až bude UI, zvážit vypuštění (stačí jméno a `od`), nebo uvést v zásadách.
- Povolit `provoz` jen s klíčem správy (propadá po 30 dnech) nebo přidat strop frekvence; klient obnovovat nejvýš jednou za minutu.
- `naposledy` = poslední synchronizace člena (i řádky mimo období v týmu).
- UI přehledu (hotové, `/pichacky-provoz/`): `jmeno`, `nazev`, `spravci` do HTML jen přes `esc()`; `cislo` se nezobrazuje, server ho ale dál posílá.
