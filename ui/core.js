'use strict';
/* =============================================================================
   Bär core: plugin SDK (window.baer), router, launcher, action menu, settings.
   Plugins are loaded from Python (get_plugins) and injected as <script> tags,
   each wrapped as  (function(plugin){ ... })(baer._ctx(id))  so one broken
   plugin can never take the others (or the Writer) down.
   ========================================================================== */
(() => {
/* ---------- utilities ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));

/** h('div', {class: 'x', onclick: fn, text: 'hi'}, ...children) -> HTMLElement */
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k === 'style' && typeof v === 'object') for (const [p, x] of Object.entries(v)) { if (p.startsWith('--')) el.style.setProperty(p, x); else el.style[p] = x; }
    else if (typeof v !== 'string' && k in el) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
}

const ICONS = {
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3h0a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8v0a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  back: '<path d="M15 18l-6-6 6-6"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 15l.7 1.8 1.8.7-1.8.7L19 20l-.7-1.8-1.8-.7 1.8-.7z"/>',
  pen: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  calc: '<rect x="5" y="3" width="14" height="18" rx="2.5"/><path d="M8.5 7.5h7"/><path d="M8.5 12h.01M12 12h.01M15.5 12h.01M8.5 16h.01M12 16h.01M15.5 16h.01"/>',
  chat: '<path d="M20 12a8 8 0 0 1-11.7 7.1L4 20l1.1-4A8 8 0 1 1 20 12z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  star: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>',
  power: '<path d="M12 3v8"/><path d="M6.3 6.8a8 8 0 1 0 11.4 0"/>',
  refresh: '<path d="M20 12a8 8 0 1 1-2.3-5.7"/><path d="M20 4v5h-5"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  plug: '<path d="M9 7V3M15 7V3"/><path d="M7 7h10v4a5 5 0 0 1-10 0z"/><path d="M12 16v5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  up: '<path d="M6 15l6-6 6 6"/>', down: '<path d="M6 9l6 6 6-6"/>',
  send: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  palette: '<path d="M12 3a9 9 0 1 0 0 18c1 0 1.5-.8 1.5-1.6 0-1.2-1-1.4-1-2.4 0-.8.7-1.5 1.5-1.5H16a5 5 0 0 0 5-5c0-4.1-4-7.5-9-7.5z"/><path d="M7.5 11.5h.01M10 7.5h.01M15 7.5h.01"/>',
  enter: '<path d="M20 5v7a3 3 0 0 1-3 3H5"/><path d="M9 11l-4 4 4 4"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/>',
  note: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h5"/>',
  file: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  bolt: '<path d="M13 3L5 13h6l-1 8 8-10h-6z"/>',
  clipboard: '<path d="M9 3.5h6v3H9z"/><path d="M15 5h2.5A1.5 1.5 0 0 1 19 6.5v13a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 19.5v-13A1.5 1.5 0 0 1 6.5 5H9"/><path d="M9 12h6M9 16h4"/>',
  pin: '<path d="M9 3h6l-1 6 3.5 3.5h-11L10 9z"/><path d="M12 12.5V21"/>',
  chip: '<rect x="6" y="6" width="12" height="12" rx="1.5"/><path d="M10 10h4v4h-4zM9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3"/>',
};
// Low-poly bear mark: facets in the text colour at different opacities, eyes/nose as cut-outs.
// Grouped (head / ears / eyes / nose) so the bear controller below can animate the parts.
const BEAR = `<svg class="bear" viewBox="0 0 32 32" shape-rendering="geometricPrecision" aria-label="Bär"><g class="b-head"><g class="b-ear b-ear-l"><polygon points="5.6,8.6 6.6,3.6 11.6,3 13,7" fill="currentColor" fill-opacity="0.72"/><polygon points="7.6,7.4 8.2,5 10.9,4.7 11.5,6.9" fill="currentColor" fill-opacity="0.4"/></g><g class="b-ear b-ear-r"><polygon points="26.4,8.6 25.4,3.6 20.4,3 19,7" fill="currentColor" fill-opacity="0.72"/><polygon points="24.4,7.4 23.8,5 21.1,4.7 20.5,6.9" fill="currentColor" fill-opacity="0.4"/></g><polygon points="5.6,8.6 13,7 16,6.4 19,7 26.4,8.6 22.6,12.6 16,14.4 9.4,12.6" fill="currentColor" fill-opacity="1"/><polygon points="5.6,8.6 9.4,12.6 3,15.6" fill="currentColor" fill-opacity="0.58"/><polygon points="26.4,8.6 22.6,12.6 29,15.6" fill="currentColor" fill-opacity="0.58"/><polygon points="3,15.6 9.4,12.6 16,14.4 11,18.4 5,21.4" fill="currentColor" fill-opacity="0.84"/><polygon points="29,15.6 22.6,12.6 16,14.4 21,18.4 27,21.4" fill="currentColor" fill-opacity="0.84"/><polygon points="5,21.4 11,18.4 12.4,23.2 16,25.6 16,28.6 9.6,26" fill="currentColor" fill-opacity="0.64"/><polygon points="27,21.4 21,18.4 19.6,23.2 16,25.6 16,28.6 22.4,26" fill="currentColor" fill-opacity="0.64"/><polygon points="11,18.4 16,14.4 21,18.4 19.6,23.2 16,25.6 12.4,23.2" fill="currentColor" fill-opacity="0.36"/><g class="b-face"><g class="b-eyes"><polygon points="10.2,12.9 13.1,12.9 12,14.6" style="fill:var(--side)"/><polygon points="21.8,12.9 18.9,12.9 20,14.6" style="fill:var(--side)"/></g><polygon class="b-nose" points="13.6,17.4 18.4,17.4 16,20.4" style="fill:var(--side)"/></g></g></svg>`;
const icon = (n, cls = 'i') => ICONS[n] ? `<svg class="${cls}" viewBox="0 0 24 24">${ICONS[n]}</svg>` : '';
function glyph(spec) {
  if (!spec) return icon('plug');
  if (ICONS[spec]) return icon(spec);
  if (/^\s*<svg/i.test(spec)) return spec;
  return `<span class="gl">${esc(spec)}</span>`;
}
const tile = (spec, color, size = '') => `<span class="tile ${size}"${color ? ` style="--c:${esc(color)}"` : ''}>${glyph(spec)}</span>`;
const kbd = keys => String(keys).split(' ').filter(Boolean).map(k => `<kbd>${esc(k)}</kbd>`).join('');

/* ---------- minimal, safe markdown (escapes first) ---------- */
function md(src) {
  const blocks = [];
  const s = String(src ?? '').replace(/```[^\n`]*\n?([\s\S]*?)(?:```|$)/g, (_, code) => {
    blocks.push(`<pre><button class="cpy">Copy</button><code>${esc(code.replace(/\n$/, ''))}</code></pre>`);
    return `\n\u0000${blocks.length - 1}\u0000\n`;
  });
  const inline = t => esc(t)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, '$1<i>$2</i>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="#" data-url="$2">$1</a>');
  const out = []; let para = [], list = null, table = null;
  const flushP = () => { if (para.length) { out.push(`<p>${para.map(inline).join('<br>')}</p>`); para = []; } };
  const flushL = () => { if (list) { out.push(`<${list.t}>${list.items.map(i => `<li>${inline(i)}</li>`).join('')}</${list.t}>`); list = null; } };
  const flushT = () => {
    if (!table) return;
    const rows = table.filter(r => !/^\|?\s*:?-{2,}/.test(r)).map(r => r.replace(/^\||\|$/g, '').split('|').map(c => c.trim()));
    out.push(`<table>${rows.map((r, i) => `<tr>${r.map(c => i ? `<td>${inline(c)}</td>` : `<th>${inline(c)}</th>`).join('')}</tr>`).join('')}</table>`);
    table = null;
  };
  const flush = () => { flushP(); flushL(); flushT(); };
  for (const line of s.split('\n')) {
    let m;
    if (/^\u0000\d+\u0000$/.test(line.trim())) { flush(); out.push(line.trim()); continue; }
    if (/^\s*\|.*\|\s*$/.test(line)) { flushP(); flushL(); (table = table || []).push(line.trim()); continue; }
    if (table) flushT();
    if ((m = line.match(/^(#{1,4})\s+(.*)/))) { flush(); const n = m[1].length + 2; out.push(`<h${n}>${inline(m[2])}</h${n}>`); continue; }
    if (/^\s*([-*_])\s*\1\s*\1\s*$/.test(line)) { flush(); out.push('<hr>'); continue; }
    if ((m = line.match(/^>\s?(.*)/))) { flush(); out.push(`<blockquote>${inline(m[1])}</blockquote>`); continue; }
    if ((m = line.match(/^\s*[-*•]\s+(.*)/))) { flushP(); if (list?.t !== 'ul') { flushL(); list = {t: 'ul', items: []}; } list.items.push(m[1]); continue; }
    if ((m = line.match(/^\s*\d+[.)]\s+(.*)/))) { flushP(); if (list?.t !== 'ol') { flushL(); list = {t: 'ol', items: []}; } list.items.push(m[1]); continue; }
    if (!line.trim()) { flush(); continue; }
    flushL(); para.push(line);
  }
  flush();
  return out.join('').replace(/\u0000(\d+)\u0000/g, (_, i) => blocks[+i]);
}

/* ---------- natural-language dates (English + German) ----------
   parseWhen('call Dana tomorrow 15:30') -> {date, text: 'call Dana', label: 'Tomorrow 15:30'}
   Understands: in 20 min / in 2 h / in 3 days / in 1 week (in 20 Minuten, in 2 Stunden …),
   today/heute, tonight, tomorrow/morgen, day after tomorrow/übermorgen, weekdays (fri, freitag, next mon),
   12.12. / 12.12.2026 / 2026-12-12, 15:30 / 3pm / 15 uhr, morning/noon/afternoon/evening (morgens, mittags …). */
const WD = {sun: 0, sunday: 0, so: 0, sonntag: 0, mon: 1, monday: 1, mo: 1, montag: 1, tue: 2, tues: 2, tuesday: 2, di: 2, dienstag: 2,
  wed: 3, wednesday: 3, mi: 3, mittwoch: 3, thu: 4, thur: 4, thurs: 4, thursday: 4, do: 4, donnerstag: 4,
  fri: 5, friday: 5, fr: 5, freitag: 5, sat: 6, saturday: 6, sa: 6, samstag: 6};
const UNIT = {m: 60, min: 60, mins: 60, minute: 60, minutes: 60, minuten: 60, h: 3600, hr: 3600, hrs: 3600, hour: 3600, hours: 3600,
  std: 3600, stunde: 3600, stunden: 3600, d: 86400, day: 86400, days: 86400, tag: 86400, tage: 86400, tagen: 86400,
  w: 604800, week: 604800, weeks: 604800, woche: 604800, wochen: 604800};
const PART = {morning: 9, morgens: 9, 'früh': 8, noon: 12, mittag: 12, mittags: 12, afternoon: 15, nachmittag: 15, nachmittags: 15,
  evening: 19, abend: 19, abends: 19, tonight: 20, night: 21, nacht: 21};
function parseWhen(input, opts = {}) {
  const now = opts.now ? new Date(opts.now) : new Date();
  const defHour = opts.defaultHour ?? 9;
  let s = ' ' + String(input || '') + ' ';
  let day = null, hh = null, mm = 0, rel = null, hit = false;
  const take = (re, fn) => { s = s.replace(re, (...m) => { const r = fn(...m); if (r === false) return m[0]; hit = true; return ' '; }); };
  // ISO "2026-12-12T15:30" / "2026-12-12 15:30" (also what the AI sends)
  take(/\s(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2})(?::\d{2})?)?(?=\s)/i, (_, y, mo, d, H, M) => { day = new Date(+y, +mo - 1, +d); if (H != null) { hh = +H; mm = +M; } });
  // relative: in 20 min / in 2 hours / in 3 tagen
  take(/\s(?:in|nach)\s+(\d+(?:[.,]\d+)?)\s*([a-zäöü_]+)(?=[\s,.!?])/i, (_, n, u) => { const k = UNIT[u.toLowerCase()]; if (!k) return false; rel = parseFloat(n.replace(',', '.')) * k; });
  // dates: 12.12.2026 / 12.12. / 12.12
  take(/\s(?:am\s+|on\s+)?(\d{1,2})\.(\d{1,2})\.(\d{2,4})?(?=[\s,])/i, (_, d, mo, y) => {
    if (+mo > 12 || +d > 31) return false;
    let year = y ? (+y < 100 ? 2000 + +y : +y) : now.getFullYear();
    day = new Date(year, +mo - 1, +d);
    if (!y && day < new Date(now.getFullYear(), now.getMonth(), now.getDate())) day.setFullYear(year + 1);
  });
  // day words
  take(/\s(day after tomorrow|übermorgen|uebermorgen)(?=[\s,])/i, () => { day = addDays(now, 2); });
  take(/\s(tomorrow|morgen)(?=[\s,])(?!\s+(?:früh|frueh)\b)/i, () => { day = addDays(now, 1); });
  take(/\s(?:morgen\s+(?:früh|frueh))(?=[\s,])/i, () => { day = addDays(now, 1); hh = hh ?? 8; });
  take(/\s(today|heute)(?=[\s,])/i, () => { day = addDays(now, 0); });
  take(/\s(tonight)(?=[\s,])/i, () => { day = addDays(now, 0); hh = hh ?? 20; });
  // weekdays (2-letter German forms only when followed by a time/date so "do" or "so" in a sentence stay words)
  take(/\s(?:(next|nächsten|naechsten|kommenden)\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday|sonntag|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sun|mon|tues?|wed|thu(?:rs?)?|fri|sat)\.?(?=[\s,])/i,
    (_, next, w) => { day = nextWeekday(now, WD[w.toLowerCase()], !!next); });
  take(/\s(mo|di|mi|do|fr|sa|so)\.?(?=\s+\d)/i, (_, w) => { day = nextWeekday(now, WD[w.toLowerCase()], false); });
  // times
  take(/\s(?:at\s+|um\s+|@\s*)?(\d{1,2})(?::|\.)(\d{2})(?:\s*(am|pm))?(?:\s*uhr)?(?=[\s,])/i, (_, H, M, ap) => { if (+H > 23 || +M > 59) return false; hh = +H % (ap ? 12 : 24) + (ap?.toLowerCase() === 'pm' ? 12 : 0); mm = +M; });
  take(/\s(?:at\s+|um\s+|@\s*)?(\d{1,2})\s*(am|pm|uhr)(?=[\s,])/i, (_, H, ap) => { if (+H > 23) return false; hh = ap.toLowerCase() === 'uhr' ? +H : +H % 12 + (ap.toLowerCase() === 'pm' ? 12 : 0); mm = 0; });
  take(/\s(?:at|um)\s+(\d{1,2})(?=[\s,])/i, (_, H) => { if (+H > 23) return false; hh = +H >= 1 && +H <= 7 ? +H + 12 : +H; mm = 0; });   // "at 3" = 15:00
  take(/\s(?:in the\s+|am\s+)?(morning|morgens|noon|mittags?|afternoon|nachmittags?|evening|abends?|night|nachts?)(?=[\s,])/i, (_, p) => { hh = hh ?? PART[p.toLowerCase().replace(/s$/, '')] ?? PART[p.toLowerCase()]; });
  if (!hit) return {date: null, text: String(input || '').trim(), label: ''};
  let date;
  if (rel != null) date = new Date(now.getTime() + rel * 1000);
  else {
    date = day ? new Date(day) : new Date(now.getFullYear(), now.getMonth(), now.getDate());
    date.setHours(hh ?? defHour, hh != null ? mm : 0, 0, 0);
    if (!day && date <= now) date = addDays(date, 1);   // "15:00" later than now = today, otherwise tomorrow
  }
  const text = s.replace(/\s+(?:at|um|on|am|for|für|the|um)\s*$/i, ' ').replace(/^\s*(?:remind me( to)?|erinnere mich( an)?|to)\s+/i, '')
    .replace(/\s{2,}/g, ' ').replace(/\s+([,.!?])/g, '$1').replace(/^[\s,–-]+|[\s,–-]+$/g, '').trim();
  return {date, text, label: whenLabel(date, now)};
}
function addDays(d, n) { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()); x.setDate(x.getDate() + n); return x; }
function nextWeekday(now, wd, forceNext) {
  let diff = (wd - now.getDay() + 7) % 7;
  if (diff === 0) diff = 7;   // "friday" on a Friday means next week
  return addDays(new Date(now.getFullYear(), now.getMonth(), now.getDate()), diff);
}
function whenLabel(date, now = new Date()) {
  if (!date) return '';
  const d = new Date(date), t = d.toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'});
  const days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
  if (days === 0) return `Today ${t}`;
  if (days === 1) return `Tomorrow ${t}`;
  if (days === -1) return `Yesterday ${t}`;
  if (days > 1 && days < 7) return `${d.toLocaleDateString('en-GB', {weekday: 'short'})} ${t}`;
  return `${d.toLocaleDateString([], {day: 'numeric', month: 'short', year: d.getFullYear() !== now.getFullYear() ? 'numeric' : undefined})} ${t}`;
}

/* ---------- images: downscale + re-encode so they are small enough to send to a model ---------- */
function loadImage(src) {
  return new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('Could not read the image')); im.src = src; });
}
async function normalizeImage(src, maxSide = 1600) {
  if (src instanceof Blob) src = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(src); });
  const im = await loadImage(src);
  const k = Math.min(1, maxSide / Math.max(im.naturalWidth, im.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(im.naturalWidth * k)); c.height = Math.max(1, Math.round(im.naturalHeight * k));
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height);
  let url = c.toDataURL('image/png');
  if (url.length > 2.5e6) url = c.toDataURL('image/jpeg', 0.88);  // photos: PNG gets huge
  return url;
}

/* ---------- backend bridge (mock lets the UI be previewed in a normal browser) ---------- */
const PREVIEW = window.__PREVIEW || {};
const mock = {
  get_state: async () => ({config: PREVIEW.config, version: 'preview', paths: {config: '%APPDATA%\\Baer\\config.json', data: '%APPDATA%\\Baer', plugins: '%APPDATA%\\Baer\\plugins', docs: 'docs\\PLUGINS.md'}}),
  get_plugins: async () => PREVIEW.plugins || [], reload_plugins: async () => PREVIEW.plugins || [],
  plugin_call: async (pid, fn, args) => { const c = (PREVIEW.calls || {})[`${pid}.${fn}`]; return {ok: true, result: (typeof c === 'function' ? c(args || {}) : c) ?? null}; },
  ai_start: async (id, payload) => {
    const plan = typeof PREVIEW.ai === 'function' ? PREVIEW.ai(payload) : {};
    const out = plan.text ?? PREVIEW.aiText ?? 'Preview answer.'; let i = 0;
    const t = setInterval(() => {
      if (i >= out.length) { clearInterval(t); baer.on('ai', {id, type: 'done', text: out, ref: null, usage: {in: 40, out: 30}, tool_calls: plan.tool_calls || []}); return; }
      baer.on('ai', {id, type: 'delta', d: out.slice(i, i += 5)});
    }, 12);
  },
  ai_cancel: async () => {}, paste: async t => console.log('PASTE', t), copy: async t => console.log('COPY', t),
  get_clipboard_text: async () => PREVIEW.clipboard || '', hide: async () => console.log('HIDE'), show: async () => {},
  get_clipboard_image: async () => (PREVIEW.clipImage ? {ok: true, mime: 'image/png', data: PREVIEW.clipImage} : {ok: false, error: 'There is no image in the clipboard'}),
  screenshot: async () => (PREVIEW.clipImage ? {ok: true, mime: 'image/png', data: PREVIEW.clipImage} : {ok: false, error: 'No screenshot was taken'}),
  notify: async (pid, t, x) => { console.log('NOTIFY ' + t + ' | ' + x); return true; },
  usage_get: async () => PREVIEW.usage || {}, usage_hit: async () => null, usage_reset: async () => true,
  memory_get: async () => (PREVIEW.memory = PREVIEW.memory || {facts: [], actions: []}),
  memory_add: async (text, source) => { const m = await mock.memory_get(), f = {id: Math.random().toString(36).slice(2, 10), text, ts: Date.now() / 1000, source}; m.facts.push(f); return {ok: true, fact: f}; },
  memory_update: async (id, text) => { const m = await mock.memory_get(), f = m.facts.find(x => x.id === id); if (f) f.text = text; return !!f; },
  memory_delete: async id => { const m = await mock.memory_get(); m.facts = m.facts.filter(x => x.id !== id); return true; },
  memory_forget: async text => { const m = await mock.memory_get(), q = String(text).toLowerCase(), gone = m.facts.filter(f => f.text.toLowerCase().includes(q)); m.facts = m.facts.filter(f => !gone.includes(f)); return gone.map(f => f.text); },
  memory_clear: async what => { const m = await mock.memory_get(); if (what !== 'actions') m.facts = []; if (what !== 'facts') m.actions = []; return true; },
  memory_action: async text => { const m = await mock.memory_get(); m.actions.push({ts: Date.now() / 1000, text}); },
  list_examples: async () => PREVIEW.examples || [], install_example: async () => ({ok: false, error: 'Not available in preview'}),
  open_path: async () => ({ok: true}), open_url: async () => ({ok: true}), save_config: async () => ({ok: true}),
  create_plugin: async () => ({ok: false, error: 'Not available in preview'}), quit: async () => {},
};
const api = () => (window.pywebview && window.pywebview.api) || mock;

/* ---------- state ---------- */
const S = {
  cfg: null, paths: {}, version: '', ready: false, pendingOpen: null,
  manifests: {}, pluginErrors: {}, defs: {}, loading: null,
  route: null, entry: false, items: [], sel: 0, footer: [], menu: null, clipImage: false,
  usage: {},   // key -> {score, n, last}: what you open, for ranking
};
const listeners = {};
const aiReqs = {};
let ridSeq = 0, searchSeq = 0;

/* ---------- toast & status ---------- */
function toast(t, ms = 2600) {
  const el = $('#toast'); el.textContent = t; el.classList.add('on');
  clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('on'), ms);
}
function status(t) { const p = $('#status'); p.textContent = t || ''; p.hidden = !t; }

/* ---------- theme ---------- */
function applyTheme(cfg = S.cfg) {
  if (!cfg) return;
  let t = cfg.theme || 'dark';
  if (t === 'system') t = matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  document.documentElement.dataset.theme = t;
  document.documentElement.style.setProperty('--acc', cfg.accent || '#0078d4');
  document.documentElement.classList.toggle('motion', cfg.launcher?.motion !== false);   // CSS also respects Windows "Animation effects"
}
/** Play an element's one-shot entrance animation again (CSS: html.motion ….enter). */
function enter(el) {
  if (!el || !document.documentElement.classList.contains('motion')) return;
  el.classList.remove('enter'); void el.offsetWidth; el.classList.add('enter');
  el.addEventListener('animationend', () => el.classList.remove('enter'), {once: true});
}
matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => applyTheme());

/* ---------- plugins ---------- */
function pluginSettings(id) {
  const m = S.manifests[id] || {}, saved = S.cfg?.plugins?.[id]?.settings || {}, out = {};
  for (const f of m.settings || []) if (f && f.key) out[f.key] = f.default;
  return Object.assign(out, saved);
}
function makeCtx(id) {
  const m = S.manifests[id] || {id};
  return {
    id, manifest: m,
    get settings() { return pluginSettings(id); },
    register(def) { S.defs[id] = {...def, id, manifest: m}; return S.defs[id]; },
    call: (fn, args) => baer.call(id, fn, args),
    on: (ev, fn) => baer.listen(`plugin:${id}:${ev}`, fn),
    open: (view = 'main', params = {}) => baer.open(id, view, params),
    notify: (title, text, data) => baer.notify(id, title, text, data),
  };
}
async function loadPlugins(list) {
  for (const d of Object.values(S.defs)) { try { d.dispose?.(); } catch (e) { console.error(e); } }
  $$('script[data-plugin],style[data-plugin]').forEach(e => e.remove());
  S.defs = {...CORE_DEFS}; S.manifests = {}; S.pluginErrors = {};
  for (const id of Object.keys(listeners)) if (id.startsWith('plugin:')) delete listeners[id];
  list = list || await api().get_plugins();
  for (const p of list) {
    S.manifests[p.id] = p.manifest;
    if (p.error) S.pluginErrors[p.id] = p.error;
    if (!p.enabled || p.error) continue;
    if (p.css) document.head.append(h('style', {'data-plugin': p.id, text: p.css}));
    if (p.js) {
      const s = document.createElement('script'); s.dataset.plugin = p.id;
      s.text = `(function(plugin){"use strict";\n${p.js}\n})(baer._ctx(${JSON.stringify(p.id)}));\n//# sourceURL=baer-plugin/${p.id}.js`;
      S.loading = p.id;
      document.head.append(s);  // runs synchronously; errors land in the window 'error' handler
      S.loading = null;
    }
  }
}
window.addEventListener('error', e => {
  const m = /baer-plugin\/([\w-]+)\.js/.exec(e.filename || '') || (S.loading && [0, S.loading]);
  if (m) { S.pluginErrors[m[1]] = e.message; toast(`Plugin “${m[1]}” failed: ${e.message}`, 5000); }
});

/* ---------- routing ---------- */
function unmountCurrent() {
  const r = S.route; if (!r) return;
  try { r.v.unmount?.(); } catch (e) { console.error(e); }
}
function setCrumb(title, m) {
  const c = $('#crumb');
  $('#searchBar').hidden = !!title; $('#vhead').hidden = !title;   // launcher: search box on top; views: back + title
  if (!title) { c.innerHTML = ''; return; }
  c.innerHTML = `${tile(m?.icon, m?.color)}<span>${esc(title)}</span>`;
}
function open(pid, view = 'main', params = {}, opts = {}) {
  const def = S.defs[pid], v = def?.views?.[view];
  if (!v) { toast(def ? `“${pid}” has no view “${view}”` : `Plugin “${pid}” isn't available`); return false; }
  closeMenu(); unmountCurrent();
  S.route = {pid, view, def, v, params}; S.entry = !!opts.entry;
  $('#launcher').classList.remove('on');
  const host = $('#host'); host.innerHTML = ''; host.className = 'view on'; host.dataset.plugin = pid;
  setCrumb(v.title || def.manifest?.name || pid, def.manifest);
  status(''); footer(null); enter(host);
  try { v.mount(host, params || {}); }
  catch (e) { console.error(e); host.append(h('div', {class: 'pad'}, h('div', {class: 'err', text: `This view crashed: ${e.message}`}))); }
  return true;
}
function home(opts = {}) {
  closeMenu(); unmountCurrent();
  const fromView = !!S.route && !opts.quiet;   // quiet: the window is about to appear with its own opening animation
  S.route = null; S.entry = false;
  S.animRows = fromView;   // coming back from a view: the list settles in once (never while typing)
  const host = $('#host'); host.className = 'view'; host.innerHTML = ''; delete host.dataset.plugin;
  $('#launcher').classList.add('on'); setCrumb(null); status('');
  if (fromView) enter($('#launcher'));
  if (opts.reset) $('#q').value = '';
  renderResults(); launcherFooter(); focusSearch();
}
function escapeView() { home({reset: S.entry}); }   // back to the launcher first (empty search when we came from a selection), Esc there closes Bär
function hideWindow() {
  closeMenu();
  try { S.route?.v.onHide?.(); } catch (e) { console.error(e); }
  api().hide();
}
function focusSearch() { const q = $('#q'); q.focus(); q.select(); }

/* ---------- footer ---------- */
function footer(actions, left) {
  if (!actions) actions = [{label: 'Back', keys: 'Esc', run: escapeView}];
  S.footer = actions;
  const r = S.route;
  $('#footLeft').innerHTML = left ?? (r ? `<span class="crumb-mini">${tile(r.def.manifest?.icon, r.def.manifest?.color, 'sm')}${esc(r.def.manifest?.name || r.pid)}</span>` : '');
  const box = $('#footActions'); box.innerHTML = '';
  actions.forEach((a, i) => {
    if (a === '|') { box.append(h('span', {class: 'fsep'})); return; }
    if (i && actions[i - 1] !== '|') box.append(h('span', {class: 'fsep'}));
    box.append(h('button', {class: 'fbtn' + (a.primary ? ' primary' : ''), disabled: !!a.disabled, title: a.title || '',
      html: `${a.icon ? icon(a.icon) : ''}<span>${esc(a.label)}</span>${a.keys ? kbd(a.keys) : ''}`,
      onclick: () => { try { a.run?.(); } catch (e) { toast(e.message); } }}));
  });
}
function launcherFooter() {
  const it = S.items[S.sel], slash = $('#q').value.startsWith('/');
  footer([
    {label: it?.actionLabel || 'Open', keys: '↵', primary: true, run: () => runItem(S.items[S.sel])},
    it?.complete ? {label: 'Complete', keys: 'Tab', run: () => setQuery(it.complete)}
      : slash ? null : {label: 'Ask AI', keys: 'Tab', run: () => askAI($('#q').value.trim())},
    {label: 'Actions', keys: 'Ctrl K', run: () => openItemMenu()},
  ].filter(Boolean), slash ? `<span>${kbd('/')}</span><span>command mode</span>` : `<span>${kbd('↑')}${kbd('↓')}</span><span>navigate · ${kbd('/')} commands</span>`);
}
function setQuery(v) {
  const q = $('#q'); q.value = v; q.focus(); q.setSelectionRange(v.length, v.length); renderResults();
}

/* ---------- usage ranking ---------- */
const HALF_LIFE = 14 * 86400;
function frecency(key) {
  const u = key && S.usage[key];
  return u ? u.score * 0.5 ** ((Date.now() / 1000 - u.last) / HALF_LIFE) : 0;
}
const usageBoost = key => Math.min(45, 18 * Math.log2(1 + frecency(key)));   // used 1x ≈ +18, 3x ≈ +36, cap +45
function recordUse(key) {
  if (!key || key === 'core:ask' || S.cfg?.launcher?.learn === false) return;
  const now = Date.now() / 1000, u = S.usage[key] || {score: 0, n: 0, last: now};
  S.usage[key] = {score: u.score * 0.5 ** ((now - u.last) / HALF_LIFE) + 1, n: u.n + 1, last: now};
  api().usage_hit(key);
}

/* ---------- launcher ---------- */
function score(q, text) {
  if (!text) return 0;
  q = q.toLowerCase(); text = String(text).toLowerCase();
  const i = text.indexOf(q);
  if (i === 0) return 100 - text.length * 0.1;
  if (i > 0) return (/[\s\-_:/.]/.test(text[i - 1]) ? 80 : 60) - text.length * 0.1;
  let ti = 0, s = 0, last = -2;
  for (const ch of q) {
    if (ch === ' ') continue;
    const j = text.indexOf(ch, ti); if (j < 0) return 0;
    s += j === last + 1 ? 3 : 1; if (j === 0 || /[\s\-_]/.test(text[j - 1])) s += 2;
    last = j; ti = j + 1;
  }
  if (s < q.replace(/ /g, '').length * 2) return 0;   // letters scattered across the text: not a real match
  return 20 + s - text.length * 0.05;
}
function allCommands() {
  const out = [];
  for (const [pid, d] of Object.entries(S.defs)) for (const c of d.commands || []) {
    out.push({...c, key: `${pid}:${c.id}`, pid, icon: c.icon || d.manifest?.icon, color: c.color || d.manifest?.color,
      badge: c.badge ?? (c.title.startsWith(d.manifest?.name || pid) ? 'Command' : (d.manifest?.name || pid)), kind: 'command'});
  }
  return out.sort((a, b) => (a.pid === 'settings') - (b.pid === 'settings'));
}
function askItem(q) {
  return {key: 'core:ask', title: q ? `Ask AI: “${q.length > 60 ? q.slice(0, 60) + '…' : q}”` : 'Ask AI', subtitle: 'Opens AI chat with your question',
    icon: 'sparkle', badge: 'Tab', actionLabel: 'Ask', run: () => askAI(q)};
}
function askAI(q) {
  if (S.defs.chat) open('chat', 'main', {prompt: q || '', fresh: !!q});
  else toast('The AI Chat plugin is disabled (Settings → Plugins).');
}
/* ---------- / commands ---------- */
function slashEntries() {
  const out = [], seen = new Set();
  for (const [pid, d] of Object.entries(S.defs)) {
    const base = {pid, icon: d.manifest?.icon, color: d.manifest?.color, badge: d.manifest?.name || pid};
    for (const s of d.slash || []) out.push({...base, ...s});
    for (const c of d.commands || []) if (c.slash) out.push({...base, icon: c.icon || base.icon, name: c.slash, aliases: c.slashAliases || [],
      description: c.subtitle || c.title, run: () => runItem({...c, pid})});
  }
  return out.filter(e => e.name && !seen.has(e.name) && seen.add(e.name));
}
async function slashSections(q, seq) {
  const m = /^\/(\S*)(\s+([\s\S]*))?$/.exec(q);
  const name = (m?.[1] || '').toLowerCase(), hasArg = !!m?.[2], arg = m?.[3] || '';
  const all = slashEntries();
  const exact = all.find(e => e.name === name || (e.aliases || []).includes(name));
  const listItem = e => ({key: `slash:${e.name}`, title: `/${e.name}${e.args ? ' ' + e.args : ''}`, icon: e.icon, color: e.color, badge: e.badge,
    subtitle: e.description + ((e.aliases || []).length ? `  ·  also /${e.aliases.join(' /')}` : ''),
    complete: `/${e.name} `, actionLabel: e.args ? 'Continue' : 'Run',
    run: () => (e.args ? setQuery(`/${e.name} `) : e.run?.(''))});
  if (!hasArg) {
    let list = all.map(e => ({e, s: name ? Math.max(score(name, e.name), ...(e.aliases || []).map(a => score(name, a) * 0.95)) : 1}))
      .filter(x => x.s > 0);
    if (name) list.sort((a, b) => b.s - a.s); else list.sort((a, b) => a.e.name.localeCompare(b.e.name));
    if (exact) list = [{e: exact}, ...list.filter(x => x.e !== exact)];
    const items = list.map(x => listItem(x.e));
    return [{title: 'Commands', items: items.length ? items : [{title: `No command “/${name}”`, subtitle: 'Press Backspace to see all commands', icon: 'info', run: () => setQuery('/')}]}];
  }
  if (!exact) return [{title: null, items: [{title: `Unknown command /${name}`, subtitle: 'Type / to see all commands', icon: 'info', run: () => setQuery('/')}]}];
  let items = [];
  if (exact.suggest) { try { items = (await exact.suggest(arg.trim(), arg)) || []; } catch (e) { items = [{title: e.message, icon: 'info'}]; } }
  if (seq !== searchSeq) return null;
  if (!items.length && exact.run) items = [{title: exact.label ? exact.label(arg.trim()) : `/${exact.name} ${arg}`.trim(), subtitle: exact.description, actionLabel: 'Run', run: () => exact.run(arg.trim())}];
  return [{title: `/${exact.name}${exact.args ? ' ' + exact.args : ''}`, items: items.map(it => ({icon: exact.icon, color: exact.color, ...it}))}];
}

async function renderResults() {
  if (!S.cfg) return;
  const raw = $('#q').value, q = raw.trim(), seq = ++searchSeq;
  let sections = [];
  if (raw.startsWith('/')) {
    sections = await bear.wait(slashSections(raw, seq));
    if (!sections || seq !== searchSeq) return;
    drawResults(sections); return;
  }
  if (!q) {
    const cmds = allCommands();
    const favs = (S.cfg.favorites || []).map(k => cmds.find(c => c.key === k)).filter(Boolean);
    if (S.clipImage && S.defs.chat) sections.push({title: 'Clipboard', items: [{key: 'core:img', title: 'Ask AI about the image in your clipboard', subtitle: 'Attaches it to a new chat (needs a vision model)', icon: 'image', color: '#4f8cff', badge: 'Image', actionLabel: 'Ask', run: () => open('chat', 'main', {clipboardImage: true, fresh: true})}]});
    sections.push({title: 'Favorites', chips: favs});
    for (const d of Object.values(S.defs)) {
      if (typeof d.home !== 'function') continue;
      try { for (const sec of d.home() || []) sections.push({title: sec.title, items: (sec.items || []).map(it => ({icon: d.manifest?.icon, color: d.manifest?.color, pid: d.id, ...it}))}); }
      catch (e) { console.error(e); }
    }
    sections.push({title: 'Commands', items: cmds.filter(c => !c.hidden)});
  } else {
    // Fast first: draw what the plugins returned within ~150 ms, add slower results as they arrive.
    // A slow provider (mail, network) never holds back apps and files; the bear looks around while it works.
    const provs = Object.values(S.defs).filter(d => typeof d.search === 'function');
    const res = new Array(provs.length);   // undefined = still searching
    let drawn = false, later = 0;
    const draw = keep => { if (seq === searchSeq) drawResults(querySections(q, provs, res), keep); };
    const all = Promise.all(provs.map((d, i) => Promise.resolve().then(() => d.search(q))
      .then(r => r || [], e => { console.error(e); return []; })
      .then(r => { res[i] = r; if (drawn) { clearTimeout(later); later = setTimeout(() => draw(true), 30); } })));   // batch close arrivals
    bear.wait(all);
    await Promise.race([all, new Promise(r => setTimeout(r, 150))]);
    if (seq !== searchSeq) return;  // a newer keystroke already rendered
    drawn = true; draw(false); return;
  }
  drawResults(sections);
}
function querySections(q, provs, res) {
  const found = [];
  res.forEach((arr, i) => (arr || []).forEach(it => found.push({icon: provs[i].manifest?.icon, color: provs[i].manifest?.color,
    badge: provs[i].manifest?.name, pid: provs[i].id, ...it, score: it.score ?? 50})));
  for (const c of allCommands()) {
    const s = Math.max(score(q, c.title), score(q, (c.keywords || []).join(' ')) * 0.9, score(q, c.badge) * 0.6);
    if (s > 0) found.push({...c, score: s});
  }
  for (const f of found) f.score += usageBoost(f.key);   // things you open often and recently rise
  found.sort((a, b) => b.score - a.score);
  return [{title: found.length ? 'Results' : null, items: found.slice(0, 40)}, {title: null, items: [askItem(q)]}];
}
const itemId = it => it && (it.key || `${it.pid || ''}|${it.title}`);
/** keep: results arrived late; keep the selected row selected so Enter never jumps to something new. */
function drawResults(sections, keep = false) {
  const prev = keep ? itemId(S.items[S.sel]) : null;
  const before = keep ? new Set(S.items.map(itemId)) : null;   // late results: only the new rows fade in
  const stagger = !keep && S.animRows; S.animRows = false;
  let rowN = 0;
  const box = $('#results'); box.innerHTML = ''; S.items = [];
  for (const sec of sections) {
    if (sec.chips) {
      if (!sec.chips.length) continue;
      box.append(h('div', {class: 'sec', text: sec.title}));
      box.append(h('div', {class: 'favs'}, sec.chips.map(c => h('button', {class: 'fav', title: c.subtitle || '',
        html: `${tile(c.icon, c.color, 'sm')}<span>${esc(c.title)}</span>`, onclick: () => runItem(c)}))));
      continue;
    }
    if (!sec.items.length) continue;
    if (sec.title) box.append(h('div', {class: 'sec', text: sec.title}));
    for (const it of sec.items) {
      const idx = S.items.length; S.items.push(it);
      const fav = it.key && (S.cfg.favorites || []).includes(it.key);
      const anim = (stagger && rowN < 10) || (before && !before.has(itemId(it)));
      const delay = stagger ? `${rowN * 14}ms` : '0ms'; rowN++;
      box.append(h('div', {class: 'row' + (it.big ? ' big' : '') + (anim ? ' in' : ''), 'data-i': idx, style: anim ? {'--d': delay} : null,
        html: `${tile(it.icon, it.color)}<div class="txt"><div class="t">${esc(it.title)}</div>${it.subtitle ? `<div class="s">${esc(it.subtitle)}</div>` : ''}</div>${fav ? `<span class="star">${icon('star')}</span>` : ''}${it.badge ? `<span class="badge">${esc(it.badge)}</span>` : ''}`,
        onclick: () => { S.sel = idx; runItem(it); },
        onmousemove: () => { if (S.sel !== idx) { S.sel = idx; highlight(false); } }}));
    }
  }
  S.sel = 0;
  if (prev) { const i = S.items.findIndex(it => itemId(it) === prev); if (i >= 0) S.sel = i; }
  highlight(!keep);
}
function highlight(scroll = true) {
  $$('#results .row').forEach(r => r.classList.toggle('sel', +r.dataset.i === S.sel));
  if (scroll) $(`#results .row[data-i="${S.sel}"]`)?.scrollIntoView({block: 'nearest'});
  if (!S.route) launcherFooter();
}
function runItem(it) {
  if (!it) return;
  recordUse(it.key);
  if (it.key !== 'core:ask' && it.title && baer.memory.enabled()) {   // one short line for the AI memory's "recent actions"
    const from = it.badge && !/^(Tab|Command)$/.test(it.badge) ? ` (${it.badge})` : '';
    api().memory_action(`Opened “${String(it.title).slice(0, 80)}”${from}`);
  }
  try {
    if (it.run) it.run({query: $('#q').value.trim()});
    else if (it.view) open(it.pid, it.view, it.params || {});
  } catch (e) { console.error(e); toast(e.message); }
}

/* ---------- action menu (Ctrl K) ---------- */
function openMenu(actions, title) {
  actions = actions.filter(Boolean); if (!actions.length) return;
  S.menu = {actions, sel: 0};
  const m = $('#menu');
  m.innerHTML = (title ? `<div class="mh">${esc(title)}</div>` : '') + actions.map((a, i) =>
    `<div class="mi${a.danger ? ' danger' : ''}" data-i="${i}">${a.icon ? icon(a.icon) : icon('bolt')}<span>${esc(a.title)}</span>${a.keys ? kbd(a.keys) : ''}</div>`).join('');
  m.hidden = false;
  $$('.mi', m).forEach(el => {
    el.onclick = () => runMenu(+el.dataset.i);
    el.onmousemove = () => { S.menu.sel = +el.dataset.i; menuSel(); };
  });
  menuSel();
}
function menuSel() { $$('#menu .mi').forEach(el => el.classList.toggle('sel', +el.dataset.i === S.menu.sel)); $(`#menu .mi[data-i="${S.menu.sel}"]`)?.scrollIntoView({block: 'nearest'}); }
function closeMenu() { if (!S.menu) return; S.menu = null; $('#menu').hidden = true; }
function runMenu(i) { const a = S.menu?.actions[i]; closeMenu(); try { a?.run?.(); } catch (e) { toast(e.message); } }
function openItemMenu() {
  const it = S.items[S.sel]; if (!it) return;
  const acts = [{title: it.actionLabel || 'Open', keys: '↵', icon: 'enter', run: () => runItem(it)},
    ...(it.actions || []).map((a, i) => (i === 0 && !a.keys ? {...a, keys: 'Ctrl ↵'} : a))];
  if (it.key && it.kind === 'command') {
    const favs = S.cfg.favorites || [], on = favs.includes(it.key);
    acts.push({title: on ? 'Remove from favorites' : 'Add to favorites', icon: 'star', run: () => {
      const next = on ? favs.filter(k => k !== it.key) : [...favs, it.key];
      saveConfig({...S.cfg, favorites: next}).then(ok => ok && renderResults());
    }});
  }
  openMenu(acts, it.title);
}

/* ---------- config ---------- */
async function saveConfig(next) {
  const r = await api().save_config(next);
  if (!r || !r.ok) { toast(r?.error || 'Could not save settings'); return false; }
  S.cfg = next; applyTheme(); return true;
}

/* ---------- keyboard ---------- */
document.addEventListener('keydown', e => {
  const k = e.key;
  if (S.menu) {
    e.preventDefault();
    if (k === 'Escape' || (e.ctrlKey && k.toLowerCase() === 'k')) closeMenu();
    else if (k === 'ArrowDown') { S.menu.sel = (S.menu.sel + 1) % S.menu.actions.length; menuSel(); }
    else if (k === 'ArrowUp') { S.menu.sel = (S.menu.sel - 1 + S.menu.actions.length) % S.menu.actions.length; menuSel(); }
    else if (k === 'Enter') runMenu(S.menu.sel);
    return;
  }
  if (e.ctrlKey && k === ',') { e.preventDefault(); open('settings'); return; }
  if (S.route) {
    let handled = false;
    try { handled = S.route.v.onKey?.(e) === true; } catch (err) { console.error(err); }
    if (handled) { e.preventDefault(); return; }
    if (e.defaultPrevented) return;
    if (k === 'Escape') { e.preventDefault(); escapeView(); }
    else if (e.ctrlKey && k.toLowerCase() === 'k') {
      e.preventDefault();
      openMenu(S.footer.filter(a => a !== '|' && !a.disabled).map(a => ({title: a.label, keys: a.keys, icon: a.icon, run: a.run})), 'Actions');
    }
    return;
  }
  // launcher
  const q = $('#q');
  if (k === 'ArrowDown' || k === 'ArrowUp') {
    e.preventDefault(); if (!S.items.length) return;
    S.sel = (S.sel + (k === 'ArrowDown' ? 1 : -1) + S.items.length) % S.items.length; highlight();
  } else if (k === 'Enter' && e.ctrlKey) { e.preventDefault(); const a = S.items[S.sel]?.actions?.[0]; if (a) { try { a.run(); } catch (err) { toast(err.message); } } }
  else if (k === 'Enter') { e.preventDefault(); runItem(S.items[S.sel]); }
  else if (k === 'Tab') {
    e.preventDefault();
    const it = S.items[S.sel];
    if (it?.complete) setQuery(it.complete);
    else if (!q.value.startsWith('/')) askAI(q.value.trim());
  }
  else if (e.ctrlKey && k.toLowerCase() === 'k') { e.preventDefault(); openItemMenu(); }
  else if (k === 'Escape') { e.preventDefault(); if (q.value) { q.value = ''; renderResults(); } else hideWindow(); }
  else if (document.activeElement !== q && k.length === 1 && !e.ctrlKey && !e.altKey) q.focus();
});
$('#q').addEventListener('input', () => renderResults());
document.addEventListener('click', e => {
  if (S.menu && !e.target.closest('#menu') && !e.target.closest('.fbtn')) closeMenu();
  const cp = e.target.closest('.md pre .cpy');
  if (cp) { api().copy(cp.parentElement.querySelector('code').textContent, null, false); toast('Copied'); }
  const a = e.target.closest('a[data-url]');
  if (a) { e.preventDefault(); api().open_url(a.dataset.url); }
});

/* ---------- settings (a core view) ---------- */
const ACCENTS = ['#0078d4', '#3794ff', '#7c6cff', '#16a085', '#3fb950', '#d29922', '#c4314b', '#6e6e6e'];
const PRESETS = [
  ['OpenAI', 'https://api.openai.com/v1', 'gpt-4o-mini'],
  ['Anthropic (OpenAI-compatible endpoint)', 'https://api.anthropic.com/v1', 'claude-haiku-5-5'],
  ['OpenRouter', 'https://openrouter.ai/api/v1', 'openai/gpt-4o-mini'],
  ['Google Gemini', 'https://generativelanguage.googleapis.com/v1beta/openai', 'gemini-2.5-flash'],
  ['Groq', 'https://api.groq.com/openai/v1', 'llama-3.3-70b-versatile'],
  ['Mistral', 'https://api.mistral.ai/v1', 'mistral-small-latest'],
  ['Ollama (local)', 'http://localhost:11434/v1', 'llama3.2'],
  ['LM Studio (local)', 'http://localhost:1234/v1', 'local-model'],
];
const ui = {
  /** A standard loading block: the bear looking around, plus a short text. */
  loading(text = 'Loading…') {
    return h('div', {class: 'loading', html: `${BEAR.replace('class="bear"', `class="bear${bear.on() ? ' look' : ''}"`)}<span>${esc(text)}</span>`});
  },
  field(label, control, hint) { return h('label', {class: 'field'}, h('span', {class: 'fl', text: label}), control, hint ? h('small', {text: hint}) : null); },
  input(obj, key, o = {}) {
    return h('input', {type: o.type || 'text', value: obj[key] ?? '', placeholder: o.placeholder || '', spellcheck: false,
      oninput: e => { let v = e.target.value; if (o.num) v = v.trim() === '' ? null : Number(v); obj[key] = v; o.onchange?.(v); }});
  },
  textarea(obj, key, o = {}) {
    return h('textarea', {value: obj[key] ?? '', placeholder: o.placeholder || '', rows: o.rows || 3, spellcheck: false,
      oninput: e => { obj[key] = e.target.value; o.onchange?.(e.target.value); }});
  },
  toggle(obj, key, o = {}) {
    return h('input', {type: 'checkbox', class: o.check ? '' : 'switch', checked: o.invert ? obj[key] === false : obj[key] !== false && !!(obj[key] ?? o.def ?? false),
      onchange: e => { obj[key] = o.invert ? !e.target.checked : e.target.checked; o.onchange?.(obj[key]); }});
  },
  check(label, hint, control) {
    return h('label', {class: 'check'}, control, h('span', {class: 'ct'}, h('span', {text: label}), hint ? h('small', {text: hint}) : null));
  },
  select(obj, key, options, o = {}) {
    const s = h('select', {onchange: e => { obj[key] = e.target.value; o.onchange?.(e.target.value); }});
    for (const opt of options) { const [v, l] = Array.isArray(opt) ? opt : [opt, opt]; s.append(h('option', {value: v, text: l, selected: String(obj[key]) === String(v)})); }
    return s;
  },
  seg(obj, key, options, onchange) {
    const box = h('div', {class: 'seg'});
    const draw = () => { box.innerHTML = ''; for (const [v, l] of options) box.append(h('button', {class: obj[key] === v ? 'on' : '', text: l, type: 'button', onclick: () => { obj[key] = v; draw(); onchange?.(v); }})); };
    draw(); return box;
  },
  /** Build a form from a plugin-style settings schema: [{key,label,type,default,options,description,placeholder}] */
  form(schema, obj) {
    const box = h('div', {class: 'stack'});
    for (const f of schema || []) {
      if (!f || !f.key) continue;
      if (obj[f.key] === undefined) obj[f.key] = f.default;
      const t = f.type || 'text';
      if (t === 'toggle' || t === 'checkbox') box.append(ui.check(f.label || f.key, f.description, ui.toggle(obj, f.key, {check: t === 'checkbox'})));
      else if (t === 'select') box.append(ui.field(f.label || f.key, ui.select(obj, f.key, f.options || []), f.description));
      else if (t === 'textarea') box.append(ui.field(f.label || f.key, ui.textarea(obj, f.key, {placeholder: f.placeholder, rows: f.rows}), f.description));
      else box.append(ui.field(f.label || f.key, ui.input(obj, f.key, {type: t === 'password' ? 'password' : t === 'number' ? 'number' : 'text', num: t === 'number', placeholder: f.placeholder}), f.description));
    }
    return box;
  },
};

function settingsView() {
  let draft, nav, pane, cur = 'general', saved = false, jsonErr = false;
  const SECTIONS = [['general', 'General', 'gear'], ['ai', 'AI provider', 'sparkle'], ['prompts', 'Writer prompts', 'pen'],
    ['history', 'History & usage', 'clock'], ['plugins', 'Plugins', 'plug'], ['about', 'About', 'info']];
  const draw = () => {
    nav.innerHTML = '';
    for (const [k, t, i] of SECTIONS) nav.append(h('button', {class: k === cur ? 'on' : '', html: `${icon(i)}<span>${t}</span>`, onclick: () => { cur = k; draw(); }}));
    pane.innerHTML = ''; pane.scrollTop = 0; PANES[cur](pane); enter(pane);
  };
  const PANES = {
    general(p) {
      p.append(h('h2', {text: 'General'}),
        ui.field('Hotkey', ui.input(draft, 'hotkey', {placeholder: 'ctrl+alt+space'}),
          'With text selected it opens the Writer, otherwise the launcher. Examples: ctrl+alt+space, ctrl+shift+q, win+f2.'),
        ui.field('Theme', ui.seg(draft, 'theme', [['dark', 'Dark'], ['light', 'Light'], ['system', 'System']], () => applyTheme(draft))),
        ui.field('Accent colour', (() => {
          const box = h('div', {class: 'swatches'});
          const drawS = () => { box.innerHTML = ''; for (const c of ACCENTS) box.append(h('button', {class: 'swatch' + (draft.accent === c ? ' on' : ''), style: {'--c': c}, title: c, type: 'button', onclick: () => { draft.accent = c; applyTheme(draft); drawS(); }})); };
          drawS(); return box;
        })()));
      draft.launcher = draft.launcher || {};
      if (!draft.launcher.position) draft.launcher.position = 'center';
      p.append(h('div', {class: 'group'}, h('div', {class: 'label', text: 'Launcher'}),
        ui.field('Where Bär opens when nothing is selected', ui.seg(draft.launcher, 'position', [['center', 'Centre of the screen'], ['mouse', 'Next to the mouse']])),
        h('div', {class: 'hint', text: 'With text selected, the Writer always opens next to the mouse so it stays close to your text.'}),
        ui.check('Opening animation', 'The search box appears first, then the results and the bottom bar fade in (about 1 second). Off also when Windows "Animation effects" are off.',
          ui.toggle(draft.launcher, 'animate', {check: true, def: true})),
        ui.check('Subtle animations', 'Views slide in a few pixels, lists settle in when you come back, menus and hovers ease. Very short and light (no effect on typing). Off also when Windows "Animation effects" are off.',
          ui.toggle(draft.launcher, 'motion', {check: true, def: true, onchange: v => document.documentElement.classList.toggle('motion', v)})),
        ui.check('Animated bear', 'Now and then the bear blinks or tilts its head a little, and it breathes while the AI is working. Off also when Windows "Animation effects" are off.',
          ui.toggle(draft.launcher, 'bear', {check: true, def: true})),
        ui.check('Rank things I use often higher', 'Apps, files, folders, notes and commands you open through Bär rise in search results. Older use fades out over about two weeks. Stored only on this PC (usage.json).',
          ui.toggle(draft.launcher, 'learn', {check: true, def: true})),
        h('div', {class: 'row-flex'}, h('button', {class: 'btn sm', type: 'button', html: `${icon('refresh')}<span>Reset ranking</span>`,
          onclick: async () => { await api().usage_reset(); S.usage = {}; toast('Usage ranking reset'); }}))));
    },
    ai(p) {
      const pr = draft.provider;
      const preset = h('select', {onchange: e => { const x = PRESETS[+e.target.value]; if (x) { pr.base_url = x[1]; pr.model = x[2]; draw(); } }},
        h('option', {value: '', text: 'Choose a preset…'}), PRESETS.map((x, i) => h('option', {value: String(i), text: x[0]})));
      const extra = h('textarea', {rows: 3, spellcheck: false, placeholder: '{"reasoning_effort": "none"}', value: pr.extra ? JSON.stringify(pr.extra, null, 2) : '',
        oninput: e => {
          const v = e.target.value.trim(); jsonErr = false; e.target.classList.remove('invalid');
          if (!v) { delete pr.extra; return; }
          try { const o = JSON.parse(v); if (typeof o !== 'object' || Array.isArray(o)) throw 0; pr.extra = o; }
          catch { jsonErr = true; e.target.classList.add('invalid'); }
        }});
      const out = h('div', {class: 'hint'});
      const test = h('button', {class: 'btn sm', type: 'button', html: `${icon('bolt')}<span>Test connection</span>`, onclick: async () => {
        out.textContent = 'Testing…'; out.style.color = '';
        const t0 = performance.now();
        try {
          const r = baer.ai.stream({chat: true, provider: {...pr}, meta: {plugin: 'settings', action: 'Connection test', nolog: true},
            messages: [{role: 'user', content: 'Reply with the single word OK.'}]});
          const res = await r.promise;
          out.textContent = `✓ ${pr.model} answered “${(res.text || '').trim().slice(0, 40)}” in ${Math.round(performance.now() - t0)} ms · tokens ${res.usage?.estimated ? '≈ estimated' : 'reported by provider'}`;
          out.style.color = 'var(--ok)';
        } catch (e) { out.textContent = e.message; out.style.color = 'var(--bad)'; }
      }});
      p.append(h('h2', {text: 'AI provider'}), h('div', {class: 'hint', text: 'Any OpenAI-compatible /chat/completions API, cloud or local.'}),
        ui.field('Preset', preset),
        ui.field('Base URL', ui.input(pr, 'base_url')),
        h('div', {class: 'grid2'}, ui.field('API key', ui.input(pr, 'api_key', {type: 'password', placeholder: 'Not needed for local models'})), ui.field('Model', ui.input(pr, 'model'))),
        h('div', {class: 'grid2'}, ui.field('Temperature', ui.input(pr, 'temperature', {num: true, placeholder: 'Provider default'})), h('div')),
        ui.check('Ask the provider for token usage', 'Uses stream_options. If a provider rejects it, Bär retries without it and estimates tokens instead.', ui.toggle(pr, 'stream_usage', {def: true})),
        ui.field('Extra request fields (JSON)', extra, 'Merged into every request. Example for Ollama: {"reasoning_effort": "none"}'),
        h('div', {class: 'row-flex'}, test, out));
      draft.experimental = draft.experimental || {};
      const tools = baer.tools.list();
      p.append(h('div', {class: 'group'},
        h('div', {class: 'label'}, 'Experimental', h('span', {class: 'badge acc', text: 'Beta'})),
        ui.check('Let AI Chat use tools', 'The model may answer with a tool call instead of text, e.g. open a folder, list files, calculate or run a launcher command. The model must support tool calling (OpenAI, Anthropic, Gemini, Groq, Mistral and many Ollama models do). Tools that start programs or type into other apps always ask first.',
          ui.toggle(draft.experimental, 'tools', {check: true})),
        h('details', {}, h('summary', {text: `${tools.length} tools available`}),
          h('div', {class: 'hint', html: tools.map(t => `<code class="mono">${esc(t.name)}</code> ${esc(typeof t.description === 'function' ? t.description() : t.description || '')}`).join('<br>')})),
        ui.check('Memory', 'AI Chat remembers short, lasting points about you (it saves them itself, or you add them) and sees your last few actions in Bär as one-line summaries, never their content. Stored only on this PC (memory.json); sent to your AI provider with each chat message. Works best with models that support tool calling; others still see what is remembered.',
          ui.toggle(draft.experimental, 'memory', {check: true})),
        (() => {
          draft.memory = draft.memory || {};
          if (draft.memory.actions == null) draft.memory.actions = 6;
          return h('div', {class: 'grid2'},
            ui.field('Recent actions the AI sees', ui.input(draft.memory, 'actions', {type: 'number', num: true, placeholder: '6'}), '0 = none. Bär keeps the last 40.'),
            h('div', {class: 'row-flex', style: {alignSelf: 'end'}}, S.defs.memory ? h('button', {class: 'btn sm', type: 'button', html: `${icon('chip')}<span>Open memory</span>`, onclick: () => open('memory')}) : null));
        })()));
    },
    prompts(p) {
      const list = h('div', {class: 'stack'});
      const drawList = () => {
        list.innerHTML = '';
        draft.prompts.forEach((pr, i) => {
          const tools = h('div', {class: 'tools'},
            h('button', {class: 'ib', title: 'Move up', html: icon('up'), type: 'button', disabled: i === 0, onclick: () => { draft.prompts.splice(i - 1, 0, draft.prompts.splice(i, 1)[0]); drawList(); }}),
            h('button', {class: 'ib', title: 'Move down', html: icon('down'), type: 'button', disabled: i === draft.prompts.length - 1, onclick: () => { draft.prompts.splice(i + 1, 0, draft.prompts.splice(i, 1)[0]); drawList(); }}),
            h('button', {class: 'ib x', title: 'Remove', html: icon('trash'), type: 'button', onclick: () => { draft.prompts.splice(i, 1); drawList(); }}));
          const ic = ui.input(pr, 'icon', {placeholder: '★'}); ic.className = 'icon'; ic.maxLength = 2;
          const ta = ui.textarea(pr, 'prompt', {placeholder: 'System prompt: what should the model do with the selected text?'});
          list.append(h('div', {class: 'prow'}, ic, ui.input(pr, 'name', {placeholder: 'Name'}), tools, ta));
        });
      };
      drawList();
      p.append(h('div', {class: 'label'}, h('h2', {text: 'Writer prompts', style: {textTransform: 'none', letterSpacing: '0', fontSize: '16px', color: 'var(--text)'}}),
        h('button', {class: 'btn sm', type: 'button', html: `${icon('plus')}<span>Add prompt</span>`, onclick: () => { draft.prompts.push({icon: '', name: '', prompt: ''}); drawList(); list.lastChild?.querySelectorAll('input')[1]?.focus(); }})),
        h('div', {class: 'hint', text: 'The first nine get the number keys 1–9 in the Writer. Empty prompts are dropped when you save.'}), list);
    },
    history(p) {
      draft.history = draft.history || {};
      p.append(h('h2', {text: 'History & usage'}),
        h('div', {class: 'hint', text: 'Every AI request is logged locally with model, tokens and timing. Nothing leaves your PC.'}),
        ui.field('What to log', ui.seg(draft.history, 'level', [['off', 'Off'], ['metadata', 'Metadata only'], ['full', 'Full text']])),
        h('div', {class: 'hint', text: '“Full text” also stores the text you sent and the answer. It can include anything you select, so keep it on metadata if you work with sensitive content.'}),
        h('div', {class: 'grid2'}, ui.field('Keep the newest', ui.input(draft.history, 'max_entries', {type: 'number', num: true, placeholder: '5000'}), 'requests'), h('div')),
        h('div', {class: 'row-flex'},
          S.defs.history ? h('button', {class: 'btn sm', type: 'button', html: `${icon('clock')}<span>Open history</span>`, onclick: () => open('history')}) : null,
          h('button', {class: 'btn sm', type: 'button', html: `${icon('folder')}<span>Show file</span>`, onclick: () => api().open_path(S.paths.history || S.paths.data, true)})));
    },
    plugins(p) {
      const name = h('input', {placeholder: 'New plugin name, e.g. “Mail check”'});
      const create = async () => {
        const r = await api().create_plugin(name.value.trim() || 'My tool');
        if (!r.ok) return toast(r.error);
        toast('Plugin created. Its folder is open; edit view.js and main.py, then Reload.', 5000);
        await reloadPlugins(); draw();
      };
      p.append(h('h2', {text: 'Plugins'}),
        h('div', {class: 'hint', text: 'Every tool in Bär is a plugin. Turn them on or off, change their settings, or write your own in JavaScript and Python.'}),
        h('div', {class: 'row-flex'}, name, h('button', {class: 'btn sm primary', type: 'button', html: `${icon('plus')}<span>Create</span>`, onclick: create})),
        h('div', {class: 'row-flex'},
          h('button', {class: 'btn sm', type: 'button', html: `${icon('folder')}<span>Open plugins folder</span>`, onclick: () => api().open_path(S.paths.plugins)}),
          h('button', {class: 'btn sm', type: 'button', html: `${icon('refresh')}<span>Reload plugins</span>`, onclick: async () => { await reloadPlugins(); draw(); toast('Plugins reloaded'); }}),
          h('button', {class: 'btn sm', type: 'button', html: `${icon('note')}<span>Plugin guide</span>`, onclick: () => api().open_path(S.paths.docs)})));
      const ex = h('div', {class: 'group'}, h('div', {class: 'label', text: 'Example plugins'}),
        h('div', {class: 'hint', text: 'Ready-made plugins to use or learn from. Installing copies them into your plugins folder, where you can change them.'}));
      api().list_examples().then(list => {
        for (const x of list || []) ex.append(h('div', {class: 'row-flex'},
          h('div', {class: 'grow', html: `<b>${esc(x.name)}</b><div class="hint">${esc(x.description)}</div>`}),
          x.installed ? h('span', {class: 'badge ok', text: 'Installed'}) : h('button', {class: 'btn sm', type: 'button', html: `${icon('plus')}<span>Install</span>`, onclick: async () => {
            const r = await api().install_example(x.id);
            if (!r.ok) return toast(r.error);
            toast(`${x.name} installed. Turn it on and fill in its settings below.`, 4500); await reloadPlugins(); draw();
          }})));
        if (!(list || []).length) ex.remove();
      });
      p.append(ex);
      draft.plugins = draft.plugins || {};
      for (const [id, m] of Object.entries(S.manifests)) {
        const pc = draft.plugins[id] = draft.plugins[id] || {};
        if (pc.enabled === undefined) pc.enabled = m.enabled_by_default !== false;
        pc.settings = pc.settings || {};
        const err = S.pluginErrors[id];
        const card = h('div', {class: 'group plug'},
          h('div', {class: 'plug-head', html: `${tile(m.icon, m.color, 'lg')}<div class="txt"><div class="t">${esc(m.name || id)} <span class="badge">${m.builtin ? 'Built-in' : 'Yours'}</span>${m.version ? `<span class="faint" style="font-weight:400;font-size:12px">v${esc(m.version)}</span>` : ''}</div><div class="s">${esc(m.description || '')}</div></div>`},
            ui.toggle(pc, 'enabled')),
          err ? h('div', {class: 'err', text: err}) : null,
          (m.settings || []).length ? h('details', {}, h('summary', {text: 'Settings'}), ui.form(m.settings, pc.settings)) : null);
        p.append(card);
      }
    },
    about(p) {
      p.append(h('h2', {text: 'About'}),
        h('div', {class: 'group'},
          h('div', {class: 'row-flex', html: `<span class="crumb"><span class="logo lg">${BEAR}</span></span><div><b>Bär</b> <span class="muted">v${esc(S.version)}</span><div class="hint">Bär finds things for you: apps, files, notes, answers. Select text and press ${kbd(S.cfg.hotkey)} to rewrite it.</div></div>`}),
          ui.field('Settings file', h('div', {class: 'row-flex'}, h('code', {class: 'mono hint grow', text: S.paths.config}), h('button', {class: 'btn sm', type: 'button', html: icon('folder'), title: 'Show in Explorer', onclick: () => api().open_path(S.paths.config, true)}))),
          ui.field('Data folder', h('div', {class: 'row-flex'}, h('code', {class: 'mono hint grow', text: S.paths.data}), h('button', {class: 'btn sm', type: 'button', html: icon('folder'), title: 'Open', onclick: () => api().open_path(S.paths.data)})))),
        h('div', {class: 'row-flex'}, h('button', {class: 'btn danger', type: 'button', html: `${icon('power')}<span>Quit Bär</span>`, onclick: () => api().quit()})));
    },
  };
  const save = async () => {
    if (jsonErr) { cur = 'ai'; draw(); return toast('“Extra request fields” is not valid JSON'); }
    draft.prompts = draft.prompts.map(p => ({icon: (p.icon || '').trim(), name: (p.name || '').trim(), prompt: (p.prompt || '').trim()})).filter(p => p.name && p.prompt);
    if (draft.provider.temperature === '' || Number.isNaN(draft.provider.temperature)) draft.provider.temperature = null;
    const before = JSON.stringify(Object.fromEntries(Object.keys(S.manifests).map(id => [id, S.cfg.plugins?.[id]?.enabled])));
    const after = JSON.stringify(Object.fromEntries(Object.keys(S.manifests).map(id => [id, draft.plugins?.[id]?.enabled])));
    if (!await saveConfig(draft)) return;
    saved = true;
    if (before !== after) await reloadPlugins();
    toast('Settings saved'); home();
  };
  return {
    title: 'Settings',
    mount(el, params) {
      draft = JSON.parse(JSON.stringify(S.cfg)); saved = false; jsonErr = false;
      if (params.section) cur = params.section;
      nav = h('nav', {class: 'snav'}); pane = h('div', {class: 'spane'});
      el.append(h('div', {class: 'settings'}, nav, pane)); draw();
      footer([{label: 'Cancel', keys: 'Esc', run: () => home()}, {label: 'Save', keys: 'Ctrl S', primary: true, run: save}],
        `<span class="muted">${esc(S.paths.config || '')}</span>`);
    },
    unmount() { if (!saved) applyTheme(S.cfg); },
    onKey(e) { if (e.ctrlKey && e.key.toLowerCase() === 's') { save(); return true; } },
  };
}

async function reloadPlugins() {
  const list = await api().reload_plugins();
  const keep = S.route?.pid === 'settings';
  await loadPlugins(list);
  if (!keep && !S.route) renderResults();
}

const CORE_DEFS = {
  settings: {id: 'settings', manifest: {name: 'Settings', icon: 'gear', color: '#8b8b99'},
    commands: [
      {id: 'open', title: 'Settings', subtitle: 'Hotkey, theme, AI provider, prompts, plugins', keywords: ['preferences', 'config', 'options'], view: 'main'},
      {id: 'theme', title: 'Toggle dark / light theme', keywords: ['theme', 'dark', 'light', 'appearance'], icon: 'palette', hidden: true,
        run: () => saveConfig({...S.cfg, theme: (document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark')})},
      {id: 'plugins', title: 'Manage plugins', keywords: ['extensions', 'tools', 'plugin'], icon: 'plug', hidden: true, view: 'main', params: {section: 'plugins'}},
      {id: 'reload', title: 'Reload plugins', keywords: ['refresh', 'plugin'], icon: 'refresh', hidden: true, run: async () => { await reloadPlugins(); toast('Plugins reloaded'); }},
      {id: 'data', title: 'Open Bär data folder', keywords: ['folder', 'config', 'appdata'], icon: 'folder', hidden: true, run: () => api().open_path(S.paths.data)},
      {id: 'quit', title: 'Quit Bär', keywords: ['exit', 'close'], icon: 'power', hidden: true, run: () => api().quit()},
    ].map(c => ({...c, slash: {open: 'settings', theme: 'theme', plugins: 'plugins', reload: 'reload', data: 'data', quit: 'quit'}[c.id]})),
    tools: [
      {name: 'get_current_datetime', description: 'Current local date, time, weekday and time zone.',
        run: () => { const d = new Date(); return {iso: d.toISOString(), local: d.toLocaleString(), weekday: d.toLocaleDateString('en-US', {weekday: 'long'}), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone}; }},
      {name: 'run_launcher_command', description: 'Run one of Bär\'s launcher commands by its exact title (opens tools like the calculator, settings, history).',
        parameters: () => ({type: 'object', properties: {title: {type: 'string', enum: allCommands().map(c => c.title)}}, required: ['title']}),
        run: ({title}) => { const c = allCommands().find(x => x.title.toLowerCase() === String(title || '').toLowerCase()); if (!c) return {error: `No command “${title}”`}; setTimeout(() => runItem(c), 400); return {ok: true, running: c.title}; }},
      {name: 'open_url', description: 'Open a web page (http/https) in the default browser.',
        parameters: {type: 'object', properties: {url: {type: 'string'}}, required: ['url']},
        run: async ({url}) => api().open_url(/^[a-z]+:/i.test(url) ? url : `https://${url}`)},
      {name: 'copy_to_clipboard', description: 'Copy text to the clipboard.',
        parameters: {type: 'object', properties: {text: {type: 'string'}}, required: ['text']},
        run: ({text}) => { api().copy(String(text ?? ''), null, false); return {ok: true}; }},
      {name: 'paste_into_app', description: 'Type/paste text into the application the user was using before opening Bär (hides Bär).',
        parameters: {type: 'object', properties: {text: {type: 'string'}}, required: ['text']}, confirm: true,
        run: ({text}) => { api().paste(String(text ?? ''), null); return {ok: true}; }},
    ],
    views: {main: settingsView()}},
};

/* ---------- AI memory tools (offered to AI Chat while Settings → AI provider → Experimental → Memory is on) ---------- */
const toolSchema = t => ({type: 'function', function: {name: t.name,
  description: typeof t.description === 'function' ? t.description() : (t.description || ''),
  parameters: (typeof t.parameters === 'function' ? t.parameters() : t.parameters) || {type: 'object', properties: {}}}});
const MEMORY_TOOLS = [
  {name: 'remember', description: 'Save one short, lasting fact or preference about the user to your long-term memory (e.g. "Prefers British English", "Works on the brake-test project"). One sentence, no secrets.',
    parameters: {type: 'object', properties: {fact: {type: 'string', description: 'One short sentence'}}, required: ['fact']},
    run: async ({fact}) => { const r = await api().memory_add(String(fact || ''), 'ai'); return r?.ok ? {saved: r.fact.text} : {error: r?.error || 'Could not save'}; }},
  {name: 'forget', description: 'Remove facts from your memory that contain the given words (when the user asks you to forget something or a fact is outdated).',
    parameters: {type: 'object', properties: {text: {type: 'string', description: 'Words the fact contains'}}, required: ['text']},
    run: async ({text}) => { const gone = await api().memory_forget(String(text || '')); return gone?.length ? {forgotten: gone} : {error: 'No matching memory'}; }},
];

/* ---------- public SDK ---------- */
const baer = window.baer = {
  version: 2,
  // helpers
  $, $$, esc, h, icon, tile, kbd, md, ui, icons: ICONS, logo: BEAR,
  // plugins & navigation
  _ctx: makeCtx,
  open: (pid, view = 'main', params = {}) => open(pid, view, params),
  home: () => home({reset: true}), back: () => home(), escape: escapeView, hide: hideWindow,
  footer, status, toast,
  menu: (actions, title) => openMenu(actions, title),
  config: () => S.cfg,
  settings: id => pluginSettings(id),
  get entry() { return S.entry; },
  async call(pid, fn, args) {
    const r = await api().plugin_call(pid, fn, args ?? {});
    if (!r || !r.ok) throw new Error(r?.error || 'Plugin call failed');
    return r.result;
  },
  listen(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); return () => { listeners[ev] = (listeners[ev] || []).filter(f => f !== fn); }; },
  // AI
  ai: {
    /** stream({system, messages, chat, clean, meta:{plugin, action}, onDelta}) -> {id, promise, cancel} */
    stream(o) {
      const id = `r${Date.now().toString(36)}${(ridSeq++).toString(36)}`;
      let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; });
      aiReqs[id] = {onDelta: o.onDelta, resolve, reject};
      bear.track(promise);
      api().ai_start(id, {system: o.system, messages: o.messages || [], chat: !!o.chat, clean: !!o.clean, meta: o.meta || {}, provider: o.provider, tools: o.tools || null, memory: !!o.memory});
      return {id, promise, cancel() { api().ai_cancel(id); const r = aiReqs[id]; if (r) { delete aiReqs[id]; r.resolve({cancelled: true, text: null}); } }};
    },
    async complete(o) { return (await baer.ai.stream(o).promise).text; },
  },
  // tools the AI may call (experimental): plugins declare them in register({tools: [...]})
  tools: {
    enabled: () => !!S.cfg?.experimental?.tools,
    list() {
      const m = new Map();
      for (const d of Object.values(S.defs)) for (const t of d.tools || []) if (t && t.name) m.set(t.name, {...t, pid: d.id});
      if (baer.memory.enabled()) for (const t of MEMORY_TOOLS) m.set(t.name, {...t, pid: 'memory'});
      return [...m.values()];
    },
    get(name) { return baer.tools.list().find(t => t.name === name); },
    schema() { return baer.tools.list().map(toolSchema); },
    needsConfirm(name, args) { const t = baer.tools.get(name); return !!t && (typeof t.confirm === 'function' ? !!t.confirm(args || {}) : !!t.confirm); },
    async run(name, args) {
      const t = baer.tools.get(name);
      if (!t) throw new Error(`Unknown tool “${name}”`);
      return await t.run(args || {});
    },
  },
  // AI memory (experimental): short facts + recent actions, sent with AI Chat requests that pass {memory: true}
  memory: {
    enabled: () => !!S.cfg?.experimental?.memory,
    get: () => api().memory_get(),
    add: (text, source = 'user') => api().memory_add(String(text || ''), source),
    update: (id, text) => api().memory_update(id, String(text || '')),
    remove: id => api().memory_delete(id),
    clear: (what = 'all') => api().memory_clear(what),
    /** One short line for "recent actions" (ignored while memory is off). */
    action: text => { if (baer.memory.enabled()) api().memory_action(String(text || '')); },
    /** Only the remember/forget tools: AI Chat offers these even when general tools are off. */
    schema: () => MEMORY_TOOLS.map(toolSchema),
  },
  search: text => { if (S.route) home(); setQuery(text || ''); },
  /** Shows the small bear in the header until `promise` settles; returns the promise. */
  busy: promise => bear.track(promise),
  // clipboard & target window
  paste: (text, ref) => api().paste(text, ref || null),
  copy: (text, ref, opts = {}) => { api().copy(text, ref || null, opts.hide !== false); if (opts.hide === false) toast(opts.toast || 'Copied'); },
  clipboard: {
    read: () => api().get_clipboard_text(), write: text => api().copy(text, null, false),
    /** The clipboard image as a normalised data URL, or null. */
    async image(maxSide) { const r = await api().get_clipboard_image(); return r && r.ok ? normalizeImage(`data:${r.mime};base64,${r.data}`, maxSide) : null; },
  },
  /** Hides Bär, lets the user snip an area (Win+Shift+S overlay), shows Bär again. Resolves to a data URL or null. */
  async screenshot(maxSide) { const r = await api().screenshot(60); return r && r.ok ? normalizeImage(`data:${r.mime};base64,${r.data}`, maxSide) : null; },
  image: {normalize: normalizeImage},
  time: {parse: parseWhen, label: whenLabel},
  has: pid => !!S.defs[pid],
  /** Windows notification. Clicking it shows Bär and fires plugin.on('notification-click', data) for `pid`. */
  notify: (pid, title, text, data) => api().notify(pid, title, text, data ?? null),
  frecency, recordUse,
  show: () => api().show(),
  score,
  openPath: (path, reveal) => api().open_path(path, !!reveal),
  openUrl: url => api().open_url(url),
  paths: () => S.paths,
  // events from Python
  on(ev, data) {
    if (ev === 'ai') {
      const r = aiReqs[data.id]; if (!r) return;
      if (data.type === 'delta') { try { r.onDelta?.(data.d); } catch (e) { console.error(e); } }
      else if (data.type === 'done') { delete aiReqs[data.id]; r.resolve(data); }
      else if (data.type === 'error') { delete aiReqs[data.id]; r.reject(new Error(data.error)); }
    } else if (ev === 'open') {
      if (!S.cfg) { S.pendingOpen = data; return; }
      onOpen(data);
    } else if (ev === 'navigate') {
      if (S.cfg) { if (S.defs[data.plugin]) open(data.plugin, data.view || 'main', data.params || {}); else home({reset: true}); }
    } else if (ev === 'welcome') toast(`Bär is ready. Select text anywhere and press ${data}, or press it with nothing selected to search.`, 4500);
    else if (ev === 'toast') toast(data, 4000);
    else if (ev === 'config' && data && typeof data === 'object') S.cfg = data;   // Python changed a setting (e.g. clipboard hotkey)
    (listeners[ev] || []).forEach(fn => { try { fn(data); } catch (e) { console.error(e); } });
  },
  focus() {
    playIntro(); bear.idle();
    if (S.route) { try { S.route.v.focus?.(); } catch (e) { console.error(e); } }
    else focusSearch();
  },
  /** Called by Python right before the window is shown: hide the parts that will animate in. */
  introPrep() {
    const sh = $('#shell');
    clearTimeout(playIntro.t); sh.classList.remove('intro', 'intro-prep');
    if (S.cfg?.launcher?.animate === false || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    sh.classList.add('intro-prep');
  },
};

/* opening animation: title bar + search box first, then the content, then the bottom bar (~1 s) */
function playIntro() {
  const sh = $('#shell');
  if (!sh.classList.contains('intro-prep')) return;
  sh.classList.remove('intro-prep');
  void sh.offsetWidth;   // restart the CSS animations
  sh.classList.add('intro');
  clearTimeout(playIntro.t);
  playIntro.t = setTimeout(() => sh.classList.remove('intro'), 1200);
}

window.quill = baer;   // old name: plugins written for Quill keep working

function onOpen(data) {
  closeMenu();
  S.clipImage = !!data.image;
  if (data.text && S.defs.writer) open('writer', 'main', {text: data.text}, {entry: true});
  else { home({reset: true, quiet: true}); if (data.text) { $('#q').value = data.text.slice(0, 200); renderResults(); } }
}

/* ---------- static chrome ---------- */
$('#backBtn').innerHTML = icon('back');
$('#settingsBtn').innerHTML = icon('gear');
$('#searchIco').innerHTML = BEAR;
$('#aiBear').innerHTML = BEAR;

/* ---------- the bear: now and then it blinks or tilts its head a little; breathes while the AI works ----------
   CSS transforms on a small SVG only. Idle moments come from one timer that stops when the window loses focus
   (it hides then) and restarts on the next show; the breathing animation exists only while an AI request runs. */
const bear = {
  busy: 0, slow: 0,
  on: () => S.cfg?.launcher?.bear !== false && !matchMedia('(prefers-reduced-motion: reduce)').matches,
  /** AI requests and baer.busy(): the small header bear shows (breathing, if animations are on). */
  ai(delta) {
    bear.busy = Math.max(0, bear.busy + delta);
    const anim = bear.busy > 0 && bear.on();
    $$('.bear').forEach(b => b.classList.toggle('think', anim));
    $('#aiBear').hidden = bear.busy === 0;
  },
  track(p) { bear.ai(1); const done = () => bear.ai(-1); Promise.resolve(p).then(done, done); return p; },
  /** Launcher searches: the search-bar bear looks around only if `p` takes longer than `delay`. */
  async wait(p, delay = 300) {
    let shown = false;
    const t = setTimeout(() => { shown = true; bear.slow++; bear.look(); }, delay);
    try { return await p; } finally { clearTimeout(t); if (shown) { bear.slow--; bear.look(); } }
  },
  look() { $('#searchIco .bear')?.classList.toggle('look', bear.slow > 0 && bear.on()); },
  play(cls, ms) {
    $$('.bear').forEach(b => { b.classList.add(cls); setTimeout(() => b.classList.remove(cls), ms); });
  },
  idle() {
    clearTimeout(bear.t);
    const tick = () => {
      if (!document.hasFocus()) return;                    // hidden: stop; the next show restarts it
      if (bear.on()) {
        const r = Math.random();
        if (r < 0.6) bear.play('blink', 200);
        else if (r < 0.8) bear.play(Math.random() < 0.5 ? 'tilt-l' : 'tilt-r', 2200);
        else { bear.play('blink', 200); setTimeout(() => document.hasFocus() && bear.play('blink', 200), 320); }   // double blink
      }
      bear.t = setTimeout(tick, 4000 + Math.random() * 5000);
    };
    bear.t = setTimeout(tick, 1500 + Math.random() * 2000);
  },
};
window.addEventListener('blur', () => clearTimeout(bear.t));
$('#askBtn').innerHTML = `${icon('sparkle')}<span>Ask AI</span>${kbd('Tab')}`;
$('#backBtn').onclick = () => home();
$('#settingsBtn').onclick = () => (S.route?.pid === 'settings' ? home() : open('settings'));
$('#askBtn').onclick = () => askAI($('#q').value.trim());

/* ---------- start ---------- */
async function init() {
  if (S.ready) return; S.ready = true;
  const st = await api().get_state();
  S.cfg = st.config; S.paths = st.paths || {}; S.version = st.version || '';
  applyTheme();
  try { S.usage = (await api().usage_get()) || {}; } catch { S.usage = {}; }
  await loadPlugins();
  if (S.pendingOpen) { onOpen(S.pendingOpen); S.pendingOpen = null; }
  else home({reset: true});
  if (api() === mock && PREVIEW.start) PREVIEW.start(baer);
}
window.addEventListener('pywebviewready', init);
if (!window.pywebview) setTimeout(() => { if (!S.ready && !window.pywebview) init(); }, 300);
})();
