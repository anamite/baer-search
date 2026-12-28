// AI Chat: multi-turn conversation kept for as long as Bär runs.
// With Settings → AI provider → Experimental → "Let AI Chat use tools", the model may answer
// with tool calls; Bär runs them (asking first for risky ones) and feeds the results back.

const MAX_STEPS = 6;   // model calls per user message (tool call → result → model → …)

// conv items: {role:'user', content} | {role:'assistant', content, tool_calls?, ref?, error?}
//           | {role:'tool', id, name, args, status:'confirm'|'running'|'done'|'error'|'skipped', result}
let conv = [];
let V = null;          // mounted view
let req = null;        // running AI request
let busy = false;      // agent loop running
let pendingConfirm = null;
let runSeq = 0;        // each send() gets an id; an older run can never touch a newer one
let attachments = [];  // images (data URLs) waiting to be sent with the next message
let memNoTools = false; // the model rejected the memory tools once: keep sending memory, but without tools

function mount(el, params) {
  el.innerHTML = `<div class="chat">
    <div class="ch-log"></div>
    <div class="ch-atts" hidden></div>
    <div class="ch-input">
      <button class="btn ch-attach" title="Attach an image: clipboard, screenshot or file (you can also paste or drop one)">${baer.icon('image')}</button>
      <textarea rows="1" placeholder="Ask anything…  (Shift+Enter for a new line, paste an image to ask about it)"></textarea>
      <button class="btn primary ch-send" title="Send (Enter)"></button>
    </div>
    <input type="file" class="ch-file" accept="image/*" hidden>
  </div>`;
  V = {el, log: el.querySelector('.ch-log'), input: el.querySelector('textarea'), send: el.querySelector('.ch-send'), atts: el.querySelector('.ch-atts')};
  el.querySelector('.ch-attach').onclick = attachMenu;
  el.querySelector('.ch-file').addEventListener('change', async e => { const f = e.target.files[0]; e.target.value = ''; if (f) addImage(await baer.image.normalize(f)); });
  V.input.addEventListener('paste', async e => {
    const it = [...(e.clipboardData?.items || [])].find(i => i.kind === 'file' && i.type.startsWith('image/'));
    if (it) { e.preventDefault(); addImage(await baer.image.normalize(it.getAsFile())); }
  });
  el.addEventListener('dragover', e => e.preventDefault());
  el.addEventListener('drop', async e => {
    const files = [...(e.dataTransfer?.files || [])].filter(f => f.type.startsWith('image/')); if (!files.length) return;
    e.preventDefault(); for (const f of files) addImage(await baer.image.normalize(f));
  });
  V.atts.addEventListener('click', e => { const b = e.target.closest('[data-rm]'); if (b) { attachments.splice(+b.dataset.rm, 1); drawAtts(); } });
  V.input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey) { e.preventDefault(); send(); } });
  V.input.addEventListener('input', grow);
  V.send.onclick = () => (busy ? stop() : send());
  V.log.addEventListener('click', onLogClick);
  if (params.fresh) newChat(false);
  if (params.images) attachments.push(...params.images);
  draw(); drawAtts();
  if (params.clipboardImage) baer.clipboard.image().then(u => { u ? addImage(u) : baer.toast('There is no image in the clipboard'); });
  if (params.screenshot) screenshot();
  if (params.prompt) { V.input.value = params.prompt; send(); }
  V.input.focus();
}

/* ---------- image attachments (Screenshot Q&A) ---------- */
function addImage(url) { if (!url) return; attachments.push(url); drawAtts(); V?.input.focus(); }
function drawAtts() {
  if (!V) return;
  V.atts.hidden = !attachments.length;
  V.atts.innerHTML = attachments.map((u, i) => `<div class="att"><img src="${u}" alt=""><button class="att-x" data-rm="${i}" title="Remove">${baer.icon('x')}</button></div>`).join('')
    + (attachments.length ? '<span class="hint">Ask something about the image, or just press Enter</span>' : '');
}
async function screenshot() { const u = await baer.screenshot(); if (u) addImage(u); }
function attachMenu() {
  baer.menu([
    {title: 'Take a screenshot…', icon: 'image', run: screenshot},
    {title: 'Paste image from clipboard', icon: 'copy', run: async () => { const u = await baer.clipboard.image(); u ? addImage(u) : baer.toast('There is no image in the clipboard'); }},
    {title: 'Choose a file…', icon: 'folder', run: () => V?.el.querySelector('.ch-file').click()},
  ], 'Attach image');
}
function unmount() { V = null; }  // a running answer keeps going into `conv`

function grow() { V.input.style.height = 'auto'; V.input.style.height = Math.min(V.input.scrollHeight + 2, 140) + 'px'; }
const toolsOn = () => baer.tools.enabled() && baer.tools.list().length > 0;

function footer() {
  const last = lastAnswer();
  baer.footer([
    {label: 'New chat', keys: 'Ctrl N', run: () => newChat(true)},
    {label: 'Copy answer', keys: 'Ctrl Shift C', disabled: !last || busy, run: copyLast},
    {label: 'Paste answer', keys: 'Ctrl ↵', primary: true, disabled: !last || busy, run: pasteLast},
  ], [toolsOn() ? `<span class="badge acc" title="Settings → AI provider → Experimental">${baer.icon('bolt')} Tools on</span>` : '',
      baer.memory.enabled() ? `<span class="badge acc ch-mem" title="AI memory is on: click to see what it remembers">${baer.icon('chip')} Memory</span>` : '']
    .filter(Boolean).join(' ') || undefined);
  document.querySelector('#footLeft .ch-mem')?.addEventListener('click', () => baer.open('memory'));
}

/* ---------- rendering ---------- */
const plainish = v => (v && typeof v === 'object' && !Array.isArray(v)
  ? Object.entries(v).map(([k, x]) => `${k}: ${typeof x === 'string' ? x : JSON.stringify(x)}`).join(', ')
  : typeof v === 'string' ? v : JSON.stringify(v));
const short = (v, n = 160) => { const s = plainish(v) ?? ''; return s.length > n ? s.slice(0, n) + '…' : s; };
function toolCard(m, i) {
  const st = {confirm: 'Needs your OK', running: 'Running…', done: 'Done', error: 'Failed', skipped: 'Skipped'}[m.status];
  const cls = {done: 'ok', error: 'bad', confirm: 'acc'}[m.status] || '';
  return `<div class="msg tool"><div class="tcard ${m.status}">
    <div class="thead">${baer.icon('bolt')}<b>${baer.esc(m.name)}</b><span class="targs mono">${baer.esc(short(m.args, 120))}</span><span class="badge ${cls}">${st}</span></div>
    ${m.status === 'confirm' ? `<div class="tconfirm"><span>The AI wants to run this tool.</span><button class="btn sm" data-skip="${i}">Skip</button><button class="btn sm primary" data-run="${i}">Run</button></div>` : ''}
    ${m.result !== undefined && m.status !== 'confirm' ? `<div class="tres mono">${baer.esc(short(m.result, 400))}</div>` : ''}
  </div></div>`;
}
function draw() {
  if (!V) return;
  if (!conv.length) {
    V.log.innerHTML = `<div class="empty">${baer.icon('chat')}<div><b>Ask anything</b></div><div class="faint" style="font-size:12.5px">Answers stream in here. ${baer.kbd('Ctrl ↵')} pastes the last answer into the app you came from.${toolsOn() ? `<br><br>${baer.icon('bolt')} Tools are on: try “open my downloads folder” or “what is 17% of 2380”.` : ''}</div></div>`;
  } else {
    const lastIdx = conv.length - 1;
    V.log.innerHTML = conv.map((m, i) => {
      if (m.role === 'user') return `<div class="msg user"><div class="bubble">${(m.images || []).map(u => `<img class="bimg" src="${u}" alt="">`).join('')}${baer.esc(m.content)}</div></div>`;
      if (m.role === 'tool') return toolCard(m, i);
      const streaming = req && i === lastIdx;
      if (!m.content && !m.error && !streaming) return '';   // assistant turn that only called tools
      return `<div class="msg ai"><div class="md">${m.error ? `<div class="err">${baer.esc(m.error)}</div>` : baer.md(m.content) + (streaming ? '<span class="cursor"></span>' : '')}</div>${m.content && !streaming ? `<div class="tools"><button class="btn sm ghost" data-copy="${i}">${baer.icon('copy')}Copy</button></div>` : ''}</div>`;
    }).join('');
    V.log.scrollTop = 1e9;
  }
  V.send.innerHTML = busy ? baer.icon('stop') : baer.icon('send');
  V.send.title = busy ? 'Stop (Esc)' : 'Send (Enter)';
  footer();
}
let raf = 0;
function drawSoon() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(); }); }

function onLogClick(e) {
  const b = e.target.closest('[data-copy],[data-run],[data-skip]'); if (!b) return;
  if (b.dataset.copy) { const m = conv[+b.dataset.copy]; baer.copy(m.content, m.ref, {hide: false}); }
  else if (pendingConfirm) pendingConfirm(!!b.dataset.run);
}

/* ---------- conversation → API messages ---------- */
function apiMessages(list = conv) {
  const out = [];
  for (const m of list) {
    if (m.role === 'user') out.push({role: 'user', content: m.images?.length
      ? [{type: 'text', text: m.content}, ...m.images.map(url => ({type: 'image_url', image_url: {url}}))] : m.content});
    else if (m.role === 'assistant' && !m.error) {
      if (m.tool_calls?.length) out.push({role: 'assistant', content: m.content || '', tool_calls: m.tool_calls});
      else if (m.content) out.push({role: 'assistant', content: m.content});
    } else if (m.role === 'tool' && m.status !== 'confirm' && m.status !== 'running') {
      out.push({role: 'tool', tool_call_id: m.id, content: typeof m.result === 'string' ? m.result : JSON.stringify(m.result ?? null)});
    }
  }
  return out;
}

/* ---------- agent loop ---------- */
async function send() {
  let text = V.input.value.trim();
  if ((!text && !attachments.length) || busy) return;
  const images = attachments.splice(0);
  if (!text) text = 'What is in this image? Describe it and point out anything important.';
  V.input.value = ''; grow(); drawAtts();
  const C = conv, run = ++runSeq;
  const live = () => run === runSeq && busy;
  C.push({role: 'user', content: text, images: images.length ? images : undefined});
  busy = true;
  const useTools = toolsOn();
  const useMemory = baer.memory.enabled();
  if (useMemory && C.length === 1) baer.memory.action(`Asked AI: “${text.length > 60 ? text.slice(0, 60) + '…' : text}”`);
  const system = plugin.settings.system + (useTools
    ? '\n\nYou can use tools to act on the user\'s Windows PC (open files and folders, list folders, calculate, run Bär commands, open web pages). When the user asks you to do something a tool can do, call the tool instead of explaining how. After tools run, reply briefly with what you did.'
    : '');
  try {
    for (let step = 0; step < MAX_STEPS && live(); step++) {
      // tools on: everything (memory tools included). Tools off but memory on: only remember/forget.
      const tools = useTools ? baer.tools.schema() : useMemory && !memNoTools ? baer.memory.schema() : null;
      const answer = {role: 'assistant', content: ''};
      C.push(answer);
      baer.status(step ? 'Thinking about the results…' : 'Thinking…');
      draw();
      const r = req = baer.ai.stream({
        system, messages: apiMessages(C), chat: true, memory: useMemory,  // the empty `answer` is skipped by apiMessages()
        tools, meta: {plugin: 'chat', action: useTools ? 'chat + tools' : useMemory ? 'chat + memory' : 'chat'},
        onDelta: d => { answer.content += d; if (run === runSeq) { baer.status('Writing…'); drawSoon(); } },
      });
      let res;
      try { res = await r.promise; }
      catch (e) {
        if (tools && !useTools && !answer.content && /tool|function|HTTP 4(00|22)/i.test(e.message)) {   // the model can't do tools: retry with memory as text only
          memNoTools = true; C.pop(); step--; continue;
        }
        answer.error = e.message + (useTools && /tool/i.test(e.message) ? '\n\nThis model may not support tool calling. Turn tools off in Settings → AI provider → Experimental, or pick a model that supports them.' : '')
          + (images.length && /image|vision|multimodal|content/i.test(e.message) ? '\n\nThis model may not accept images. Use a vision model (e.g. gpt-4o-mini, Gemini, Claude, or llava / gemma3 / qwen2.5-vl in Ollama).' : '');
        break;
      } finally { if (req === r) req = null; }
      if (res.cancelled || !live()) break;
      answer.ref = res.ref;
      const calls = tools ? (res.tool_calls || []) : [];
      if (!calls.length) break;
      answer.tool_calls = calls;
      for (const tc of calls) {
        if (!live()) break;
        await runToolCall(tc, C);
      }
    }
  } finally {
    // any card still waiting is skipped
    C.forEach(m => { if (m.role === 'tool' && (m.status === 'confirm' || m.status === 'running')) { m.status = 'skipped'; m.result = {error: 'stopped by user'}; } });
    if (run === runSeq) { busy = false; req = null; pendingConfirm = null; baer.status(''); draw(); }
    else if (C === conv) draw();
  }
}

async function runToolCall(tc, C) {
  const name = tc.function?.name || '?';
  let args = {};
  const card = {role: 'tool', id: tc.id, name, args: tc.function?.arguments || '{}', status: 'running'};
  C.push(card);
  try { args = JSON.parse(tc.function?.arguments || '{}') || {}; card.args = args; }
  catch { card.status = 'error'; card.result = {error: 'Arguments were not valid JSON'}; draw(); return; }
  if (!baer.tools.get(name)) { card.status = 'error'; card.result = {error: `Unknown tool “${name}”`}; draw(); return; }
  if (baer.tools.needsConfirm(name, args)) {
    card.status = 'confirm'; baer.status('Waiting for your OK'); draw();
    const okd = await new Promise(res => { pendingConfirm = res; });
    pendingConfirm = null;
    if (!okd) { card.status = 'skipped'; card.result = {error: 'The user declined to run this tool.'}; draw(); return; }
    card.status = 'running';
  }
  baer.status(`Running ${name}…`); draw();
  try {
    const result = await baer.tools.run(name, args);
    card.result = result === undefined ? {ok: true} : result;
    card.status = result && result.error ? 'error' : 'done';
  } catch (e) { card.status = 'error'; card.result = {error: e.message}; }
  draw();
}

function stop() {
  busy = false; runSeq++;
  if (req) { req.cancel(); req = null; }
  if (pendingConfirm) pendingConfirm(false);
  baer.status(''); draw();
}
function newChat(redraw) { stop(); conv = []; attachments = []; if (redraw) { draw(); drawAtts(); V?.input.focus(); } }
function lastAnswer() { return [...conv].reverse().find(m => m.role === 'assistant' && m.content && !m.error); }
function copyLast() { const m = lastAnswer(); if (m) baer.copy(m.content, m.ref); }
function pasteLast() { const m = lastAnswer(); if (m) baer.paste(m.content, m.ref); }

plugin.register({
  commands: [
    {id: 'new', title: 'Ask AI', subtitle: 'Start a new chat', keywords: ['chat', 'ai', 'ask', 'question', 'gpt', 'llm'], view: 'main', params: {fresh: true}},
    {id: 'continue', title: 'Continue chat', subtitle: 'Back to the current conversation', keywords: ['chat', 'resume'], hidden: true, view: 'main'},
    {id: 'shot', title: 'Screenshot & ask AI', subtitle: 'Snip part of the screen, then ask about it', keywords: ['screenshot', 'snip', 'image', 'vision', 'screen'], icon: 'image',
      slash: 'shot', slashAliases: ['screenshot', 'ss'], run: async () => { const u = await baer.screenshot(); if (u) baer.open('chat', 'main', {images: [u], fresh: true}); }},
    {id: 'clipimg', title: 'Ask AI about clipboard image', keywords: ['image', 'clipboard', 'vision'], icon: 'image', hidden: true, view: 'main', params: {clipboardImage: true, fresh: true}},
  ],
  slash: [
    {name: 'ask', aliases: ['ai', 'chat', 'a'], args: '<question>', description: 'Ask AI (new chat)',
      label: q => (q ? `Ask AI: “${q}”` : 'Open AI chat'), run: q => baer.open('chat', 'main', {prompt: q, fresh: !!q})},
    {name: 'do', aliases: ['agent'], args: '<task>', description: 'Let the AI do it with tools, e.g. /do open my downloads folder (experimental)',
      label: q => (baer.tools.enabled() ? `Do: “${q}”` : 'Turn on tools first: Settings → AI provider → Experimental'),
      run: q => (baer.tools.enabled() ? baer.open('chat', 'main', {prompt: q, fresh: true}) : baer.open('settings', 'main', {section: 'ai'}))},
  ],
  views: {
    main: {
      title: 'AI Chat', mount, unmount,
      focus: () => V?.input.focus(),
      onKey(e) {
        if (e.ctrlKey && e.key.toLowerCase() === 'n') { newChat(true); return true; }
        if (e.ctrlKey && e.key === 'Enter') { pasteLast(); return true; }
        if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'c') { copyLast(); return true; }
        if (e.key === 'Escape' && busy) { stop(); return true; }
      },
    },
  },
});
