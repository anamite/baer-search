// Mail check: list unread mail, open it in Outlook, and let the AI read the list with a tool.

let last = null;
const when = s => { if (!s) return ''; const d = new Date(s), n = new Date(); return d.toDateString() === n.toDateString() ? d.toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'}) : d.toLocaleDateString([], {day: '2-digit', month: 'short'}); };

async function load(box) {
  // first load: a loading block; refresh: keep the list and show the small bear in the header
  if (!last) box.replaceChildren(baer.ui.loading('Checking mail…'));
  try { last = await baer.busy(plugin.call('unread')); }
  catch (e) { box.innerHTML = `<div class="err">${baer.esc(e.message)}</div>`; return; }
  const it = last.items;
  box.innerHTML = `<div class="label">${last.total} unread<span>${last.source === 'outlook' ? 'Outlook' : 'IMAP'}</span></div>` + (it.length
    ? `<div class="mails">${it.map((m, i) => `<div class="mail" data-i="${i}"><div class="grow"><div class="row-flex"><b class="from">${baer.esc(m.from || '')}</b><span class="grow"></span><span class="muted">${when(m.received)}</span></div>
        <div class="subj">${baer.esc(m.subject || '(no subject)')}</div>${m.preview ? `<div class="hint">${baer.esc(m.preview)}</div>` : ''}</div></div>`).join('')}</div>`
    : '<div class="empty">Inbox zero 🎉</div>');
  box.querySelectorAll('.mail').forEach(el => el.onclick = () => openMail(last.items[+el.dataset.i]));
}
async function openMail(m) {
  if (last.source === 'outlook') { baer.toast('Opening in Outlook…'); try { await plugin.call('open_mail', {id: m.id}); baer.hide(); } catch (e) { baer.toast(e.message); } }
  else if (plugin.settings.webmail_url) { baer.openUrl(plugin.settings.webmail_url); baer.hide(); }
  else baer.toast('Set a webmail address in the plugin settings to open IMAP mails');
}

plugin.register({
  commands: [{id: 'open', title: 'Unread mail', subtitle: 'Outlook or IMAP inbox', keywords: ['mail', 'email', 'inbox', 'outlook', 'unread'], view: 'main', slash: 'mail', slashAliases: ['inbox']}],
  views: {main: {
    title: 'Unread mail',
    mount(el) {
      el.innerHTML = '<div class="pad stack mailv"></div>';
      const box = el.querySelector('.mailv');
      baer.footer([{label: 'Refresh', keys: 'F5', primary: true, run: () => load(box)}, {label: 'Settings', run: () => baer.open('settings', 'main', {section: 'plugins'})}]);
      load(box);
    },
    onKey(e) { if (e.key === 'F5') { load(document.querySelector('.mailv')); return true; } },
  }},
  tools: [{name: 'unread_mail', description: "List the user's unread emails (sender, subject, received time; preview if enabled).",
    parameters: {type: 'object', properties: {limit: {type: 'number', description: 'How many, newest first (default 20)'}}},
    run: async ({limit}) => { const r = await plugin.call('unread', {limit: limit || null}); return {total_unread: r.total, mails: r.items.map(({id, ...m}) => m)}; }}],
});
