// AI memory: what AI Chat remembers about you (short facts) and the recent actions it sees.
// The data lives in Bär's core (memory.json); this is only the window onto it.

let V = null;

const when = ts => {
  const d = new Date(ts * 1000), now = new Date();
  return d.toDateString() === now.toDateString() ? d.toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'})
    : d.toLocaleDateString([], {day: 'numeric', month: 'short'}) + ' ' + d.toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'});
};

async function refresh() {
  if (!V) return;
  V.data = await baer.memory.get();
  draw();
}

function draw() {
  if (!V) return;
  const {facts, actions} = V.data || {facts: [], actions: []};
  const on = baer.memory.enabled();
  const n = baer.config()?.memory?.actions ?? 6;
  V.body.innerHTML = `
    ${on ? '' : `<div class="mem-off">${baer.icon('info')}<span>Memory is off, so nothing is recorded or sent. Turn it on in Settings → AI provider → Experimental.</span><button class="btn sm" data-act="settings">Open settings</button></div>`}
    <div class="mem-add"><input class="mem-new" placeholder="Add something the AI should remember, e.g. “I write emails in German”" spellcheck="false" maxlength="240"><button class="btn sm primary" data-act="add">${baer.icon('plus')}<span>Add</span></button></div>
    <div class="label">Remembered <span>${facts.length} ${facts.length === 1 ? 'point' : 'points'} · sent with every AI Chat message</span></div>
    <div class="mem-list">${facts.length ? [...facts].reverse().map(f => `
      <div class="mem-row" data-id="${f.id}">
        <input class="mem-text" value="${baer.esc(f.text)}" spellcheck="false" maxlength="240" title="Click to edit, Enter to save">
        <span class="badge${f.source === 'ai' ? ' acc' : ''}" title="${f.source === 'ai' ? 'The AI saved this' : 'You added this'}">${f.source === 'ai' ? 'AI' : 'You'}</span>
        <span class="faint mem-ts">${when(f.ts)}</span>
        <button class="ib x" data-del="${f.id}" title="Forget">${baer.icon('trash')}</button>
      </div>`).join('') : `<div class="mem-empty faint">Nothing yet. Tell AI Chat something about yourself (“remember that I …”), or add a point above.</div>`}</div>
    <div class="label">Recent actions <span>the AI sees the last ${n} · one line each, no content</span>${actions.length ? '<button class="btn sm ghost" data-act="clear-actions">Clear</button>' : ''}</div>
    <div class="mem-acts">${actions.length ? [...actions].reverse().map((a, i) => `<div class="mem-act${i < n ? ' seen' : ''}"><span class="mono faint">${when(a.ts)}</span><span>${baer.esc(a.text)}</span></div>`).join('')
      : `<div class="mem-empty faint">${on ? 'Open apps, files or commands, use the Writer or ask AI, and short notes appear here.' : 'Nothing recorded while memory is off.'}</div>`}</div>`;
}

async function add() {
  const inp = V.body.querySelector('.mem-new'), t = inp.value.trim();
  if (!t) return inp.focus();
  const r = await baer.memory.add(t, 'user');
  if (!r?.ok) return baer.toast(r?.error || 'Could not save');
  inp.value = ''; await refresh(); V.body.querySelector('.mem-new')?.focus();
}

function mount(el) {
  el.innerHTML = '<div class="mem pad stack"></div>';
  V = {el, body: el.querySelector('.mem'), data: null};
  V.body.addEventListener('click', async e => {
    const b = e.target.closest('[data-act],[data-del]'); if (!b) return;
    if (b.dataset.del) { await baer.memory.remove(b.dataset.del); refresh(); }
    else if (b.dataset.act === 'add') add();
    else if (b.dataset.act === 'settings') baer.open('settings', 'main', {section: 'ai'});
    else if (b.dataset.act === 'clear-actions') { await baer.memory.clear('actions'); refresh(); }
  });
  V.body.addEventListener('keydown', async e => {
    if (e.target.classList.contains('mem-new') && e.key === 'Enter') { e.preventDefault(); add(); }
    if (e.target.classList.contains('mem-text')) {
      if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); draw(); }
    }
  });
  V.body.addEventListener('focusout', async e => {   // save an edited point when leaving it
    const inp = e.target.closest?.('.mem-text'); if (!inp) return;
    const id = inp.closest('.mem-row').dataset.id, f = V.data.facts.find(x => x.id === id);
    if (f && inp.value.trim() !== f.text) { await baer.memory.update(id, inp.value); refresh(); }
  });
  baer.footer([
    {label: 'Add', keys: '↵', primary: true, run: add},
    {label: 'Forget everything', icon: 'trash', run: () => baer.menu([
      {title: 'Forget all remembered points and actions', icon: 'trash', danger: true, run: async () => { await baer.memory.clear('all'); refresh(); baer.toast('Memory cleared'); }},
      {title: 'Cancel', icon: 'x', run: () => {}},
    ], 'Clear AI memory?')},
  ]);
  draw(); refresh();
  setTimeout(() => V?.body.querySelector('.mem-new')?.focus(), 0);
}

plugin.register({
  commands: [
    {id: 'open', title: 'AI memory', subtitle: 'What AI Chat remembers about you, and the recent actions it sees',
      keywords: ['memory', 'remember', 'facts', 'ai', 'context', 'gedächtnis'], view: 'main', slash: 'memory'},
  ],
  slash: [
    {name: 'remember', aliases: ['rem'], args: '<fact>', description: 'Tell the AI something to remember, e.g. /remember I prefer short answers',
      label: q => (q ? `Remember: “${q}”` : 'Type what the AI should remember'),
      run: async q => {
        if (!q) return baer.open('memory');
        const r = await baer.memory.add(q, 'user');
        baer.toast(r?.ok ? (baer.memory.enabled() ? 'Remembered' : 'Saved. Memory is off: turn it on in Settings → AI provider → Experimental') : (r?.error || 'Could not save'), 3500);
      }},
  ],
  views: {main: {title: 'AI memory', mount, unmount() { V = null; }, focus: () => V?.body.querySelector('.mem-new')?.focus()}},
});
