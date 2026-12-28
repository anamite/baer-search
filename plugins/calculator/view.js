// Calculator: a safe expression parser (no eval) with percentages, functions, units and bases.

const CONST = {pi: Math.PI, 'π': Math.PI, e: Math.E, tau: 2 * Math.PI, deg: Math.PI / 180};
const FN = {
  sqrt: Math.sqrt, cbrt: Math.cbrt, abs: Math.abs, floor: Math.floor, ceil: Math.ceil, exp: Math.exp,
  round: (x, d = 0) => { const f = 10 ** d; return Math.round(x * f) / f; },
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan,
  ln: Math.log, log: (x, b) => b === undefined ? Math.log10(x) : Math.log(x) / Math.log(b), log2: Math.log2,
  min: Math.min, max: Math.max, pow: Math.pow,
};

/* ---------- tokenizer ---------- */
function lex(src, decimalComma) {
  const t = []; let i = 0;
  const s = src.replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-').replace(/\*\*/g, '^');
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    let m;
    const rest = s.slice(i);
    if ((m = /^0x[0-9a-f]+/i.exec(rest)) || (m = /^0b[01]+/i.exec(rest)) || (m = /^0o[0-7]+/i.exec(rest))) { t.push({k: 'n', v: Number(m[0].toLowerCase())}); i += m[0].length; continue; }
    if ((m = (decimalComma ? /^(\d+(?:[.,]\d+)?|[.,]\d+)(e[+-]?\d+)?/i : /^(\d+(?:\.\d+)?|\.\d+)(e[+-]?\d+)?/i).exec(rest))) {
      t.push({k: 'n', v: Number(m[0].replace(',', '.'))}); i += m[0].length; continue;
    }
    if ((m = /^[a-zπ_][a-z0-9_]*/i.exec(rest))) { t.push({k: 'id', v: m[0].toLowerCase()}); i += m[0].length; continue; }
    if ('+-*/^%(),!'.includes(c)) { t.push({k: c}); i++; continue; }
    throw new Error('bad char');
  }
  return t;
}

/* ---------- recursive-descent parser ---------- */
function evaluate(src, decimalComma) {
  const t = lex(src, decimalComma); let p = 0;
  const peek = () => t[p], next = () => t[p++];
  const isOp = (k) => peek() && peek().k === k;
  function expr() {
    let l = term();
    while (isOp('+') || isOp('-')) {
      const op = next().k, r = term();
      const rv = r.pct ? l.v * r.v : r.v;   // 100 + 10% -> 110
      l = {v: op === '+' ? l.v + rv : l.v - rv};
    }
    return l;
  }
  function term() {
    let l = unary();
    for (;;) {
      if (isOp('*') || isOp('/')) { const op = next().k, r = unary(); l = {v: op === '*' ? l.v * r.v : l.v / r.v}; }
      else if (peek() && peek().k === 'id' && (peek().v === 'mod' || peek().v === 'of')) {
        const op = next().v, r = unary(); l = {v: op === 'mod' ? ((l.v % r.v) + r.v) % r.v : l.v * r.v};
      }
      else if (peek() && (peek().k === 'n' || peek().k === '(' || (peek().k === 'id' && !['mod', 'of'].includes(peek().v)))) { const r = unary(); l = {v: l.v * r.v}; } // implicit: 2pi, 3(4+1), 30deg
      else return l;
    }
  }
  function unary() {
    if (isOp('-')) { next(); return {v: -unary().v}; }
    if (isOp('+')) { next(); return unary(); }
    return power();
  }
  function power() {
    const b = postfix();
    if (isOp('^')) { next(); const e = unary(); return {v: b.v ** e.v}; }
    return b;
  }
  function postfix() {
    let x = primary();
    for (;;) {
      if (isOp('!')) { next(); x = {v: fact(x.v)}; }
      else if (isOp('%')) { next(); x = {v: x.v / 100, pct: true}; }
      else return x;
    }
  }
  function primary() {
    const tk = next();
    if (!tk) throw new Error('end');
    if (tk.k === 'n') return {v: tk.v};
    if (tk.k === '(') { const x = expr(); if (!isOp(')')) throw new Error(')'); next(); return {v: x.v}; }
    if (tk.k === 'id') {
      if (FN[tk.v] && isOp('(')) {
        next(); const args = [];
        if (!isOp(')')) { args.push(expr().v); while (isOp(',')) { next(); args.push(expr().v); } }
        if (!isOp(')')) throw new Error(')'); next();
        return {v: FN[tk.v](...args)};
      }
      if (tk.v in CONST) return {v: CONST[tk.v]};
    }
    throw new Error('unexpected');
  }
  function fact(n) { if (n < 0 || n > 170 || !Number.isInteger(n)) throw new Error('fact'); let r = 1; for (let i = 2; i <= n; i++) r *= i; return r; }
  const r = expr();
  if (p < t.length) throw new Error('trailing');
  return r.pct ? r.v : r.v;
}

/* ---------- units ---------- */
const U = {};
const def = (dim, f, ...names) => names.forEach(n => U[n] = {dim, f});
def('len', 0.001, 'mm'); def('len', 0.01, 'cm'); def('len', 1, 'm', 'meter', 'meters', 'metre', 'metres'); def('len', 1000, 'km');
def('len', 0.0254, 'in', 'inch', 'inches'); def('len', 0.3048, 'ft', 'foot', 'feet'); def('len', 0.9144, 'yd', 'yard', 'yards'); def('len', 1609.344, 'mi', 'mile', 'miles'); def('len', 1852, 'nmi');
def('mass', 1e-6, 'mg'); def('mass', 0.001, 'g', 'gram', 'grams'); def('mass', 1, 'kg'); def('mass', 1000, 't', 'tonne', 'tonnes');
def('mass', 0.028349523125, 'oz'); def('mass', 0.45359237, 'lb', 'lbs', 'pound', 'pounds');
def('time', 0.001, 'ms'); def('time', 1, 's', 'sec', 'secs', 'second', 'seconds'); def('time', 60, 'min', 'mins', 'minute', 'minutes');
def('time', 3600, 'h', 'hr', 'hrs', 'hour', 'hours'); def('time', 86400, 'd', 'day', 'days'); def('time', 604800, 'wk', 'week', 'weeks'); def('time', 31557600, 'yr', 'year', 'years');
def('data', 1, 'b', 'byte', 'bytes'); def('data', 1e3, 'kb'); def('data', 1e6, 'mb'); def('data', 1e9, 'gb'); def('data', 1e12, 'tb');
def('data', 1024, 'kib'); def('data', 1024 ** 2, 'mib'); def('data', 1024 ** 3, 'gib'); def('data', 1024 ** 4, 'tib');
def('vol', 0.001, 'ml'); def('vol', 0.01, 'cl'); def('vol', 1, 'l', 'liter', 'liters', 'litre', 'litres'); def('vol', 3.785411784, 'gal'); def('vol', 0.2365882365, 'cup', 'cups');
def('speed', 1 / 3.6, 'km/h', 'kmh', 'kph'); def('speed', 1, 'm/s'); def('speed', 0.44704, 'mph'); def('speed', 0.514444, 'kn', 'knots');
def('area', 1, 'm2', 'sqm'); def('area', 1e6, 'km2'); def('area', 1e4, 'ha'); def('area', 4046.8564224, 'acre', 'acres'); def('area', 0.09290304, 'ft2', 'sqft');
const TEMP = {c: 'c', '°c': 'c', celsius: 'c', f: 'f', '°f': 'f', fahrenheit: 'f', k: 'k', kelvin: 'k'};
const toK = (v, u) => u === 'c' ? v + 273.15 : u === 'f' ? (v - 32) * 5 / 9 + 273.15 : v;
const fromK = (v, u) => u === 'c' ? v - 273.15 : u === 'f' ? (v - 273.15) * 9 / 5 + 32 : v;
const BASES = {hex: 16, bin: 2, oct: 8, dec: 10};

function convert(q, dc) {
  const m = /^(.+?)\s+(?:in|to|as|=>|→)\s+([a-z°/0-9]+)$/i.exec(q);
  if (!m) return null;
  const left = m[1].trim(), to = m[2].toLowerCase();
  if (to in BASES) {
    const n = Math.trunc(evaluate(left, dc));
    const s = (n < 0 ? '-' : '') + Math.abs(n).toString(BASES[to]).toUpperCase();
    return {value: {hex: '0x', bin: '0b', oct: '0o', dec: ''}[to] + s, raw: s, label: `${left} in ${to}`};
  }
  const lm = /^(.+?)\s*([a-z°][a-z°/0-9]*)$/i.exec(left);
  if (!lm) return null;
  const from = lm[2].toLowerCase(), v = evaluate(lm[1], dc);
  if (TEMP[from] && TEMP[to]) { const r = fromK(toK(v, TEMP[from]), TEMP[to]); return {num: r, unit: to.replace('°', '').toUpperCase() === 'K' ? 'K' : '°' + TEMP[to].toUpperCase(), label: `${fmt(v)} ${from} → ${to}`}; }
  if (U[from] && U[to] && U[from].dim === U[to].dim) return {num: v * U[from].f / U[to].f, unit: to, label: `${fmt(v)} ${from} → ${to}`};
  return null;
}

/* ---------- formatting ---------- */
function round(x) { const prec = Math.min(16, Math.max(3, +plugin.settings.precision || 12)); return Number(x.toPrecision(prec)); }
function fmt(x) {
  if (!Number.isFinite(x)) return String(x);
  x = round(x);
  if (Math.abs(x) >= 1e15 || (x !== 0 && Math.abs(x) < 1e-9)) return x.toExponential(6).replace(/\.?0+e/, 'e');
  return x.toLocaleString('en-US', {maximumFractionDigits: 12});
}
const plain = x => Number.isFinite(x) ? String(round(x)) : String(x);

/** Returns {display, copy, label} or null when the text isn't a calculation. */
function calc(q) {
  q = q.trim();
  if (!q || !/[\d(]/.test(q) || /^[\d.,\s]+$/.test(q)) return null;  // needs digits/parens and something to do
  const dc = !!plugin.settings.decimal_comma;
  try {
    const c = convert(q, dc);
    if (c) return c.value ? {display: c.value, copy: c.value, label: c.label} : {display: `${fmt(c.num)} ${c.unit}`, copy: plain(c.num), label: c.label};
  } catch { /* fall through to plain maths */ }
  try {
    const v = evaluate(q, dc);
    if (typeof v !== 'number' || Number.isNaN(v)) return null;
    return {display: fmt(v), copy: plain(v), label: `${q} =`};
  } catch { return null; }
}

/* ---------- view: calculator with a running tape ---------- */
const tape = [];
let V = null;
plugin.register({
  commands: [{id: 'open', title: 'Calculator', subtitle: 'Maths, percentages, units and number bases', keywords: ['math', 'calc', 'convert', 'units', 'percent'], view: 'main'}],
  slash: [{name: 'calc', aliases: ['c', '='], args: '<expression>', description: 'Calculate or convert, e.g. /calc 5 km in mi',
    suggest(arg) {
      if (!arg) return [{title: 'Open the calculator', subtitle: 'Or type an expression after /calc', run: () => baer.open('calculator')}];
      const r = calc(/^[\d.]+$/.test(arg) ? arg + '+0' : arg);
      if (!r) return [{title: 'Not a valid calculation yet', subtitle: arg, icon: 'info', run: () => baer.open('calculator', 'main', {expr: arg})}];
      return [{title: r.display, subtitle: `${arg} =  ·  Enter copies`, big: true, actionLabel: 'Copy', run: () => baer.copy(r.copy),
        actions: [{title: 'Paste result into the app', icon: 'enter', run: () => baer.paste(r.copy)}, {title: 'Open in calculator', icon: 'calc', run: () => baer.open('calculator', 'main', {expr: arg})}]}];
    }}],
  tools: [{name: 'calculate', description: 'Exactly evaluate a maths expression or unit conversion. Supports + - * / ^ % ! mod, "20% of 80", sqrt/sin/log…, pi/e, and conversions like "5 km in mi", "72 f in c", "255 in hex".',
    parameters: {type: 'object', properties: {expression: {type: 'string'}}, required: ['expression']},
    run: ({expression}) => { const r = calc(String(expression || '') + (/^[\d.\s]+$/.test(String(expression)) ? '+0' : '')); return r ? {result: r.copy, display: r.display} : {error: 'Could not evaluate that expression'}; }}],
  search(q) {
    const r = calc(q);
    if (!r) return [];
    return [{title: r.display, subtitle: `${r.label}  ·  Enter copies the result`, big: true, score: 1000, actionLabel: 'Copy', icon: 'calc',
      run: () => baer.copy(r.copy),
      actions: [
        {title: 'Paste result into the app', icon: 'enter', run: () => baer.paste(r.copy)},
        {title: 'Copy “expression = result”', icon: 'copy', run: () => baer.copy(`${q} = ${r.copy}`)},
        {title: 'Open in calculator', icon: 'calc', run: () => baer.open('calculator', 'main', {expr: q})},
      ]}];
  },
  views: {
    main: {
      title: 'Calculator',
      mount(el, params) {
        el.innerHTML = `<div class="calc">
          <input class="expr" placeholder="Type a calculation, e.g. (1200 - 15%) * 1.19  or  5 km in mi" spellcheck="false">
          <div class="res"><span class="muted">=</span> <span class="val">0</span></div>
          <div class="label">Tape <span>Enter adds a line · click a line to reuse it</span></div>
          <div class="tape"></div>
          <div class="help muted">Functions: sqrt cbrt abs round floor ceil sin cos tan ln log log2 exp min max · Constants: pi e tau deg · Operators: + − × ÷ ^ % ! mod “of”</div>
        </div>`;
        V = {el, input: el.querySelector('.expr'), val: el.querySelector('.val'), tape: el.querySelector('.tape'), cur: null};
        const upd = () => { V.cur = calc(V.input.value); V.val.textContent = V.cur ? V.cur.display : (V.input.value.trim() ? '…' : '0'); };
        V.input.addEventListener('input', upd);
        V.input.addEventListener('keydown', e => {
          if (e.key === 'Enter' && V.cur) { e.preventDefault(); tape.unshift({q: V.input.value.trim(), r: V.cur}); V.input.value = ''; upd(); drawTape(); }
        });
        V.tape.addEventListener('click', e => { const row = e.target.closest('[data-i]'); if (row) { V.input.value = tape[+row.dataset.i].q; upd(); V.input.focus(); } });
        if (params.expr) V.input.value = params.expr;
        upd(); drawTape();
        baer.footer([
          {label: 'Copy result', keys: 'Ctrl C', primary: true, run: copyCur},
          {label: 'Clear tape', run: () => { tape.length = 0; drawTape(); }},
        ]);
        V.input.focus();
      },
      onKey(e) {
        if (e.ctrlKey && e.key.toLowerCase() === 'c' && !window.getSelection().toString() && V.input.selectionStart === V.input.selectionEnd) { copyCur(); return true; }
      },
      focus() { V?.input.focus(); },
      unmount() { V = null; },
    },
  },
});
function copyCur() { if (V?.cur) baer.copy(V.cur.copy, null, {hide: false, toast: `Copied ${V.cur.copy}`}); }
function drawTape() {
  V.tape.innerHTML = tape.length ? tape.map((t, i) => `<div class="tl" data-i="${i}"><span class="tq">${baer.esc(t.q)}</span><span class="tr">${baer.esc(t.r.display)}</span></div>`).join('')
    : '<div class="muted" style="padding:10px 2px;font-size:12.5px">Nothing yet.</div>';
}

// exposed for tests / other plugins
plugin.calc = calc;
