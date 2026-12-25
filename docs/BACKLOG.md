# Backlog (neblokující nálezy z testů a revizí)

## Z 4.75 (2026-10-21)
- Štíty série se počítají od okna 60 dní (může se lišit od 4.74). 4.78: ponecháno – dotažená historie (`hlNeedHistory`) je jen na některých zařízeních, štíty by se pak mezi zařízeními lišily a `gameAutoShield` by zapisoval podle toho, kde je historie. Rozdíl nastane jen při použití štítu v prvních ~14 dnech okna. Řešení: počítat štíty na serveru nebo ukládat stav štítů do logu.

## Plánované notifikace (server, S4)
- Čtení roste s historií událostí s časem; varianta bez čtení: klient zapisuje nejbližší připomínky do profilu.

## Z 4.77
- Jen parťák bez nákupů: pravidelné nákupy zmizí z kontextu AI (záměr).

## Z 4.78
- 29. 2.: server připomíná v nepřestupném roce 28. 2., ale kalendář (`getEventsForDate`) a ranní souhrn ji ten den neukáží; narozeniny 29. 2. se na serveru v nepřestupném roce nepřipomenou.
- Lokální záloha `checkEventReminders` (bez push tokenu) a `notifAskSoon` berou jen `type==='event'`, neřeší půlnoc ani změnu času.
- `evWindow` s neplatnou zónou bez `normTz` hodí TypeError (dnes se tak nevolá).
- Víc vypršelých dotazů zásob naráz → víc toastů za sebou, vidět je jen poslední.
- `syncGroupsFromProfile`: skupina smazaná mimo změnu kódu („duch“) blokuje přidání nových skupin do restartu; `_profRefreshing` se uvolní dřív než doběhne sync.

## Z 4.81
- `hlRevert`: dva rychlé zápisy stejného záznamu, první selže → vrátí zastaralou zálohu.
- `saveSubGImpl`: při chybě zápisu zůstane podcíl „duch“ v `subs[gid]`.
- Widget Návyky na Domů: řádky ukazují i týdenní / dnes neaktivní návyky, počítadlo je nezahrnuje (jen týdenní → „0/0“).
- `habitDayRoll` po půlnoci nepřekreslí Domů (`rDash`).
- Měsíční pohled: `return` přeskočí `habits-archive-toggle` a `hb-pend-chip`.
- `getEvIcon`: `typeEmoji` cizího člena zkrátit i při čtení.
- `delG`: podcíle mazat až po úspěšném smazání cíle.
- Voda: změna cíle nepřepíše `goal` v dnešním dokumentu → po půlnoci se včerejšek hodnotí podle starého cíle.
- Narozeniny → zpět na Událost nechá opakování „ano“.
- Šipka › u dne návyků aktivní i na dnešku; budoucí buňky mají `cursor:pointer`.
- Týdenní návyky: série a procenta po dnech (potřebuje návrh).
- Server: `habit.nag` nekontroluje modul Návyky; en „all 2 habits“.

## Z 4.83
- `clOfflineWrite` neběží v `clQueue`: dvě rychlé offline úpravy mohou číst stejnou cache; offline zápis celého `items` může po připojení přepsat cizí změny (jako před 4.83).
- Dvě chyby za sebou: druhý `undo` vrátí stav s první neuloženou změnou (opraví další snapshot).
- `scaleQty`: zlomky „1/2“, rozsahy „2-3“, „1.000 g“, desetinná tečka.
- `shopPantryUndo`: prázdné jméno, „vráceno“ i u smazané zásoby, dvojí přičtení při rychlém odškrtnutí během načítání.
- Lišta „Přičíst / Jako nová“ zůstane po zrušení odškrtnutí; starý recept z chatu → zavádějící toast.
- Vlastní AI jídelníček přes `updateDoc` – bez `profile/main` skončí not-found.
- Kategorie: Brambory, Rajčata, Jablka, Vejce, Pepř → Ostatní; Zubní pasta → Trvanlivé; suroviny z receptu bez kategorie nepoužijí `guessShopCategory`.
- Měsíční pravidelná položka se přidá hned při založení (i před 4.83).

## Z 4.84
- `doRegisterFcmToken`: trvale selhávající `deleteToken` → nový účet nikdy nedostane push; počítat pokusy (`lp_fcm_reset_n`), po 3 příznak zahodit; vlastní hláška.
- Po 8s timeoutu běží řetězec getToken→deleteToken dál; souběh s ruční registrací může smazat čerstvý token.
- Onboarding krok 1: jedno Zpět „naprázdno“ (zbylý záznam panelu).
- `togModSet`: dvě rychlá přepnutí, první selže → rollback zahodí i druhé.
- Prohlídka během otevřeného modalu: Zpět vrátí krok prohlídky, modal zůstane.
- sw.js `no-cache`: offline obrázky mimo OFFLINE_URLS → 503.
- `IN_APP_BROWSER`: TikTok a appky bez značky v UA se nerozpoznají.

## Z 4.85
- Mobilní tabulka návyků: tečky teď 18 px (pravidla konečně platí) – ověřit klikací plochu.
- `--keyboard-offset` při pinch-zoomu s otevřenou klávesnicí zůstává na poslední hodnotě.
- Tangerine `.btn-p:hover` stín i u `.gcomplete-btn`.
- `--text3` na card2/card3 4,1–4,65:1.
- `.hlogo` aria-label „Domů“ vs. viditelný text; `.habit-check` aria-pressed nerozliší „nesplněno“.
- Plochy ⏭ / − + do stran jen +2 px (ne 44 px na šířku).

## Z 4.86
- Skryté karty (návyky, série, deník, nálada) se v rDash pořád počítají – přidat `!dHid.has(id)`.
- Zavření modalu přes ✕/Hotovo nevrací záznam historie ani fokus na ✏️ (jako ostatní modaly); `.macts` tlačítka 39–40 px.

## Z 4.87
- `buildChatContext`: prázdné `catch(e){}` u kalendáře – přidat `console.warn('[LP] ctx cal', e?.name)`.
- `chatSend`: nouzové zkracování `chatCtx` řeže uprostřed bloku (dnes se nespustí) – řezat po řádcích.
- `ctxStem`: 5písmenná slova → 4 znaky přidávají falešné shody („domov“ → „domo“).
- `CTX_STOP`: duplicitní slova.

## Z 4.88
- `renderChecklist`: rozepsaný text z `#cl-new-inp` může přejít do jiného seznamu, pokud se při přepnutí záložky nepřesune fokus – ukládat id seznamu a porovnat.
- Počítaný návyk na mobilu: štítek „0 / 10“ v 1. řádku, ovládání ve 2. – UX kontrola.

## Z 4.89
- `chainSave`: odebraný 1. krok s připomínkou – nový 1. krok ji nedostane ani nenabídne.
- 1. krok s připomínkou přetažený do jiné rutiny: připomínka se jen nabídne, nepřesune.
- Smazání 1. kroku dvoukrokové rutiny: zbylý návyk zůstane bez připomínky.
- „Spustit rutinu“ přes celou obrazovku, řádek rutiny na Domů, body/odznak za rutinu (4.90+).

## Z 4.91
- Týdenní: `checkAndRemindHabits` a `calcWeekSummaryRaw` počítají cíl podle `times`, ne podle cíle upraveného pauzou/založením.
- Zrcadlo ve skupině: starší klienti (≤4.90) uvidí týdenní sérii jako „N dní“; `mirrorDoc` drží starý `best` ve dnech.
- Pilulka „x/y tento týden“ při prohlížení dne z minulého týdne.
- Dny `rest` kontrast 2,1–2,3 (opacity .55).
- Pauza od pondělí po prvním splnění zmenší cíl na 1 (podle návrhu, zneužitelné).
- Detail týdenního: dokud se nedotáhne historie, dlaždice 12/26/celkem krátce ukazují nižší čísla.

## Z 4.93 (finální kontrola)
- Celkový výkon v detailu ignoruje frekvenci (app.js `renderHabitDetail`, dlaždice „celkem“).
- Nejednotné počty x/y v hlavičce skupiny návyků a u Rexe (hlavička počítá všechny aktivní, Rex jen `habitsDue`).
- Offline archivace, pauza a smazání v detailu návyku nereagují (`await updateDoc` visí bez sítě).
- Slabý kontrast stavů `.inactive` / `.pre` / `.future` ve světlých motivech.
- Prompt injection přes neviditelné znaky v `</data>` (normalizovat/odstranit zero-width znaky před vložením dat do promptu).
- Osobní checklist offline přepíše celý seznam (zápis celého dokumentu z paměti).
- Fotka checklistu se přilepí k další položce.
- Opakovaná vícedenní událost se v mřížce kalendáře ukáže jen první den.
- Přerušené připojení ke skupině nejde zopakovat.
- Hlášky jídelníček → nákup a volné párování receptů.

## Z 4.96 (připomínky)
- `notifTimers` roste při dlouhém offline (scheduleDaily opakování přidává ID) – držet jeden handle v closure.
- Připomínka s vlastním časem bez push tokenu propadne, když data ze serveru nedorazí do 2 min – dohnat při prvním `habitRemindReady()` (do ~30 min).
- Komentář u `checkMissedNotifications` (app.js ~6833) neodpovídá chování.
- SW data-only větev u zastaralé připomínky: raději zobrazit a hned zavřít (iOS).
- Různé zóny zařízení vs. `prof.tz` kolem půlnoci mohou skrýt platnou připomínku.

## Týdenní souhrn (neděle večer)
- Lokální náhrada bez push tokenu (klient by souhrn sestavil sám v čase večerního souhrnu) – zatím jen push ze serveru.
- Každoroční události se pro souhrn čtou všechny (`repeat == 'yes'`); při velkém počtu narozenin zvážit uložené `md` (MM-DD) a rozsah.
- Série se před pondělí dohledává nejvýš 42 čteními; delší nedohledaná série se ukáže jako „N+“.
- Týdenní cíl v souhrnu je podle aktivních dnů (`habitWeekStat`), karta týdne na Domů (`calcWeekSummaryRaw`) počítá s `times` – sjednotit.

## Z 4.98 (revize + test)
- Týdenní souhrn: `weeklySent=true` až po úspěšném pushi (functions ~1666), jinak při chybě nepřijde ani večerní.
- Týdenní souhrn: do počtu událostí nepočítat zrcadla mazlíčka (`vet`, granule), osobní `vet` jen s modulem pets.
- `deleteHabit`/`archiveHabit`/`moveHabitToGroup`: při chybě se nevrátí `unshareAll` a `chainHeadGone` (volat až po úspěchu nebo `syncShared` v catch).
- Jídelníček → nákup: při `mealGrp[g].err` věčné „Načítám…“ – rozlišit chybu.
- Detail návyku „Celkem“ před dotažením historie počítá staré dny jako nesplněné; po `hlNeedHistory` zavolat `hbDetailRefresh`.
- Přetažení: karta uskočí od prstu na krátké stránce (dočasná zóna nahoře); čára dopadu chybí u `.hb-next` (box-shadow) a u cizí rutiny ukazuje jiné místo, než kam návyk dopadne.
- Hlavička skupiny počítá nevyřízené týdenní návyky, Domů (`habitsDue`) ne – sjednotit.
- Fotka checklistu: `clNewPhotoList` nastavit před `await compressImage`.
- `moveHabitToGroup` přečísluje jen nearchivované; `renderEvList` s neplatným rozpětím ukáže původní rok; opakovaný join může zapsat 2× aktivitu „připojil se“.

## Z 5.00 (připomínka jídelníčku)
- Lokální připomínka (bez push tokenu) jen při otevřené appce, nedohání se v `checkMissedNotifications`; změna z jiného zařízení nepřeplánuje lokální časovač.
- Profil bez `modules`: server připomínku pošle, klient (`hasMod`) ne – sjednotit.
- Zápis `mealRemind` ze zařízení se starým profilem může vrátit `on` (stejně jako `notifSettings`).
- Kopie jídelníčku ze skupiny nezapisuje `mealPlanAt`; vynechání podle plánu skupiny by stálo čtení navíc.

## Z 5.01 (odložení připomínky návyku)
- Bez push tokenu odkládá appka (`setTimeout` 15 min) jen při otevřené appce; zavřená appka = odložení se ztratí (SW bez okna nic nedělá).
- Lokální počítadlo (`lp_hsnz`) a serverové (`profile.habitSnz`) jsou oddělené; záloha přes appku při chybě serveru limit serveru nevidí.
- Kvůli 5min cronu přijde odložená připomínka za 15–20 min.
- Starý klient (cache před 5.01) může celoprofilovým zápisem vrátit `habitSnz` na starší stav téhož dne → nejvýš odložení navíc.

## Z 5.01 (odložení připomínky)
- Timeout SW (5 s) po úspěšném zápisu na serveru → odloží i appka (dvě připomínky se stejným tagem, rozejdou se počítadla).
- Po úspěšném odložení SW nic nepotvrdí (u pití krátké potvrzení je).
- Vlastník si může přepsat `profile.habitSnz` a obejít limit 3 (jen sám sobě).
- iOS akční tlačítka v notifikacích neukazuje – odložení tam není vidět.

## Z 5.02 (panel po klepnutí na připomínku)
- `hspShow` zavírá jen lištu „Další krok“; s otevřenou nabídkou propojení pití nebo sdílení se překryjí. `ctaAskShare` nekontroluje `naCovered()`.
- `hspDone` nekontroluje datum: panel otevřený přes půlnoc zapíše včerejšek.

## Z 5.04 (jídlo → recept)
- `mprStart` při běžícím dotazu (`_mprBusy`) a klepnutí u jiného jídla: nic se nestane – přidat toast.
- `mprGen` catch: chybový toast i po zavření okna (`if(_mpr===st)`).
- `openMealPicker` `curHTML`: ochrana `typeof === 'string'` proti poškozené hodnotě.
- Sjednotit ořez názvu receptu (plán 200 / normRecipe 80 / zrcadlo 100).

## Z 5.05 (regresní audit – zbytek)
- `scaleQty`: zlomky a desetinná čárka („1/2 lžičky“ → „0.5/2“, „1,5 lžíce“ → „0.8“, „1 ks“ → „0.5 ks“) – nově viditelné i v Jídelníček → nákup.
- Porce receptů v Do nákupu: přepočet jen když je v plánu jídlo bez receptu; jídlo s prázdným klíčem (emoji) přepočte recepty bez okna – sjednotit.
- `mealplanToShopping`: `shopActive` načíst až po `await mpiCacheLoad()`.
- `delEvent`: osiřelou kopii mazat jen v jejím kalendáři (`pgid`/osobní), ne naslepo ve všech; příznak proti dvojímu dotazu během čekání 3 s.
- Cron: slot z `event.scheduleTime`; při časové pojistce rotovat začátek seznamu uživatelů; `reminderTime` ve tvaru HH:MM:SS server nenajde (klient ho nevytváří).

## Z 5.07 (jméno parťáka)
- Jméno z emoji: `ctxT(…, AV_NAME_MAX)` počítá UTF-16 → v promptu se ořízne; `maxlength` 20 pustí jen 10 emoji. Sjednotit (code pointy nebo ×2).
- `avNameWrite` catch: nehlídá změnu účtu (uid) a souběh dvou zápisů.
- `cleanAvName`: doplnit U+061C, U+180E, U+3164, U+034F, tag znaky E0000–E007F (i do `ctxStrip`).
- Po obnově profilu ze serveru překreslit i stránku parťáka a Nastavení.

## Z 5.08 (celková kontrola)
- `.ev-icon` přeteče s dlouhým cizím `typeEmoji` (jen podvržená data) – omezit šířku.
- Předání správce: člen si může zapsat `joinedAt` = `createdAt` skupiny (stará slabina, ořez ji jen zmírňuje).
- `deleteAccount` s `trusted=true` maže rekurzivně chybějící skupinu z `prof.familyId` (klientem zapsané) – osiřelá data po neúplné rotaci.
- privacy bod 5: po nasazení nových `firestore.rules` upravit formulaci „po nasazení…“.
- Indexy: nepoužitý `participants (n ASC, joinedAt ASC)`; TTL `activity`/`reactions`/`challenges.expireAt` jen v konzoli – zapsat do `fieldOverrides`.
- Workflow: připnout `actions/*` a `firebase-tools` na přesné verze.

## Z 5.09 (Doplň včerejšek)
- Ranní push „Včera nevyplněno“ nepočítá štíty – den, který štít zalepí, server hlásí, appka pak nic nenabídne.
- Samostatná volba připomenutí včerejška i bez ranního souhrnu; odložení „Později/Nepřipomínat“ je jen v zařízení.
- Popup „Nový odznak“ přesahuje spodní okraj panelu o 5–10 px.

## Z 5.10 (UX úpravy)
- Zpět u skupinových dat (checklist, smazat splněné, událost) obnovuje přes `setDoc` – při souběhu dvou členů může vzkřísit nebo přepsat; obnovovat transakcí jen když dokument neexistuje.
- `lpAsk` okna nemají vlastní záznam v historii (systémové Zpět).
- Den 0 v jednoduchém režimu: „Co teď · Odškrtni návyk“ a „Návyky dnes“ ukazují stejné návyky.
- Karta „Mám ti připomínat nákup?“ v Co teď pro profil Nákupy (nedodělané).
- Převést zbylé `confirm()` (`archiveHabit`, `removeSamples`, `dashReset`, `grp.codeFixedQ`) a `prompt()` v `landing.inAppCopy` na `lpConfirm`/`lpCopy`.

## Z 5.13
- Šipka bubliny parťáka (`.avtxt::before`) je kvůli `overflow:hidden` oříznutá – vyřešit jinak než overflow.
- Pozvaný člen, který použije „Opravit adresu“, dál zabírá místo ve skupině přes starý účet (do jeho smazání).
- `err.aiVerify` tvrdí „odkaz ti přišel“, i když odeslání při registraci selhalo (`_verifyUnsent`).
- ci-check: allowlist českých literálů snížit na 196.

## Z 5.14 (finální kontrola)
- `destroyAllFireSubs()` nemaže `_subReady` (dnes nevadí kvůli reloadu). ✅ 5.17.2
- Jídelníček: jídlo k neděli zapsané v neděli po 12:00 jde na příští neděli – ověřit s UX (dnešní večeře „posunutá“).
- `pnPlace`: na nízkém displeji lišta Zpět, která se nevejde nad panel, hned zmizí; na iOS (`html.lp-iosb` !important bottom) může překrýt panel.
- `ctMarkOpen`: poděkování se neukáže, když se krok splní dřív než `ctSync`.
- Vestavěný prohlížeč: neověřeno na skutečném FB/Instagramu; mealplan člen smí zapisovat dle pravidel (omezení jen klient); App Check; profil čten cronem i bez tokenu.
- Snížit allowlisty ci-check (inline interpolace 8, české literály 197).

## Z 5.15 (revize Finance + K1 + K2)
- Skupinový rozpočet: správu (smazat/přesunout) hlídá jen klient (`finCanManage`); zvážit pravidlo pro `finBudgets` (pravidla schvaluje uživatel) nebo zmírnit text v privacy.
- Parťák se `finAi` dostane i souhrny skupinových rozpočtů a název skupiny – doplnit privacy nebo posílat jen „sdílený“.
- `lp_ai_intro` (drží UID) přidat do `LOCAL_PERSONAL_KEYS`. (`lp_tknotif_` už je v LOCAL_DATED_PREFIXES) ✅ 5.17.2
- `<meta name="referrer" content="strict-origin">` do index.html (ochrana `oobCode`). ✅ 5.17.2
- `finMoveGo` / `finDelete` nejsou atomické – při chybě druhé fáze zůstanou kopie; dočistit při dalším otevření.
- Starší kopie profilu může přepsat `aiEntry` / `finAi` z jiného zařízení (stejně jako `healthConsent`).
- Ověřit v prohlížeči: návrat z akční stránky do přihlášení bez přihlášení nepřepne zpět na landing, e-mail zůstane předvyplněný.
- (tester) `setAiEntry` při chybě zápisu nevrací `prof.aiEntry` ani přepínač (na rozdíl od `finAiSet`). ✅ 5.17.2
- (tester) Řádek „Automatická AI analýza zápisků“ ukazovat jen s modulem Deník; doplnit emoji. ✅ 5.17.2
- (tester) Přepínače v Nastavení se neobnoví při změně z jiného zařízení.
- (tester) `img/shot-*.webp` nejsou v OFFLINE_URLS (landing offline bez obrázků). (ověřeno, hotovo už v 5.17.1) ✅ 5.17.2
- (tester) EN terminologie: „Budget“ / „companion“ / „buddy“ sjednotit. (UI všude „buddy“ podle sekce You & your buddy, souhlas s financemi „budget“; právní texty a starší CHANGELOG beze změny) ✅ 5.17.2

## Z 5.16.1 (Lightning faktura, úkoly v nadcházejících)
- `openSupportLn`: po přepnutí částky během načítání otevře fakturu na starou částku – kontrolovat `supLnKey()` před otevřením. ✅ 5.17.2
- `openSupportLn`: opakované klepnutí během načítání volá `location.href` vícekrát – příznak „čekám na otevření“. ✅ 5.17.2
- `lnFetchJson`: zvážit `redirect:'error'` (pozor na přesměrování v rámci bitcoli.com).
- `refreshSupportLn`: mazat cache jen když `supLnInv.get(key)===p`. ✅ 5.17.2
- `CAL_TK='_tk'`: odmítat vlastní typy událostí začínající `_`. (typ s „_“ z jiného klienta se ve filtru počítá jako Událost; vlastní typy mají klíč c_…) ✅ 5.17.2
- `parseBolt11`: podpis a `h` se neověřují (dělá peněženka) – zapsat do komentáře. ✅ 5.17.2
- Ověřit na telefonu CORS na bitcoli.com (jinak vždy fallback na adresu).

## Z 5.17 (krmení mazlíčka)
- Oprava zastaralého indexu petFeed proběhne až v nejbližším starém čase (nejpozději 24 h) – nové dřívější časy mezitím nepřipomenou.
- Karta Domů: max. 3 řádky, se 4 mazlíčky nemají všichni 🍖; řazení podle splatnosti. (nenakrmení první, pod kartou „+ N další“) ✅ 5.17.2
- „Mám u sebe“ se ve feedu skupiny ukazuje jako „Změněná událost …“ (cal/edit) – vlastní text. (feed v appce; push ze serveru dál „změnil událost“ – oprava ve functions zbývá) ✅ 5.17.2
- Smazání vlastního záznamu krmení nevezme zpět už odeslané potvrzení.
- Nakrmeno u mazlíčka smazaného jinde: obecná hláška + šum v errorLogs. ✅ 5.17.2
- Kosmetika: „✓ ty · 00:40“ s malým písmenem. ✅ 5.17.2
- Zpět u krmení nemusí stihnout zrušit aktivitu při druhém krmení ve slotu do 20 s.
- Pravidla: validace tvaru `feed`/`with` v families/*/pets při příštím nasazení pravidel.

## Z 5.17.1 (výkon)
- Další zrychlení: self-hosting fontů (~−1 s), Firestore až po přihlášení přes import() (~−0,5 s), rozdělení app.js na moduly na vyžádání (největší páka, riziko).
- Firebase SDK do lp-cdn-v1 při instalaci SW (offline start nepřihlášeného po první návštěvě).
- Rychlý start: klik na e-mail/heslo před načtením app.js zařadit do fronty.
- sw.js firstInstall(): otevřít cache až po úspěšném stažení / kontrolovat prázdnou cache. (první instalace = žádná cache appky s /index.html) ✅ 5.17.2

## Z 5.17.2 (opravy z backlogu)
- notifyFamily: aktivita cal/edit s ref `with:<petId>` (Mám u sebe / Vrátit domů) poslat vlastním textem, dnes push „změnil událost: …“.

## Z 5.17.2 (revize)
- gaKey `|w` stejný pro všechny mazlíčky – víc „Mám u sebe“ do 10 s se sloučí; dát `'|'+x.ref` nebo doplnit gf.more.
- en `hc.text` (souhlas se zdravím) má „AI companion“ – sjednotit s „buddy“ jen s rozhodnutím uživatele (právní text).
- Server push notifyFamily u „Mám u sebe“ dál píše „změnil událost“.

## Z 5.18 (cíl na zítra, částečné splnění návyku)
- Zápis návyku z AI chatu: v paměti zůstane partial:true (opraví snapshot) – přidat partial:false.
- Zrcadlo návyků ve skupině reaguje jen na změnu `done`, ne `partial`.
- Večerní push při done=0, closed>0, left>0 píše „Splnil jsi 0 z N“ – varianta se zmínkou o uzavřených.
- Starší klient vidí částečný den jako zmeškaný (jen přechod).
- Cíl: sdílení seznamu s 🎯 do skupiny – upozornění; 🔔 bez času + ranní souhrn = 2 notifikace.

## Z 5.19 (diktování)
- Celkový strop poslechu (např. 60 s) – při hluku se relace restartují dál.
- Text nad 600 znaků: nechat v poli s hláškou místo tichého ořezu.
- Zpět: neporovnává souběžné úpravy druhého člena (updatedAt/done).
- Sdílený příznak „mikrofon běží“ (chat, deník, diktování).
- shopParse vždy Haiku 5.5 – zmínit v CLAUDE.md u config/ai.

## Z 5.19.1 (kontrolní list diktování)
- Dlouhý název + poznámka: cutName může uříznout „)“ → duplicita/kategorie s poznámkou.
- 🎤 při otevřeném listu: aria-disabled.
- Zásoby: poznámka od AI se zahazuje (jako dřív).

## Z 5.20 (styl Moderní, krok 1)
- Moderní + stará index.html bez spritu: ikony prázdné → fallback na emoji, když chybí #i-logo.
- Přepnutí na Moderní začne světlou variantou (lp_theme='sunshine' ze starších verzí); oddělit lp_theme_m.
- Font Moderního vkládaný skriptem: sjednotit s media=print+onload.
- Volba stylu: radiogroup bez šipek.
- --green ve světlém Moderním 3,77:1 – nepoužívat pro malý text.
- Komentář v index.html: landing.mNt → m1t–m3t.

## Z 5.20.1 (iPhone: zoom, nativní čas, notifikace)
- Nativní výběr času je jen na iOS. Android: ověřit nativní picker na Samsungu (dřív přetékal), pak případně sjednotit; počítač: překreslování po change by bralo fokus při psaní.
- Vlastní výběr času (tp-*) zůstává pro Android/PC; časy po 5 min, nativní iOS po minutách (handlery berou libovolné HH:MM).
- Push ping (sw.js LP_VIS): ověřit na iPhonu (appka na pozadí → notifikace hned) a na Androidu, že se neztrácí upozornění v popředí.
- showForegroundPush: připomínku pití z jiného dne nezobrazovat (jako u návyků).
- Návod „přidat na plochu“ i u připomínky návyku a jídelníčku (teď pitný režim, úkol, cíl, krmení, Nastavení).
- Starší pole s inline font-size 15 px (g-desc, sg-desc) přepsat do třídy.
- (revize 5.20.1) sw.js: zastaralé komentáře u onBackgroundMessage/closeStaleHabit, větev payload.notification jako pojistka.
- (revize 5.20.1) iosPushState: iOS < 16.4 standalone bez Notification → návod „přidej na plochu“ omylem.
- (revize 5.20.1) LP_VIS odpovídat true jen když je navázané onMessage.
- (revize 5.20.1) ověřit na iPhonu čekání 1,5 s na ping (případně ~800 ms).

## Nápady a úkoly z FB zpětné vazby (2026-12)
- Uživatel: ověřit umístění Firestore (konzole Firebase → Firestore → Database location) a doplnit do zásad, pokud EU.
- Uživatel: ověřit aktuální znění Anthropic Commercial Terms / privacy (trénink na API datech, doba uchování) a případně upravit odstavec v zásadách.
- Před širší propagací: kontrola zásad a podmínek právníkem (GDPR), bezpečnostní kontrola kódu člověkem (pentest / audit firestore.rules a functions).
- Zvážit end-to-end šifrování citlivých modulů (deník, zdraví) – velký zásah, jen pokud bude poptávka.
- Přihlášení přes Apple (vyžaduje Apple Developer účet ~99 USD/rok).
- Propagace: neprezentovat v AI/programátorských skupinách; cílit na rodiny, rodičovské skupiny, známé. Nejdřív dokončit nový vzhled.
- Vzhled: plátno „LifePocket – nový vzhled“ (claude.ai artifact) čeká na komentáře uživatele; případně designér-člověk nebo UI kit / Material 3 podle návrhu.
- Ukázat zvenku kvalitu procesu (testy, revize, changelog) – např. stránka „Jak appku vyvíjím“, pokud se bude hodit.
- ci-check: snížit allowlist „interpolace v inline handleru“ ze 13 na 9.

## Z 5.22 (sdílení propojeného kalendáře se skupinou)
- Návrat odebraného člena do skupiny obnoví sdílení kalendáře bez nového souhlasu (shareGroups zůstává, pokud ho server při dalším stažení nestihl vyřadit).
- Souběh rotace kódu skupiny (rotateGroupCode) a akce share v icalFetch: výběr může dočasně ukazovat na starý kód; při dalším stažení se ne-člen vyřadí.
- „Přidat do kalendáře LifePocket“ ztrácí čas konce a místo (formulář události nemá pole pro čas konce ani místo; místo jde jen do názvu).
- Pravidlo families/{id}/xcal/{uid} (jen server zapisuje) čeká na nasazení firestore.rules se souhlasem uživatele; do té doby platí obecné pravidlo pro členy.

## Z kontrol pluginy (2026-12-24)
Zprávy: bezpečnostní sken, GDPR kontrola, UI review, humanizer (scratchpad session, shrnutí zde).
- **App Check** pro Cloud Functions (claudeProxy, icalFetch) – nastavení ve Firebase konzoli dělá Adam; pak vynutit na serveru.
- **AI proxy**: skládat systémový prompt na serveru podle režimu místo přijímání od klienta.
- **Zákaz návratu odebraného člena v pravidlech** (mapa `banned`) – vyžaduje nasazení firestore.rules se souhlasem. 5.22.1 řeší jen nabídkou nového kódu.
- **restoreGroup** věří klientskému `formerGroups` – ověřovat proti serverovému záznamu.
- **CSP + SRI** pro index.html a Firebase SDK.
- **GitHub Actions**: připnout akce na SHA.
- **npm audit** závislostí functions; test pravidel v emulátoru.
- **Prompt injection** z dat členů skupiny v chatu – sledovat, odpověď je jen text.
- **Píchačky** (samostatně): veřejný strop 200 registrací jde zaplnit bez přihlášení (limit podle IP / App Check, snížit počítadlo při smazání); zamčení přihlášení cizího čísla špatnými PINy.
- **GDPR dokumenty (Adam)**: DPA Firebase/Anthropic/GitHub/Formspree, ověřit DPF/SCC, záznamy o činnostech zpracování, DPIA (návrhy připraví Claude), region Firestore, postup při úniku dat, pravidlo pro neaktivní účty, export včetně stavu propojení kalendáře, terms.html zmínit propojený kalendář, AI dostává i data ostatních členů – doplnit do zásad.
- **Právník**: souhlas „bez něj appka nejde" (čl. 7 odst. 4), DPIA, přenos do USA, odpovědnost za kalendářová data třetích osob, formulace odpovědnosti v terms.html.
- **Texty (humanizer)**: méně pomlček v CHANGELOGu 5.19–5.21, landing „Nákup, který celá rodina vidí hned", „Parťák, který zná tvůj týden" – udělat spolu s novým vzhledem.
- **Nový vzhled (UI review)**: Domů = časová osa z A + malé iniciály členů z B; Návyky z B; ťukací plochy 44 px, kontrast hotových položek ≥ 4,5:1, rámečky ≥ 3:1, barvy členů oddělené od „hotovo", tlačítko Přidat všude, 7denní pruh rozlišit i tvarem.
- **Po 5.22.1**: uživatelé, kteří odvolali zdravotní souhlas před 5.22.1, nemají `healthConsentRevoked` (dohledat v konzoli); klient 5.22 ze staré cache zapíše odvolání bez markeru; při odvolání smazat i xcal výřezy a zvážit úklid sdílených položek; claudeProxy fail-closed při chybě čtení profilu; povýšit firebase-tools na 16.x ručně; A2 systémový prompt na serveru / limit délky.
- **Po 5.23 (vzhled Čistý)**: karta „Dnes" na Domů jako časová osa s čarou „teď" (events + úkoly s časem + návyky s reminderTime + nákup; „Kdykoli dnes") – nejdřív návrh ux-designer; rodinný návyk + přepínač členů na Návycích; FAB Přidat; sbalení „Koupeno dnes"; barvy členů podle pořadí ve skupině místo hashe; zbylé plochy < 44 px (logo, „Přesunout do skupiny", Nastavení: avatar, obnovit skupinu, podpora, zásady, smazat účet); horní menu na desktopu s čárovými ikonami; legenda návyků bez :has(); testerův harness (scratchpad test-523) přesunout do tests/; zvážit Čistý jako výchozí vzhled.
- **Po 5.24**: test func.js – addInitScript(TIMERS) dát za page.clock.setFixedTime; odkaz „+ N další" v Kdykoli vede do Úkolů i u celodenních událostí; ověřit na telefonu VoiceOver/TalkBack, probuzení (čára „teď"), chybu zápisu dashToday offline; zvážit kartu Dnes a Společně i pro Domácí/Moderní.
