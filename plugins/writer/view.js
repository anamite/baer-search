// Writer: the original selection-rewrite flow. Selected text -> prompt -> streamed answer -> word diff -> accept & paste.

/* ---------- diff (unchanged from the original version) ---------- */
const TOK = /\r?\n|[^\S\r\n]+|[\p{L}\p{N}_'’]+|[^\s\p{L}\p{N}_]/gu;
const tokenize = s => s.match(TOK) || [];
function diff(a, b) {
  let A = tokenize(a), B = tokenize(b);
  if (A.length * B.length > 8e6) { A = a.split(/(?<=\n)/); B = b.split(/(?<=\n)/); }
  let pre = 0; while (pre < A.length && pre < B.length && A[pre] === B[pre]) pre++;
  let suf = 0; while (suf < A.length - pre && suf < B.length - pre && A[A.length - 1 - suf] === B[B.length - 1 - suf]) suf++;
  const a2 = A.slice(pre, A.length - suf), b2 = B.slice(pre, B.length - suf), n = a2.length, m = b2.length;
  const L = new Uint32Array((n + 1) * (m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
    L[i * (m + 1) + j] = a2[i] === b2[j] ? L[(i + 1) * (m + 1) + j + 1] + 1 : Math.max(L[(i + 1) * (m + 1) + j], L[i * (m + 1) + j + 1]);
  const ops = []; A.slice(0, pre).forEach(t => ops.push(['=', t]));
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a2[i] === b2[j]) { ops.push(['=', a2[i]]); i++; j++; }
    else if (L[(i + 1) * (m + 1) + j] >= L[i * (m + 1) + j + 1]) ops.push(['-', a2[i++]]);
    else ops.push(['+', b2[j++]]);
  }
  while (i < n) ops.push(['-', a2[i++]]); while (j < m) ops.push(['+', b2[j++]]);
  A.slice(A.length - suf).forEach(t => ops.push(['=', t]));
  const out = [];
  for (const [op, t] of ops) {
    const last = out[out.length - 1];
    if (op === '=') { if (last && last.eq !== undefined) last.eq += t; else out.push({eq: t}); }
    else { const c = last && last.eq === undefined ? last : (out.push({del: '', ins: '', on: true}), out[out.length - 1]); op === '-' ? c.del += t : c.ins += t; }
  }
  // merge changes separated only by a single space so hunks read naturally
  for (let k = 1; k < out.length - 1; k++) {
    const p = out[k - 1], q = out[k], r = out[k + 1];
    if (q.eq !== undefined && /^[^\S\n]$/.test(q.eq) && p.eq === undefined && r.eq === undefined) {
      p.del += q.eq + r.del; p.ins += q.eq + r.ins; out.splice(k, 2); k--;
    }
  }
  return out;
}

const esc = s => s.replace(/[&<>]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;'}[c]));
const prompts = () => baer.config().prompts || [];

const TEMPLATE = `
<section class="wr-compose">
  <div class="label">Selected text <span class="srcInfo"></span></div>
  <textarea class="src" placeholder="Nothing selected. Type or paste text here, or just ask something below."></textarea>
  <div class="label">Prompts <span>press <kbd>1</kbd>–<kbd>9</kbd></span></div>
  <div class="chips"></div>
  <div class="ask">
    <textarea class="instr" rows="1" placeholder="Custom instruction… (also added to a prompt you click)"></textarea>
    <button class="btn primary sendBtn">Send <kbd>↵</kbd></button>
  </div>
</section>
<section class="wr-result" hidden>
  <div class="rhead">
    <div class="t resTitle">Result</div>
    <div class="stats"></div>
    <div class="grow"></div>
    <div class="seg tabs"><button data-t="diff" class="on">Changes</button><button data-t="text">Final text</button></div>
  </div>
  <div class="box diffBox"></div>
  <textarea class="resText" style="display:none" spellcheck="false"></textarea>
  <div class="err errBox" style="display:none"></div>
  <div class="hunkActions">
    <button class="btn sm allOn">Accept all</button>
    <button class="btn sm allOff">Reject all</button>
    <span class="stats">Click a change to toggle it</span>
  </div>
  <div class="followup">
    <input class="follow" placeholder="Refine further… e.g. “shorter”, “more formal”, “keep the first sentence”">
    <button class="btn followBtn" title="Refine">↻</button>
  </div>
</section>`;

let W = null;  // state of the mounted view

function mount(el, params) {
  el.classList.add('wr');
  el.innerHTML = TEMPLATE;
  const q = s => el.querySelector(s);
  W = {el, q, original: '', history: [], system: '', title: '', streaming: false, buf: '', segs: [], chat: false, tab: 'diff', req: null, ref: null, phase: 'compose'};

  q('.diffBox').addEventListener('click', e => {
    const hk = e.target.closest('.hunk'); if (!hk || W.streaming) return;
    const s = W.segs[+hk.dataset.k]; s.on = !s.on; renderDiff();
  });
  q('.allOn').onclick = () => { W.segs.forEach(s => s.on = true); renderDiff(); };
  q('.allOff').onclick = () => { W.segs.forEach(s => s.on = false); renderDiff(); };
  q('.tabs').onclick = e => { const b = e.target.closest('button'); if (b && !W.streaming) setTab(b.dataset.t); };
  q('.resText').addEventListener('input', () => { // manual edits become the new suggestion
    W.segs = W.chat ? [{eq: q('.resText').value}] : diff(W.original, q('.resText').value);
  });
  q('.chips').onclick = e => { const c = e.target.closest('.chip'); if (c) runPrompt(+c.dataset.i); };
  q('.sendBtn').onclick = runCustom;
  q('.instr').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); runCustom(); } });
  q('.instr').addEventListener('input', e => { e.target.style.height = 'auto'; e.target.style.height = Math.min(e.target.scrollHeight + 2, 120) + 'px'; });
  q('.src').addEventListener('input', () => srcInfo());
  q('.followBtn').onclick = refine;
  q('.follow').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.ctrlKey) { e.preventDefault(); refine(); } });

  renderChips();
  q('.src').value = params.text || '';
  srcInfo();
  showCompose();
  baer.status(params.text ? 'Pick a prompt' : 'No selection');
  if (params.fromClipboard) {
    baer.clipboard.read().then(t => {
      if (!W || W.el !== el) return;
      q('.src').value = t || ''; srcInfo();
      if (!t) return baer.toast('The clipboard has no text');
      if (params.prompt != null) runPrompt(params.prompt);
      else if (params.instruction) { q('.instr').value = params.instruction; runCustom(); }
    });
  }
}

function unmount() { if (W?.req) W.req.cancel(); W = null; }

/* ---------- compose ---------- */
function srcInfo() {
  const n = W.q('.src').value.length;
  W.q('.srcInfo').textContent = n ? `${n} chars` : '';
}
function renderChips() {
  W.q('.chips').innerHTML = prompts().map((p, i) =>
    `<button class="chip" data-i="${i}"><b>${esc(p.icon || p.name[0] || '•')}</b><span>${esc(p.name)}</span>${i < 9 ? `<em>${i + 1}</em>` : ''}</button>`).join('');
}
function showCompose() {
  W.phase = 'compose';
  W.q('.wr-compose').hidden = false; W.q('.wr-result').hidden = true;
  baer.footer([
    {label: 'Send', keys: '↵', primary: true, run: runCustom},
    baer.has('notes') ? {label: 'Save as note', icon: 'note', run: () => { const t = W.q('.src').value; if (!t.trim()) return baer.toast('Nothing to save'); baer.open('notes', 'main', {new: true, text: t}); }} : null,
    {label: 'Back', keys: 'Esc', run: () => baer.escape()},
  ].filter(Boolean), `<span>${baer.kbd('Shift ↵')}</span><span>new line</span>`);
}
function runPrompt(i) {
  const p = prompts()[i]; if (!p) return;
  const extra = W.q('.instr').value.trim(), text = W.q('.src').value;
  if (!text.trim()) { baer.toast('Select or paste some text first, or type a question below.'); W.q('.src').focus(); return; }
  start(p.name, p.prompt + (extra ? `\n\nAdditional instruction from the user: ${extra}` : ''), text, false);
}
function runCustom() {
  const instr = W.q('.instr').value.trim(), text = W.q('.src').value;
  if (!instr && !text.trim()) return;
  if (!text.trim()) return start('Chat', 'You are a helpful, concise assistant.', instr, true);
  start(instr ? (instr.length > 40 ? instr.slice(0, 40) + '…' : instr) : 'Custom',
    'You are an expert writing assistant. Apply the user\'s instruction to the text they provide.', instr ? `Instruction: ${instr}\n\nText:\n${text}` : text, false, text);
}

/* ---------- result ---------- */
function start(name, sys, userMsg, chat, orig) {
  W.title = name; W.system = sys; W.chat = chat; W.original = chat ? '' : (orig ?? userMsg);
  W.history = [{role: 'user', content: userMsg}];
  W.phase = 'result';
  W.q('.wr-compose').hidden = true; W.q('.wr-result').hidden = false;
  W.q('.resTitle').textContent = name;
  send();
}
function resultFooter() {
  baer.footer([
    {label: 'Back', run: back},
    W.streaming ? {label: 'Stop', icon: 'stop', run: stop} : null,
    {label: 'Copy', disabled: W.streaming, run: copy},
    {label: 'Accept & paste', keys: 'Ctrl ↵', primary: true, disabled: W.streaming, run: accept},
  ].filter(Boolean), `<span>${baer.kbd('Esc')}</span><span>back · again to close</span>`);
}
function send() {
  const w = W;
  w.streaming = true; w.buf = ''; w.segs = []; w.ref = null;
  w.q('.errBox').style.display = 'none'; setTab('diff'); w.q('.tabs').style.display = 'none';
  w.q('.hunkActions').style.display = 'none'; w.q('.rhead .stats').textContent = '';
  w.q('.diffBox').innerHTML = '<span class="cursor"></span>';
  w.q('.followBtn').disabled = true;
  baer.status('Thinking…'); resultFooter();
  const req = w.req = baer.ai.stream({
    system: w.chat ? w.system + '\n(Answer directly.)' : w.system, messages: w.history, chat: w.chat, clean: true,
    meta: {plugin: 'writer', action: w.title},
    onDelta: d => {
      if (W !== w || w.req !== req) return;
      w.buf += d; w.q('.diffBox').innerHTML = esc(w.buf) + '<span class="cursor"></span>';
      w.q('.diffBox').scrollTop = 1e9; baer.status('Writing…');
    },
  });
  req.promise.then(r => {
    if (W !== w || w.req !== req || r.cancelled) return;
    w.ref = r.ref; done(r.text);
  }).catch(e => {
    if (W !== w || w.req !== req) return;
    finish(); w.q('.diffBox').innerHTML = ''; w.q('.errBox').textContent = e.message; w.q('.errBox').style.display = ''; baer.status('Error');
  });
}
function finish() { W.streaming = false; W.req = null; W.q('.followBtn').disabled = false; resultFooter(); }
function done(text) {
  finish(); W.segs = W.chat ? [{eq: text}] : diff(W.original, text);
  W.q('.tabs').style.display = W.chat ? 'none' : ''; setTab('diff'); baer.status('Review changes');
  W.q('.diffBox').scrollTop = 0;
}
function stop() { if (!W.streaming) return; const buf = W.buf; W.req?.cancel(); finish(); done(buf); }
function back() { W.req?.cancel(); W.streaming = false; W.req = null; W.q('.followBtn').disabled = false; showCompose(); baer.status('Ready'); W.q('.instr').focus(); }
function refine() {
  const f = W.q('.follow').value.trim(); if (!f || W.streaming) return;
  W.history.push({role: 'assistant', content: finalText()}, {role: 'user', content: f});
  W.q('.follow').value = ''; send();
}
const finalText = () => W.segs.map(s => s.eq !== undefined ? s.eq : (s.on ? s.ins : s.del)).join('');
const currentText = () => W.tab === 'text' ? W.q('.resText').value : finalText();
function accept() { if (!W.streaming) { baer.paste(currentText(), W.ref); baer.status('Pasted'); } }
function copy() { if (!W.streaming) baer.copy(currentText(), W.ref); }

function renderDiff() {
  const box = W.q('.diffBox');
  if (W.chat) { box.textContent = finalText(); updateStats(); return; }
  box.innerHTML = W.segs.map((s, k) => s.eq !== undefined ? esc(s.eq)
    : `<span class="hunk${s.on ? '' : ' off'}" data-k="${k}" title="${s.on ? 'Click to reject' : 'Click to restore'}">${s.del ? `<span class="del">${esc(s.del)}</span>` : ''}${s.ins ? `<span class="ins">${esc(s.ins)}</span>` : ''}</span>`).join('');
  updateStats();
}
function updateStats() {
  const ch = W.segs.filter(s => s.eq === undefined), on = ch.filter(s => s.on).length;
  W.q('.rhead .stats').innerHTML = W.chat ? '' : ch.length ? `<span class="a">${on}</span> of ${ch.length} change${ch.length > 1 ? 's' : ''} kept` : 'No changes needed ✓';
  W.q('.hunkActions').style.display = !W.chat && ch.length && W.tab === 'diff' ? 'flex' : 'none';
}
function setTab(t) {
  W.tab = t; W.el.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.t === t));
  if (t === 'text') { W.q('.resText').value = finalText(); W.q('.resText').style.display = ''; W.q('.diffBox').style.display = 'none'; W.q('.hunkActions').style.display = 'none'; }
  else { W.q('.resText').style.display = 'none'; W.q('.diffBox').style.display = ''; renderDiff(); }
}

/* ---------- keys & focus ---------- */
function onKey(e) {
  if (!W) return;
  const inField = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
  if (W.phase === 'result' && e.key === 'Enter' && e.ctrlKey) { accept(); return true; }
  if (W.phase === 'compose' && !inField && !e.ctrlKey && !e.altKey && /^[1-9]$/.test(e.key) && prompts()[+e.key - 1]) { runPrompt(+e.key - 1); return true; }
}
function focus() {
  if (!W || W.phase !== 'compose') return;
  // with a selection, focus the page so number keys pick prompts; otherwise focus the input
  if (W.q('.src').value) { document.activeElement.blur(); document.body.focus(); } else W.q('.instr').focus();
}
function onHide() { if (W?.streaming) { W.req?.cancel(); finish(); } }

plugin.register({
  commands: [
    {id: 'open', title: 'Writer', subtitle: 'Rewrite, fix or translate text with your prompts', keywords: ['grammar', 'rewrite', 'spelling', 'improve', 'translate', 'text', 'proofread'], view: 'main'},
    {id: 'clipboard', title: 'Writer: use clipboard text', subtitle: 'Open the Writer with the text currently in your clipboard', keywords: ['paste', 'clipboard'], icon: 'copy', hidden: true,
      run: () => baer.open('writer', 'main', {fromClipboard: true})},
  ],
  slash: [{name: 'write', aliases: ['w', 'rewrite'], args: '<instruction>', description: 'Apply an instruction to the text in your clipboard, e.g. /write make it shorter',
    suggest(arg) {
      const items = prompts().map((p, i) => ({p, i})).filter(({p}) => !arg || p.name.toLowerCase().includes(arg.toLowerCase()))
        .map(({p, i}) => ({title: p.name, subtitle: 'Run this prompt on the clipboard text', icon: p.icon || 'pen', actionLabel: 'Run', run: () => baer.open('writer', 'main', {fromClipboard: true, prompt: i})}));
      if (arg) items.unshift({title: `Rewrite clipboard text: “${arg}”`, subtitle: 'Custom instruction on the text in your clipboard', icon: 'pen', actionLabel: 'Run',
        run: () => baer.open('writer', 'main', {fromClipboard: true, instruction: arg})});
      return items;
    }}],
  // Typing a prompt name in the launcher runs it on the clipboard text.
  search(query) {
    if (query.length < 2) return [];
    const ql = query.toLowerCase();
    return prompts().map((p, i) => ({p, i})).filter(({p}) => p.name.toLowerCase().includes(ql)).map(({p, i}) => ({
      key: `writer:prompt:${p.name}`, title: p.name, subtitle: 'Writer · run on clipboard text', icon: p.icon || 'pen', score: p.name.toLowerCase().startsWith(ql) ? 90 : 70,
      actionLabel: 'Run', run: () => baer.open('writer', 'main', {fromClipboard: true, prompt: i}),
    }));
  },
  views: {main: {title: 'Writer', mount, unmount, onKey, focus, onHide}},
});
