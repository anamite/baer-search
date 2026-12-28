// History: today's usage at a glance, plus a searchable log of every AI request.

let V = null;
const PAGE = 150;

const n = x => (x == null ? '–' : Number(x).toLocaleString('en-US'));
const ms = x => (x == null ? '–' : x < 1000 ? `${x} ms` : `${(x / 1000).toFixed(1)} s`);
function when(ts) {
  if (!ts) return '';
  const d = new Date(ts), now = new Date();
  const t = d.toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'});
  if (d.toDateString() === now.toDateString()) return t;
  return `${d.toLocaleDateString([], {day: '2-digit', month: 'short'})} ${t}`;
}
function statusBadge(e) {
  if (e.status === 'error') return `<span class="badge bad">${baer.icon('x')}Error</span>`;
  if (e.status === 'cancelled') return `<span class="badge">Stopped</span>`;
  if (e.outcome === 'accepted') return `<span class="badge ok">${baer.icon('check')}Pasted</span>`;
  if (e.outcome === 'copied') return `<span class="badge acc">${baer.icon('copy')}Copied</span>`;
  return `<span class="badge">Done</span>`;
}

async function load(more = false) {
  if (!V) return;
  const q = V.search.value.trim();
  try {
    const [st, res] = await Promise.all([more ? V.stats : plugin.call('stats'), plugin.call('entries', {limit: PAGE, offset: more ? V.items.length : 0, query: q})]);
    if (!V) return;
    V.stats = st; V.total = res.total;
    V.items = more ? V.items.concat(res.items) : res.items;
    draw();
  } catch (e) { V.list.innerHTML = `<div class="err">${baer.esc(e.message)}</div>`; }
}

function draw() {
  const s = V.stats || {};
  const est = s.estimated ? '<span class="faint" title="Some providers do not report tokens; those are estimated at ~4 characters per token"> ≈</span>' : '';
  V.tiles.innerHTML = `
    <div class="tile-stat"><div class="k">Requests today</div><div class="v">${n(s.today)}</div></div>
    <div class="tile-stat"><div class="k">Tokens today${est}</div><div class="v">${n((s.today_in || 0) + (s.today_out || 0))}</div><div class="sub">${n(s.today_in)} in · ${n(s.today_out)} out</div></div>
    <div class="tile-stat"><div class="k">Avg. response</div><div class="v">${ms(s.avg_ms)}</div><div class="sub">last 200 requests</div></div>
    <div class="tile-stat"><div class="k">Logged</div><div class="v">${n(s.total)}</div><div class="sub" title="${n((s.total_in || 0) + (s.total_out || 0))} tokens in total">of ${n(s.max)} kept</div></div>`;
  if (s.level === 'off') V.note.innerHTML = `${baer.icon('info')}<span>Logging is off. Turn it on in Settings → History &amp; usage.</span>`;
  else if (s.level === 'metadata') V.note.innerHTML = `${baer.icon('info')}<span>Metadata only: texts are not stored. Switch to “Full text” in settings to keep inputs and answers.</span>`;
  else V.note.innerHTML = '';
  V.note.hidden = !V.note.innerHTML;

  if (!V.items.length) {
    V.list.innerHTML = `<div class="empty">${baer.icon('clock')}<div>${V.search.value ? 'No matching requests' : 'No requests logged yet'}</div></div>`;
    return;
  }
  V.list.innerHTML = `<table class="hist">
    <thead><tr><th>Time</th><th>Tool</th><th>Model</th><th class="r">Tokens in / out</th><th class="r">Time</th><th>Result</th></tr></thead>
    <tbody>${V.items.map((e, i) => `
      <tr class="hr${V.open === i ? ' open' : ''}" data-i="${i}">
        <td class="nowrap muted">${when(e.ts)}</td>
        <td><div class="tool">${baer.esc(e.plugin || '–')}${e.action && e.action !== e.plugin ? `<span class="muted"> · ${baer.esc(e.action)}</span>` : ''}</div></td>
        <td class="muted ell" title="${baer.esc(e.provider || '')}">${baer.esc(e.model || '')}</td>
        <td class="r mono nowrap">${n(e.tokens_in)} / ${n(e.tokens_out)}${e.tokens_estimated ? '<span class="faint" title="Estimated">≈</span>' : ''}</td>
        <td class="r mono nowrap" title="First token after ${ms(e.ttft_ms)}">${ms(e.total_ms)}</td>
        <td>${statusBadge(e)}</td>
      </tr>
      ${V.open === i ? `<tr class="detail"><td colspan="6">${detail(e)}</td></tr>` : ''}`).join('')}
    </tbody></table>
    ${V.items.length < V.total ? `<div class="more"><button class="btn sm">Load more (${n(V.total - V.items.length)} left)</button></div>` : ''}`;
  V.list.querySelectorAll('tr.hr').forEach(r => r.onclick = () => { const i = +r.dataset.i; V.open = V.open === i ? null : i; draw(); });
  V.list.querySelector('.more .btn')?.addEventListener('click', () => load(true));
  V.list.querySelectorAll('[data-copy]').forEach(b => b.onclick = ev => { ev.stopPropagation(); baer.copy(V.items[+b.dataset.i][b.dataset.copy], null, {hide: false}); });
}

function detail(e) {
  const i = V.items.indexOf(e);
  const block = (label, key) => e[key] ? `<div class="dblock"><div class="label">${label}<button class="btn sm ghost" data-copy="${key}" data-i="${i}">${baer.icon('copy')}Copy</button></div><pre>${baer.esc(e[key])}</pre></div>` : '';
  return `<div class="dgrid">
      <span>Provider</span><b>${baer.esc(e.provider || '–')}</b>
      <span>First token</span><b>${ms(e.ttft_ms)}</b>
      <span>Characters</span><b>${n(e.in_chars)} in · ${n(e.out_chars)} out</b>
      <span>Tokens</span><b>${e.tokens_estimated ? 'estimated (~4 chars per token)' : 'reported by provider'}</b>
    </div>
    ${e.error ? `<div class="err">${baer.esc(e.error)}</div>` : ''}
    ${block('Input', 'input')}${block('Output', 'output')}
    ${!e.input && !e.output && !e.error ? '<div class="faint">Texts were not stored (metadata-only logging).</div>' : ''}`;
}

plugin.register({
  commands: [{id: 'open', title: 'History & usage', subtitle: 'Your AI requests, tokens and timing', keywords: ['log', 'tokens', 'usage', 'history', 'requests', 'cost'], view: 'main', slash: 'history', slashAliases: ['log', 'usage']}],
  views: {
    main: {
      title: 'History',
      mount(el) {
        el.innerHTML = `<div class="histv">
          <div class="tiles"></div>
          <div class="note" hidden></div>
          <input class="hsearch" placeholder="Search model, tool, text, error…" spellcheck="false">
          <div class="hlist"></div>
        </div>`;
        V = {el, tiles: el.querySelector('.tiles'), note: el.querySelector('.note'), search: el.querySelector('.hsearch'), list: el.querySelector('.hlist'), items: [], total: 0, open: null, stats: null};
        let t; V.search.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { V.open = null; load(); }, 180); });
        let armed = false;
        baer.footer([
          {label: 'Refresh', keys: 'F5', run: () => load()},
          {label: 'Clear history', icon: 'trash', run: async () => {
            if (!armed) { armed = true; baer.toast('Click “Clear history” again to delete the whole log'); setTimeout(() => armed = false, 4000); return; }
            await plugin.call('clear'); armed = false; baer.toast('History cleared'); load();
          }},
          {label: 'Settings', run: () => baer.open('settings', 'main', {section: 'history'})},
        ]);
        load();
        V.search.focus();
      },
      onKey(e) { if (e.key === 'F5') { load(); return true; } },
      focus() { V?.search.focus(); load(); },
      unmount() { V = null; },
    },
  },
});
