// API status: a small example of a "check something" plugin with a view, a / command and an AI tool.

let last = null;   // last results, shown on the launcher home when something is down

async function run(el) {
  if (el) el.innerHTML = '<div class="empty">Checking…</div>';
  try { last = {at: new Date(), results: await plugin.call('check')}; }
  catch (e) { if (el) el.innerHTML = `<div class="err">${baer.esc(e.message)}</div>`; return; }
  if (el) draw(el);
}
function draw(el) {
  const r = last.results;
  if (!r.length) { el.innerHTML = '<div class="empty">No endpoints yet. Add them in Settings → Plugins → API status.</div>'; return; }
  const down = r.filter(x => !x.ok).length;
  el.innerHTML = `<div class="label">${down ? `${down} of ${r.length} failing` : `All ${r.length} OK`}<span>checked ${last.at.toLocaleTimeString()}</span></div>
    <div class="apis">${r.map(x => `<div class="api">
      <span class="badge ${x.ok ? 'ok' : 'bad'}">${x.ok ? 'OK' : 'Down'}</span>
      <div class="grow"><b>${baer.esc(x.name)}</b><div class="hint">${baer.esc(x.url)}</div>${x.error ? `<div class="hint" style="color:var(--bad)">${baer.esc(x.error)}</div>` : ''}</div>
      ${x.value != null ? `<code class="mono">${baer.esc(String(x.value))}</code>` : ''}
      <span class="mono muted">${x.status ?? '–'} · ${x.ms} ms</span></div>`).join('')}</div>`;
}

plugin.register({
  commands: [{id: 'open', title: 'API status', subtitle: 'Check your endpoints', keywords: ['api', 'status', 'health', 'ping', 'endpoint'], view: 'main', slash: 'status', slashAliases: ['api']}],
  home() {
    const down = last?.results.filter(x => !x.ok) || [];
    return down.length ? [{title: 'API status', items: down.map(x => ({title: `${x.name} is down`, subtitle: x.error || `HTTP ${x.status}`, icon: 'bolt', color: '#ef5d6a', badge: 'Down', run: () => plugin.open('main')}))}] : [];
  },
  views: {main: {
    title: 'API status',
    mount(el) {
      el.innerHTML = '<div class="pad stack apiv"></div>';
      const box = el.querySelector('.apiv');
      baer.footer([{label: 'Check again', keys: 'F5', primary: true, run: () => run(box)}, {label: 'Edit endpoints', run: () => baer.open('settings', 'main', {section: 'plugins'})}]);
      run(box);
    },
    onKey(e) { if (e.key === 'F5') { run(document.querySelector('.apiv')); return true; } },
  }},
  tools: [{name: 'check_endpoints', description: "Check the user's configured web/API endpoints: HTTP status, response time and a chosen JSON field.",
    parameters: {type: 'object', properties: {name: {type: 'string', description: 'Optional: only endpoints whose name contains this'}}},
    run: async ({name}) => plugin.call('check', {name: name || null})}],
});
