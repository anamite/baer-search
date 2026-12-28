// Tasks: lists, to-dos with optional description, reminders (Windows notifications), repeats and note links.

let D = {lists: [{id: 'inbox', name: 'Inbox'}], items: []};
let V = null;                         // mounted view: {el, view, open, showDone}
const refresh = () => plugin.call('data').then(d => { D = d || D; if (V) draw(); }).catch(e => console.error('tasks:', e));
refresh();
plugin.on('changed', refresh);
plugin.on('notification-click', d => baer.open('tasks', 'main', d && d.id ? {focus: d.id} : {view: (d && d.view) || 'upcoming'}));

const esc = s => baer.esc(s);
const now = () => Date.now() / 1000;
const endOfToday = () => { const d = new Date(); d.setHours(23, 59, 59, 999); return d.getTime() / 1000; };
const parse = text => baer.time.parse(text, {defaultHour: +plugin.settings.default_hour || 9});
const label = t => baer.time.label(new Date(t * 1000));
const listName = id => (D.lists.find(l => l.id === id) || {name: 'Inbox'}).name;
const open = (id, extra = {}) => baer.open('tasks', 'main', {focus: id, ...extra});
const REPEAT = [['', 'Does not repeat'], ['daily', 'Every day'], ['weekdays', 'Every weekday'], ['weekly', 'Every week'], ['monthly', 'Every month']];

async function add(title, opts = {}) {
  const p = opts.parsed || parse(title);
  const t = await plugin.call('add', {title: p.text || title, list: opts.list || 'inbox', notes: opts.notes || '',
    remind_at: p.date ? p.date.getTime() / 1000 : null, repeat: opts.repeat || '', note_id: opts.note_id || null});
  return {task: t, when: p.date};
}
async function upd(id, fields) { try { await plugin.call('update', {id, ...fields}); } catch (e) { baer.toast(e.message); } }
async function snooze(id, minutes, until) { await plugin.call('snooze', {id, minutes: minutes || null, until: until || null}); baer.toast(until ? `Snoozed until ${label(until)}` : `Snoozed ${minutes >= 60 ? minutes / 60 + ' h' : minutes + ' min'}`); }
const tomorrow9 = () => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(+plugin.settings.default_hour || 9, 0, 0, 0); return d.getTime() / 1000; };

/* ---------- which items a view shows ---------- */
function itemsFor(view) {
  const open = D.items.filter(x => !x.done);
  if (view === 'today') return open.filter(x => x.remind_at && x.remind_at <= endOfToday()).sort((a, b) => a.remind_at - b.remind_at);
  if (view === 'upcoming') return open.filter(x => x.remind_at).sort((a, b) => a.remind_at - b.remind_at);
  return open.filter(x => x.list === view).sort((a, b) => (a.order ?? a.created) - (b.order ?? b.created));
}
const doneFor = view => D.items.filter(x => x.done && (view === 'today' || view === 'upcoming' ? false : x.list === view)).sort((a, b) => (b.done_at || 0) - (a.done_at || 0));

/* ---------- view ---------- */
function mount(el, params) {
  el.innerHTML = `<div class="tasks">
    <aside class="tl"><div class="tl-list"></div><button class="tl-new">${baer.icon('plus')}<span>New list</span></button></aside>
    <section class="tm">
      <div class="tm-head"><input class="tm-name" spellcheck="false"><span class="tm-count"></span><button class="ib tm-menu" title="List actions">${baer.icon('gear')}</button></div>
      <div class="tm-add">${baer.icon('plus')}<input class="tm-input" placeholder="Add a task… e.g. “Call Dana tomorrow 15:00”" spellcheck="false"><span class="when" hidden></span></div>
      <div class="tm-items"></div>
    </section>
  </div>`;
  const q = s => el.querySelector(s);
  V = {el, q, view: params.view || 'inbox', open: params.focus || null, showDone: false};
  if (params.focus) { const it = D.items.find(x => x.id === params.focus); if (it) V.view = it.done ? it.list : (it.remind_at ? 'upcoming' : it.list); }
  const input = q('.tm-input'), chip = q('.when');
  input.addEventListener('input', () => { const p = parse(input.value); chip.hidden = !p.date; chip.innerHTML = p.date ? `${baer.icon('clock')}${esc(p.label)}` : ''; });
  input.addEventListener('keydown', async e => {
    if (e.key !== 'Enter' || !input.value.trim()) return;
    e.preventDefault();
    const list = V.view === 'today' || V.view === 'upcoming' ? 'inbox' : V.view;
    const r = await add(input.value.trim(), {list});
    input.value = ''; chip.hidden = true;
    if (r.when) baer.toast(`Reminder set · ${baer.time.label(r.when)}`);
    await refresh();
  });
  q('.tl-list').addEventListener('click', e => { const b = e.target.closest('[data-view]'); if (b) { V.view = b.dataset.view; V.open = null; V.showDone = false; draw(); } });
  q('.tl-new').onclick = async () => { const l = await plugin.call('add_list', {name: 'New list'}); await refresh(); V.view = l.id; draw(); q('.tm-name').focus(); q('.tm-name').select(); };
  q('.tm-name').addEventListener('change', e => { if (!['today', 'upcoming', 'inbox'].includes(V.view)) plugin.call('rename_list', {id: V.view, name: e.target.value}); });
  q('.tm-name').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); input.focus(); } });
  q('.tm-menu').onclick = () => baer.menu([
    {title: 'Clear completed', icon: 'check', run: async () => { await plugin.call('clear_done', {list: V.view}); }},
    !['today', 'upcoming', 'inbox'].includes(V.view) ? {title: 'Delete this list (tasks move to Inbox)', icon: 'trash', danger: true, run: async () => { await plugin.call('delete_list', {id: V.view}); V.view = 'inbox'; }} : null,
  ].filter(Boolean), listName(V.view));
  q('.tm-items').addEventListener('click', onItemsClick);
  q('.tm-items').addEventListener('change', onItemsChange);
  draw();
  refresh();
  if (!params.focus) input.focus();
}
function unmount() { V = null; }

function counts() {
  const open = D.items.filter(x => !x.done), c = {today: itemsFor('today').length, upcoming: open.filter(x => x.remind_at).length};
  for (const l of D.lists) c[l.id] = open.filter(x => x.list === l.id).length;
  return c;
}
function draw() {
  if (!V) return;
  const {q} = V, c = counts();
  const overdue = D.items.some(x => !x.done && x.remind_at && x.remind_at < now());
  const nav = (id, name, ic) => `<button class="tl-item${V.view === id ? ' on' : ''}" data-view="${id}">${baer.icon(ic)}<span>${esc(name)}</span>${c[id] ? `<em class="${id === 'today' && overdue ? 'hot' : ''}">${c[id]}</em>` : ''}</button>`;
  q('.tl-list').innerHTML = nav('today', 'Today', 'star') + nav('upcoming', 'Upcoming', 'clock') + '<div class="tl-sec">Lists</div>' + D.lists.map(l => nav(l.id, l.name, l.id === 'inbox' ? 'enter' : 'check')).join('');
  const smart = V.view === 'today' || V.view === 'upcoming';
  const name = q('.tm-name');
  if (document.activeElement !== name) name.value = smart ? (V.view === 'today' ? 'Today' : 'Upcoming') : listName(V.view);
  name.readOnly = smart || V.view === 'inbox';
  q('.tm-menu').hidden = smart;
  const items = itemsFor(V.view), done = doneFor(V.view);
  q('.tm-count').textContent = items.length ? `${items.length} open` : '';
  q('.tm-input').placeholder = smart ? 'Add a reminder… e.g. “in 20 min stretch” or “fri 14:00 call Dana”' : 'Add a task… e.g. “Call Dana tomorrow 15:00”';
  let html = items.map(row).join('');
  if (!items.length) html = `<div class="empty">${baer.icon(smart ? 'clock' : 'check')}<div>${V.view === 'today' ? 'Nothing due today' : V.view === 'upcoming' ? 'No reminders set' : 'No open tasks'}</div></div>`;
  if (done.length) html += `<button class="tm-done-toggle">${V.showDone ? '▾' : '▸'} Completed (${done.length})</button>` + (V.showDone ? done.map(row).join('') : '');
  q('.tm-items').innerHTML = html;
  const tog = q('.tm-done-toggle'); if (tog) tog.onclick = () => { V.showDone = !V.showDone; draw(); };
  if (V.open) q(`.ti[data-id="${V.open}"]`)?.scrollIntoView({block: 'nearest'});
  footer();
}
function row(it) {
  const od = !it.done && it.remind_at && it.remind_at < now();
  const isOpen = V.open === it.id;
  const smart = V.view === 'today' || V.view === 'upcoming';
  const meta = [
    it.remind_at ? `<span class="chip${od ? ' od' : ''}">${baer.icon('clock')}${esc(label(it.remind_at))}${it.repeat ? ' · ' + esc((REPEAT.find(r => r[0] === it.repeat) || [, ''])[1].toLowerCase()) : ''}</span>` : '',
    it.note_id ? `<span class="chip">${baer.icon('note')}note</span>` : '',
    smart ? `<span class="chip">${esc(listName(it.list))}</span>` : '',
    it.notes && !isOpen ? `<span class="desc">${esc(it.notes.split('\n')[0].slice(0, 90))}</span>` : '',
  ].join('');
  return `<div class="ti${it.done ? ' done' : ''}${isOpen ? ' open' : ''}${od ? ' overdue' : ''}" data-id="${it.id}">
    <div class="ti-row"><input type="checkbox" class="ti-check" ${it.done ? 'checked' : ''} title="Done">
      <div class="ti-main"><div class="ti-title">${esc(it.title)}</div>${meta ? `<div class="ti-meta">${meta}</div>` : ''}</div>
      <button class="ib ti-exp" title="Details">${baer.icon(isOpen ? 'up' : 'down')}</button></div>
    ${isOpen ? detail(it, od) : ''}</div>`;
}
function detail(it, od) {
  return `<div class="ti-detail">
    ${od || it.reminded ? `<div class="ti-due">${baer.icon('clock')}<b>Due ${esc(label(it.remind_at))}</b><span class="grow"></span>
      <button class="btn sm" data-act="snooze10">10 min</button><button class="btn sm" data-act="snooze60">1 h</button><button class="btn sm" data-act="snoozeTom">Tomorrow</button><button class="btn sm primary" data-act="done">Done</button></div>` : ''}
    <input class="d-title" value="${esc(it.title)}" placeholder="Title">
    <textarea class="d-notes" rows="3" placeholder="Description (optional)">${esc(it.notes || '')}</textarea>
    <div class="d-grid">
      <label>Reminder</label>
      <div class="row-flex"><input class="d-when" placeholder="e.g. tomorrow 9:00, fri 14:00, in 2 h" value=""><span class="d-whenlbl hint">${it.remind_at ? esc(label(it.remind_at)) : 'none'}</span>${it.remind_at ? `<button class="btn sm ghost" data-act="clearwhen">Remove</button>` : ''}</div>
      <label>Repeat</label>
      <select class="d-repeat">${REPEAT.map(([v, l]) => `<option value="${v}"${(it.repeat || '') === v ? ' selected' : ''}>${l}</option>`).join('')}</select>
      <label>List</label>
      <select class="d-list">${D.lists.map(l => `<option value="${l.id}"${it.list === l.id ? ' selected' : ''}>${esc(l.name)}</option>`).join('')}</select>
    </div>
    <div class="row-flex">${it.note_id ? `<button class="btn sm" data-act="note">${baer.icon('note')}Open note</button>` : ''}<span class="grow"></span><button class="btn sm danger" data-act="delete">${baer.icon('trash')}Delete</button></div>
  </div>`;
}
function footer() {
  const cur = V.open && D.items.find(x => x.id === V.open);
  baer.footer([
    {label: 'New task', keys: 'Ctrl N', run: () => V.q('.tm-input').focus()},
    cur ? {label: cur.done ? 'Mark open' : 'Mark done', keys: 'Ctrl ↵', primary: true, run: () => toggleDone(cur)} : null,
    cur && cur.remind_at ? {label: 'Snooze 1 h', run: () => snooze(cur.id, 60)} : null,
  ].filter(Boolean), `<span class="muted">Dates are understood in English and German</span>`);
}
async function toggleDone(it) { await upd(it.id, {done: !it.done}); }

function onItemsClick(e) {
  const card = e.target.closest('.ti'); if (!card) return;
  const id = card.dataset.id, it = D.items.find(x => x.id === id); if (!it) return;
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'snooze10') return snooze(id, 10);
  if (act === 'snooze60') return snooze(id, 60);
  if (act === 'snoozeTom') return snooze(id, null, tomorrow9());
  if (act === 'done') return upd(id, {done: true});
  if (act === 'clearwhen') return upd(id, {remind_at: null, repeat: ''});
  if (act === 'note') return baer.open('notes', 'main', {id: it.note_id});
  if (act === 'delete') { V.open = null; plugin.call('delete', {id}); return; }
  if (e.target.closest('.ti-check') || e.target.closest('.ti-detail')) return;
  V.open = V.open === id ? null : id; draw();
  if (V.open) V.q('.ti.open .d-title')?.focus();
}
function onItemsChange(e) {
  const card = e.target.closest('.ti'); if (!card) return;
  const id = card.dataset.id;
  if (e.target.classList.contains('ti-check')) return upd(id, {done: e.target.checked});
  if (e.target.classList.contains('d-title') && e.target.value.trim()) return upd(id, {title: e.target.value.trim()});
  if (e.target.classList.contains('d-notes')) return upd(id, {notes: e.target.value});
  if (e.target.classList.contains('d-repeat')) return upd(id, {repeat: e.target.value});
  if (e.target.classList.contains('d-list')) return upd(id, {list: e.target.value});
  if (e.target.classList.contains('d-when')) {
    const p = parse(e.target.value);
    if (!p.date) { baer.toast('I didn’t understand that time. Try “tomorrow 9:00” or “in 2 h”.'); return; }
    return upd(id, {remind_at: p.date.getTime() / 1000}).then(() => baer.toast(`Reminder set · ${p.label}`));
  }
}
document.addEventListener('input', e => {   // live preview of the parsed reminder time in the detail panel
  if (!V || !e.target.classList?.contains('d-when')) return;
  const p = parse(e.target.value), lbl = e.target.parentElement.querySelector('.d-whenlbl');
  if (lbl) lbl.textContent = e.target.value.trim() ? (p.date ? `→ ${p.label}` : 'not understood yet') : '';
});

/* ---------- launcher integration ---------- */
const taskItem = (it, score) => ({
  key: `task:${it.id}`, title: it.title, icon: 'check', score, badge: it.remind_at ? label(it.remind_at) : listName(it.list),
  subtitle: (it.remind_at && it.remind_at < now() ? 'Overdue · ' : '') + (it.notes ? it.notes.split('\n')[0].slice(0, 80) : listName(it.list)),
  actionLabel: 'Open', run: () => open(it.id),
  actions: [{title: 'Mark done', icon: 'check', run: () => upd(it.id, {done: true}).then(() => baer.toast('Done ✓'))},
    {title: 'Snooze 1 hour', icon: 'clock', run: () => snooze(it.id, 60)},
    {title: 'Snooze until tomorrow', icon: 'clock', run: () => snooze(it.id, null, tomorrow9())}],
});
function quickAddItem(arg, mustHaveTime) {
  const p = parse(arg);
  if (!arg) return {title: mustHaveTime ? 'Type when and what, e.g. “in 20 min stretch”' : 'Type a task, e.g. “send report fri 10:00”', icon: 'info', run: () => {}};
  if (mustHaveTime && !p.date) return {title: `Add a time: “${arg}”`, subtitle: 'e.g. “in 20 min …”, “tomorrow 9:00 …”, “fri 14:00 …”, “12.12. 10:00 …”', icon: 'info', run: () => {}};
  return {title: `${mustHaveTime ? 'Remind me' : 'Add task'}: “${p.text || arg}”`, subtitle: p.date ? `⏰ ${p.label}` : 'No reminder · add a time like “tomorrow 9:00” to get one', icon: mustHaveTime ? 'clock' : 'plus',
    actionLabel: 'Add', run: async () => { const r = await add(arg, {parsed: p}); baer.toast(r.when ? `Reminder set · ${baer.time.label(r.when)}` : 'Task added'); baer.search(''); },
    actions: [{title: 'Add and open', icon: 'check', run: async () => { const r = await add(arg, {parsed: p}); open(r.task.id); }}]};
}

plugin.register({
  commands: [{id: 'open', title: 'Tasks & reminders', subtitle: 'Your to-do lists and reminders', keywords: ['todo', 'task', 'reminder', 'list', 'aufgabe', 'erinnerung'], view: 'main', slash: 'tasks', slashAliases: ['todos']}],
  slash: [
    {name: 'todo', aliases: ['t', 'task'], args: '<task> [when]', description: 'Add a task, optionally with a reminder: /todo send report fri 10:00',
      suggest: arg => [quickAddItem(arg, false), ...D.items.filter(x => !x.done && arg && x.title.toLowerCase().includes(arg.toLowerCase())).slice(0, 5).map(x => taskItem(x))]},
    {name: 'remind', aliases: ['r', 'reminder', 'erinnere'], args: '<when> <what>', description: 'Reminder with a notification: /remind in 20 min stretch',
      suggest: arg => [quickAddItem(arg, true)]},
  ],
  search(q) {
    if (q.length < 2) return [];
    const ql = q.toLowerCase();
    return D.items.filter(x => !x.done && (x.title + ' ' + (x.notes || '')).toLowerCase().includes(ql)).slice(0, 6)
      .map(x => taskItem(x, x.title.toLowerCase().startsWith(ql) ? 85 : 65));
  },
  home() {
    const due = itemsFor('today');
    return due.length ? [{title: 'Due today', items: due.slice(0, 5).map(x => taskItem(x))}] : [];
  },
  tools: [
    {name: 'create_task', description: "Add a to-do to the user's task lists, optionally with a reminder (Windows notification). `when` accepts natural language (\"tomorrow 9:00\", \"in 20 min\", \"fri 14:00\") or ISO \"2026-12-12T15:30\".",
      parameters: {type: 'object', properties: {title: {type: 'string'}, notes: {type: 'string', description: 'Optional description'},
        when: {type: 'string', description: 'Optional reminder time'}, list: {type: 'string', description: 'Optional list name'},
        repeat: {type: 'string', enum: ['', 'daily', 'weekdays', 'weekly', 'monthly']}}, required: ['title']},
      run: async ({title, notes, when, list, repeat}) => {
        const p = when ? parse(' ' + when) : {date: null};
        if (when && !p.date) return {error: `Could not understand the time “${when}”`};
        const l = list ? D.lists.find(x => x.name.toLowerCase() === String(list).toLowerCase()) : null;
        const r = await add(title, {parsed: {text: title, date: p.date}, notes, list: l?.id, repeat});
        return {created: r.task.title, reminder: p.date ? p.label : null, list: listName(r.task.list), id: r.task.id};
      }},
    {name: 'list_tasks', description: 'List open tasks (and reminders) of the user, optionally of one list.',
      parameters: {type: 'object', properties: {list: {type: 'string'}, include_done: {type: 'boolean'}}},
      run: async ({list, include_done}) => {
        await refresh();
        const l = list ? D.lists.find(x => x.name.toLowerCase() === String(list).toLowerCase()) : null;
        return D.items.filter(x => (include_done || !x.done) && (!l || x.list === l.id))
          .map(x => ({id: x.id, title: x.title, list: listName(x.list), done: x.done, reminder: x.remind_at ? label(x.remind_at) : null, notes: x.notes || undefined}));
      }},
    {name: 'complete_task', description: 'Mark a task done by its id (from list_tasks).',
      parameters: {type: 'object', properties: {id: {type: 'string'}}, required: ['id']},
      run: async ({id}) => { await plugin.call('update', {id, done: true}); return {ok: true}; }},
  ],
  views: {
    main: {
      title: 'Tasks', mount, unmount,
      focus: () => { refresh(); if (V && !V.open) V.q('.tm-input').focus(); },
      onKey(e) {
        if (!V) return;
        if (e.ctrlKey && e.key.toLowerCase() === 'n') { V.q('.tm-input').focus(); return true; }
        const cur = V.open && D.items.find(x => x.id === V.open);
        if (e.ctrlKey && e.key === 'Enter' && cur) { toggleDone(cur); return true; }
        if (e.key === 'Escape' && V.open && !e.target.closest?.('.tm-add')) { V.open = null; draw(); return true; }
      },
    },
  },
});
plugin.parse = parse;   // for tests
