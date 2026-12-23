// ── Externí kalendář (5.21): tajný odkaz iCal z Google / iCloud / Outlook, jen čtení ──
// Čisté pomocné funkce bez Firebase (jde testovat v node): kontrola adresy (SSRF), stažení s limity, rozbalení událostí.
// Nikdy neloguje adresu ani obsah kalendáře; volající loguje jen počty a kódy chyb.
'use strict';

const ICAL_HOSTS = new Set(['calendar.google.com', 'outlook.office365.com', 'outlook.live.com']);
const ICLOUD_RE = /^p\d{1,4}-caldav\.icloud\.com$/;
const ICAL_TIMEOUT_MS = 10000;
const ICAL_MAX_BYTES = 3 * 1024 * 1024;
const ICAL_MAX_REDIRECTS = 3;
const ICAL_PAST_DAYS = 30, ICAL_FUTURE_DAYS = 120;
const ICAL_MAX_ITEMS = 1500;
const ICAL_MAX_ITER = 5000;      // ochrana proti FREQ=SECONDLY apod. (na jednu událost)
const ICAL_TXT_MAX = 200;
const ICAL_TZ = 'Europe/Prague';
const DAY_MS = 864e5;

// Knihovna až při prvním použití (index.js se načítá pro všechny funkce)
let _lib = null;
const icalLib = () => _lib || (_lib = require('node-ical'));

const icalHostOk = h => ICAL_HOSTS.has(h) || ICLOUD_RE.test(h);

// Adresa → {url} nebo {err: 'format' | 'host'}. webcal(s):// = https://; jen https, bez jména/hesla a portu, host přesně z allowlistu
function normIcalUrl(raw) {
  if (typeof raw !== 'string') return {err: 'format'};
  let s = raw.trim();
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

// Text ICS → výskyty v okně −30 až +120 dní, seřazené, nejvýš 1500.
// Výstup: {id, title, start, end, allDay, location?}; celodenní start/end = YYYY-MM-DD (end = poslední den včetně)
function parseIcalEvents(text, nowMs = Date.now()) {
  const ical = icalLib();
  const data = ical.sync.parseICS(text);
  const from = new Date(nowMs - ICAL_PAST_DAYS * DAY_MS), to = new Date(nowMs + ICAL_FUTURE_DAYS * DAY_MS);
  const out = [];
  let skipped = 0;
  for (const key of Object.keys(data)) {
    const ev = data[key];
    if (!ev || ev.type !== 'VEVENT' || !validDate(ev.start) || isCancelled(ev)) continue;
    let inst;
    try { inst = ical.expandRecurringEvent(ev, {from, to, maxIterations: ICAL_MAX_ITER}); }
    catch (e) { skipped++; continue; }
    const uid = icalText(ev.uid || key).slice(0, 120);
    for (const i of inst) {
      const src = i.event || ev;
      if (isCancelled(src) || !validDate(i.start)) continue;
      const allDay = !!i.isFullDay;
      let start, end;
      if (allDay) {
        start = dayStr(i.start);
        const e = validDate(i.end) ? dayStr(i.end) : '';
        end = e && e > start ? addDayStr(e, -1) : start; // DTEND u celodenních je exkluzivní
      } else {
        start = pragueIso(i.start);
        end = validDate(i.end) && i.end > i.start ? pragueIso(i.end) : start;
      }
      const row = {id: uid + '|' + start, title: icalText(i.summary != null ? i.summary : src.summary), start, end, allDay};
      const loc = icalText(src.location);
      if (loc) row.location = loc;
      out.push({row, t: i.start.getTime()});
    }
    if (out.length > ICAL_MAX_ITEMS * 4) break; // paměť: dál se nesbírá
  }
  out.sort((a, b) => a.t - b.t);
  const seen = new Set(), events = [];
  for (const o of out) {
    if (seen.has(o.row.id)) continue;
    seen.add(o.row.id);
    events.push(o.row);
    if (events.length >= ICAL_MAX_ITEMS) break;
  }
  return {events, truncated: out.length > events.length, skipped};
}

module.exports = {normIcalUrl, fetchIcalText, parseIcalEvents, pragueIso, icalText, ICAL_MAX_BYTES};
