// Apps: launch installed apps and Windows Settings pages from the launcher.

let data = {apps: [], pages: [], counts: {}}, loading = null;
function load() {
  loading = loading || plugin.call('apps').then(d => { data = d || data; }).catch(e => console.error('apps:', e)).finally(() => { loading = null; });
  return loading;
}
load();
plugin.on('updated', () => load());

const initials = n => n.replace(/[^\p{L}\p{N} ]/gu, '').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '•';

async function launch(a) {
  try { await plugin.call('launch', {id: a.id}); data.counts[a.id] = (data.counts[a.id] || 0) + 1; baer.hide(); }
  catch (e) { baer.toast(e.message); }
}
function item(a, score) {
  return {
    key: `app:${a.id}`, title: a.name, subtitle: a.settings ? 'Windows Settings' : (a.id.includes('!') ? 'Store app' : 'App'),
    icon: a.settings ? 'gear' : initials(a.name), color: a.settings ? '#8b8b99' : '#22c55e', badge: a.settings ? 'Settings' : 'App',
    score, actionLabel: 'Launch', run: () => launch(a),
    actions: a.settings ? [] : [
      {title: 'Show in Explorer', icon: 'folder', run: async () => { const p = await plugin.call('location', {id: a.id}); p ? baer.openPath(p, true) : baer.toast('Not available for Store apps'); }},
      {title: 'Copy app ID', icon: 'copy', run: () => baer.copy(a.id, null, {hide: false})},
    ],
  };
}
function match(q) {
  const out = [];
  for (const a of [...data.apps, ...data.pages]) {
    const s = Math.max(baer.score(q, a.name), baer.score(q, a.name.split(/\s+/).map(w => w[0]).join('')) * 0.9);
    if (s <= 0) continue;
    out.push({a, s: s + 8 - (a.settings ? 6 : 0)});   // the launcher adds the usage boost (key app:<id>)
  }
  return out.sort((x, y) => y.s - x.s);
}

plugin.register({
  commands: [
    {id: 'refresh', title: 'Refresh app list', subtitle: 'Re-scan installed apps', keywords: ['apps', 'rescan', 'programs'], icon: 'refresh', hidden: true,
      run: async () => { baer.toast('Scanning apps…'); try { data.apps = await plugin.call('refresh'); baer.toast(`${data.apps.length} apps found`); } catch (e) { baer.toast(e.message); } }},
  ],
  slash: [{name: 'app', aliases: ['apps', 'run', 'launch'], args: '<name>', description: 'Launch an installed app', icon: 'bolt',
    async suggest(arg) {
      if (!data.apps.length) await load();
      const f = a => baer.frecency(`app:${a.id}`);
      const list = arg ? match(arg).map(x => ({a: x.a, s: x.s + 18 * Math.log2(1 + f(x.a))})).sort((x, y) => y.s - x.s).map(x => x.a)
        : [...data.apps].sort((a, b) => f(b) - f(a) || a.name.localeCompare(b.name));
      return list.slice(0, 40).map(a => item(a));
    }}],
  search(q) {
    if (q.length < 2) return [];
    // pick the top 10 including usage, so a favourite app is never cut off; the launcher adds the boost to the score itself
    return match(q).map(x => ({...x, r: x.s + Math.min(45, 18 * Math.log2(1 + baer.frecency(`app:${x.a.id}`)))}))
      .sort((a, b) => b.r - a.r).slice(0, 10).map(x => item(x.a, x.s));
  },
  tools: [{name: 'launch_app', description: 'Start an installed Windows app (or open a Windows Settings page) by its name, e.g. "Outlook", "Spotify", "Bluetooth".',
    parameters: {type: 'object', properties: {name: {type: 'string'}}, required: ['name']}, confirm: true,
    run: async ({name}) => {
      if (!data.apps.length) await load();
      const best = match(String(name || ''))[0];
      if (!best) return {error: `No app matching “${name}”`};
      baer.recordUse(`app:${best.a.id}`); await launch(best.a); return {launched: best.a.name};
    }}],
});
