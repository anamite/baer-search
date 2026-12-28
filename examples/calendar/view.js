// Calendar: Outlook events, "Next up" on the launcher home, /cal, Join links, and an AI tool.

let C = {ts: 0, events: [], running: null};
const load = () => plugin.call('events').then(d => { C = d || C; draw(); }).catch(e => console.error('calendar:', e));
load();
plugin.on('updated', load);
plugin.on('notification-click', d => { if (d && d.join) { baer.openUrl(d.join); baer.hide(); } else baer.open('calendar'); });

const esc = s => baer.esc(s);
const at = s => new Date(s);
const hm = d => d.toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'});
const evs = () => C.events.map(e => ({...e, s: at(e.start), e: at(e.end)}));
function rel(d) {
  const m = Math.round((d - Date.now()) / 60000);
  if (m < 0) return 'now';
  if (m < 60) return `in ${m} min`;
  if (m < 60 * 24) return `in ${Math.floor(m / 60)} h ${m % 60 ? (m % 60) + ' min' : ''}`.trim();
  return baer.time.label(d);
}
function next() {
  const now = Date.now();
  return evs().filter(e => !e.allday && e.e > now).sort((a, b) => a.s - b.s)[0];
}
async function openEvent(e) {
  try { baer.toast('Opening in Outlook…'); await plugin.call('open_item', {id: e.id}); baer.hide(); } catch (err) { baer.toast(err.message); }
}
const join = e => { baer.openUrl(e.join); baer.hide(); };
const evItem = (e, score) => ({
  key: `cal:${e.id}:${e.start}`, title: e.subject, score, icon: 'clock',
  subtitle: `${e.allday ? 'All day' : `${hm(e.s)}–${hm(e.e)}`} · ${e.s <= Date.now() && e.e > Date.now() ? 'now' : rel(e.s)}${e.location ? ' · ' + e.location : ''}`,
  badge: e.join ? 'Join' : 'Meeting', actionLabel: e.join ? 'Join' : 'Open', run: () => (e.join ? join(e) : openEvent(e)),
  actions: [e.join ? {title: 'Open in Outlook', icon: 'external', run: () => openEvent(e)} : null,
    {title: 'Copy details', icon: 'copy', run: () => baer.copy(`${e.subject}\n${e.s.toLocaleString()} – ${hm(e.e)}${e.location ? '\n' + e.location : ''}${e.join ? '\n' + e.join : ''}`, null, {hide: false})}].filter(Boolean),
});

/* ---------- view ---------- */
let V = null;
function draw() {
  if (!V) return;
  const byDay = new Map();
  for (const e of evs()) {
    const k = e.s.toDateString();
    if (!byDay.has(k)) byDay.set(k, []);
    byDay.get(k).push(e);
  }
  const now = Date.now();
  let html = '';
  if (C.running === false && !C.events.length) html = `<div class="empty">${baer.icon('clock')}<div>Outlook isn't running</div><div class="hint">Start classic Outlook; the calendar refreshes automatically.</div></div>`;
  else if (!C.events.length) html = `<div class="empty">${baer.icon('clock')}<div>No events${C.ts ? '' : ' yet'}</div><div class="hint">${C.ts ? '' : 'Press F5 to load your calendar.'}</div></div>`;
  for (const [k, list] of byDay) {
    const d = new Date(k), today = d.toDateString() === new Date().toDateString();
    html += `<div class="cal-day${today ? ' today' : ''}">${today ? 'Today' : baer.time.label(d).replace(/ \d\d:\d\d$/, '')} <span>${d.toLocaleDateString([], {day: 'numeric', month: 'short'})}</span></div>`;
    html += list.map((e, i) => {
      const live = e.s <= now && e.e > now, past = e.e <= now;
      return `<div class="cal-ev${live ? ' live' : ''}${past ? ' past' : ''}" data-k="${esc(k)}" data-i="${i}">
        <div class="cal-time">${e.allday ? 'All day' : `${hm(e.s)}<br><span>${hm(e.e)}</span>`}</div>
        <div class="cal-main"><div class="t">${esc(e.subject)}</div><div class="s">${esc([e.location, e.organizer].filter(Boolean).join(' · '))}</div></div>
        ${e.join && !past ? `<button class="btn sm${live || (e.s - now < 15 * 60000 && e.s > now) ? ' primary' : ''}" data-join>Join</button>` : ''}</div>`;
    }).join('');
  }
  V.box.innerHTML = html;
  V.box.querySelectorAll('.cal-ev').forEach(el => el.onclick = ev => {
    const e = byDay.get(el.dataset.k)[+el.dataset.i];
    if (ev.target.closest('[data-join]')) join(e); else openEvent(e);
  });
  baer.footer([{label: 'Refresh', keys: 'F5', primary: true, run: refreshNow}, {label: 'Settings', run: () => baer.open('settings', 'main', {section: 'plugins'})}],
    `<span class="muted">${C.ts ? 'Updated ' + new Date(C.ts * 1000).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'}) : 'Not loaded yet'}${C.running === false ? ' · Outlook not running' : ''}</span>`);
}
async function refreshNow() {
  baer.status('Reading Outlook…');
  try { C = await plugin.call('refresh'); draw(); } catch (e) { baer.toast(e.message); }
  baer.status('');
}

plugin.register({
  commands: [{id: 'open', title: 'Calendar', subtitle: 'Your Outlook meetings', keywords: ['calendar', 'meeting', 'kalender', 'termin', 'agenda', 'outlook'], view: 'main', slash: 'cal', slashAliases: ['calendar', 'agenda']}],
  home() {
    const e = next();
    if (!e || e.s - Date.now() > 12 * 3600 * 1000) return [];
    return [{title: 'Next up', items: [evItem(e)]}];
  },
  search(q) {
    if (q.length < 3) return [];
    const ql = q.toLowerCase();
    return evs().filter(e => e.e > Date.now() && (e.subject + ' ' + e.location).toLowerCase().includes(ql)).slice(0, 4).map(e => evItem(e, 60));
  },
  views: {main: {
    title: 'Calendar',
    mount(el) { el.innerHTML = '<div class="cal"></div>'; V = {box: el.querySelector('.cal')}; draw(); if (Date.now() / 1000 - C.ts > 120) refreshNow(); },
    unmount() { V = null; },
    onKey(e) { if (e.key === 'F5') { refreshNow(); return true; } },
  }},
  tools: [{name: 'calendar_events', description: "The user's Outlook calendar events (subject, start, end, location, organizer, join link) for the coming days. Use it to answer questions like 'when am I free tomorrow'.",
    parameters: {type: 'object', properties: {days: {type: 'number', description: 'How many days from today (default 7)'}}},
    run: async ({days}) => {
      if (Date.now() / 1000 - C.ts > 600) { try { C = await plugin.call('refresh'); } catch (e) { return {error: e.message}; } }
      const end = new Date(); end.setHours(0, 0, 0, 0); end.setDate(end.getDate() + (days || 7));
      return {outlook_running: C.running, now: new Date().toString(), events: evs().filter(e => e.s < end).map(e => ({subject: e.subject, start: e.start, end: e.end, all_day: e.allday, location: e.location, organizer: e.organizer, join: e.join || undefined}))};
    }}],
});
