# Návrh: vzhled „Moderní“ (vedle stávajícího „Domácí“)

Stav: návrh UX (2026-12-20, verze appky 5.19.1). Prototyp CSS: `docs/design/modern-preview.css` (do appky se nenačítá).

## Proč

Po sdílení ve FB skupině přišla kritika „grafika a cit pro detail na nule“. Uživateli (a rodině) se dnešní vzhled líbí, proto zůstane jako volba **Domácí**. Přibude druhá volba **Moderní**: střídmější, „aplikační“ vzhled, který působí profesionálně na lidi, kteří LifePocket vidí poprvé.

Doporučení: **Moderní jako výchozí pro nové návštěvníky a nové účty, stávající uživatelé zůstanou na Domácí** (nikomu se vzhled nezmění bez jeho vědomí). Úvodní stránka (landing) je první dojem z FB odkazu, proto je nejdůležitější ji ukázat v Moderním.

## 1. Audit (seřazeno podle dopadu na „profesionální dojem“)

Snímky: headless Chromium 390×844 @2x, appka z repozitáře přes `page.route`, Firebase nahrazený stubem s ukázkovými daty, motivy sunshine, tangerine, dark-gold. Obrazovky: landing, přihlášení, Domů, Návyky, Nákupy, Kalendář, Nastavení, okno „Nová událost“.

1. **Dekorativní písmo v rozhraní.** Nadpisy obrazovek, pozdrav, logo, měsíc v kalendáři, „Dnes“ a hlavně **všechna primární tlačítka** („Začít zdarma“, „+ Přidat“, „Uložit událost“) jsou v Playfair Display *kurzívou* 700. Zbytek textu je knižní serif Crimson Pro, který má malou střední výšku písmen, takže 13–14px popisky (je jich většina) se na telefonu čtou hůř. Výsledek působí jako svatební oznámení nebo blog, ne jako aplikace. Tohle dělá nejvíc z dojmu „amatérské“.
2. **Nekonzistence: písma, rádiusy, stíny a barvy jsou zapsané natvrdo.** Ve `style.css` je 31 různých velikostí písma, 20 různých rádiusů (2–28 px, nejčastěji 10 a 12 vedle sebe), 70 různých `box-shadow` a 71 natvrdo zapsaných hex barev. `font-family` je napsané přímo na cca 285 místech (`style.css` 200×, inline v `app.js` cca 55× a v `index.html` cca 30×). Tlačítka bez `font-family:inherit` se vykreslují v **Arialu** (křížky, šipky kalendáře, mikrofon, koš): na jedné kartě se míchají tři písma. V `index.html` je 250 atributů `style="…"`.
3. **Přeplácané karty a rámy.** Karta parťáka má 2px oranžový rám a stín, skupiny návyků mají každá jinou barvu rámu (oranžová, modrá, fialová) plus 4px barevný pruh vlevo, nápovědy modulů mají akcentový pruh vlevo, nabídky (Pitný režim, Pozvi rodinu) mají přerušovaný rám. Na jedné obrazovce je tak 4–5 různých stylů „karty“. Oko nemá kde odpočinout a není jasné, co je důležité.
4. **Emoji jako ikony ovládání.** Spodní lišta je z barevných emoji (🏠 🏡 🔥 🗓️ ⋯). Ikona parťáka Nora 🏡 je skoro stejná jako Domů 🏠. Emoji se na každém systému kreslí jinak (Android, iOS, Windows) a nelze je obarvit podle aktivní záložky. Totéž platí pro ✏️ ☆ ✕ 🗑️ v řádcích seznamů. Emoji v **obsahu** (návyky, kategorie, moduly) jsou v pořádku a k appce patří.
5. **Přechody a efekty z webových šablon.** Logo i nadpisy mají gradient přes text (`background-clip:text`), tlačítka mají gradient a barevný „zářivý“ stín, na pozadí jsou rozmazané koule (`.orb`), ikona na loginu se vznáší (`float`), logo se třpytí (`shimmer`), tlačítka při najetí poskočí (`translateY(-2px)`). Každá věc zvlášť je drobnost, dohromady to vypadá jako šablona z roku 2015.
6. **Kontrast akcentu ve světlém motivu.** `#d4870a` jako text na `#faf8f0` má kontrast **2,7:1** (WCAG AA chce 4,5:1). Týká se třeba „+ přidat“ (pravidelný nákup), „0/5“ a „14 %“ v kartách, jména parťáka, „Je to spíš úkol?“. Na část míst už se používá `--accent-text`, na zbytek ne.
7. **Okna jsou uprostřed obrazovky, ne dole.** Formulář „Nová událost“ je plovoucí okno uprostřed s 8 px okraji. Na telefonu se ovládá palcem hůř než spodní list a nevypadá „nativně“. Tlačítko Uložit je kurzívou, Zrušit nad ním je stejně velké.
8. **Hierarchie na Domů.** Pozdrav 28 px kurzívou, pod ním tři karty se třemi různými styly a všechny nadpisy karet VERZÁLKAMI s emoji. Uživatel nevidí, kde začít. Nadpisy „NÁVYKY DNES“, „ÚKOLY“, „MOJE CÍLE“ jsou serifové verzálky s velkým prostrkáním, což vypadá staromódně.
9. **Landing.** Na telefonu je obsah v plovoucí kartě s rámem a stínem (zbytečný „rámeček v rámečku“, ubírá 40 px šířky). Ikona appky je v šedé „bublině“, logo kurzívou s gradientem, H1 kurzívou, CTA kurzívou. Tři výhody jsou tři samostatné béžové karty. Ve snímcích „Jak appka vypadá“ je zase starý vzhled.
10. **Drobnosti, které „cit pro detail“ prozrazují:** popisky polí (`.flbl`) jsou prostrkané a šedé, placeholdery i hodnoty mají stejnou váhu, v řádku nákupu je „+ množství“ přerušovanou čarou, ✏️ ☆ ✕ mají každá jinou barvu, sirotek „S“ na konci řádku v podtitulku landingu, kalendář má dnešek jako oranžový rámeček s 📌 přes číslo.

Co funguje a zachovat: velké dotykové plochy (44–48 px), čitelné kontrasty textu v tmavém motivu, struktura obrazovek, emoji v obsahu, česká mikrocopy.

## 2. Styl „Moderní“: tokeny

### Písmo
- **Inter** (Google Fonts, variabilní řez `wght@400..800`, plná podpora češtiny v podmnožině latin-ext). Na telefonu se stáhnou 2 soubory **cca 130 kB** (latin 48 kB + latin-ext 85 kB). Dnešní Crimson Pro + Playfair Display jsou 8 souborů, **cca 290 kB**. Moderní styl tedy načítá o polovinu méně.
- Záložní řetězec: `system-ui, -apple-system, 'Segoe UI', Roboto, …`. Alternativa „jen systémové písmo“ (0 kB) je možná, ale na Windows (Segoe) a Androidu (Roboto) pak appka vypadá pokaždé jinak. Doporučuji Inter.
- Kurzíva jen v obsahu (citace parťáka, `<em>`), nikdy v nadpisech a tlačítkách.
- Načítat jen písmo aktivního stylu (viz Technické řešení).

### Škála velikostí (px)
| token | px | použití |
|---|---|---|
| `--fs-xs` | 12 | štítky sekcí VERZÁLKAMI, popisky lišty |
| `--fs-sm` | 13 | popisy, data, metadata |
| `--fs-md` | 15 | běžný text, tlačítka, řádky seznamů |
| `--fs-lg` | 17 | nadpis karty v Nastavení, měsíc v kalendáři, CTA na landingu |
| `--fs-xl` | 20 | nadpis okna / listu |
| `--fs-2xl` | 24 | nadpis obrazovky (`.ptitle`) |
| `--fs-3xl` | 28 | pozdrav na Domů; landing H1 34 px |

Pole formulářů mají vždy 16 px (iOS jinak při fokusu přiblíží stránku). Řádkování 1,5 text, 1,25 nadpisy, nadpisy s `letter-spacing:-.02em`.

### Barvy
Barevný motiv zůstává a jen se „přeloží“: sunshine a tangerine → Moderní světlý (akcent podle motivu), dark-gold → Moderní tmavý. Všechny páry splňují WCAG AA (spočítáno):

| token | světlý | tmavý |
|---|---|---|
| `--bg` | `#f6f5f3` | `#0f0f12` (= theme-color) |
| `--card` | `#ffffff` | `#18181c` |
| `--card2` / `--card3` | `#f3f2ef` / `#e9e7e3` | `#202025` / `#2a2a30` |
| `--border` / `--border2` | `#e6e4df` / `#d6d3cd` | `#2a2a31` / `#3a3a42` |
| `--text` | `#1c1b19` | `#f4f4f5` |
| `--text2` | `#57534e` (7,6:1 na kartě) | `#a1a1aa` (7,5:1) |
| `--text3` | `#6f6a64` (4,9:1 na pozadí) | `#8e8e98` (5,5:1 na kartě) |
| `--accent` | sunshine `#b45309`, tangerine `#c2410c` | `#f2b544` |
| `--on-accent` | `#fff` (5,0:1 / 5,2:1) | `#1a1408` (10:1) |
| `--accent-text` | `#a14a07` (6,0:1) | `#f2b544` (9,7:1) |
| `--m-accent-soft` | `#fdf1e2` / `#fdece3` | `rgba(242,181,68,.14)` |
| `--green` / `--red` | `#15803d` / `#b91c1c` | `#4ade80` / `#f87171` |

Akcent se používá na **jednu** věc na obrazovce: primární tlačítko, aktivní záložka, dnešek. Nadpisy a jména jsou v barvě textu.

### Rádiusy, stíny, rozestupy
- Rádiusy jen čtyři: `--r-sm 8` (malé prvky), `--r-md 12` (tlačítka, pole, řádky seznamu), `--r-lg 16` (karty), `--r-pill 999` (čipy, lišta). Spodní list 20 px nahoře.
- Stín jen jeden: světlý `0 1px 2px rgba(28,25,23,.05), 0 1px 3px rgba(28,25,23,.06)`, tmavý **žádný** (karty odliší okraj a o odstín světlejší plocha). Velký stín jen u listů a oken.
- Rozestupy po 4 px: 4, 8, 12, 16, 20, 24, 32. Odsazení karty 16, sekce Nastavení 20, mezera mezi kartami 12.
- Žádné gradienty, koule, třpyt, vznášení a poskakování.

### Ikony
- **Obsah zůstává s emoji** (návyky, kategorie, moduly, nabídky). Je to „duše“ appky a uživatelé si emoji vybírají sami.
- **Ovládání a navigace: jednotné čárové SVG ikony** (sada Lucide, licence ISC, 24 px, tah 1,9). Barví se podle stavu (`currentColor`), na všech systémech vypadají stejně.
  - Fáze 1 (prototyp už to umí): spodní lišta přes CSS masku podle `#bn-<id>`, bez zásahu do JS. 15 ikon (Domů, parťák, Návyky, Kalendář, Nákupy, Cíle, Deník, Vaření, Jídelníček, Checklist, Pitný režim, Finance, Mazlíček, Nastavení, Více).
  - Fáze 2: ✏️ ☆ ✕ 🗑️ ‹ › 🎤 ⋯ v řádcích a hlavičkách nahradit SVG (cca 12 ikon, `<svg><use href="#i-x"/></svg>` ze sprite v `index.html`). Odhad 1 den včetně testů.

## 3. Komponenty

| komponenta | Domácí (dnes) | Moderní |
|---|---|---|
| **Karta** (`.dw`, `.gcard`, `.setsec`, `.habit-group`, …) | 14–20 px, různé rámy a stíny, barevné pruhy | bílá / `#18181c`, 1px `--border`, `--r-lg`, jemný stín, bez barevných pruhů |
| **Řádek seznamu** (`.shop-item`, `.ev-card`, `.habit-card`) | 10–14 px, stín | `--r-md`, 1px okraj, bez stínu, název 15/500 |
| **Primární tlačítko** `.btn-p` | gradient, Playfair kurzíva 18, zářivý stín, poskočí | plná `--accent`, Inter 15/600, výška 48, bez stínu, při stisku `scale(.98)` |
| **Sekundární** `.btn-s` | béžová plocha, šedý text 15 | `--card`, 1px `--border2`, text v barvě `--text` 15/500, výška 44 |
| **Pole** `.finp`, `.setinp` | plocha card2, 10 px, Crimson 15 | `--card`, 1px `--border2`, `--r-md`, výška 48, 16 px; fokus: okraj akcent + 3px prstenec `--m-accent-soft` |
| **Popisek pole** `.flbl` | 13 šedý, prostrkaný | 13/600, barva textu, bez prostrkání |
| **Čip** (`.set-jump-b`, filtry, příklady) | 20–22 px, různé výšky | pilulka, 1px okraj, 13/500, výška 40 |
| **Segment** (`.cook-tabs`) | béžový | šedá dráha `--card3`, aktivní bílá s mini stínem |
| **Hlavička** `.hdr` | ✨ + logo kurzívou s gradientem | ikona appky 28 px + „LifePocket“ 17/700 v barvě textu, bílá / tmavá plocha s 1px linkou |
| **Spodní lišta** | barevná emoji, aktivní = oranžový popisek a zvětšené emoji | SVG ikony 24 px, aktivní = pilulka `--m-accent-soft` 56×32 za ikonou + tučný popisek (vzor Material 3) |
| **Okno / list** `.modal` | plovoucí uprostřed, 14–20 px | na telefonu **spodní list**: přes celou šířku, 20 px nahoře, úchyt 36×4, `safe-area` dole; nad 640 px dál okno uprostřed |
| **Nápověda modulu** `.mod-hint` | akcentový pruh vlevo | obyčejná karta, nadpis 15/600, text 13 `--text2` |
| **Nabídka** (`.invite-hint`, `.cta-tip`) | přerušovaný rám | podbarvená plocha `--m-accent-soft` bez rámu |
| **Toast** | karta s rámem | inverzní (tmavý na světlém, světlý na tmavém), 12 px |
| **Kalendář – dnešek** | oranžový rámeček | plné kolečko `--accent`, číslo `--on-accent` |

## 4. Mockup před / po

Postup: stejné obrazovky, 390 px, prototyp vložený přes `page.addStyleTag` a `<html class="style-modern">`. Nejvýmluvnější páry (soubory jsou jen ve scratchpadu sezení, do repa se necommitují):
1. Úvodní stránka, světlý: `PAR1-landing-svetly.png`
2. Domů, tmavý: `PAR2-domu-tmavy.png`
3. Nová událost (spodní list), světlý: `PAR3-novaudalost-svetly.png`
(+ `PAR4-navyky-svetly.png`, `PAR5-nakupy-tmavy.png`)

Prototyp v prohlížeči: v DevTools přidat `style-modern` na `<html>` a vložit obsah `docs/design/modern-preview.css` (nebo `<link>` za `style.css`).

## 5. Technické řešení

### Přepínání
- Nová osa **styl** nezávislá na **barevném motivu**: `<html data-theme="sunshine" class="style-modern">`. Domácí = bez třídy (nic se nemění).
- Uložení v `localStorage['lp_style']` = `'home' | 'modern'` (jako `lp_theme`, jen zařízení). Volitelně později do profilu.
- **Inline skript v `<head>`** (řádek 43 `index.html`, kde se dnes nastavuje `data-theme`) nastaví i třídu, aby se při startu neprobliklo:
  ```js
  var st=null;try{st=localStorage.getItem('lp_style');}catch(e){}
  if(st!=='home'&&st!=='modern'){ // první návštěva: nový = Moderní, stávající (má lp_theme / lp_owner_uid) = Domácí
    var old=false;try{old=!!(localStorage.getItem('lp_theme')||localStorage.getItem('lp_owner_uid'));}catch(e){}
    st=old?'home':'modern';try{localStorage.setItem('lp_style',st);}catch(e){}
  }
  if(st==='modern')document.documentElement.classList.add('style-modern');
  ```
- **Písma**: stejný skript vloží jen `<link>` písma aktivního stylu (dnešní `<link media="print" onload>` pro Crimson/Playfair se přesune do skriptu, `<noscript>` zůstane). Přepnutí stylu za běhu = přidat link druhého písma (načte se jednou).
- `theme-color`: Moderní světlý `#ffffff`, Moderní tmavý `#0f0f12` (mapa `THEMES[id].tc` dostane variantu podle stylu).
- `window.setStyle(id)` v `app.js` vedle `setTheme`; `THEMES` se nemění.

### CSS
- Do `style.css` zavést `--font-ui` a `--font-display` (Domácí: `'Crimson Pro',Georgia,serif` a `'Playfair Display',serif`) a mechanicky nahradit 200 výskytů `font-family:'Crimson Pro',serif` / `'Playfair Display',serif` proměnnými; to samé v inline stylech `app.js` (cca 55×) a `index.html` (cca 30×). Pak Moderní jen přepíše dvě proměnné a odpadnou všechna `!important` z prototypu.
- Tlačítkům a polím přidat globálně `font-family:inherit` (dnes Arial) – zlepší i Domácí.
- Sekce `/* STYL MODERNÍ */` na konec `style.css` (≈ 12 kB, bez dalšího požadavku a změn v `sw.js` kromě bumpu CACHE). Selektory vždy `html.style-modern …`, motivy přes `html.style-modern[data-theme="…"]` (vyšší specifičnost než dnešní `[data-theme="sunshine"] .x`, takže není potřeba nic mazat).
- Ikony lišty: SVG sprite v `index.html` místo data URI (lepší cache, menší CSS); fáze 1 klidně jako v prototypu.

### Nastavení → Vzhled
Nad dnešní tři barevné karty přidat řádek **Styl** se dvěma kartami s náhledem (mini tlačítko + nadpis v daném stylu), pod ním beze změny výběr barev. Popisky barev se ve stylu Moderní nemění (Světlé / Tmavé / Oranžové).

## 6. Rozsah práce

**Fáze 1 – rychlé zlepšení (1 den, koder):**
- proměnné písma + nahrazení `font-family` (sed, kontrola diffem), `font-family:inherit` pro tlačítka;
- sekce Moderní ve `style.css` podle prototypu, bez `!important`;
- inline skript v head (třída, výchozí volba, výběr písma), `setStyle`, karty v Nastavení, i18n klíče, theme-color;
- spodní lišta s SVG ikonami (maska jako v prototypu);
- spodní list pro okna na telefonu (ověřit `--keyboard-offset` a okna s vlastním `margin`, např. `.dl-sheet`, `.sd-rev-ov`);
- landing v Moderním bez plovoucí karty;
- `APP_VERSION`, CHANGELOG, CACHE.

**Fáze 2 – ikony a landing (2–3 dny):**
- SVG sprite a nahrazení emoji v ovládacích prvcích (✏️ ☆ ✕ 🗑️ ‹ › 🎤 📤);
- nové snímky „Jak appka vypadá“ v Moderním (`img/shot-*-cs/en.webp`), og-image;
- landing: výhody jako seznam s ikonovými dlaždicemi, jedna výrazná ukázka telefonu, sekce „Pro koho“;
- úklid: inline `style="…"` v `index.html` (250×) do tříd, sjednocení rádiusů a stínů i v Domácím (na tokeny);
- volitelně „Podle systému“ (světlý / tmavý podle `prefers-color-scheme`).

## 7. Rizika

- **ci-check**: změna `style.css`, `index.html`, `app.js`, i18n → bump `CACHE` v `sw.js` (CI to hlídá). Nové i18n klíče musí být v `cs.js` i `en.js` zároveň. Nový `window.setStyle` musí existovat, pokud ho volá inline handler (CI kontroluje). Inline skript v head je klasický skript → žádné top-level `let/const` kolize s `pwa.js`.
- **i18n**: delší anglické texty na kartách stylu; ověřit při 360 px. Inter má užší proporce než Crimson Pro při stejné velikosti, ale vyšší střední výšku: texty dnes na hraně (lišta, řádky nákupu) jsou v prototypu v pořádku, `.avtxt` bylo nutné zmenšit na 14 px.
- **Výkon písma**: Inter ze stejného CDN (fonts.gstatic.com je v `sw.js` jako neměnné). Bez sítě při první návštěvě → systémové písmo (`display=swap`), vzhled zůstane čitelný.
- **Motivy**: tři motivy × dva styly = 6 kombinací ke kontrole. Pravidla typu `[data-theme="sunshine"] .habit-group-body{background:#f7f5f2}` v Moderním přebíjíme; při přidání nového pravidla pro motiv musí koder myslet i na Moderní (poznámka do `CLAUDE.md`).
- **Spodní list**: okna s vlastním umístěním (`.dl-sheet`, `.sd-rev-ov`, chat, průvodce) zkontrolovat jednotlivě; klávesnice na iOS (`--keyboard-offset`).
- **Inline styly z JS** (cca 55× `font-family` v `app.js`): bez náhrady za proměnnou by v Moderním zůstala místa v Crimson Pro.
- **PWA**: žádná změna `manifest.json` ani ikon → bez reinstalace.
- **Stávající uživatelé**: výchozí Domácí, takže se nic nezmění. Novinku oznámit v CHANGELOG + jednorázovou kartou na Domů „Vyzkoušej nový vzhled“ (s tlačítkem Zkusit / Ne, díky).

## 8. Texty (cs / en)

| klíč | cs | en |
|---|---|---|
| `set.style.title` | Styl | Style |
| `set.style.desc` | Domácí je útulný a hravý, Moderní je čistý a střídmý. Barvy si vybereš níž. | Cozy is warm and playful, Modern is clean and simple. Pick colours below. |
| `set.style.home` | Domácí | Cozy |
| `set.style.homeSub` | Útulný, s ozdobným písmem | Warm, with a decorative font |
| `set.style.modern` | Moderní | Modern |
| `set.style.modernSub` | Čistý a přehledný | Clean and clear |
| `set.style.toastHome` | Vzhled: Domácí | Style: Cozy |
| `set.style.toastModern` | Vzhled: Moderní | Style: Modern |
| `style.try.t` | 🎨 Nový vzhled Moderní | 🎨 New Modern style |
| `style.try.d` | Čistší písmo a přehlednější obrazovky. Kdykoli se vrátíš v Nastavení → Vzhled. | Cleaner font and tidier screens. Switch back anytime in Settings → Appearance. |
| `style.try.yes` | Vyzkoušet | Try it |
| `style.try.no` | Ne, díky | No thanks |
| CHANGELOG | 🎨 Nový vzhled Moderní – čistší písmo, jednotné ikony a okna odspodu. Přepneš v Nastavení → Vzhled, Domácí vzhled zůstává. | 🎨 New Modern style – cleaner font, consistent icons and bottom sheets. Switch in Settings → Appearance; the Cozy style stays. |

„Domácí“ v angličtině jako „Cozy“ (ne „Home“, to by se pletlo s obrazovkou Domů).

## Otevřené otázky (doporučení tučně)

1. Výchozí styl: **Moderní pro nové, Domácí pro stávající** / Moderní pro všechny / Domácí pro všechny.
2. Písmo: **Inter (130 kB)** / systémové písmo (0 kB, na každém telefonu trochu jiné).
3. Akcent Moderního světlého: **zachovat jantarovou/oranžovou podle motivu** / jedna neutrální značková barva pro všechny.
4. Ikony v ovládání: **fáze 1 jen spodní lišta, fáze 2 zbytek** / všechno najednou / nechat emoji.
