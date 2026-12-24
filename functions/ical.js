// ── Externí kalendář (5.21): tajný odkaz iCal z Google / iCloud / Outlook, jen čtení ──
// Čisté pomocné funkce bez Firebase (jde testovat v node): kontrola adresy (SSRF), stažení s limity, rozbalení událostí.
// Nikdy neloguje adresu ani obsah kalendáře; volající loguje jen počty a kódy chyb.
'use strict';

const ICAL_HOSTS = new Set(['calendar.google.com', 'outlook.office365.com', 'outlook.office.com', 'outlook.live.com']);
const ICLOUD_RE = /^p\d{1,4}-caldav\.icloud\.com$/;
const ICAL_TIMEOUT_MS = 10000;
const ICAL_MAX_BYTES = 3 * 1024 * 1024;
const ICAL_MAX_REDIRECTS = 3;
const ICAL_PAST_DAYS = 30, ICAL_FUTURE_DAYS = 120;
const ICAL_MAX_ITEMS = 1500;
const ICAL_MAX_ITER = 5000;      // ochrana proti dlouhým řadám (na jednu událost)
const ICAL_MAX_RRULE = 3000;     // nejvýš tolik opakovaných událostí se rozbaluje
const ICAL_BUDGET_MS = 8000;     // časový rozpočet zpracování (pak se vrátí část, truncated)
const ICAL_TXT_MAX = 200;
const ICAL_TZ = 'Europe/Prague';
const DAY_MS = 864e5;

// Knihovna až při prvním použití (index.js se načítá pro všechny funkce)
let _lib = null;
const icalLib = () => _lib || (_lib = require('node-ical'));

const icalHostOk = h => ICAL_HOSTS.has(h) || ICLOUD_RE.test(h);

// Z vloženého textu první adresa webcal(s)/https (bez neviditelných znaků a koncové interpunkce); jinak celý text
function pickIcalUrl(raw) {
  const s = String(raw).replace(/[\u200B\u200C\u200D\u2060\uFEFF]/g, '').trim();
  const m = s.match(/(?:webcals?|https):\/\/\S+/i);
  return m ? m[0].replace(/[>"')\].,”’]+$/, '') : s;
}

// Adresa → {url} nebo {err: 'format' | 'host'}. webcal(s):// = https://; jen https, bez jména/hesla a portu, host přesně z allowlistu
function normIcalUrl(raw) {
  if (typeof raw !== 'string' || raw.length > 10000) return {err: 'format'};
  let s = pickIcalUrl(raw);
  if (!s || s.length > 2000) return {err: 'format'};
  if (/^webcals?:\/\//i.test(s)) s = 'https://' + s.replace(/^webcals?:\/\//i, '');
  let u;
  try { u = new URL(s); } catch (e) { return {err: 'format'}; }
  if (u.protocol !== 'https:') return {err: 'format'};
  if (u.username || u.password || u.port) return {err: 'host'};
  if (!icalHostOk(u.hostname.toLowerCase())) return {err: 'host'};
  u.hash = '';
  return {url: u.toString()};
}

const icalErr = code => Object.assign(new Error('ical:' + code), {icalCode: code});

// Stažení: ruční přesměrování jen na povolené hosty, timeout 10 s na celé stažení, max 3 MB, obsah BEGIN:VCALENDAR
async function fetchIcalText(url, fetchImpl = fetch) {
  const ctrl = new AbortController();
  const tm = setTimeout(() => ctrl.abort(), ICAL_TIMEOUT_MS);
  try {
    let cur = url;
    for (let hop = 0; hop <= ICAL_MAX_REDIRECTS; hop++) {
      const res = await fetchImpl(cur, {
        redirect: 'manual', signal: ctrl.signal,
        headers: {'Accept': 'text/calendar, text/plain;q=0.9, */*;q=0.5', 'User-Agent': 'LifePocket-Calendar/1.0'}
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        try { if (res.body) await res.body.cancel(); } catch (e) {}
        let next = null;
        try { next = loc ? normIcalUrl(new URL(loc, cur).toString()).url : null; } catch (e) { next = null; }
        if (!next) throw icalErr('redirect');
        cur = next;
        continue;
      }
      if ([401, 403, 404, 410].includes(res.status)) { try { if (res.body) await res.body.cancel(); } catch (e) {} throw icalErr('notfound'); }
      if (!res.ok) { try { if (res.body) await res.body.cancel(); } catch (e) {} throw icalErr('http'); }
      const len = Number(res.headers.get('content-length'));
      if (Number.isFinite(len) && len > ICAL_MAX_BYTES) { try { if (res.body) await res.body.cancel(); } catch (e) {} throw icalErr('big'); }
      if (!res.body) throw icalErr('notcal');
      const reader = res.body.getReader();
      const chunks = [];
      let total = 0;
      for (;;) {
        const {done, value} = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > ICAL_MAX_BYTES) { try { await reader.cancel(); } catch (e) {} throw icalErr('big'); }
        chunks.push(value);
      }
      const buf = Buffer.concat(chunks.map(c => Buffer.from(c.buffer, c.byteOffset, c.byteLength)));
      const text = buf.toString('utf8').replace(/^\uFEFF/, '');
      if (!/^\s*BEGIN:VCALENDAR/i.test(text)) throw icalErr('notcal');
      return text;
    }
    throw icalErr('redirect');
  } catch (e) {
    if (e && e.icalCode) throw e;
    if (ctrl.signal.aborted) throw icalErr('timeout');
    throw icalErr('net');
  } finally {
    clearTimeout(tm);
  }
}

// Text vlastnosti (node-ical vrací u parametrů {params, val}); bez řídicích znaků, zkrácený
function icalText(v) {
  let s = v && typeof v === 'object' ? v.val : v;
  if (typeof s !== 'string') s = s == null ? '' : String(s);
  s = s.replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
  if (s.length > ICAL_TXT_MAX) {
    s = s.slice(0, ICAL_TXT_MAX);
    const c = s.charCodeAt(s.length - 1);
    if (c >= 0xD800 && c <= 0xDBFF) s = s.slice(0, -1);
  }
  return s;
}

const pad = n => String(n).padStart(2, '0');
const _fmtCache = new Map();
function zoneFmt(tz) {
  if (!_fmtCache.has(tz)) {
    _fmtCache.set(tz, new Intl.DateTimeFormat('en-US', {timeZone: tz, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'}));
  }
  return _fmtCache.get(tz);
}
function zoneParts(date, tz) {
  const o = {};
  for (const p of zoneFmt(tz).formatToParts(date)) if (p.type !== 'literal') o[p.type] = Number(p.value);
  return o;
}
// Okamžik → ISO s offsetem v Europe/Prague (2026-12-28T15:00:00+01:00)
function pragueIso(date) {
  const p = zoneParts(date, ICAL_TZ);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  const off = Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60000);
  const sg = off < 0 ? '-' : '+', a = Math.abs(off);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}${sg}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}
// Celodenní datum → YYYY-MM-DD (v pásmu DTSTART, bez pásma lokální složky, jak je node-ical sestavil)
function dayStr(date) {
  const tz = date && typeof date.tz === 'string' ? date.tz : '';
  if (tz) { try { const p = zoneParts(date, tz); return `${p.year}-${pad(p.month)}-${pad(p.day)}`; } catch (e) {} }
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
const addDayStr = (ds, n) => { const [y, m, d] = ds.split('-').map(Number); const x = new Date(Date.UTC(y, m - 1, d + n)); return `${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}-${pad(x.getUTCDate())}`; };

const isCancelled = ev => !!ev && typeof ev.status === 'string' && ev.status.toUpperCase() === 'CANCELLED';
const validDate = d => d instanceof Date && Number.isFinite(d.getTime());

// ── Časová pásma: plovoucí časy a neznámé TZID ──
// node-ical bere čas bez pásma (a pásmo, které nezná) v pásmu procesu = UTC. Proto se text před parsováním upraví:
// plovoucí čas dostane TZID výchozího pásma (X-WR-TIMEZONE kalendáře, jinak Europe/Prague), Mozilla styl
// /mozilla.org/…/Europe/Prague → Europe/Prague, neznámé pásmo → výchozí. Windows názvy, posuny a Microsoft
// pásma s VTIMEZONE zůstanou knihovně.
function tzValid(tz) {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return false;
  try { new Intl.DateTimeFormat('en-US', {timeZone: tz}); return true; } catch (e) { return false; }
}
const unq = v => String(v).trim().replace(/^"(.*)"$/, '$1');
// IANA název z TZID nebo X-WR-TIMEZONE (i z konce Mozilla stylu), jinak ''
function ianaName(raw) {
  const v = unq(raw);
  if (/^[A-Za-z][A-Za-z0-9_+\-]*(\/[A-Za-z0-9_+\-]+){0,2}$/.test(v) && v.includes('/') && tzValid(v)) return v;
  if (/^(UTC|GMT|Etc\/UTC|Etc\/GMT)$/i.test(v)) return 'Etc/UTC';
  if (v.startsWith('/')) {
    const seg = v.split('/').filter(Boolean);
    for (let k = Math.min(3, seg.length); k >= 2; k--) { const z = seg.slice(-k).join('/'); if (tzValid(z)) return z; }
  }
  return '';
}
const MS_TZ_RE = /^(tzone:\/\/Microsoft\/|Customized Time Zone|\(no TZ description\))/i;
const UTC_ZONE_RE = /^(Etc\/)?(UTC|GMT|Zulu|UCT|Universal)$/i;

// Vlastnost na {name, params[], val}; dvojtečka a středník v uvozovkách se nepočítají.
// last: hodnota za poslední dvojtečkou (datum ji neobsahuje, TZID ano: tzone://…, UTC+02:00)
function splitProp(l, last) {
  let q = false, i = 0, at = -1;
  for (; i < l.length; i++) { const c = l[i]; if (c === '"') q = !q; else if (c === ':' && !q) { at = i; if (!last) break; } }
  if (at < 0) return null;
  i = at;
  const parts = [];
  let cur = '';
  q = false;
  for (const c of l.slice(0, i)) { if (c === '"') q = !q; if (c === ';' && !q) { parts.push(cur); cur = ''; } else cur += c; }
  parts.push(cur);
  return {name: parts[0], params: parts.slice(1), val: l.slice(i + 1)};
}

// Pevný posun (UTC+02:00, GMT-4, „(UTC+02:00) …“) → Etc/GMT∓h; neceločíselný null (nechat knihovně); jinak undefined
function offZone(v) {
  const m = v.match(/^\(?(?:UTC|GMT)?\s*([+-])(\d{1,2})(?::?(\d{2}))?\)?/i);
  if (!m) return undefined;
  const h = Number(m[2]), mi = Number(m[3] || 0);
  if (h > 14 || mi >= 60) return undefined;
  if (mi) return null;
  return h === 0 ? 'Etc/UTC' : `Etc/GMT${m[1] === '+' ? '-' : '+'}${h}`;
}

const DT_LINE_RE = /^(DTSTART|DTEND|RECURRENCE-ID|EXDATE|RDATE)[;:]/i;
const FLOAT_RE = /^\d{8}T\d{6}(,\d{8}T\d{6})*$/;
// Text ICS → {text, defTz}: rozbalené řádky, upravené TZID jen uvnitř VEVENT (VTIMEZONE se nemění)
function prepIcs(text) {
  const lines = text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  let defTz = '';
  const vtz = new Set();
  for (const l of lines) {
    if (!defTz && /^X-WR-TIMEZONE[;:]/i.test(l)) { const p = splitProp(l); defTz = p ? ianaName(p.val) : ''; if (!defTz) defTz = '-'; }
    else if (/^TZID[;:]/i.test(l)) { const p = splitProp(l); if (p) vtz.add(unq(p.val)); }
  }
  if (!defTz || defTz === '-') defTz = ICAL_TZ;
  const ical = icalLib(), cache = new Map();
  let probes = 0;
  // Windows název (Romance Standard Time, „(UTC+01:00) Belgrade, …“): zná ho knihovna? Zkouška na malém kalendáři, nejvýš 30
  const libKnows = raw => {
    if (probes++ >= 30) return false;
    try {
      const d = ical.sync.parseICS(`BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:p\r\nDTSTART;TZID=${raw}:20260115T120000\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`);
      const st = d && d.p && d.p.start;
      return validDate(st) && tzValid(st.tz);
    } catch (e) { return false; }
  };
  // TZID → nová hodnota, nebo null = nechat knihovně
  const fixTzid = raw => {
    if (cache.has(raw)) return cache.get(raw);
    const v = unq(raw);
    let r = ianaName(v);
    if (r) r = r === v ? null : r;
    else if (MS_TZ_RE.test(v)) r = vtz.has(v) ? null : /^tzone:\/\/Microsoft\/Utc$/i.test(v) ? 'Etc/UTC' : defTz;
    else if (/\s|,/.test(v) && libKnows(raw)) r = null;
    else { const o = offZone(v); r = o === undefined ? defTz : o; }
    cache.set(raw, r);
    return r;
  };
  const stack = [];
  for (let n = 0; n < lines.length; n++) {
    const l = lines[n];
    if (/^BEGIN:/i.test(l)) { stack.push(l.slice(6).trim().toUpperCase()); continue; }
    if (/^END:/i.test(l)) { stack.pop(); continue; }
    if (stack[stack.length - 1] !== 'VEVENT' || !DT_LINE_RE.test(l)) continue;
    const p = splitProp(l, true);
    if (!p || p.params.some(x => /^VALUE=(DATE|PERIOD)$/i.test(x))) continue;
    const ti = p.params.findIndex(x => /^TZID=/i.test(x));
    let tz;
    if (ti >= 0) {
      tz = fixTzid(p.params[ti].slice(5));
      if (tz === null) continue;
      p.params[ti] = 'TZID=' + tz;
    } else if (FLOAT_RE.test(p.val.trim())) {
      p.params.push('TZID=' + defTz);
    } else continue;
    lines[n] = [p.name, ...p.params].join(';') + ':' + p.val;
  }
  return {text: lines.join('\r\n'), defTz};
}

const isMidnight = (date, tz) => { const p = zoneParts(date, tz); return p.hour === 0 && p.minute === 0 && p.second === 0; };
// Den v daném pásmu
const dayIn = (date, tz) => { const p = zoneParts(date, tz); return `${p.year}-${pad(p.month)}-${pad(p.day)}`; };
// Pásmo pro posouzení „celý den“: pásmo události, u UTC výchozí pásmo kalendáře
const zoneOf = (date, defTz) => (date && tzValid(date.tz) && !UTC_ZONE_RE.test(date.tz)) ? date.tz : defTz;
const freqOf = ev => { try { const o = ev.rrule && ev.rrule.origOptions; return String((o && o.freq) || '').toUpperCase(); } catch (e) { return ''; } };

// Text ICS → výskyty v okně −30 až +120 dní (i probíhající, které začaly dřív), seřazené, nejvýš 1500.
// Při přebytku mají přednost výskyty od dneška dál, ořízne se nejdřív minulost.
// Výstup: {id, title, start, end, allDay, location?, priv?}; priv = CLASS:PRIVATE/CONFIDENTIAL (sdílí se jen „zaneprázdněn“); celodenní start/end = YYYY-MM-DD (end = poslední den včetně)
// opts.budgetMs: časový rozpočet (výchozí 8 s), pak se vrátí to, co je hotové (truncated)
function parseIcalEvents(text, nowMs = Date.now(), opts = {}) {
  const t0 = Date.now(), budget = Number(opts.budgetMs) > 0 ? Number(opts.budgetMs) : ICAL_BUDGET_MS;
  const ical = icalLib();
  const prep = prepIcs(text), defTz = prep.defTz;
  const data = ical.sync.parseICS(prep.text);
  const from = new Date(nowMs - ICAL_PAST_DAYS * DAY_MS), to = new Date(nowMs + ICAL_FUTURE_DAYS * DAY_MS);
  const out = [];
  let skipped = 0, rrules = 0, cut = false;
  for (const key of Object.keys(data)) {
    if (Date.now() - t0 > budget) { cut = true; break; }
    const ev = data[key];
    if (!ev || ev.type !== 'VEVENT' || !validDate(ev.start) || isCancelled(ev)) continue;
    if (ev.rrule) {
      const f = freqOf(ev);
      if (f === 'SECONDLY' || f === 'MINUTELY') { skipped++; continue; } // nesmyslné pro kalendář, drahé
      if (++rrules > ICAL_MAX_RRULE) { skipped++; cut = true; continue; }
    }
    let inst;
    try { inst = ical.expandRecurringEvent(ev, {from, to, expandOngoing: true, maxIterations: ICAL_MAX_ITER}); }
    catch (e) { skipped++; continue; }
    const uid = icalText(ev.uid || key).slice(0, 120);
    const cdoEv = ev['MICROSOFT-CDO-ALLDAYEVENT'];
    for (const i of inst) {
      const src = i.event || ev;
      if (isCancelled(src) || !validDate(i.start)) continue;
      const hasEnd = validDate(i.end) && i.end > i.start;
      let allDay = !!i.isFullDay, start, end;
      if (allDay) {
        start = dayStr(i.start);
        const e = validDate(i.end) ? dayStr(i.end) : '';
        end = e && e > start ? addDayStr(e, -1) : start; // DTEND u celodenních je exkluzivní
      } else {
        // Outlook: celodenní jako čas 00:00 (X-MICROSOFT-CDO-ALLDAYEVENT nebo začátek i konec o půlnoci)
        const z = zoneOf(i.start, defTz);
        const cdo = String(src['MICROSOFT-CDO-ALLDAYEVENT'] || cdoEv || '').toUpperCase() === 'TRUE';
        const mid = isMidnight(i.start, z), midE = hasEnd && isMidnight(i.end, z);
        if ((cdo && mid) || (mid && midE)) {
          allDay = true;
          start = dayIn(i.start, z);
          const e = hasEnd ? dayIn(i.end, z) : start;
          end = midE && e > start ? addDayStr(e, -1) : (e > start ? e : start);
        } else {
          start = pragueIso(i.start);
          end = hasEnd ? pragueIso(i.end) : start;
        }
      }
      const row = {id: uid + '|' + start, title: icalText(i.summary != null ? i.summary : src.summary), start, end, allDay};
      const loc = icalText(src.location);
      if (loc) row.location = loc;
      const cls = icalText(src.class != null ? src.class : ev.class).toUpperCase();
      if (cls === 'PRIVATE' || cls === 'CONFIDENTIAL') row.priv = true;
      out.push({row, t: i.start.getTime(), e: hasEnd ? i.end.getTime() : i.start.getTime()});
    }
    if (out.length > ICAL_MAX_ITEMS * 4) { cut = true; break; } // paměť: dál se nesbírá
  }
  out.sort((a, b) => a.t - b.t);
  const seen = new Set(), all = [];
  for (const o of out) {
    if (seen.has(o.row.id)) continue;
    seen.add(o.row.id);
    all.push(o);
  }
  let keep = all;
  if (all.length > ICAL_MAX_ITEMS) {
    // Přednost: co ještě neskončilo před dnešní pražskou půlnocí; z minulosti jen nejnovější
    const p = zoneParts(new Date(nowMs), ICAL_TZ);
    const day0 = nowMs - ((p.hour * 60 + p.minute) * 60 + p.second) * 1000 - (nowMs % 1000);
    const fut = all.filter(o => o.e >= day0), past = all.filter(o => o.e < day0);
    keep = fut.slice(0, ICAL_MAX_ITEMS);
    if (keep.length < ICAL_MAX_ITEMS) keep = past.slice(past.length - (ICAL_MAX_ITEMS - keep.length)).concat(keep);
    keep.sort((a, b) => a.t - b.t);
  }
  return {events: keep.map(o => o.row), truncated: cut || all.length > keep.length, skipped};
}

// ── Sdílení se skupinou (5.22): families/{gid}/xcal/{uid} = výřez událostí pro členy skupiny ──
// Do skupiny jde jen okno −7 až +60 dní, nejvýš 400 položek a pod ~300 KB (zápis při každé změně, čtou všichni členové).
// Nikdy ne adresa kalendáře; adresy v názvu a místě (odkazy na schůzky) se vynechají. ID výskytu jen jako hash.
// Soukromé (CLASS:PRIVATE/CONFIDENTIAL): jen čas a busy:true, bez názvu a místa (klient ukáže „Zaneprázdněn“).
// Volba „jen Zaneprázdněn“ (5.22.1, private/ical.shareBusy): takhle se zapíšou všechny položky (busyItems, v transakci zápisu).
const SHARE_PAST_DAYS = 7, SHARE_FUTURE_DAYS = 60, SHARE_MAX_ITEMS = 400, SHARE_MAX_BYTES = 300 * 1000;
const SHARE_GROUPS_MAX = 5;
const SHARE_REWRITE_MS = 20 * 3600000; // beze změny obsahu se updatedAt obnoví nejvýš 1× za 20 h (úklid starých výřezů)
// Adresy: se schématem, www., doména s cestou (TLD začíná písmenem, ať nezmizí „3.4./5.4.“),
// známé služby schůzek a kalendářů i bez cesty (i subdomény), parametry hesel ke schůzkám
const SHARE_URL_RE = new RegExp([
  String.raw`\b(?:https?|webcals?|ftp):\/\/\S*`,
  String.raw`\bwww\.\S+`,
  String.raw`\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z][a-z0-9-]*\/\S*`,
  String.raw`\b(?:[a-z0-9-]+\.)*(?:zoom\.us|meet\.google\.com|teams\.microsoft\.com|teams\.live\.com|webex\.com|calendar\.google\.com|icloud\.com)\b`,
  String.raw`\b(?:pwd|passcode)=\S*`,
].join('|'), 'gi');
// Po vynechání adres: pryč prázdné závorky, nespárované ( ) a zbylé < >
function tidyBrackets(r) {
  r = r.replace(/[<>]/g, ' ');
  for (let i = 0; i < 5; i++) { const n = r.replace(/\(\s*\)|\[\s*\]/g, ' '); if (n === r) break; r = n; }
  const st = [], drop = new Set();
  for (let i = 0; i < r.length; i++) {
    if (r[i] === '(') st.push(i);
    else if (r[i] === ')') { if (st.length) st.pop(); else drop.add(i); }
  }
  st.forEach(i => drop.add(i));
  return drop.size ? [...r].map((c, i) => drop.has(i) ? ' ' : c).join('') : r;
}
function noUrl(v) {
  const s = typeof v === 'string' ? v : '';
  const r = s.replace(SHARE_URL_RE, ' ');
  return r === s ? s : tidyBrackets(r).replace(/\s+/g, ' ').replace(/^[\s·,;:|–-]+|[\s·,;:|–-]+$/g, '').trim();
}
const shareId = id => require('crypto').createHash('sha256').update(String(id)).digest('base64url').slice(0, 16);
// Otisk obsahu výřezu (beze změny se nezapisuje)
const shareHash = (itemsJson, name, src, truncated) =>
  require('crypto').createHash('sha256').update(JSON.stringify([itemsJson, name, src, !!truncated])).digest('base64url').slice(0, 22);

// Položky výřezu → jen čas a busy:true (bez názvu a místa), ID beze změny
const busyItems = items => items.map(r => ({id: r.id, title: '', busy: true, start: r.start, end: r.end, allDay: r.allDay === true}));

// Události (výstup parseIcalEvents) → {items, truncated}. Přednost má dnešek a budoucnost, pak nejnovější minulost.
function icalShareItems(events, nowMs = Date.now()) {
  const from = dayIn(new Date(nowMs - SHARE_PAST_DAYS * DAY_MS), ICAL_TZ), to = dayIn(new Date(nowMs + SHARE_FUTURE_DAYS * DAY_MS), ICAL_TZ);
  const today = dayIn(new Date(nowMs), ICAL_TZ);
  const inWin = [];
  for (const ev of Array.isArray(events) ? events : []) {
    if (!ev || typeof ev.start !== 'string') continue;
    const end = typeof ev.end === 'string' ? ev.end : ev.start;
    const s = ev.start.slice(0, 10), e = end.slice(0, 10);
    if (e < from || s > to) continue;
    const row = ev.priv === true
      ? {id: shareId(ev.id || ev.start), title: '', busy: true, start: ev.start, end, allDay: ev.allDay === true}
      : {id: shareId(ev.id || ev.start), title: noUrl(ev.title), start: ev.start, end, allDay: ev.allDay === true};
    const loc = row.busy ? '' : noUrl(ev.location);
    if (loc) row.location = loc;
    inWin.push({row, past: e < today});
  }
  const fut = inWin.filter(o => !o.past), past = inWin.filter(o => o.past);
  let pick = fut.slice(0, SHARE_MAX_ITEMS);
  if (pick.length < SHARE_MAX_ITEMS) pick = past.slice(Math.max(0, past.length - (SHARE_MAX_ITEMS - pick.length))).concat(pick);
  // Velikost: od nejbližších (dnešek dál, pak minulost odzadu); co se nevejde, vypadne
  const order = pick.filter(o => !o.past).concat(pick.filter(o => o.past).reverse());
  const keep = new Set();
  let bytes = 2;
  for (const o of order) {
    const b = Buffer.byteLength(JSON.stringify(o.row)) + 1;
    if (bytes + b > SHARE_MAX_BYTES) break;
    bytes += b; keep.add(o);
  }
  const items = pick.filter(o => keep.has(o)).map(o => o.row);
  return {items, truncated: items.length < inWin.length};
}

const okGid = g => typeof g === 'string' && /^[A-Z]{2,12}-[A-Z0-9]{4,8}$/.test(g);
// Vstup klienta → seznam skupin (unikátní, platný formát) nebo null (neplatný / víc než 5)
function normShareGroups(raw) {
  if (!Array.isArray(raw) || raw.length > SHARE_GROUPS_MAX * 2) return null;
  const out = [...new Set(raw)];
  if (out.length > SHARE_GROUPS_MAX || !out.every(okGid)) return null;
  return out;
}
const savedShareGroups = x => (x && Array.isArray(x.shareGroups) ? x.shareGroups.filter(okGid) : []);

// Zápis výřezu do skupin. Každá skupina ve vlastní transakci: zapíše se jen když propojení pořád existuje,
// skupina je ve shareGroups (souběžné vypnutí vyhraje) a uživatel je v members. Ne-člen → dokument pryč.
// Beze změny obsahu (hash items+name+src+truncated) a s updatedAt mladším 20 h se nezapisuje (počítá se jako ok, same++).
// shareBusy v private/ical se čte v téže transakci → souběžná změna volby nikdy nezapíše názvy a místa.
// Vrací {ok: [gid], dropped: [gid] (ne-člen), failed: n, same: n}. Neloguje nic (volající loguje počty).
// Zdroj pro štítek u členů („Adam · Google“); z adresy jen název služby, adresa sama nikam nejde
function icalSrc(url) {
  let h = '';
  try { h = new URL(url).hostname.toLowerCase(); } catch (e) { return ''; }
  if (h === 'calendar.google.com') return 'Google';
  if (ICLOUD_RE.test(h)) return 'iCloud';
  if (ICAL_HOSTS.has(h)) return 'Outlook';
  return '';
}
async function writeIcalShares(db, uid, gids, items, truncated, nowMs = Date.now(), src = '') {
  const ref = db.doc(`users/${uid}/private/ical`);
  const res = {ok: [], dropped: [], failed: 0, same: 0};
  const srcOk = ['Google', 'iCloud', 'Outlook'].includes(src) ? src : '';
  const itemsJson = JSON.stringify(items);
  let busyJson = null, busy = null; // až při první skupině s volbou „jen Zaneprázdněn“
  for (const gid of gids) {
    if (!okGid(gid)) continue;
    const fref = db.doc(`families/${gid}`), xref = db.doc(`families/${gid}/xcal/${uid}`);
    let wasBusy = false; // volba „jen Zaneprázdněn“ podle posledního pokusu transakce
    try {
      const out = await db.runTransaction(async (tx) => {
        const ps = await tx.get(ref);
        const fs = await tx.get(fref);
        const xs = await tx.get(xref);
        const p = ps.exists ? (ps.data() || {}) : {};
        if (typeof p.url !== 'string' || !p.url || !savedShareGroups(p).includes(gid)) return 'off';
        const m = fs.exists ? ((fs.data() || {}).members || {})[uid] : null;
        if (!m) return 'notMember';
        const name = typeof m.name === 'string' ? m.name.trim().slice(0, 40) : '';
        const onlyBusy = p.shareBusy === true;
        wasBusy = onlyBusy;
        if (onlyBusy && !busy) { busy = busyItems(items); busyJson = JSON.stringify(busy); }
        const hash = shareHash(onlyBusy ? busyJson : itemsJson, name, srcOk, truncated);
        const old = xs.exists ? (xs.data() || {}) : null;
        if (old && old.hash === hash && nowMs - (Number(old.updatedAt) || 0) < SHARE_REWRITE_MS && nowMs >= (Number(old.updatedAt) || 0)) return 'same';
        tx.set(xref, {uid, name, src: srcOk, updatedAt: nowMs, items: onlyBusy ? busy : items, truncated: !!truncated, hash});
        return 'ok';
      });
      if (out === 'ok' || out === 'same') { res.ok.push(gid); if (out === 'same') res.same++; }
      else if (out === 'notMember') { res.dropped.push(gid); await xref.delete(); }
    } catch (e) {
      res.failed++;
      // „Jen Zaneprázdněn“ a zápis selhal → starý výřez (mohl mít názvy) raději pryč (5.22.1)
      if (wasBusy) await xref.delete().catch(() => {});
    }
  }
  return res;
}
// Zapnutí „jen Zaneprázdněn“ (5.22.1): stávající výřezy hned převést na busy (bez stažení kalendáře a bez limitu).
// updatedAt se nemění (úklid po 30 dnech platí dál), hash = jako by je zapsal writeIcalShares. Chyba → výřez smazat.
// Vrací {masked, removed}. Neloguje nic.
async function maskIcalShares(db, uid, gids) {
  const res = {masked: 0, removed: 0};
  for (const gid of [...new Set(gids)].filter(okGid)) {
    const xref = db.doc(`families/${gid}/xcal/${uid}`);
    try {
      const out = await db.runTransaction(async (tx) => {
        const xs = await tx.get(xref);
        if (!xs.exists) return 'none';
        const x = xs.data() || {};
        const items = Array.isArray(x.items) ? x.items : [];
        if (items.every(r => r && r.busy === true && !r.title && !r.location)) return 'none';
        const busy = busyItems(items.filter(r => r && typeof r.start === 'string'));
        const name = typeof x.name === 'string' ? x.name : '', src = typeof x.src === 'string' ? x.src : '';
        tx.update(xref, {items: busy, hash: shareHash(JSON.stringify(busy), name, src, x.truncated)});
        return 'ok';
      });
      if (out === 'ok') res.masked++;
    } catch (e) {
      try { await xref.delete(); res.removed++; } catch (e2) { /* další pokus při příštím zápisu */ }
    }
  }
  return res;
}
// Smazání výřezu ze skupin (vypnutí, odpojení, odchod). Chyba se vyhodí, ať jde akci zopakovat.
async function clearIcalShares(db, uid, gids) {
  const list = [...new Set(gids)].filter(okGid);
  await Promise.all(list.map(g => db.doc(`families/${g}/xcal/${uid}`).delete()));
  return list.length;
}

module.exports = {normIcalUrl, pickIcalUrl, fetchIcalText, parseIcalEvents, prepIcs, pragueIso, icalText, ICAL_MAX_BYTES,
  icalShareItems, icalSrc, normShareGroups, savedShareGroups, writeIcalShares, clearIcalShares, SHARE_MAX_ITEMS, SHARE_MAX_BYTES, SHARE_GROUPS_MAX,
  SHARE_REWRITE_MS, noUrl, busyItems, maskIcalShares};
