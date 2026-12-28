// Notes: a small rich-text editor (contenteditable) with checklists, images, links, Markdown-style
// shortcuts ("# ", "- ", "1. ", "[] ", "> ") and autosave. Everything pasted is sanitised.

let index = [];                     // [{id, title, updated, pinned, snippet, text}]
let V = null;                       // mounted view state
const refreshIndex = () => plugin.call('list_notes', {with_text: true}).then(x => { index = x || []; V && drawList(); }).catch(e => console.error('notes:', e));
refreshIndex();

/* ---------- sanitiser: only a known set of tags/attributes survives ---------- */
const KEEP = {B: [], STRONG: [], I: [], EM: [], U: [], S: [], STRIKE: [], A: ['href'], H1: [], H2: [], H3: [], P: [], BR: [], DIV: [],
  UL: ['class'], OL: [], LI: ['class'], BLOCKQUOTE: [], PRE: [], CODE: [], IMG: ['src', 'alt'], HR: [], SPAN: []};
const DROP = new Set(['SCRIPT', 'STYLE', 'META', 'LINK', 'TITLE', 'IFRAME', 'OBJECT', 'EMBED', 'SVG', 'MATH', 'TEMPLATE', 'NOSCRIPT', 'FORM', 'INPUT', 'BUTTON', 'SELECT', 'TEXTAREA']);
function sanitize(html) {
  const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
  const out = document.createElement('div');
  (function walk(src, dst) {
    for (const n of src.childNodes) {
      if (n.nodeType === 3) { dst.append(n.textContent); continue; }
      if (n.nodeType !== 1 || DROP.has(n.tagName)) continue;
      const tag = n.tagName === 'H4' || n.tagName === 'H5' || n.tagName === 'H6' ? 'H3' : n.tagName;
      if (!KEEP[tag]) { walk(n, dst); continue; }   // unknown tag: keep its content
      const el = document.createElement(tag);
      for (const a of KEEP[tag]) {
        const v = n.getAttribute(a); if (v == null) continue;
        if (a === 'href' && !/^(https?:|mailto:)/i.test(v)) continue;
        if (a === 'src' && !/^(data:image\/(png|jpe?g|gif|webp|bmp);base64,|quill-img:)/i.test(v)) continue;
        if (a === 'class') { const c = v.split(/\s+/).filter(x => x === 'checklist' || x === 'checked').join(' '); if (c) el.setAttribute('class', c); continue; }
        el.setAttribute(a, v);
      }
      if (tag === 'IMG' && !el.getAttribute('src')) continue;
      walk(n, el); dst.append(el);
    }
  })(doc.body, out);
  return out.innerHTML;
}

/* ---------- HTML -> Markdown (for "Copy as Markdown" and the AI) ---------- */
function toMarkdown(root) {
  const inl = n => [...n.childNodes].map(c => {
    if (c.nodeType === 3) return c.textContent.replace(/ /g, ' ');
    if (c.nodeType !== 1) return '';
    const t = inl(c);
    switch (c.tagName) {
      case 'B': case 'STRONG': return t.trim() ? `**${t}**` : t;
      case 'I': case 'EM': return t.trim() ? `*${t}*` : t;
      case 'S': case 'STRIKE': return t.trim() ? `~~${t}~~` : t;
      case 'CODE': return `\`${t}\``;
      case 'A': return `[${t}](${c.getAttribute('href') || ''})`;
      case 'BR': return '\n';
      case 'IMG': return '![image]';
      default: return t;
    }
  }).join('');
  const out = [];
  for (const b of root.childNodes) {
    if (b.nodeType === 3) { if (b.textContent.trim()) out.push(b.textContent.trim()); continue; }
    if (b.nodeType !== 1) continue;
    const t = b.tagName;
    if (t === 'H1') out.push('# ' + inl(b)); else if (t === 'H2') out.push('## ' + inl(b)); else if (t === 'H3') out.push('### ' + inl(b));
    else if (t === 'UL' || t === 'OL') {
      const check = b.classList.contains('checklist');
      out.push([...b.children].map((li, i) => `${check ? (li.classList.contains('checked') ? '- [x] ' : '- [ ] ') : t === 'OL' ? `${i + 1}. ` : '- '}${inl(li).trim()}`).join('\n'));
    } else if (t === 'BLOCKQUOTE') out.push(inl(b).split('\n').map(l => '> ' + l).join('\n'));
    else if (t === 'PRE') out.push('```\n' + b.textContent + '\n```');
    else if (t === 'HR') out.push('---');
    else { const s = inl(b).trim(); if (s) out.push(s); }
  }
  return out.join('\n\n');
}
function mdToHtml(md) {  // AI-created notes: Markdown -> our HTML (baer.md escapes everything first)
  const html = baer.md(md).replace(/<pre><button class="cpy">Copy<\/button>/g, '<pre>')
    .replace(/<ul>((?:<li>\[[ xX]\][\s\S]*?<\/li>)+)<\/ul>/g, (_, lis) => `<ul class="checklist">${lis.replace(/<li>\[([ xX])\]\s?/g, (m, x) => (x.trim() ? '<li class="checked">' : '<li>'))}</ul>`);
  // baer.md renders # as h3, ## as h4, ### as h5: map back to h1/h2/h3 in one pass
  return sanitize(html.replace(/<(\/?)h([3-6])>/g, (_, sl, n) => `<${sl}h${Math.min(3, +n - 2)}>`));
}

/* ---------- view ---------- */
const SVG = (d) => `<svg class="i" viewBox="0 0 24 24">${d}</svg>`;
const TOOLS = [
  ['bold', '<b>B</b>', 'Bold (Ctrl B)'], ['italic', '<i>I</i>', 'Italic (Ctrl I)'], ['underline', '<u>U</u>', 'Underline (Ctrl U)'], ['strikeThrough', '<s>S</s>', 'Strikethrough'],
  '|', ['h1', 'H1', 'Heading ( # )'], ['h2', 'H2', 'Subheading ( ## )'],
  '|', ['ul', SVG('<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/>'), 'Bullet list ( - )'],
  ['ol', SVG('<path d="M10 6h10M10 12h10M10 18h10"/><path d="M4 5l1-1v4M3.5 14.5c.3-.6 1-1 1.6-.8.9.3.9 1.4.2 2l-1.8 1.8H6"/>'), 'Numbered list ( 1. )'],
  ['check', SVG('<rect x="3" y="4" width="6" height="6" rx="1.5"/><path d="M4.5 7l1.2 1.2L8 5.8M12 7h9M3 15h6v6H3zM12 18h9"/>'), 'Checklist ( [] )'],
  ['quote', SVG('<path d="M7 7h4v4c0 3-1.5 5-4 6M15 7h4v4c0 3-1.5 5-4 6"/>'), 'Quote ( > )'],
  ['code', SVG('<path d="M8 8l-4 4 4 4M16 8l4 4-4 4"/>'), 'Code block'],
  '|', ['link', SVG('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>'), 'Link'],
  ['image', baer.icon('image'), 'Image: clipboard, screenshot or file'],
  ['remind', baer.icon('clock'), 'Remind me: adds a task with a reminder linked to this note'],
  ['clear', SVG('<path d="M5 6h12M9 6l-2 13M14 6l-1 5M4 20l16-16"/>'), 'Clear formatting'],
];

function mount(el, params) {
  el.innerHTML = `<div class="notes">
    <aside class="nl">
      <div class="nl-top"><input class="nl-search" placeholder="Search notes" spellcheck="false"><button class="ib nl-new" title="New note (Ctrl N)">${baer.icon('plus')}</button></div>
      <div class="nl-list"></div>
    </aside>
    <section class="ne">
      <input class="ne-title" placeholder="Title" spellcheck="false">
      <div class="ne-tools">${TOOLS.map(t => t === '|' ? '<span class="sep"></span>' : `<button data-cmd="${t[0]}" title="${t[2]}">${t[1]}</button>`).join('')}
        <span class="ne-linkbox" hidden><input class="ne-link" placeholder="https://…  then Enter"></span>
        <span class="ne-linkbox ne-remindbox" hidden><input class="ne-remind" placeholder="Remind me when? e.g. tomorrow 9:00, fri 14:00 · Enter"><span class="hint ne-remindlbl"></span></span></div>
      <div class="ne-body" contenteditable="true" spellcheck="true"></div>
      <input type="file" class="ne-file" accept="image/*" hidden>
    </section>
  </div>`;
  const q = s => el.querySelector(s);
  V = {el, q, id: null, dirty: false, timer: 0, range: null, saving: null, savedAt: null,
    title: q('.ne-title'), body: q('.ne-body'), list: q('.nl-list'), search: q('.nl-search')};
  document.execCommand('defaultParagraphSeparator', false, 'p');

  V.search.addEventListener('input', drawList);
  q('.nl-new').onclick = () => newNote();
  V.list.addEventListener('click', e => { const r = e.target.closest('[data-id]'); if (r) openNote(r.dataset.id); });
  V.title.addEventListener('input', dirty);
  V.title.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === 'ArrowDown') { e.preventDefault(); focusBody(); } });
  V.body.addEventListener('input', onInput);
  V.body.addEventListener('paste', onPaste);
  V.body.addEventListener('drop', onDrop);
  V.body.addEventListener('click', onBodyClick);
  V.body.addEventListener('keydown', onBodyKey);
  document.addEventListener('selectionchange', rememberRange);
  q('.ne-tools').addEventListener('mousedown', e => { if (e.target.closest('button')) e.preventDefault(); });  // keep the editor selection
  q('.ne-tools').addEventListener('click', e => { const b = e.target.closest('button[data-cmd]'); if (b) tool(b.dataset.cmd); });
  q('.ne-link').addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); const url = e.target.value.trim(); q('.ne-linkbox').hidden = true; restoreRange(); if (url) { document.execCommand('createLink', false, /^[a-z]+:/i.test(url) ? url : 'https://' + url); dirty(); } }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); q('.ne-linkbox').hidden = true; restoreRange(); }
  });
  const rin = q('.ne-remind');
  rin.addEventListener('input', () => { const p = baer.time.parse(rin.value); q('.ne-remindlbl').textContent = rin.value.trim() ? (p.date ? '→ ' + p.label : '…') : ''; });
  rin.addEventListener('keydown', async e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); q('.ne-remindbox').hidden = true; restoreRange(); return; }
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const p = baer.time.parse(rin.value);
    if (!p.date) return baer.toast('I didn’t understand that time. Try “tomorrow 9:00” or “in 2 h”.');
    await flush();
    const sel = (V.range && !V.range.collapsed ? V.range.toString() : '').trim();
    const noteTitle = V.title.value.trim() || 'Note';
    try {
      await baer.call('tasks', 'add', {title: (sel || noteTitle).slice(0, 200), notes: sel ? `From note “${noteTitle}”` : '',
        remind_at: p.date.getTime() / 1000, note_id: V.id || null});
      baer.toast(`Reminder set · ${p.label}`);
    } catch (err) { baer.toast(baer.has('tasks') ? err.message : 'Turn on the Tasks plugin to set reminders'); }
    q('.ne-remindbox').hidden = true; rin.value = ''; q('.ne-remindlbl').textContent = ''; restoreRange();
  });
  q('.ne-file').addEventListener('change', async e => { const f = e.target.files[0]; e.target.value = ''; if (f) insertImage(await baer.image.normalize(f)); });

  drawList();
  if (params.id) openNote(params.id);
  else if (params.new || !index.length) newNote(params.text || '', params.title || '');
  else openNote(index[0].id);
}
function unmount() { flush(); document.removeEventListener('selectionchange', rememberRange); V = null; }

function footer() {
  if (!V) return;
  const cur = index.find(n => n.id === V.id);
  baer.footer([
    {label: 'New', keys: 'Ctrl N', run: () => newNote()},
    {label: 'Copy as Markdown', keys: 'Ctrl Shift C', run: copyMd},
    {label: cur?.pinned ? 'Unpin' : 'Pin', icon: 'star', disabled: !V.id, run: togglePin},
    {label: 'Delete', icon: 'trash', disabled: !V.id, run: del},
  ], `<span class="muted">${V.saving ? 'Saving…' : V.dirty ? 'Edited' : V.savedAt ? 'Saved ' + V.savedAt : ''}</span>`);
}

/* ---------- list ---------- */
const fmtDate = t => { const d = new Date(t * 1000), n = new Date(); return d.toDateString() === n.toDateString() ? d.toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'}) : d.toLocaleDateString([], {day: '2-digit', month: 'short'}); };
function drawList() {
  if (!V) return;
  const f = V.search.value.trim().toLowerCase();
  const list = f ? index.filter(n => (n.title + ' ' + (n.text || '')).toLowerCase().includes(f)) : index;
  V.list.innerHTML = list.length ? list.map(n => `<div class="nl-item${n.id === V.id ? ' on' : ''}" data-id="${n.id}">
      <div class="t">${n.pinned ? `<span class="pin">${baer.icon('star')}</span>` : ''}${baer.esc(n.title || 'Untitled')}</div>
      <div class="s"><span>${fmtDate(n.updated)}</span> ${baer.esc((n.snippet || '').slice(0, 70))}</div></div>`).join('')
    : `<div class="nl-empty">${f ? 'No matching notes' : 'No notes yet'}</div>`;
}

/* ---------- open / new / save ---------- */
async function openNote(id) {
  await flush();
  try {
    const n = await plugin.call('load', {id});
    if (!V) return;
    V.id = n.id; V.title.value = n.title === 'Untitled' ? '' : n.title;
    V.body.innerHTML = sanitize(n.html) || '<p><br></p>';
    V.dirty = false; V.savedAt = null; drawList(); footer(); baer.status('');
  } catch (e) { baer.toast(e.message); await refreshIndex(); }
}
async function newNote(text = '', title = '') {
  await flush();
  if (!V) return;
  V.id = null; V.title.value = title; V.dirty = !!(text || title);
  V.body.innerHTML = text ? text.split(/\n/).map(l => `<p>${baer.esc(l) || '<br>'}</p>`).join('') : '<p><br></p>';
  drawList(); footer();
  if (V.dirty) schedule();
  (title ? focusBody : () => V.title.focus())();
}
function dirty() { if (!V) return; V.dirty = true; footer(); schedule(); }
function schedule() { clearTimeout(V.timer); V.timer = setTimeout(() => flush(), 700); }
async function flush() {
  if (!V) return;
  clearTimeout(V.timer);
  if (V.saving) await V.saving;
  if (!V || !V.dirty) return;
  const text = V.body.innerText.replace(/ /g, ' ').trim();
  const hasImg = !!V.body.querySelector('img');
  let title = V.title.value.trim();
  if (!V.id && !title && !text && !hasImg) { V.dirty = false; return; }  // never save empty new notes
  if (!title) title = (text.split('\n').find(l => l.trim()) || (hasImg ? 'Image' : 'Untitled')).slice(0, 80);
  const v = V, html = sanitize(V.body.innerHTML);
  v.dirty = false; v.saving = plugin.call('save', {id: v.id, title, html, text});
  footer();
  try { const m = await v.saving; v.id = m.id; v.savedAt = new Date().toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'}); }
  catch (e) { v.dirty = true; baer.toast('Could not save note: ' + e.message); }
  finally { v.saving = null; }
  await refreshIndex(); footer();
}

/* ---------- editing ---------- */
function rememberRange() {
  const s = getSelection();
  if (V && s.rangeCount && V.body.contains(s.anchorNode)) V.range = s.getRangeAt(0).cloneRange();
}
function restoreRange() {
  V.body.focus();
  if (V.range) { const s = getSelection(); s.removeAllRanges(); s.addRange(V.range); }
}
function focusBody() { V.body.focus(); if (!V.range) { const r = document.createRange(); r.selectNodeContents(V.body); r.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(r); } }
function closestIn(tag) {
  let n = getSelection().anchorNode;
  while (n && n !== V.body) { if (n.nodeType === 1 && n.tagName === tag) return n; n = n.parentNode; }
  return null;
}
function block(tag) { const cur = closestIn(tag.toUpperCase()); document.execCommand('formatBlock', false, cur ? 'p' : tag); }
function checklist() {
  const ul = closestIn('UL');
  if (ul && ul.classList.contains('checklist')) { document.execCommand('insertUnorderedList'); return; }
  if (!ul) document.execCommand('insertUnorderedList');
  closestIn('UL')?.classList.add('checklist');
}
function tool(cmd) {
  if (cmd !== 'link' && cmd !== 'image' && cmd !== 'remind') restoreRange();
  switch (cmd) {
    case 'h1': case 'h2': block(cmd); break;
    case 'quote': block('blockquote'); break;
    case 'code': block('pre'); break;
    case 'ul': document.execCommand('insertUnorderedList'); break;
    case 'ol': document.execCommand('insertOrderedList'); break;
    case 'check': checklist(); break;
    case 'clear': document.execCommand('removeFormat'); document.execCommand('unlink'); break;
    case 'remind': {
      if (!baer.has('tasks')) return baer.toast('Turn on the Tasks plugin (Settings → Plugins) to set reminders');
      const box = V.q('.ne-remindbox'); box.hidden = false; V.q('.ne-remind').focus(); return;
    }
    case 'link': {
      if (!V.range || V.range.collapsed) return baer.toast('Select some text first, then click Link');
      const box = V.q('.ne-linkbox'); box.hidden = false; const i = V.q('.ne-link'); i.value = ''; i.focus(); return;
    }
    case 'image':
      baer.menu([
        {title: 'Paste image from clipboard', icon: 'copy', run: async () => { const u = await baer.clipboard.image(); u ? insertImage(u) : baer.toast('There is no image in the clipboard'); }},
        {title: 'Take a screenshot…', icon: 'image', run: async () => { const u = await baer.screenshot(); if (u && V) insertImage(u); }},
        {title: 'Choose a file…', icon: 'folder', run: () => V.q('.ne-file').click()},
      ], 'Insert image');
      return;
    default: document.execCommand(cmd);
  }
  dirty();
}
function insertImage(url) {
  if (!V) return;
  restoreRange();
  document.execCommand('insertHTML', false, `<img src="${url}" alt="image"><p><br></p>`);
  dirty();
}
async function onPaste(e) {
  const cd = e.clipboardData; if (!cd) return;
  const img = [...cd.items].find(i => i.kind === 'file' && i.type.startsWith('image/'));
  if (img) { e.preventDefault(); insertImage(await baer.image.normalize(img.getAsFile())); return; }
  const html = cd.getData('text/html');
  if (html) { e.preventDefault(); document.execCommand('insertHTML', false, sanitize(html)); stripStyles(); dirty(); }
}
// Chromium copies computed colours inline when inserting HTML; they would break theme switching.
function stripStyles() {
  V.body.querySelectorAll('[style]').forEach(el => el.removeAttribute('style'));
  V.body.querySelectorAll('span:not([class])').forEach(sp => sp.replaceWith(...sp.childNodes));
  V.body.querySelectorAll('font').forEach(f => f.replaceWith(...f.childNodes));
}
async function onDrop(e) {
  const files = [...(e.dataTransfer?.files || [])].filter(f => f.type.startsWith('image/'));
  if (!files.length) return;
  e.preventDefault();
  for (const f of files) insertImage(await baer.image.normalize(f));
}
const SHORTCUTS = [[/^#$/, () => block('h1')], [/^##$/, () => block('h2')], [/^[-*]$/, () => document.execCommand('insertUnorderedList')],
  [/^1[.)]$/, () => document.execCommand('insertOrderedList')], [/^>$/, () => block('blockquote')], [/^\[ ?\]$/, checklist], [/^```$/, () => block('pre')]];
function onInput(e) {
  if (e.inputType === 'insertText' && e.data === ' ') {
    const s = getSelection(), node = s.anchorNode;
    if (node && node.nodeType === 3 && s.anchorOffset === node.textContent.length) {
      const marker = node.textContent.replace(/ /g, ' ').trimEnd();
      const blk = node.parentNode;
      const sc = SHORTCUTS.find(([re]) => re.test(marker));
      if (sc && blk && blk !== V.body && blk.textContent.replace(/ /g, ' ').trim() === marker && !closestIn('LI')) {
        // deferred: Chromium ignores editing commands issued from inside another edit's input event
        setTimeout(() => {
          if (!V || !node.isConnected) return;
          node.textContent = ''; if (!blk.querySelector('br')) blk.append(document.createElement('br'));
          const r = document.createRange(); r.setStart(blk, 0); r.collapse(true); s.removeAllRanges(); s.addRange(r);
          sc[1](); dirty();
        }, 0);
      }
    }
  }
  dirty();
}
function onBodyClick(e) {
  const li = e.target.closest('ul.checklist > li');
  if (li && e.clientX - li.getBoundingClientRect().left < 24) { li.classList.toggle('checked'); dirty(); return; }
  const a = e.target.closest('a[href]');
  if (a && (e.ctrlKey || e.metaKey)) { e.preventDefault(); baer.openUrl(a.getAttribute('href')); }
}
function onBodyKey(e) {
  if (e.key === 'Tab') { e.preventDefault(); document.execCommand(e.shiftKey ? 'outdent' : 'indent'); dirty(); }
}

/* ---------- actions ---------- */
function copyMd() { if (V) baer.copy(toMarkdown(V.body), null, {hide: false, toast: 'Copied as Markdown'}); }
async function togglePin() { const cur = index.find(n => n.id === V.id); if (!cur) return; await plugin.call('set_pinned', {id: cur.id, pinned: !cur.pinned}); await refreshIndex(); footer(); }
let armed = 0;
async function del() {
  if (!V?.id) return;
  if (Date.now() - armed > 4000) { armed = Date.now(); return baer.toast('Click Delete again to move this note to the trash'); }
  armed = 0; const id = V.id; V.dirty = false;
  await plugin.call('delete', {id}); await refreshIndex();
  if (index.length) openNote(index[0].id); else newNote();
  baer.toast('Note deleted (kept in the notes\\trash folder)');
}
async function quickNote(text) {
  const t = text.trim(); if (!t) return;
  const title = t.split('\n')[0].slice(0, 80);
  await plugin.call('save', {title, html: t.split('\n').map(l => `<p>${baer.esc(l) || '<br>'}</p>`).join(''), text: t});
  await refreshIndex(); baer.toast('Saved to Notes'); baer.search('');
}
const noteItem = (n, score) => ({key: `note:${n.id}`, title: n.title || 'Untitled', subtitle: (n.snippet || '').replace(/\s+/g, ' ').slice(0, 90), icon: 'note', score, badge: 'Note',
  actionLabel: 'Open', run: () => baer.open('notes', 'main', {id: n.id}),
  actions: [{title: 'Copy text', icon: 'copy', run: () => baer.copy(n.text || '', null, {hide: false})}]});

plugin.register({
  commands: [
    {id: 'open', title: 'Notes', subtitle: 'Your notes, checklists and images', keywords: ['note', 'notes', 'todo', 'checklist', 'memo'], view: 'main'},
    {id: 'new', title: 'New note', subtitle: 'Start a blank note', keywords: ['note', 'create', 'write', 'memo'], icon: 'plus', view: 'main', params: {new: true}},
    {id: 'clip', title: 'New note from clipboard', keywords: ['note', 'paste', 'clipboard'], icon: 'copy', hidden: true,
      run: async () => baer.open('notes', 'main', {new: true, text: await baer.clipboard.read()})},
  ],
  slash: [{name: 'note', aliases: ['n', 'notes'], args: '<text to save>', description: 'Quick note: saves what you type (Ctrl+K to open it instead)', icon: 'note',
    suggest(arg) {
      if (!arg) return [{title: 'Open notes', run: () => baer.open('notes')}, ...index.slice(0, 8).map(n => noteItem(n))];
      const al = arg.toLowerCase();
      return [{title: `Save note: “${arg.length > 60 ? arg.slice(0, 60) + '…' : arg}”`, subtitle: 'Enter saves it to Notes without leaving the launcher', icon: 'plus', actionLabel: 'Save',
        run: () => quickNote(arg), actions: [{title: 'Create and open', icon: 'note', run: () => baer.open('notes', 'main', {new: true, text: arg})}]},
      ...index.filter(n => (n.title + ' ' + (n.text || '')).toLowerCase().includes(al)).slice(0, 6).map(n => noteItem(n))];
    }}],
  search(q) {
    if (q.length < 2) return [];
    const ql = q.toLowerCase();
    return index.filter(n => (n.title + ' ' + (n.text || '')).toLowerCase().includes(ql)).slice(0, 5)
      .map(n => noteItem(n, n.title.toLowerCase().startsWith(ql) ? 85 : n.title.toLowerCase().includes(ql) ? 70 : 45));
  },
  tools: [
    {name: 'create_note', description: 'Save a new note in Bär Notes. Content is Markdown (headings, lists, "- [ ]" checklists, links).',
      parameters: {type: 'object', properties: {title: {type: 'string'}, content: {type: 'string', description: 'Markdown'}}, required: ['title', 'content']},
      run: async ({title, content}) => {
        const html = mdToHtml(String(content || '')), tmp = document.createElement('div'); tmp.innerHTML = html;
        const m = await plugin.call('save', {title, html, text: tmp.innerText}); await refreshIndex(); return {saved: m.title, id: m.id};
      }},
    {name: 'search_notes', description: "Search the user's notes by words in the title or text. Returns ids, titles and snippets.",
      parameters: {type: 'object', properties: {query: {type: 'string'}}, required: ['query']},
      run: async ({query}) => (await plugin.call('search', {query, limit: 10})).map(n => ({id: n.id, title: n.title, snippet: n.snippet}))},
    {name: 'read_note', description: 'Read the full text of a note (as Markdown) by its id from search_notes.',
      parameters: {type: 'object', properties: {id: {type: 'string'}}, required: ['id']},
      run: async ({id}) => { const n = await plugin.call('load', {id}); const d = document.createElement('div'); d.innerHTML = sanitize(n.html); return {title: n.title, markdown: toMarkdown(d)}; }},
  ],
  views: {
    main: {
      title: 'Notes', mount, unmount,
      focus: () => { if (V && !V.el.contains(document.activeElement)) focusBody(); },
      onHide: () => flush(),
      onKey(e) {
        if (!V) return;
        if (e.ctrlKey && e.key.toLowerCase() === 'n') { newNote(); return true; }
        if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'c') { copyMd(); return true; }
        if (e.ctrlKey && e.key.toLowerCase() === 's') { flush(); return true; }
        if (e.ctrlKey && e.key.toLowerCase() === 'f') { V.search.focus(); V.search.select(); return true; }
      },
    },
  },
});
plugin.sanitize = sanitize; plugin.toMarkdown = toMarkdown;   // exposed for tests
