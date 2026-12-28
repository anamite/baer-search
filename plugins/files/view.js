// Files & folders: /open with path completion, automatic path & URL detection, pins, and AI tools.

let pins = [], places = [], loaded = false;
async function refresh() {
  try { [pins, places] = await Promise.all([plugin.call('pins'), plugin.call('places')]); loaded = true; }
  catch (e) { console.error('files plugin:', e); }
}
refresh();

const SEP = '\\';
const baseName = p => p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || p;
const norm = p => p.replace(/\//g, SEP).replace(/[\\]+$/, '').toLowerCase();
const isPinned = p => pins.some(x => norm(x.path) === norm(p));
const EXEC = /\.(exe|bat|cmd|com|ps1|vbs|vbe|js|jse|wsf|wsh|msi|msc|scr|reg|hta|cpl|pif|lnk|appref-ms)$/i;
const looksLikePath = q => /^(?:[a-zA-Z]:(?:[\\/]|$)|\\\\[^\\]|%[^%\s]+%|~(?:[\\/]|$)|\.{1,2}[\\/])/.test(q);
const looksLikeUrl = q => /^(https?:\/\/\S+|www\.\S+\.\S+|[a-z0-9-]+(\.[a-z0-9-]+)*\.(com|org|net|io|dev|de|ai|app|co|uk|eu|info|gov|edu)(\/\S*)?)$/i.test(q);

async function openPath(p) {
  const r = await baer.openPath(p);
  if (r && !r.ok) baer.toast(r.error || 'Could not open');
}
async function pin(p) {
  try { pins = await plugin.call('pin', {path: p}); baer.toast(`Pinned ${baseName(p)}`); baer.search(''); }
  catch (e) { baer.toast(e.message); }
}
async function unpin(p) { pins = await plugin.call('unpin', {path: p}); baer.toast(`Unpinned ${baseName(p)}`); baer.search(''); }

/** A launcher row for a path. `complete` is what Tab puts into the search box. */
function pathItem(p, o = {}) {
  const dir = !!o.dir, pinned = isPinned(p);
  return {
    key: o.key ?? `path:${norm(p)}`, title: o.name || baseName(p) || p, subtitle: o.subtitle ?? p, icon: dir ? 'folder' : 'file', color: dir ? '#e9a23b' : '#8b8b99',
    badge: o.badge ?? (pinned ? 'Pinned' : dir ? 'Folder' : 'File'), score: o.score, complete: o.complete,
    actionLabel: o.actionLabel || 'Open', run: o.run || (() => openPath(p)),
    actions: [
      {title: 'Show in Explorer', icon: 'folder', run: () => baer.openPath(p, true)},
      {title: 'Copy path', icon: 'copy', run: () => baer.copy(p, null, {hide: false, toast: 'Path copied'})},
      pinned ? {title: 'Unpin from launcher', icon: 'star', run: () => unpin(p)} : {title: 'Pin to launcher', icon: 'star', run: () => pin(p)},
    ],
  };
}

/** Suggestions for a typed path. prefix = '/open ' in command mode, '' when the path was typed directly. */
async function pathSuggestions(arg, prefix, mode = 'open') {
  const act = mode === 'pin' ? {actionLabel: 'Pin', runFor: p => () => pin(p)} : {actionLabel: 'Open', runFor: null};
  const mk = (p, o) => pathItem(p, {...o, actionLabel: act.actionLabel, run: act.runFor ? act.runFor(p) : undefined});
  if (!arg) {
    if (!loaded) await refresh();
    return [...pins.map(x => mk(x.path, {dir: x.dir, name: x.name, complete: prefix + x.path + (x.dir ? SEP : '')})),
      ...places.filter(pl => !isPinned(pl.path)).map(pl => mk(pl.path, {dir: true, name: pl.name, complete: prefix + pl.path + SEP}))]
      .map((it, i) => ({it, i, f: baer.frecency(it.key)})).sort((a, b) => b.f - a.f || a.i - b.i).map(x => x.it);
  }
  const r = await plugin.call('complete', {path: arg});
  const out = [];
  if (r.exists && !(r.is_dir && arg.endsWith(SEP) && mode === 'open' && r.items.length)) {
    out.push(mk(r.path, {dir: r.is_dir, name: `${act.actionLabel} ${r.is_dir ? 'folder' : 'file'}: ${baseName(r.path)}`, complete: r.is_dir && !r.path.endsWith(SEP) ? prefix + r.path + SEP : undefined}));
  }
  if (r.exists && r.is_dir && arg.endsWith(SEP) && mode === 'open' && r.items.length) {
    out.push(mk(r.path, {dir: true, name: `Open this folder`, subtitle: r.path}));
  }
  const used = e => baer.frecency(`path:${norm(e.path)}`);
  const entries = r.items.map((e, i) => ({e, i, f: used(e)})).sort((a, b) => b.f - a.f || a.i - b.i).map(x => x.e);  // folders you open often first
  for (const e of entries) {
    if (r.exists && norm(e.path) === norm(r.path)) continue;
    out.push(mk(e.path, {dir: e.dir, name: e.name + (e.dir ? SEP : ''), subtitle: e.path, complete: prefix + e.path + (e.dir ? SEP : '')}));
  }
  if (r.more) out.push({title: `${r.more} more…`, subtitle: 'Keep typing to narrow it down', icon: 'info', run: () => {}});
  if (!out.length) out.push({title: r.error || 'No matching file or folder', subtitle: r.path || arg, icon: 'info', run: () => {}});
  return out;
}

function urlItem(q, score) {
  const url = /^[a-z]+:\/\//i.test(q) ? q : `https://${q}`;
  return {key: `url:${url.toLowerCase()}`, title: `Open ${url}`, subtitle: 'In your default browser', icon: 'external', color: '#4f8cff', badge: 'Web', score, actionLabel: 'Open',
    run: () => { baer.openUrl(url); baer.hide(); },
    actions: [{title: 'Copy link', icon: 'copy', run: () => baer.copy(url, null, {hide: false})}]};
}
function webSearch(q) {
  if (looksLikeUrl(q)) return urlItem(q);
  const base = plugin.settings.search_url || 'https://www.google.com/search?q=';
  return {title: q ? `Search the web for “${q}”` : 'Type what to search for', subtitle: base.replace(/^https?:\/\//, '').split('/')[0], icon: 'search', color: '#4f8cff', actionLabel: 'Search',
    run: () => { if (q) { baer.openUrl(base + encodeURIComponent(q)); baer.hide(); } }};
}

/* /g: Google search with live suggestions (fetched by main.py after a short pause in typing) */
const GOOGLE = 'https://www.google.com/search?q=';
const gCache = new Map();   // query -> suggestions (Backspace and retyping cost nothing)
let gSeq = 0;
const googleItem = (q, sub) => ({title: q, subtitle: sub, icon: 'search', color: '#4f8cff', actionLabel: 'Search',
  complete: `/g ${q}`, run: () => { baer.openUrl(GOOGLE + encodeURIComponent(q)); baer.hide(); }});
async function googleSuggestions(q) {
  if (!q) return [{title: 'Type what to search on Google', icon: 'search', run: () => {}}];
  if (looksLikeUrl(q)) return [urlItem(q)];
  const first = googleItem(q, 'Search Google');
  if (plugin.settings.google_suggest === false) return [first];
  let list = gCache.get(q.toLowerCase());
  if (!list) {
    const me = ++gSeq;
    await new Promise(r => setTimeout(r, 150));   // wait for a pause in typing
    if (me !== gSeq) return [first];               // a newer keystroke takes over (this result is dropped anyway)
    list = await plugin.call('google_suggest', {q}).catch(() => []);
    gCache.set(q.toLowerCase(), list);
    if (gCache.size > 300) gCache.delete(gCache.keys().next().value);
  }
  return [first, ...list.filter(s => s.toLowerCase() !== q.toLowerCase()).map(s => googleItem(s, 'Google suggestion · Tab to edit'))];
}

plugin.register({
  commands: [
    {id: 'open', title: 'Open file or folder…', subtitle: 'Type a path, Tab completes it', keywords: ['file', 'folder', 'path', 'explorer', 'directory'], icon: 'folder',
      run: () => baer.search('/open ')},
  ],

  slash: [
    {name: 'open', aliases: ['o', 'f', 'file', 'folder', 'cd'], args: '<path>', description: 'Open a file or folder (Tab completes, Ctrl+Enter shows it in Explorer)', icon: 'folder',
      suggest: (arg, raw) => pathSuggestions(raw.trimStart(), '/open ')},
    {name: 'pin', aliases: [], args: '<path>', description: 'Pin a file or folder to the launcher home', icon: 'star',
      suggest: (arg, raw) => pathSuggestions(raw.trimStart(), '/pin ', 'pin')},
    {name: 'web', aliases: ['search', 'url'], args: '<search or address>', description: 'Search the web or open a web address', icon: 'search',
      suggest: arg => [webSearch(arg)]},
    {name: 'g', aliases: ['google'], args: '<search>', description: 'Google search with live suggestions, opens in your browser', icon: 'search',
      suggest: arg => googleSuggestions(arg)},
  ],

  // Typing a path or a web address directly (no / needed) also works.
  async search(q) {
    const out = [];
    if (looksLikePath(q)) {
      const items = await pathSuggestions(q, '');
      // big steps: the usage boost (max +45) must not reorder a typed path; the listing is already ordered by use
      items.slice(0, 12).forEach((it, i) => out.push({...it, score: 2000 - i * 50}));
      return out;
    }
    if (looksLikeUrl(q)) out.push(urlItem(q, 250));
    const ql = q.toLowerCase();
    if (ql.length >= 2) {
      for (const x of pins) {
        const n = (x.name || '').toLowerCase();
        if (n.includes(ql)) out.push(pathItem(x.path, {dir: x.dir, name: x.name, score: n.startsWith(ql) ? 110 : 90}));   // pinned: ranked above plain matches
      }
      for (const pl of places) {
        if (isPinned(pl.path)) continue;
        const n = pl.name.toLowerCase();
        if (n.startsWith(ql)) out.push(pathItem(pl.path, {dir: true, name: pl.name, score: 70}));
      }
    }
    return out;
  },

  // Pinned items appear on the launcher home.
  home() {
    if (!pins.length) return [];
    return [{title: 'Pinned', items: pins.map(x => pathItem(x.path, {dir: x.dir, name: x.name, badge: x.exists ? (x.dir ? 'Folder' : 'File') : 'Missing'}))}];
  },

  // Tools the AI may call when Settings → AI provider → Experimental → tools is on.
  tools: [
    {name: 'open_path', description: 'Open a file or folder on this PC with its default app; folders open in Windows Explorer. Accepts absolute paths, %ENV% variables and ~. Use known_folders first if you do not know the exact path.',
      parameters: {type: 'object', properties: {path: {type: 'string', description: 'Absolute path, e.g. C:\\Users\\me\\Downloads'}}, required: ['path']},
      confirm: a => EXEC.test(String(a.path || '').trim()),
      run: async ({path}) => {
        const r = await plugin.call('info', {path});
        if (!r.exists) return {error: `Not found: ${r.path}`};
        await baer.openPath(r.path); return {opened: r.path, is_folder: r.is_dir};
      }},
    {name: 'show_in_explorer', description: 'Show a file or folder selected in Windows Explorer.',
      parameters: {type: 'object', properties: {path: {type: 'string'}}, required: ['path']},
      run: async ({path}) => {
        const r = await plugin.call('info', {path});
        if (!r.exists) return {error: `Not found: ${r.path}`};
        await baer.openPath(r.path, true); return {shown: r.path};
      }},
    {name: 'list_folder', description: 'List the files and subfolders inside a folder (names ending in \\ are folders).',
      parameters: {type: 'object', properties: {path: {type: 'string'}, name_starts_with: {type: 'string', description: 'Optional filter'}}, required: ['path']},
      run: async ({path, name_starts_with}) => {
        const dir = String(path || '').replace(/[\\/]+$/, '') + SEP + (name_starts_with || '');
        const r = await plugin.call('complete', {path: dir, limit: 150});
        if (r.error) return {error: r.error};
        if (!r.items.length && !r.exists) return {error: `Folder not found or empty: ${path}`};
        return {folder: String(path), entries: r.items.map(e => e.name + (e.dir ? SEP : '')), more: r.more};
      }},
    {name: 'known_folders', description: "Paths of the user's known folders (Home, Desktop, Downloads, Documents, Pictures, …) and their pinned files/folders.",
      run: async () => { if (!loaded) await refresh(); return {known_folders: Object.fromEntries(places.map(p => [p.name, p.path])), pinned: pins.map(p => p.path)}; }},
    {name: 'pin_path', description: 'Pin a file or folder to the Bär launcher home screen.',
      parameters: {type: 'object', properties: {path: {type: 'string'}}, required: ['path']},
      run: async ({path}) => { try { pins = await plugin.call('pin', {path}); return {ok: true}; } catch (e) { return {error: e.message}; } }},
  ],
});
