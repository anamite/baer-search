// Clipboard history: everything you copy (text, images, files), searchable, with pins.
// Enter pastes into the app you came from, Ctrl+Enter only copies. The watcher lives in main.py.

const PAGE = 100;
const KINDS = [['all', 'All'], ['text', 'Text'], ['image', 'Images'], ['files', 'Files'], ['pinned', 'Pinned']];
let V = null;

const appName = a => (a || '').replace(/\.exe$/i, '');
function ago(ts) {
  const s = Date.now() / 1000 - ts;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 7 * 86400) return new Date(ts * 1000).toLocaleDateString('en-GB', {weekday: 'short'}) + ' ' + new Date(ts * 1000).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'});
  return new Date(ts * 1000).toLocaleDateString([], {day: 'numeric', month: 'short', year: new Date(ts * 1000).getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined});
}
const bytes = n => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const kindIcon = k => (k === 'image' ? 'image' : k === 'files' ? 'folder' : 'note');
function meta(it) {
  const bits = [];
  if (it.kind === 'text') bits.push(it.lines > 1 ? `${it.lines} lines` : `${it.chars} chars`);
  if (it.kind === 'image') bits.push(it.w ? `${it.w}×${it.h}` : 'image', bytes(it.size));
  if (it.kind === 'files') bits.push(`${it.lines} ${it.lines === 1 ? 'item' : 'items'}`);
  if (it.app) bits.push(appName(it.app));
  bits.push(ago(it.ts));
  return bits.join(' · ');
}

/* ---------- data ---------- */
async function load(more = false) {
  if (!V) return;
  const seq = ++V.seq;
  const res = await plugin.call('entries', {query: V.search.value.trim(), kind: V.kind, offset: more ? V.items.length : 0, limit: PAGE}).catch(e => { baer.toast(e.message); return null; });
  if (!V || seq !== V.seq || !res) return;
  const keep = V.items[V.sel]?.id;
  V.items = more ? V.items.concat(res.items) : res.items;
  V.more = res.items.length === PAGE;
  V.total = res.total; V.recording = res.recording;
  if (!more) { const i = V.items.findIndex(x => x.id === keep); V.sel = i >= 0 && V.keepSel ? i : 0; }
  V.keepSel = false;
  drawList(); preview();
}

/* ---------- rendering ---------- */
function drawList() {
  const box = V.list;
  if (!V.items.length) {
    const q = V.search.value.trim();
    box.innerHTML = `<div class="empty">${baer.icon('clipboard')}<div><b>${q ? 'Nothing found' : 'Nothing copied yet'}</b></div><div class="faint" style="font-size:12px">${q ? 'Try fewer words, or another filter.' : V.recording ? 'Copy something anywhere (Ctrl C) and it shows up here.' : 'Recording is paused (Ctrl K → Resume recording).'}</div></div>`;
    return;
  }
  box.innerHTML = V.items.map((it, i) => `<div class="cb-row${i === V.sel ? ' sel' : ''}" data-i="${i}">
      <span class="tile">${baer.icon(kindIcon(it.kind))}</span>
      <div class="txt"><div class="t">${it.kind === 'text' ? baer.esc(it.title || '(whitespace)') : it.kind === 'files' ? baer.esc(it.title.split('\\').pop() || it.title) + (it.lines > 1 ? ` <span class="faint">+${it.lines - 1}</span>` : '') : baer.esc(it.title)}</div>
      <div class="s">${baer.esc(meta(it))}</div></div>
      ${it.pinned ? `<span class="cb-pin" title="Pinned">${baer.icon('pin')}</span>` : ''}
    </div>`).join('') + (V.more ? '<div class="cb-more faint">Loading more…</div>' : '');
  box.querySelector('.cb-row.sel')?.scrollIntoView({block: 'nearest'});
  footer();
}
function select(i, scroll = true) {
  if (!V || !V.items.length) return;
  V.sel = Math.max(0, Math.min(V.items.length - 1, i));
  V.list.querySelectorAll('.cb-row').forEach(r => r.classList.toggle('sel', +r.dataset.i === V.sel));
  if (scroll) V.list.querySelector('.cb-row.sel')?.scrollIntoView({block: 'nearest'});
  if (V.more && V.sel > V.items.length - 15) { V.more = false; load(true); }
  preview(); footer();
}
let pvSeq = 0;
async function preview() {
  if (!V) return;
  const it = V.items[V.sel], pane = V.pane;
  if (!it) { pane.innerHTML = ''; return; }
  const seq = ++pvSeq;
  const head = `<div class="cb-meta"><span class="badge">${it.kind === 'image' ? 'Image' : it.kind === 'files' ? 'Files' : 'Text'}</span>${it.pinned ? '<span class="badge acc">Pinned</span>' : ''}<span class="faint">${baer.esc(meta(it))}</span></div>`;
  if (it.kind === 'text' && it.chars <= 600) { pane.innerHTML = head + `<pre class="cb-text">${baer.esc(it.preview)}</pre>`; return; }
  pane.innerHTML = head + baer.ui.loading('Loading…').outerHTML;
  const full = await plugin.call('get', {id: it.id}).catch(e => ({error: e.message}));
  if (!V || seq !== pvSeq) return;
  if (full.error) { pane.innerHTML = head + `<div class="err">${baer.esc(full.error)}</div>`; return; }
  if (it.kind === 'image') pane.innerHTML = head + (full.image ? `<div class="cb-img"><img src="${full.image}" alt=""></div>` : '<div class="err">The image file is missing.</div>');
  else if (it.kind === 'files') pane.innerHTML = head + `<div class="cb-files">${full.files.map(f => `<div class="cb-file${f.exists ? '' : ' gone'}">${baer.icon('file')}<span class="mono">${baer.esc(f.path)}</span>${f.exists ? '' : '<span class="badge bad">missing</span>'}</div>`).join('')}</div>`;
  else pane.innerHTML = head + `<pre class="cb-text">${baer.esc(full.text)}</pre>`;
}

function footer() {
  const it = V?.items[V.sel];
  baer.footer([
    {label: 'Paste', keys: '↵', primary: true, disabled: !it, run: () => paste()},
    {label: 'Copy', keys: 'Ctrl ↵', disabled: !it, run: () => copy()},
    {label: it?.pinned ? 'Unpin' : 'Pin', keys: 'Ctrl P', disabled: !it, run: () => pin()},
    {label: 'Actions', keys: 'Ctrl K', run: () => menu()},
  ], `<span>${V && V.total ? `${V.total.toLocaleString()} ${V.total === 1 ? 'entry' : 'entries'}` : ''}${V && !V.recording ? ' · <span style="color:var(--warn)">paused</span>' : ''}</span>`);
}

/* ---------- actions ---------- */
const cur = () => V?.items[V.sel];
async function paste() { const it = cur(); if (!it) return; try { await plugin.call('paste', {id: it.id}); } catch (e) { baer.toast(e.message); } }
async function copy() { const it = cur(); if (!it) return; try { await plugin.call('copy', {id: it.id}); baer.toast('Copied'); } catch (e) { baer.toast(e.message); } }
async function pin() { const it = cur(); if (!it) return; await plugin.call('pin', {id: it.id, pinned: !it.pinned}); V.keepSel = true; }
async function remove() {
  const it = cur(); if (!it) return;
  await plugin.call('delete', {id: it.id});
  V.items.splice(V.sel, 1); V.total = Math.max(0, V.total - 1);
  V.sel = Math.min(V.sel, V.items.length - 1); drawList(); preview();
}
function setKind(k) { V.kind = k; V.seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.k === k)); load(); }

async function menu() {
  const it = cur();
  const wv = await plugin.call('winv_status').catch(() => ({}));
  baer.menu([
    it && {title: 'Paste', keys: '↵', icon: 'enter', run: paste},
    it && {title: 'Copy to clipboard', keys: 'Ctrl ↵', icon: 'copy', run: copy},
    it && {title: it.pinned ? 'Unpin' : 'Pin (kept forever, shown first)', keys: 'Ctrl P', icon: 'pin', run: pin},
    it?.kind === 'text' && baer.has('chat') && {title: 'Ask AI about this text', icon: 'sparkle', run: async () => { const f = await plugin.call('get', {id: it.id}); baer.open('chat', 'main', {prompt: `${f.text}\n\n`, fresh: true}); }},
    it?.kind === 'image' && baer.has('chat') && {title: 'Ask AI about this image', icon: 'sparkle', run: async () => { const f = await plugin.call('get', {id: it.id}); if (f.image) baer.open('chat', 'main', {images: [await baer.image.normalize(f.image)], fresh: true}); }},
    it?.kind === 'files' && {title: 'Show in Explorer', icon: 'folder', run: async () => { const f = await plugin.call('get', {id: it.id}); const p = f.files.find(x => x.exists); p ? baer.openPath(p.path, true) : baer.toast('Those files no longer exist'); }},
    it && {title: 'Delete entry', keys: 'Shift Del', icon: 'trash', danger: true, run: remove},
    {title: V.recording ? 'Pause recording' : 'Resume recording', icon: V.recording ? 'stop' : 'refresh', run: async () => { V.recording = await plugin.call('set_recording', {on: !V.recording}); baer.toast(V.recording ? 'Recording what you copy' : 'Recording paused'); footer(); drawList(); }},
    wv.freed && wv.using
      ? {title: 'Give Win+V back to Windows', icon: 'refresh', run: async () => { await plugin.call('winv_take', {on: false}); explorerHint('Win+V goes back to Windows', 'Bär uses Win+Alt+V again.'); }}
      : {title: 'Take over Win+V…', icon: 'bolt', run: takeWinV},
    {title: 'Clear history (keeps pinned)', icon: 'trash', danger: true, run: () => confirmClear()},
    {title: 'Clipboard settings', icon: 'gear', run: () => baer.open('settings', 'main', {section: 'plugins'})},
  ], 'Clipboard');
}
function takeWinV() {
  baer.menu([
    {title: 'Yes, use Win+V for Bär', icon: 'check', run: async () => {
      try { await plugin.call('winv_take', {on: true}); explorerHint('Win+V now opens Bär’s clipboard', 'Windows lets go of Win+V after Explorer restarts (or after you sign in again).'); }
      catch (e) { baer.toast(e.message); }
    }},
    {title: 'Cancel', icon: 'x', run: () => {}},
  ], 'Win+V: Bär instead of Windows clipboard history? (undo any time here)');
}
function explorerHint(title, text) {
  baer.toast(`${title}. ${text}`, 6000);
  setTimeout(() => baer.menu([
    {title: 'Restart Explorer now (taskbar blinks for a second)', icon: 'refresh', run: async () => { await plugin.call('restart_explorer'); baer.toast('Explorer restarted. Try the hotkey in a few seconds.', 5000); }},
    {title: 'Later (sign out and in again)', icon: 'clock', run: () => {}},
  ], title), 300);
}
function confirmClear() {
  baer.menu([
    {title: 'Clear everything except pinned', icon: 'trash', danger: true, run: async () => { await plugin.call('clear', {keep_pinned: true}); load(); baer.toast('Clipboard history cleared'); }},
    {title: 'Cancel', icon: 'x', run: () => {}},
  ], 'Clear clipboard history?');
}

/* ---------- view ---------- */
function mount(el, params) {
  el.innerHTML = `<div class="cb">
    <aside class="cb-side">
      <div class="cb-top"><input class="cb-search" placeholder="Search clipboard" spellcheck="false"></div>
      <div class="cb-seg">${KINDS.map(([k, l]) => `<button data-k="${k}" class="${k === 'all' ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div class="cb-list"></div>
    </aside>
    <section class="cb-pane"></section>
  </div>`;
  const q = s => el.querySelector(s);
  V = {el, params, items: [], sel: 0, kind: 'all', seq: 0, more: false, total: 0, recording: true, keepSel: false,
    search: q('.cb-search'), list: q('.cb-list'), pane: q('.cb-pane'), seg: q('.cb-seg')};
  let t = 0;
  V.search.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => load(), 80); });
  V.seg.addEventListener('click', e => { const b = e.target.closest('button[data-k]'); if (b) setKind(b.dataset.k); });
  V.list.addEventListener('click', e => { const r = e.target.closest('.cb-row'); if (r) select(+r.dataset.i, false); });
  V.list.addEventListener('dblclick', e => { if (e.target.closest('.cb-row')) paste(); });
  V.list.addEventListener('scroll', () => { if (V.more && V.list.scrollTop + V.list.clientHeight > V.list.scrollHeight - 200) { V.more = false; load(true); } });
  V.off = plugin.on('changed', () => { clearTimeout(V.ct); V.ct = setTimeout(() => { if (V) { V.keepSel = true; load(); } }, 150); });
  footer(); load(); V.search.focus();
}
function unmount() { V?.off?.(); V = null; }

plugin.register({
  commands: [
    {id: 'open', title: 'Clipboard history', subtitle: 'Everything you copied: text, images, files. Search, pin, paste',
      keywords: ['clipboard', 'paste', 'copy', 'history', 'win+v', 'zwischenablage'], view: 'main'},
  ],
  slash: [
    {name: 'clip', aliases: ['cb', 'clipboard'], args: '<search>', description: 'Search clipboard history, Enter pastes',
      async suggest(q) {
        const res = await plugin.call('entries', {query: q, limit: 12});
        const items = res.items.map(it => ({title: it.kind === 'text' ? it.title || '(whitespace)' : it.title, subtitle: meta(it),
          icon: kindIcon(it.kind), actionLabel: 'Paste', run: () => plugin.call('paste', {id: it.id}).catch(e => baer.toast(e.message)),
          actions: [{title: 'Copy', icon: 'copy', run: () => plugin.call('copy', {id: it.id}).then(() => baer.toast('Copied'))}]}));
        return [{title: 'Open clipboard history', subtitle: `${res.total} entries`, icon: 'clipboard', run: () => baer.open('clipboard', 'main', {})}, ...items];
      }},
  ],
  views: {
    main: {
      title: 'Clipboard history', mount, unmount,
      focus: () => V?.search.focus(),
      onKey(e) {
        if (!V) return;
        const k = e.key;
        if (k === 'ArrowDown') { select(V.sel + 1); return true; }
        if (k === 'ArrowUp') { select(V.sel - 1); return true; }
        if (k === 'PageDown') { select(V.sel + 10); return true; }
        if (k === 'PageUp') { select(V.sel - 10); return true; }
        if (k === 'Enter' && e.ctrlKey) { copy(); return true; }
        if (k === 'Enter') { paste(); return true; }
        if (e.ctrlKey && k.toLowerCase() === 'p') { pin(); return true; }
        if (e.ctrlKey && k.toLowerCase() === 'k') { menu(); return true; }
        if (k === 'Delete' && e.shiftKey) { remove(); return true; }
        if (k === 'Tab') { const i = KINDS.findIndex(x => x[0] === V.kind); setKind(KINDS[(i + (e.shiftKey ? KINDS.length - 1 : 1)) % KINDS.length][0]); return true; }
        if (k === 'Escape') {
          if (V.search.value) { V.search.value = ''; load(); return true; }
          if (V.params.hotkey) { baer.hide(); return true; }   // opened by its own hotkey: Esc closes, like Win+V
        }
        if (k.length === 1 && !e.ctrlKey && !e.altKey && document.activeElement !== V.search) V.search.focus();
      },
    },
  },
});
