/* slidesmith engine — canvas-first slideshow renderer.
 *
 * Everything visible is drawn on ONE <canvas> (text included), so canvas-only
 * recorders capture the full frame. Honors the web_animation harness contract:
 *   ?autostart=1  ?seed=N  ?hud=0  ?brand=TEXT  ?fixedstep=1  ?loop=0  ?music=0  ?t=SEC
 *   window.__start()  window.__READY__  window.__FATAL__
 *   window.__tick(dt)  window.__seek(t)  window.__DURATION__
 * All motion is a pure function of time t — seeking is exact, frame-stepping
 * is deterministic. Audio is synthesized (WebAudio) and routes to destination.
 */
(() => {
'use strict';

const PARAMS = new URLSearchParams(location.search);
const SPEC = window.SPEC;

function showFatal(title, msg) {
  window.__FATAL__ = title;
  const d = document.createElement('div');
  d.style.cssText = 'position:fixed;inset:0;z-index:99;display:flex;flex-direction:column;' +
    'align-items:center;justify-content:center;gap:14px;text-align:center;padding:32px;' +
    'background:#0a0a12;color:#e8ecff;font-family:system-ui,sans-serif';
  d.innerHTML = '<div style="font-size:13px;letter-spacing:.22em;opacity:.7">' + title + '</div>' +
    '<div style="max-width:520px;line-height:1.8;font-size:13px;opacity:.55">' + (msg || '') + '</div>';
  document.body.appendChild(d);
}

if (!SPEC || !Array.isArray(SPEC.slides) || !SPEC.slides.length) {
  showFatal('NO SPEC', 'window.SPEC is missing or has no slides.');
  return;
}

const FIXED = PARAMS.get('fixedstep') === '1';
const HUD_OFF = PARAMS.get('hud') === '0';
const AUTOSTART = PARAMS.get('autostart') === '1';
const NO_MUSIC = PARAMS.get('music') === '0' || !(SPEC.music && SPEC.music.enabled);
const BRAND = PARAMS.get('brand') !== null ? PARAMS.get('brand') : (SPEC.brand || null);
const SEED = PARAMS.get('seed') !== null ? (parseInt(PARAMS.get('seed'), 10) >>> 0) : (SPEC.seed >>> 0);
let LOOP = (HUD_OFF || FIXED) ? false : PARAMS.get('loop') !== '0';

/* ---------------------------------------------------------------- rng */
function mulberry32(a) {
  a >>>= 0;
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function rngFor(label) {
  let h = 0x811C9DC5;
  for (let i = 0; i < label.length; i++) { h ^= label.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  const f = mulberry32((SEED ^ h) >>> 0);
  return {
    f, u: (a, b) => a + (b - a) * f(), i: (a, b) => a + Math.floor(f() * (b - a + 1)),
    pick: (arr) => arr[(f() * arr.length) | 0], chance: (p) => f() < p,
  };
}

/* ---------------------------------------------------------------- utils */
const TAU = Math.PI * 2;
const clamp = (v, a = 0, b = 1) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const eQuint = (t) => 1 - Math.pow(1 - t, 5);
const eCubic = (t) => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
const eExpo = (t) => t >= 1 ? 1 : 1 - Math.pow(2, -10 * t);
const eBack = (t) => { const c = 1.70158; const u = t - 1; return 1 + (c + 1) * u * u * u + c * u * u; };
const smooth = (t) => t * t * (3 - 2 * t);

function hexRgb(hx) {
  hx = hx.replace('#', '');
  return [parseInt(hx.slice(0, 2), 16), parseInt(hx.slice(2, 4), 16), parseInt(hx.slice(4, 6), 16)];
}
const rgba = (hx, a) => { const c = hexRgb(hx); return `rgba(${c[0]},${c[1]},${c[2]},${a})`; };
function mixHex(a, b, t) {
  const x = hexRgb(a), y = hexRgb(b);
  const c = x.map((v, i) => Math.round(v + (y[i] - v) * t));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

/* ---------------------------------------------------------------- canvas */
const canvas = document.getElementById('stage');
const ctx = canvas.getContext('2d', { alpha: false });
if (!ctx) { showFatal('NO 2D CONTEXT', 'This browser refused a 2d canvas context.'); return; }

let W = 0, H = 0, DPR = 1, BASE = 0;
function mkLayer() {
  const c = document.createElement('canvas');
  return { c, x: c.getContext('2d') };
}
const LA = mkLayer(), LB = mkLayer();

function sizeAll() {
  W = window.innerWidth; H = window.innerHeight;
  DPR = FIXED ? 1 : Math.min(window.devicePixelRatio || 1, 2);
  BASE = Math.min(W, H);
  for (const [c, x] of [[canvas, ctx], [LA.c, LA.x], [LB.c, LB.x]]) {
    c.width = Math.round(W * DPR); c.height = Math.round(H * DPR);
    x.setTransform(DPR, 0, 0, DPR, 0, 0);
  }
  canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
}

const P = SPEC.palette;
const F = SPEC.fonts;
function fontStr(role, px, o = {}) {
  const fam = role === 'display' ? F.display : F.body;
  const fb = role === 'display' ? (F.display_fallback || 'serif') : (F.body_fallback || 'sans-serif');
  const w = o.w || (role === 'display' ? (F.display_weight || 600) : (F.body_weight || 400));
  return (o.i ? 'italic ' : '') + w + ' ' + px + 'px "' + fam + '", ' + fb;
}
const margins = () => ({ x: Math.max(40, W * 0.085), top: H * 0.10, bot: H * 0.14 });

/* ---------------------------------------------------------------- timeline */
const SLIDES = SPEC.slides;
const starts = [];
{ let acc = 0; for (const s of SLIDES) { starts.push(acc); acc += s.dur; } }
const DUR = SPEC.duration;
window.__DURATION__ = DUR;

function slideAt(t) {
  for (let i = SLIDES.length - 1; i >= 0; i--) if (t >= starts[i]) return i;
  return 0;
}

/* ---------------------------------------------------------------- text layout */
function wrapText(x2, text, maxW) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = []; let cur = [], curW = 0;
  const spaceW = x2.measureText(' ').width;
  for (const w of words) {
    const ww = x2.measureText(w).width;
    if (cur.length && curW + spaceW + ww > maxW) { lines.push({ words: cur, width: curW }); cur = []; curW = 0; }
    if (cur.length) curW += spaceW;
    cur.push({ t: w, w: ww, x: curW });
    curW += ww;
  }
  if (cur.length) lines.push({ words: cur, width: curW });
  return lines;
}

function fitBlock(x2, text, o) {
  const lh = o.lh || 1.16, tracking = o.tracking || 0;
  let lo = o.minPx || 13, hi = Math.max(lo, Math.round(o.maxPx));
  const test = (px) => {
    x2.letterSpacing = (tracking * px) + 'px';
    x2.font = o.font(px);
    const lines = wrapText(x2, text, o.maxW);
    const fitsW = lines.every(L => L.width <= o.maxW + 0.5);
    const fitsH = lines.length * px * lh <= o.maxH;
    const fitsN = !o.maxLines || lines.length <= o.maxLines;
    return fitsW && fitsH && fitsN ? lines : null;
  };
  let best = test(lo) || [{ words: [{ t: String(text), w: o.maxW, x: 0 }], width: o.maxW }];
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const r = test(mid);
    if (r) { lo = mid; best = r; } else hi = mid - 1;
  }
  x2.letterSpacing = (tracking * lo) + 'px';
  x2.font = o.font(lo);
  best = test(lo) || best;
  return { px: lo, lines: best, h: best.length * lo * lh, lh };
}

/* Build positioned word tokens from fitted lines (em = word-index Set for accent). */
function toTokens(fit, cx, y0, align, em) {
  const out = [];
  let gi = 0;
  fit.lines.forEach((L, li) => {
    const lx = align === 'left' ? cx : cx - L.width / 2;
    const y = y0 + li * fit.px * fit.lh + fit.px * 0.82;
    for (const w of L.words) out.push({ t: w.t, x: lx + w.x, y, line: li, em: !!(em && em.has(gi++)) });
  });
  return out;
}

const upperIf = (s) => F.title_case === 'upper' ? String(s).toUpperCase() : String(s);

/* `*emphasis*` markers: every asterisk toggles the span, so punctuation can sit
   on either side of the marker ("*one number*." works). Asterisks are stripped;
   a word is emphasized if any of its characters fell inside a span. */
function parseEm(text) {
  const out = []; const em = new Set(); let on = false;
  for (const chunk of String(text).split(/\s+/).filter(Boolean)) {
    let w = '', hot = false;
    for (const ch of chunk) {
      if (ch === '*') { on = !on; continue; }
      if (on) hot = true;
      w += ch;
    }
    if (w) { if (hot) em.add(out.length); out.push(w); }
  }
  return { plain: out.join(' '), em };
}
function shiftSet(set, n) {
  const out = new Set();
  for (const v of set) out.add(v + n);
  return out;
}

/* ---------------------------------------------------------------- layouts */
let LAYOUTS = [];
const IMGS = {};

function measureCtx() { LA.x.save(); return LA.x; }
function measureDone() { LA.x.restore(); }

function block(base) {
  return Object.assign({
    reveal: 'word', role: 'body', color: P.ink, align: 'center',
    delay: 0.1, weight: null, italic: false, tracking: 0, glow: false,
  }, base);
}

function buildSlideLayout(s, idx) {
  const m = margins();
  const maxW = W - m.x * 2;
  const x2 = measureCtx();
  const blocks = [], deco = [];
  const entrance = s.entrance || 'rise';
  const revealOf = { rise: 'word', cascade: 'line', tracking: 'tracking', lines: 'line', type: 'type' }[entrance] || 'word';
  const isTerm = SPEC.bg.style === 'terminal';

  const addFitted = (text, o) => {
    const fit = fitBlock(x2, text, o);
    const b = block(Object.assign({}, o.blk, {
      px: fit.px, lh: fit.lh, fit,
      tokens: toTokens(fit, o.align === 'left' ? o.x : W / 2, o.y0, o.align || 'center', o.em),
      linesText: fit.lines.map(L => L.words.map(w => w.t).join(' ')),
      lineWidths: fit.lines.map(L => L.width),
      x: o.x, y0: o.y0, align: o.align || 'center',
    }));
    blocks.push(b);
    return { fit, b };
  };

  if (s.kind === 'title') {
    const kick = s.kicker ? upperIf(parseEm(s.kicker).plain) : null;
    const pe = parseEm(s.text);
    const tPx = BASE * (F.title_case === 'upper' ? 0.115 : 0.15);
    const fit = fitBlock(x2, upperIf(pe.plain), {
      maxW: maxW - (isTerm ? BASE * 0.06 : 0),
      maxH: H * 0.36, maxPx: tPx, font: (px) => fontStr('display', px),
      lh: 1.08, tracking: F.title_case === 'upper' ? 0.02 : 0,
    });
    let y = H * 0.46 - fit.h / 2;
    if (kick) {
      const kPx = clamp(BASE * 0.026, 13, 30);
      x2.letterSpacing = (kPx * 0.30) + 'px'; x2.font = fontStr('body', kPx, { w: 600 });
      const kw = x2.measureText(kick).width;
      blocks.push(block({
        reveal: 'tracking', role: 'body', color: P.accent, px: kPx, lh: 1.2,
        linesText: [kick], lineWidths: [kw], y0: y - kPx * 2.6, align: 'center',
        tracking: 0.30, weight: 600, delay: 0.05, upper: true,
      }));
    }
    blocks.push(block({
      reveal: revealOf === 'type' ? 'type' : (entrance === 'tracking' ? 'tracking' : 'word'),
      role: 'display', color: P.ink, px: fit.px, lh: fit.lh,
      tokens: toTokens(fit, W / 2, y, 'center', pe.em),
      linesText: fit.lines.map(L => L.words.map(w => w.t).join(' ')),
      lineWidths: fit.lines.map(L => L.width),
      y0: y, align: 'center', delay: 0.18, glow: SPEC.bg.style === 'neon',
      tracking: F.title_case === 'upper' ? 0.02 : 0,
    }));
    if (SPEC.bg.style !== 'neon') {
      deco.push({ type: 'bar', x: W / 2, y: y + fit.h + BASE * 0.045, w: BASE * 0.14, h: Math.max(3, BASE * 0.006), delay: 0.55 });
    }
  }

  else if (s.kind === 'text') {
    const hpe = parseEm(s.heading);
    const hEm = isTerm ? shiftSet(hpe.em, 1) : hpe.em;
    const head = isTerm ? '> ' + hpe.plain : upperIf(hpe.plain);
    const hFit = addFitted(head, {
      maxW: maxW - (isTerm ? BASE * 0.04 : 0),
      maxH: H * 0.24, maxPx: BASE * (F.title_case === 'upper' ? 0.07 : 0.088),
      font: (px) => fontStr('display', px), lh: 1.12, y0: 0, align: 'center', em: hEm,
      blk: { reveal: revealOf, role: 'display', color: P.ink, delay: 0.1, glow: SPEC.bg.style === 'neon' },
    });
    let total = hFit.fit.h;
    let bFit = null, bpe = null;
    if (s.body) {
      bpe = parseEm(s.body);
      bFit = fitBlock(x2, bpe.plain, {
        maxW: maxW * 0.92, maxH: H * 0.30, maxPx: clamp(BASE * 0.044, 15, 46),
        font: (px) => fontStr('body', px), lh: 1.5,
      });
      total += BASE * 0.05 + bFit.h;
    }
    let y = H * 0.45 - total / 2;
    hFit.b.y0 = y; hFit.b.tokens = toTokens(hFit.fit, W / 2, y, 'center', hEm);
    deco.push({ type: 'bar', x: W / 2, y: y + hFit.fit.h + BASE * 0.028, w: BASE * 0.10, h: Math.max(2, BASE * 0.004), delay: 0.4 });
    if (bFit) {
      const by = y + hFit.fit.h + BASE * 0.058;
      blocks.push(block({
        reveal: 'line', role: 'body', color: P.dim, px: bFit.px, lh: bFit.lh, fit: bFit,
        tokens: toTokens(bFit, W / 2, by, 'center', bpe.em),
        linesText: bFit.lines.map(L => L.words.map(w => w.t).join(' ')),
        lineWidths: bFit.lines.map(L => L.width),
        y0: by, align: 'center', delay: 0.5,
      }));
    }
  }

  else if (s.kind === 'quote') {
    const qpe = parseEm(s.text);
    const qFit = fitBlock(x2, qpe.plain, {
      maxW: maxW * 0.9, maxH: H * 0.34, maxPx: BASE * 0.075,
      font: (px) => fontStr('display', px, { i: !!F.display_italic }), lh: 1.28,
    });
    const aPx = clamp(BASE * 0.03, 14, 32);
    let total = qFit.h + (s.attribution ? aPx * 2.4 : 0);
    const y = H * 0.46 - total / 2;
    deco.push({ type: 'quoteMark', x: W / 2 - qFit.lines[0].width / 2 - BASE * 0.01, y: y - BASE * 0.015, px: BASE * 0.16, delay: 0 });
    blocks.push(block({
      reveal: 'word', role: 'display', color: P.ink, px: qFit.px, lh: qFit.lh, italic: !!F.display_italic,
      tokens: toTokens(qFit, W / 2, y, 'center', qpe.em), y0: y, align: 'center', delay: 0.25,
      linesText: qFit.lines.map(L => L.words.map(w => w.t).join(' ')), lineWidths: qFit.lines.map(L => L.width),
    }));
    if (s.attribution) {
      x2.letterSpacing = (aPx * 0.14) + 'px'; x2.font = fontStr('body', aPx, { w: 500 });
      const at = '— ' + s.attribution;
      blocks.push(block({
        reveal: 'tracking', role: 'body', color: P.accent, px: aPx, lh: 1.2,
        linesText: [at], lineWidths: [x2.measureText(at).width],
        y0: y + qFit.h + aPx * 1.1, align: 'center', tracking: 0.14, weight: 500, delay: 0.85,
      }));
    }
  }

  else if (s.kind === 'list') {
    const items = s.items;
    let y = m.top + H * 0.045;
    let hH = 0;
    const iPx = clamp(BASE * 0.043, 15, 44);
    if (s.heading) {
      const hpe = parseEm(s.heading);
      const hEm = isTerm ? shiftSet(hpe.em, 1) : hpe.em;
      const head = isTerm ? '> ' + hpe.plain : upperIf(hpe.plain);
      const hFit = fitBlock(x2, head, {
        maxW: maxW - (isTerm ? BASE * 0.04 : 0),
        maxH: H * 0.16, maxPx: BASE * (F.title_case === 'upper' ? 0.058 : 0.07),
        font: (px) => fontStr('display', px), lh: 1.1,
      });
      hH = hFit.h;
      blocks.push(block({
        reveal: revealOf, role: 'display', color: P.ink, px: hFit.px, lh: hFit.lh,
        tokens: toTokens(hFit, m.x, y, 'left', hEm), y0: y, x: m.x, align: 'left', delay: 0.08,
        linesText: hFit.lines.map(L => L.words.map(w => w.t).join(' ')), lineWidths: hFit.lines.map(L => L.width),
        glow: SPEC.bg.style === 'neon',
      }));
    }
    const badgeR = iPx * 0.62;
    const itemX = m.x + badgeR * 2.4;
    const itemMaxW = W - itemX - m.x;
    const gaps = BASE * 0.032;
    const ipes = items.map(it => parseEm(it));
    const fits = ipes.map(pe => fitBlock(x2, pe.plain, {
      maxW: itemMaxW, maxH: iPx * 3.4, maxPx: iPx, minPx: 12,
      font: (px) => fontStr('body', px, { w: 500 }), lh: 1.32,
    }));
    const listH = fits.reduce((a, f) => a + f.h, 0) + gaps * (items.length - 1);
    let iy = Math.max(y + hH + BASE * 0.05, H * 0.47 - listH / 2);
    fits.forEach((f, k) => {
      const delay = 0.35 + k * 0.30;
      deco.push({ type: 'badge', n: k + 1, x: m.x + badgeR, y: iy + f.px * 0.62, r: badgeR, px: f.px, delay });
      blocks.push(block({
        reveal: 'item', role: 'body', color: P.ink, px: f.px, lh: f.lh,
        tokens: toTokens(f, itemX, iy, 'left', ipes[k].em), y0: iy, x: itemX, align: 'left', delay,
        linesText: f.lines.map(L => L.words.map(w => w.t).join(' ')), lineWidths: f.lines.map(L => L.width),
      }));
      iy += f.h + gaps;
    });
  }

  else if (s.kind === 'stat') {
    const val = s.value;
    const decimals = Number.isInteger(val) ? 0 : 1;
    const final = (s.prefix || '') + val.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) + (s.suffix || '');
    const ring = s.suffix === '%' && val <= 100;
    let nPx = Math.round(BASE * (ring ? 0.145 : 0.19));
    x2.letterSpacing = '0px'; x2.font = fontStr('display', nPx, { w: F.display_weight });
    const wide = x2.measureText(final).width;
    if (wide > maxW) {
      nPx = Math.max(24, Math.floor(nPx * maxW / wide));
      x2.font = fontStr('display', nPx, { w: F.display_weight });
    }
    const lFit = fitBlock(x2, s.label, {
      maxW: maxW * 0.85, maxH: H * 0.16, maxPx: clamp(BASE * 0.042, 15, 42),
      font: (px) => fontStr('body', px, { w: 500 }), lh: 1.45,
    });
    const ringR = ring ? nPx * 1.06 : 0;
    const numH = ring ? ringR * 2 : nPx * 1.1;
    const total = numH + BASE * 0.05 + lFit.h;
    const y = H * 0.45 - total / 2;
    const cy = y + numH / 2;
    blocks.push(block({
      reveal: 'count', role: 'display', color: P.ink, px: nPx,
      value: val, prefix: s.prefix || '', suffix: s.suffix || '', decimals,
      cx: W / 2, cy, ring, ringR, delay: 0.15, final,
    }));
    const ly = y + numH + BASE * 0.05;
    blocks.push(block({
      reveal: 'line', role: 'body', color: P.dim, px: lFit.px, lh: lFit.lh,
      tokens: toTokens(lFit, W / 2, ly, 'center'), y0: ly, align: 'center', delay: 0.85,
      linesText: lFit.lines.map(L => L.words.map(w => w.t).join(' ')), lineWidths: lFit.lines.map(L => L.width),
    }));
  }

  else if (s.kind === 'image') {
    const img = IMGS[idx];
    const r = rngFor('kb' + idx);
    const zin = r.chance(0.5);
    deco.push({
      type: 'kenburns', idx,
      z1: zin ? 1.04 : r.u(1.12, 1.18), z2: zin ? r.u(1.12, 1.18) : 1.04,
      px1: r.u(-1, 1) * BASE * 0.02, py1: r.u(-1, 1) * BASE * 0.02,
      px2: r.u(-1, 1) * BASE * 0.02, py2: r.u(-1, 1) * BASE * 0.02,
      ok: !!(img && img.ok),
    });
    if (s.heading) {
      const hPx = clamp(BASE * 0.036, 15, 40);
      x2.letterSpacing = (hPx * 0.22) + 'px'; x2.font = fontStr('body', hPx, { w: 600 });
      const ht = upperIf(parseEm(s.heading).plain);
      blocks.push(block({
        reveal: 'tracking', role: 'body', color: '#ffffff', px: hPx, lh: 1.2,
        linesText: [ht], lineWidths: [x2.measureText(ht).width],
        y0: m.top, align: 'center', tracking: 0.22, weight: 600, delay: 0.2, shadow: true,
      }));
    }
    if (s.caption) {
      const cpe = parseEm(s.caption);
      const cFit = fitBlock(x2, cpe.plain, {
        maxW: maxW * 0.9, maxH: H * 0.18, maxPx: clamp(BASE * 0.045, 15, 44),
        font: (px) => fontStr('display', px), lh: 1.3,
      });
      const cy = H - m.bot - cFit.h;
      blocks.push(block({
        reveal: 'word', role: 'display', color: '#ffffff', px: cFit.px, lh: cFit.lh,
        tokens: toTokens(cFit, W / 2, cy, 'center', cpe.em), y0: cy, align: 'center', delay: 0.45, shadow: true,
        linesText: cFit.lines.map(L => L.words.map(w => w.t).join(' ')), lineWidths: cFit.lines.map(L => L.width),
      }));
    }
  }

  else if (s.kind === 'chart') {
    const r = rngFor('chart' + idx);
    let series = (Array.isArray(s.series) && s.series.length >= 8) ? s.series.slice() : null;
    const synthetic = !series;
    if (!series) {
      series = [];
      let v = 100 * r.u(0.5, 4);
      const drift = r.u(-0.0015, 0.004), vol = r.u(0.012, 0.03);
      for (let i = 0; i < 110; i++) { v *= 1 + drift + vol * (r.f() * 2 - 1); series.push(v); }
    }
    if (series.length > 140) {
      const stride = Math.ceil(series.length / 140);
      series = series.filter((_, i) => i % stride === 0 || i === s.series.length - 1);
    }
    let candles = null;
    if (s.candles) {
      candles = [];
      const step = Math.max(1, Math.floor(series.length / 44));
      for (let i = step; i < series.length; i += step) {
        const o = series[i - step], c = series[i];
        candles.push({ o, c,
          h: Math.max(o, c) * (1 + r.u(0.001, 0.012)),
          l: Math.min(o, c) * (1 - r.u(0.001, 0.012)) });
      }
    }
    const vals = candles
      ? candles.flatMap(k => [k.h, k.l]).concat([series[0]])
      : series;
    let lo = Math.min(...vals), hi = Math.max(...vals);
    const pad = (hi - lo || 1) * 0.07;
    lo -= pad; hi += pad;

    const symbol = String(s.symbol || 'SIM').toUpperCase();
    const prefix = s.prefix !== undefined ? String(s.prefix) : '$';
    const symPx = clamp(BASE * 0.026, 13, 30);
    const pricePx = Math.round(BASE * 0.082);
    const chipPx = clamp(BASE * 0.026, 13, 28);
    const panelW = maxW, panelH = H * 0.30;
    let lFit = null, lpe = null;
    if (s.label) {
      lpe = parseEm(s.label);
      lFit = fitBlock(x2, lpe.plain, {
        maxW: maxW * 0.92, maxH: H * 0.12, maxPx: clamp(BASE * 0.036, 14, 38),
        font: (px) => fontStr('body', px), lh: 1.42,
      });
    }
    const g1 = BASE * 0.028, g2 = BASE * 0.02, g3 = BASE * 0.042, g4 = BASE * 0.05;
    const total = symPx * 1.2 + g1 + pricePx * 1.05 + g2 + chipPx * 1.7 + g3 + panelH
      + (lFit ? g4 + lFit.h : 0);
    let y = Math.max(m.top, H * 0.46 - total / 2);

    x2.letterSpacing = (symPx * 0.32) + 'px';
    x2.font = fontStr('body', symPx, { w: 600 });
    blocks.push(block({
      reveal: 'tracking', role: 'body', color: P.accent, px: symPx, lh: 1.2,
      linesText: [symbol], lineWidths: [x2.measureText(symbol).width],
      y0: y, align: 'center', tracking: 0.32, weight: 600, delay: 0.05,
    }));
    const priceY = y + symPx * 1.2 + g1;
    const chipY = priceY + pricePx * 1.05 + g2;
    const panelY = chipY + chipPx * 1.7 + g3;
    deco.push({
      type: 'chart', delay: 0.12, series, candles, lo, hi, synthetic, prefix,
      x: m.x, y: panelY, w: panelW, h: panelH,
      priceY, chipY, pricePx, chipPx,
      revealDur: Math.max(2.2, Math.min(3.6, s.dur * 0.52)),
      glow: SPEC.bg.style === 'neon',
    });
    if (lFit) {
      const ly = panelY + panelH + g4;
      blocks.push(block({
        reveal: 'line', role: 'body', color: P.dim, px: lFit.px, lh: lFit.lh,
        tokens: toTokens(lFit, W / 2, ly, 'center', lpe.em),
        linesText: lFit.lines.map(L => L.words.map(w => w.t).join(' ')),
        lineWidths: lFit.lines.map(L => L.width),
        y0: ly, align: 'center', delay: 0.55,
      }));
    }
  }

  else if (s.kind === 'meme') {
    if (s.src) deco.push({ type: 'memeimg', idx });
    const mk = (raw, isTop) => {
      const plain = parseEm(raw).plain.toUpperCase();
      const fit = fitBlock(x2, plain, {
        maxW: maxW * 0.98, maxH: H * 0.19, maxPx: BASE * 0.088, minPx: 16,
        font: (px) => fontStr('display', px), lh: 1.1, tracking: 0.01,
      });
      const y = s.src
        ? (isTop ? m.top + BASE * 0.005 : H - m.bot - fit.h + BASE * 0.01)
        : (isTop ? H * 0.42 - fit.h - BASE * 0.03 : H * 0.50 + BASE * 0.03);
      blocks.push(block({
        reveal: 'meme', role: 'display', color: '#ffffff', px: fit.px, lh: fit.lh, h: fit.h,
        tokens: toTokens(fit, W / 2, y, 'center'),
        linesText: fit.lines.map(L => L.words.map(w => w.t).join(' ')),
        lineWidths: fit.lines.map(L => L.width),
        y0: y, align: 'center', delay: isTop ? 0.12 : 0.38, tracking: 0.01,
      }));
    };
    if (s.top) mk(s.top, true);
    if (s.bottom) mk(s.bottom, false);
  }

  else if (s.kind === 'headline') {
    const upper = F.title_case === 'upper';
    const tag = s.tag !== undefined ? String(s.tag).toUpperCase() : null;
    const pe = parseEm(s.text);
    const hFit = fitBlock(x2, upperIf(pe.plain), {
      maxW: maxW * 0.94, maxH: H * 0.30, maxPx: BASE * (upper ? 0.065 : 0.076),
      font: (px) => fontStr('display', px), lh: 1.16, tracking: upper ? 0.015 : 0,
    });
    const sPx = clamp(BASE * 0.026, 12, 28);
    const chipH = tag ? sPx * 1.8 : 0;
    const srcH = s.source ? sPx * 2.2 : 0;
    const total = chipH + (tag ? BASE * 0.028 : 0) + hFit.h + srcH;
    let y = H * 0.44 - total / 2;
    if (tag) {
      deco.push({ type: 'tagchip', text: tag, x: m.x, y, px: sPx, delay: 0.05 });
      y += chipH + BASE * 0.028;
    }
    deco.push({ type: 'vbar', x: m.x - BASE * 0.022, y, h: hFit.h, delay: 0.1 });
    blocks.push(block({
      reveal: revealOf === 'type' ? 'type' : 'line', role: 'display', color: P.ink,
      px: hFit.px, lh: hFit.lh,
      tokens: toTokens(hFit, m.x, y, 'left', pe.em),
      linesText: hFit.lines.map(L => L.words.map(w => w.t).join(' ')),
      lineWidths: hFit.lines.map(L => L.width),
      y0: y, x: m.x, align: 'left', delay: 0.18, glow: SPEC.bg.style === 'neon',
      tracking: upper ? 0.015 : 0,
    }));
    if (s.source) {
      const st = '— ' + s.source;
      x2.letterSpacing = (sPx * 0.12) + 'px'; x2.font = fontStr('body', sPx, { w: 500 });
      blocks.push(block({
        reveal: 'tracking', role: 'body', color: P.dim, px: sPx, lh: 1.2,
        linesText: [st], lineWidths: [x2.measureText(st).width],
        y0: y + hFit.h + sPx * 0.9, x: m.x, align: 'left', tracking: 0.12, weight: 500, delay: 0.6,
      }));
    }
  }

  else if (s.kind === 'outro') {
    const main = parseEm(s.text || BRAND || 'thanks for watching').plain;
    const fit = fitBlock(x2, upperIf(main), {
      maxW: maxW * 0.94, maxH: H * 0.26, maxPx: BASE * (F.title_case === 'upper' ? 0.115 : 0.15),
      font: (px) => fontStr('display', px), lh: 1.1, tracking: 0.015,
    });
    const cPx = clamp(BASE * 0.028, 13, 30);
    const total = fit.h + (s.cta ? cPx * 3.2 : 0);
    const y = H * 0.45 - total / 2;
    blocks.push(block({
      reveal: 'tracking', role: 'display', color: P.ink, px: fit.px, lh: fit.lh,
      linesText: fit.lines.map(L => L.words.map(w => w.t).join(' ')), lineWidths: fit.lines.map(L => L.width),
      y0: y, align: 'center', delay: 0.15, tracking: 0.015, glow: SPEC.bg.style === 'neon',
    }));
    deco.push({ type: 'bar', x: W / 2, y: y + fit.h + BASE * 0.04, w: BASE * 0.16, h: Math.max(3, BASE * 0.006), delay: 0.5, pulse: true });
    if (s.cta) {
      const cta = String(s.cta).toUpperCase();
      x2.letterSpacing = (cPx * 0.3) + 'px'; x2.font = fontStr('body', cPx, { w: 600 });
      blocks.push(block({
        reveal: 'tracking', role: 'body', color: P.accent, px: cPx, lh: 1.2,
        linesText: [cta], lineWidths: [x2.measureText(cta).width],
        y0: y + fit.h + BASE * 0.075, align: 'center', tracking: 0.3, weight: 600, delay: 0.7,
      }));
    }
  }

  measureDone();
  return { blocks, deco };
}

function buildLayouts() {
  LAYOUTS = SLIDES.map((s, i) => buildSlideLayout(s, i));
}

/* ---------------------------------------------------------------- draw blocks */
const ENT_DUR = SPEC.motion.entrance_dur || 0.65;
const STAG = SPEC.motion.stagger || 0.07;

function drawGlowText(x2, text, x, y, px) {
  x2.save();
  x2.shadowColor = P.accent; x2.shadowBlur = px * 0.45;
  x2.globalAlpha *= 0.85; x2.fillText(text, x, y);
  x2.shadowBlur = px * 0.16; x2.fillText(text, x, y);
  x2.restore();
}

function drawBlock(x2, b, tL) {
  const base = tL - b.delay;
  x2.save();
  x2.textBaseline = 'alphabetic';
  x2.textAlign = 'left';
  if (b.shadow) { x2.shadowColor = 'rgba(0,0,0,.55)'; x2.shadowBlur = b.px * 0.3; }

  if (b.reveal === 'count') {
    const p = clamp(base / 1.6);
    const e = eExpo(p);
    const cur = b.value * e;
    const str = b.prefix + cur.toLocaleString('en-US', { minimumFractionDigits: b.decimals, maximumFractionDigits: b.decimals }) + b.suffix;
    const a = clamp(base / 0.4);
    if (b.ring) {
      x2.strokeStyle = rgba(P.bg2, 0.9); x2.lineWidth = b.px * 0.055;
      x2.beginPath(); x2.arc(b.cx, b.cy, b.ringR, 0, TAU); x2.stroke();
      x2.strokeStyle = b.colorOverride || P.accent; x2.lineCap = 'round';
      x2.beginPath(); x2.arc(b.cx, b.cy, b.ringR, -TAU / 4, -TAU / 4 + TAU * (b.value / 100) * e); x2.stroke();
    }
    x2.globalAlpha = a;
    x2.font = fontStr('display', b.px, { w: F.display_weight });
    x2.letterSpacing = '0px';
    const w = x2.measureText(str).width;
    x2.fillStyle = b.color;
    x2.fillText(str, b.cx - w / 2, b.cy + b.px * 0.34);
    x2.restore();
    return;
  }

  const fontOf = () => b.role === 'display'
    ? fontStr('display', b.px, { i: b.italic, w: b.weight || undefined })
    : fontStr('body', b.px, { w: b.weight || undefined });

  if (b.reveal === 'tracking') {
    b.linesText.forEach((line, li) => {
      const p = clamp((base - li * 0.12) / (ENT_DUR + 0.15));
      if (p <= 0) return;
      const e = eQuint(p);
      const spacing = (b.tracking || 0) * b.px + (1 - e) * b.px * 0.22;
      x2.letterSpacing = spacing + 'px';
      x2.font = fontOf();
      const w = x2.measureText(line).width;
      const x = b.align === 'left' ? (b.x || 0) : W / 2 - w / 2;
      const y = b.y0 + li * b.px * (b.lh || 1.2) + b.px * 0.82;
      x2.globalAlpha = e;
      x2.fillStyle = b.color;
      if (b.glow) drawGlowText(x2, line, x, y, b.px);
      x2.fillText(line, x, y);
    });
    x2.restore();
    return;
  }

  if (b.reveal === 'type') {
    x2.letterSpacing = '0px';
    x2.font = fontOf();
    x2.fillStyle = b.color;
    const totalChars = b.linesText.reduce((a, L) => a + L.length, 0);
    const rate = Math.min(0.030, 1.7 / Math.max(1, totalChars));
    let shown = Math.floor(base / rate);
    b.linesText.forEach((line, li) => {
      if (shown <= 0) return;
      const take = Math.min(line.length, shown);
      shown -= line.length;
      const x = b.align === 'left' ? (b.x || 0) : W / 2 - (b.lineWidths[li] || 0) / 2;
      const y = b.y0 + li * b.px * (b.lh || 1.2) + b.px * 0.82;
      const sub = line.slice(0, take);
      x2.globalAlpha = 1;
      x2.fillText(sub, x, y);
      if (take < line.length || (li === b.linesText.length - 1 && base < b.linesText.length * 0.6)) {
        if (Math.floor(tL * 2.6) % 2 === 0 && take < line.length + 1) {
          const cw = x2.measureText(sub).width;
          x2.fillStyle = P.accent;
          x2.fillRect(x + cw + b.px * 0.08, y - b.px * 0.72, b.px * 0.5, b.px * 0.85);
          x2.fillStyle = b.color;
        }
      }
    });
    x2.restore();
    return;
  }

  if (b.reveal === 'meme') {
    const p = clamp(base / 0.4);
    if (p <= 0) { x2.restore(); return; }
    const sc = 0.65 + 0.35 * eBack(p);
    const cy = b.y0 + (b.h || b.px) / 2;
    x2.translate(W / 2, cy); x2.scale(sc, sc); x2.translate(-W / 2, -cy);
    x2.globalAlpha = clamp(p * 2.2);
    x2.letterSpacing = ((b.tracking || 0) * b.px) + 'px';
    x2.font = fontStr('display', b.px);
    x2.lineJoin = 'round'; x2.miterLimit = 2;
    x2.lineWidth = Math.max(3, b.px * 0.11);
    x2.strokeStyle = 'rgba(0,0,0,0.92)';
    for (const tok of (b.tokens || [])) x2.strokeText(tok.t, tok.x, tok.y);
    x2.fillStyle = '#ffffff';
    for (const tok of (b.tokens || [])) x2.fillText(tok.t, tok.x, tok.y);
    x2.restore();
    return;
  }

  /* word / line / item reveals share token drawing */
  x2.letterSpacing = ((b.tracking || 0) * b.px) + 'px';
  x2.font = fontOf();
  const perLine = b.reveal === 'line' || b.reveal === 'item';
  const dy0 = b.reveal === 'item' ? b.px * 0.0 : b.px * 0.45;
  const dx0 = b.reveal === 'item' ? b.px * 0.9 : 0;
  (b.tokens || []).forEach((tok, k) => {
    const key = perLine ? tok.line : k;
    const d = base - key * (perLine ? STAG * 2.6 : STAG);
    const p = clamp(d / ENT_DUR);
    if (p <= 0) return;
    const e = eQuint(p);
    x2.globalAlpha = e;
    x2.fillStyle = tok.em ? P.accent : b.color;
    const yy = tok.y + (1 - e) * dy0;
    const xx = tok.x + (1 - e) * dx0;
    if (b.glow) drawGlowText(x2, tok.t, xx, yy, b.px);
    x2.fillText(tok.t, xx, yy);
  });
  x2.restore();
}

function drawDeco(x2, d, tL, idx) {
  const base = tL - d.delay;
  if (base <= 0 && d.type !== 'kenburns') return;
  const e = eQuint(clamp(base / 0.6));
  x2.save();
  if (d.type === 'bar') {
    const w = d.w * e * (d.pulse ? 1 + 0.06 * Math.sin(tL * 2.2) : 1);
    x2.fillStyle = P.accent;
    x2.globalAlpha = 0.95;
    x2.fillRect(d.x - w / 2, d.y, w, d.h);
  } else if (d.type === 'quoteMark') {
    x2.globalAlpha = 0.9 * e;
    x2.fillStyle = P.accent;
    x2.font = fontStr('display', d.px, { i: !!F.display_italic });
    x2.letterSpacing = '0px';
    x2.fillText('“', d.x - d.px * 0.5, d.y);
  } else if (d.type === 'chart') {
    drawChart(x2, d, tL, base, e);
  } else if (d.type === 'tagchip') {
    const sc = 0.7 + 0.3 * eBack(clamp(base / 0.45));
    x2.globalAlpha = e;
    x2.letterSpacing = (d.px * 0.22) + 'px';
    x2.font = fontStr('body', d.px, { w: 600 });
    const tw = x2.measureText(d.text).width;
    const chipW = tw + d.px * 1.6, chipH = d.px * 1.8;
    x2.translate(d.x + chipW / 2, d.y + chipH / 2); x2.scale(sc, sc);
    x2.translate(-(d.x + chipW / 2), -(d.y + chipH / 2));
    rrectPath(x2, d.x, d.y, chipW, chipH, chipH * 0.24);
    x2.fillStyle = P.accent;
    x2.fill();
    x2.fillStyle = P.mode === 'light' ? '#ffffff' : P.bg;
    x2.fillText(d.text, d.x + d.px * 0.8, d.y + chipH * 0.68);
  } else if (d.type === 'vbar') {
    x2.globalAlpha = e;
    x2.fillStyle = P.accent;
    x2.fillRect(d.x, d.y + d.h * (1 - e) / 2, Math.max(3, BASE * 0.006), d.h * e);
  } else if (d.type === 'badge') {
    const style = SPEC.bg.style;
    x2.globalAlpha = e;
    x2.translate(d.x, d.y);
    const s = 0.6 + 0.4 * eBack(clamp(base / 0.5));
    x2.scale(s, s);
    if (style === 'terminal') {
      x2.fillStyle = P.accent;
      x2.font = fontStr('body', d.r * 1.3, { w: 700 });
      x2.letterSpacing = '0px';
      x2.fillText('>', -d.r * 0.4, d.r * 0.45);
    } else if (style === 'bauhaus') {
      x2.fillStyle = d.n % 2 ? P.accent : P.accent2;
      x2.fillRect(-d.r * 0.62, -d.r * 0.62, d.r * 1.24, d.r * 1.24);
    } else if (style === 'paper') {
      x2.strokeStyle = P.accent; x2.lineWidth = Math.max(1.5, d.r * 0.09);
      x2.beginPath(); x2.arc(0, 0, d.r * 0.85, 0, TAU); x2.stroke();
      x2.fillStyle = P.accent;
      x2.font = fontStr('body', d.r * 0.85, { w: 600 });
      x2.letterSpacing = '0px'; x2.textAlign = 'center'; x2.textBaseline = 'middle';
      x2.fillText(String(d.n), 0, d.r * 0.05);
    } else {
      x2.fillStyle = P.accent;
      x2.beginPath(); x2.arc(0, 0, d.r * 0.34, 0, TAU); x2.fill();
      x2.strokeStyle = rgba(P.accent, 0.35); x2.lineWidth = 2;
      x2.beginPath(); x2.arc(0, 0, d.r * 0.7, 0, TAU); x2.stroke();
    }
  }
  x2.restore();
}

function rrectPath(x2, x, y, w, h, r) {
  x2.beginPath();
  if (x2.roundRect) x2.roundRect(x, y, w, h, r);
  else x2.rect(x, y, w, h);
}

function fmtPrice(v, prefix) {
  const d = v >= 1000 ? 0 : v >= 100 ? 1 : 2;
  return prefix + v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
}

function drawChart(x2, d, tL, base, e) {
  const yFor = (v) => d.y + d.h * (1 - (v - d.lo) / (d.hi - d.lo));
  const rp = smooth(clamp((base - 0.15) / d.revealDur));
  x2.globalAlpha = e;

  rrectPath(x2, d.x, d.y, d.w, d.h, BASE * 0.014);
  x2.fillStyle = rgba(P.ink, P.mode === 'light' ? 0.05 : 0.05);
  x2.fill();
  x2.strokeStyle = rgba(P.accent, 0.25);
  x2.lineWidth = 1.5;
  x2.stroke();

  x2.save();
  rrectPath(x2, d.x, d.y, d.w, d.h, BASE * 0.014);
  x2.clip();
  const inX = d.x + d.w * 0.035, inW = d.w * 0.87;
  x2.strokeStyle = rgba(P.ink, 0.13);
  x2.lineWidth = 1;
  x2.font = fontStr('body', clamp(BASE * 0.017, 10, 18), { w: 500 });
  x2.letterSpacing = '0px';
  for (let k = 0; k <= 4; k++) {
    const gy = d.y + d.h * k / 4;
    const gAlpha = eQuint(clamp((base - 0.2 - k * 0.07) / 0.5));
    x2.globalAlpha = e * 0.6 * gAlpha;
    x2.beginPath(); x2.moveTo(d.x, gy); x2.lineTo(d.x + d.w, gy); x2.stroke();
    if (k === 0 || k === 4) {
      const v = k === 0 ? d.hi : d.lo;
      x2.globalAlpha = e * 0.8 * gAlpha;
      x2.fillStyle = P.dim;
      x2.fillText(fmtPrice(v, d.prefix), inX + inW + d.w * 0.012, gy + (k === 0 ? BASE * 0.022 : -BASE * 0.01));
    }
  }
  x2.globalAlpha = e;

  let headVal = d.series[0];
  if (d.candles) {
    const n = d.candles.length;
    const upto = Math.max(1, Math.round(rp * n));
    const cw = inW / n;
    for (let i = 0; i < upto; i++) {
      const c = d.candles[i];
      const cx = inX + cw * (i + 0.5);
      const up = c.c >= c.o;
      const col = up ? P.accent : P.accent2;
      x2.strokeStyle = col; x2.lineWidth = Math.max(1, cw * 0.12);
      x2.beginPath(); x2.moveTo(cx, yFor(c.h)); x2.lineTo(cx, yFor(c.l)); x2.stroke();
      x2.fillStyle = col;
      const by1 = yFor(Math.max(c.o, c.c)), by2 = yFor(Math.min(c.o, c.c));
      x2.fillRect(cx - cw * 0.32, by1, cw * 0.64, Math.max(1.5, by2 - by1));
      headVal = c.c;
    }
  } else {
    const n = d.series.length;
    const headF = rp * (n - 1);
    const headI = Math.floor(headF);
    const frac = headF - headI;
    headVal = lerp(d.series[headI], d.series[Math.min(n - 1, headI + 1)], frac);
    const ptX = (i) => inX + inW * (i / (n - 1));
    x2.beginPath();
    x2.moveTo(ptX(0), yFor(d.series[0]));
    for (let i = 1; i <= headI; i++) x2.lineTo(ptX(i), yFor(d.series[i]));
    const hx = inX + inW * (headF / (n - 1)), hy = yFor(headVal);
    x2.lineTo(hx, hy);
    x2.strokeStyle = P.accent;
    x2.lineWidth = Math.max(2, BASE * 0.0042);
    x2.lineJoin = 'round'; x2.lineCap = 'round';
    if (d.glow) { x2.shadowColor = P.accent; x2.shadowBlur = BASE * 0.012; }
    x2.stroke();
    x2.shadowBlur = 0;
    x2.lineTo(hx, d.y + d.h); x2.lineTo(inX, d.y + d.h); x2.closePath();
    const g = x2.createLinearGradient(0, d.y, 0, d.y + d.h);
    g.addColorStop(0, rgba(P.accent, 0.20)); g.addColorStop(1, rgba(P.accent, 0));
    x2.fillStyle = g; x2.fill();
    const pulse = 1 + 0.35 * Math.sin(tL * 5);
    x2.fillStyle = P.accent;
    x2.beginPath(); x2.arc(hx, hy, Math.max(3, BASE * 0.006), 0, TAU); x2.fill();
    x2.strokeStyle = rgba(P.accent, 0.4); x2.lineWidth = 2;
    x2.beginPath(); x2.arc(hx, hy, Math.max(3, BASE * 0.006) * (1.8 * pulse), 0, TAU); x2.stroke();
  }
  x2.restore();

  if (d.synthetic) {
    const sp = clamp(BASE * 0.015, 9, 16);
    x2.letterSpacing = (sp * 0.24) + 'px';
    x2.font = fontStr('body', sp, { w: 600 });
    x2.globalAlpha = e * 0.65;
    x2.fillStyle = P.dim;
    const txt = 'SIMULATED';
    x2.fillText(txt, d.x + BASE * 0.02, d.y + BASE * 0.032);
    x2.globalAlpha = e;
  }

  x2.letterSpacing = '0px';
  x2.font = fontStr('display', d.pricePx);
  const priceStr = fmtPrice(headVal, d.prefix);
  const pw = x2.measureText(priceStr).width;
  x2.fillStyle = P.ink;
  x2.fillText(priceStr, W / 2 - pw / 2, d.priceY + d.pricePx * 0.85);

  const pct = (headVal / d.series[0] - 1) * 100;
  const up = pct >= 0;
  const col = up ? P.accent : P.accent2;
  const chipTxt = (up ? '▲ +' : '▼ −') + Math.abs(pct).toFixed(1) + '%';
  x2.font = fontStr('body', d.chipPx, { w: 600 });
  x2.letterSpacing = (d.chipPx * 0.06) + 'px';
  const cw2 = x2.measureText(chipTxt).width;
  const chipH = d.chipPx * 1.65, chipW = cw2 + d.chipPx * 1.5;
  rrectPath(x2, W / 2 - chipW / 2, d.chipY, chipW, chipH, chipH / 2);
  x2.fillStyle = rgba(col, 0.14);
  x2.fill();
  x2.fillStyle = col;
  x2.fillText(chipTxt, W / 2 - cw2 / 2, d.chipY + chipH * 0.68);
}

function drawKenburns(x2, d, s, tL) {
  const img = IMGS[d.idx];
  const dur = s.dur;
  const p = smooth(clamp(tL / dur));
  if (d.ok && img && img.el) {
    const iw = img.el.naturalWidth, ih = img.el.naturalHeight;
    const cover = Math.max(W / iw, H / ih);
    const z = lerp(d.z1, d.z2, p) * cover;
    const px = lerp(d.px1, d.px2, p), py = lerp(d.py1, d.py2, p);
    x2.save();
    x2.drawImage(img.el, W / 2 - iw * z / 2 + px, H / 2 - ih * z / 2 + py, iw * z, ih * z);
    const g = x2.createLinearGradient(0, H * 0.5, 0, H);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,.62)');
    x2.fillStyle = g; x2.fillRect(0, 0, W, H);
    const gt = x2.createLinearGradient(0, 0, 0, H * 0.25);
    gt.addColorStop(0, 'rgba(0,0,0,.35)'); gt.addColorStop(1, 'rgba(0,0,0,0)');
    x2.fillStyle = gt; x2.fillRect(0, 0, W, H * 0.25);
    x2.restore();
  } else {
    x2.save();
    const g = x2.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, P.bg2); g.addColorStop(1, P.bg);
    x2.fillStyle = g; x2.fillRect(W * 0.06, H * 0.18, W * 0.88, H * 0.58);
    x2.strokeStyle = rgba(P.accent, 0.5); x2.lineWidth = 2;
    x2.strokeRect(W * 0.06, H * 0.18, W * 0.88, H * 0.58);
    x2.restore();
  }
}

function drawMemeImg(x2, d, tL) {
  const img = IMGS[d.idx];
  const settle = 1 + 0.05 * (1 - eQuint(clamp(tL / 0.8)));
  if (img && img.ok && img.el) {
    const iw = img.el.naturalWidth, ih = img.el.naturalHeight;
    const z = Math.max(W / iw, H / ih) * settle;
    x2.drawImage(img.el, W / 2 - iw * z / 2, H / 2 - ih * z / 2, iw * z, ih * z);
  } else {
    const g = x2.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, P.bg2); g.addColorStop(1, P.bg);
    x2.fillStyle = g; x2.fillRect(W * 0.05, H * 0.16, W * 0.9, H * 0.62);
    x2.strokeStyle = rgba(P.accent, 0.5); x2.lineWidth = 2;
    x2.strokeRect(W * 0.05, H * 0.16, W * 0.9, H * 0.62);
  }
}

function renderSlideLayer(L, i, tL) {
  const s = SLIDES[i], lay = LAYOUTS[i];
  const x2 = L.x;
  x2.save();
  x2.setTransform(DPR, 0, 0, DPR, 0, 0);
  x2.clearRect(0, 0, W, H);
  for (const d of lay.deco) {
    if (d.type === 'kenburns') drawKenburns(x2, d, s, tL);
    else if (d.type === 'memeimg') drawMemeImg(x2, d, tL);
  }
  for (const d of lay.deco) if (d.type !== 'kenburns' && d.type !== 'memeimg') drawDeco(x2, d, tL, i);
  for (const b of lay.blocks) drawBlock(x2, b, tL);
  x2.restore();
}

/* ---------------------------------------------------------------- backgrounds */
const BG = SPEC.bg;
let bgState = null;

function initBg() {
  const r = rngFor('bg');
  const st = { style: BG.style };
  if (BG.style === 'aurora') {
    const n = BG.blobs || 5;
    st.blobs = [];
    for (let i = 0; i < n; i++) {
      st.blobs.push({
        hue: r.pick([P.accent, P.accent2, P.bg2, P.accent]),
        r: r.u(0.45, 0.85), a: r.u(0.10, 0.20),
        fx: r.u(0.05, 0.16) * (BG.drift || 0.7), fy: r.u(0.04, 0.13) * (BG.drift || 0.7),
        px: r.u(0, TAU), py: r.u(0, TAU),
        ax: r.u(0.28, 0.46), ay: r.u(0.24, 0.42),
      });
    }
    st.dust = [];
    for (let i = 0; i < 42; i++) {
      st.dust.push({
        x: r.f(), y: r.f(), s: r.u(0.8, 2.2),
        fx: r.u(0.01, 0.04), fy: r.u(0.008, 0.03),
        px: r.u(0, TAU), py: r.u(0, TAU), tw: r.u(0.3, 1.2), ph: r.u(0, TAU),
      });
    }
  } else if (BG.style === 'ribbon') {
    const n = BG.ribbons || 4;
    st.ribbons = [];
    for (let i = 0; i < n; i++) {
      st.ribbons.push({
        color: r.pick([P.accent, P.accent2, P.bg2, P.accent]),
        y: r.u(0.12, 0.88), amp: r.u(0.03, 0.09),
        freq: r.u(0.8, 1.8), speed: r.u(0.08, 0.22) * (BG.flow || 0.6) * TAU,
        ph: r.u(0, TAU), w: r.u(0.035, 0.10), a: r.u(0.08, 0.16),
      });
    }
  } else if (BG.style === 'mono') {
    const n = BG.marks || 18;
    st.marks = [];
    for (let i = 0; i < n; i++) {
      st.marks.push({ x: r.f(), y: r.f(), s: r.u(0.008, 0.016) });
    }
  } else if (BG.style === 'comic') {
    const n = BG.bursts || 2;
    st.bursts = [];
    for (let i = 0; i < n; i++) {
      st.bursts.push({
        x: r.pick([r.u(-0.04, 0.16), r.u(0.84, 1.04)]),
        y: r.u(0.05, 0.95), s: r.u(0.18, 0.34),
        color: r.pick([P.accent, P.accent2]),
        spikes: r.i(9, 13), rot: r.u(0, TAU), spin: r.u(-0.12, 0.12),
      });
    }
    st.dotPat = document.createElement('canvas');
    st.dotPat.width = st.dotPat.height = 26;
    const dp = st.dotPat.getContext('2d');
    dp.fillStyle = 'rgba(0,0,0,0.10)';
    dp.beginPath(); dp.arc(7, 7, 2.6, 0, TAU); dp.fill();
    dp.beginPath(); dp.arc(20, 20, 2.6, 0, TAU); dp.fill();
  } else if (BG.style === 'broadcast') {
    st.sweepSpeed = (BG.sweep || 0.6);
    st.tickerText = (SPEC.ticker && SPEC.ticker.length ? SPEC.ticker : [SPEC.title]).join('   •   ') + '   •   ';
  } else if (BG.style === 'scribble') {
    const n = BG.doodles || 8;
    st.doodles = [];
    for (let i = 0; i < n; i++) {
      st.doodles.push({
        kind: r.pick(['star', 'spiral', 'arrow', 'ring', 'zig']),
        x: r.pick([r.u(0.03, 0.2), r.u(0.8, 0.97)]),
        y: r.u(0.05, 0.95), s: r.u(0.02, 0.05),
        rot: r.u(0, TAU), ph: r.u(0, TAU),
      });
    }
  } else if (BG.style === 'constellation') {
    const n = BG.stars || 140;
    st.stars = [];
    for (let i = 0; i < n; i++) {
      st.stars.push({
        x: r.f(), y: r.f(), vx: r.u(-0.008, 0.008), vy: r.u(-0.006, 0.006),
        s: r.u(0.6, 2.4), tw: r.u(0.4, 1.6), ph: r.u(0, TAU),
        big: r.chance(0.06),
      });
    }
  } else if (BG.style === 'bauhaus') {
    const n = BG.shapes || 4;
    st.shapes = [];
    for (let i = 0; i < n; i++) {
      st.shapes.push({
        kind: r.pick(['circle', 'semi', 'arc', 'bar', 'tri']),
        color: r.pick([P.accent, P.accent2, P.accent, rgba(hexToInkSafe(), 0.9)]),
        x: r.pick([r.u(0.02, 0.24), r.u(0.72, 0.98)]),
        y: r.u(0.06, 0.9), s: r.u(0.10, 0.30),
        rot: r.u(0, TAU), spin: r.u(-0.1, 0.1), ox: r.u(0, TAU), orbit: r.u(0.004, 0.02),
      });
    }
  } else if (BG.style === 'terminal') {
    const n = BG.glyphs || 34;
    const chars = '01<>/{}[]#$%&*+=?!;:~^';
    st.glyphs = [];
    for (let i = 0; i < n; i++) {
      st.glyphs.push({
        c: chars[r.i(0, chars.length - 1)], x: r.f(), y: r.f(),
        ph: r.u(0, TAU), f: r.u(0.1, 0.5), bright: r.chance(0.15),
      });
    }
  } else if (BG.style === 'neon') {
    st.sunX = r.u(0.35, 0.65);
    st.speed = r.u(0.5, 0.9);
  } else if (BG.style === 'blueprint') {
    st.cells = BG.cells || 11;
    const n = BG.marks || 7;
    st.marks = [];
    for (let i = 0; i < n; i++) {
      st.marks.push({
        kind: r.pick(['circle', 'rect', 'cross', 'arc']),
        x: r.pick([r.u(0.03, 0.20), r.u(0.80, 0.97)]),
        y: r.u(0.08, 0.92), s: r.u(0.045, 0.14),
        rot: r.u(0, TAU), spin: r.u(-0.06, 0.06), ph: r.u(0, TAU),
      });
    }
  } else if (BG.style === 'tabloid') {
    const nc = BG.columns || 3;
    st.cols = [];
    for (let i = 0; i < nc; i++) {
      const lines = [];
      const ln = r.i(9, 15);
      for (let k = 0; k < ln; k++) lines.push(r.u(0.55, 1.0));
      st.cols.push({
        x: i % 2 === 0 ? r.u(0.015, 0.05) : r.u(0.86, 0.93),
        y: r.u(0.16, 0.5), w: r.u(0.055, 0.09), lines,
      });
    }
    st.stampX = r.pick([r.u(0.08, 0.18), r.u(0.82, 0.92)]);
    st.stampY = r.u(0.16, 0.3);
    st.stampR = r.u(0.075, 0.11);
    st.stampRot = r.u(-0.5, 0.5);
    st.bars = [];
    const nb = r.i(14, 22);
    for (let i = 0; i < nb; i++) st.bars.push(r.u(0.25, 1));
  }
  bgState = st;
}
function hexToInkSafe() { return P.ink; }

function drawBg(t, idx, idxT) {
  ctx.save();
  const style = BG.style;

  if (style === 'paper' || style === 'bauhaus' || style === 'mono' || style === 'comic' || style === 'scribble' || style === 'tabloid') {
    ctx.fillStyle = P.bg; ctx.fillRect(0, 0, W, H);
    const g = ctx.createRadialGradient(W / 2, H * 0.4, 0, W / 2, H * 0.4, Math.max(W, H) * 0.8);
    g.addColorStop(0, rgba(P.bg2, 0)); g.addColorStop(1, rgba(P.bg2, 0.55));
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  } else {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, P.bg); g.addColorStop(0.55, P.bg); g.addColorStop(1, mixHex(P.bg, P.bg2, 0.6));
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }

  if (style === 'aurora') {
    ctx.globalCompositeOperation = 'lighter';
    for (const b of bgState.blobs) {
      const cx = W * (0.5 + b.ax * Math.sin(t * b.fx * TAU + b.px));
      const cy = H * (0.48 + b.ay * Math.sin(t * b.fy * TAU + b.py));
      const rad = BASE * b.r;
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
      g.addColorStop(0, rgba(b.hue, b.a));
      g.addColorStop(1, rgba(b.hue, 0));
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(cx, cy, rad, 0, TAU); ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
    for (const d of bgState.dust) {
      const dx = ((d.x + Math.sin(t * d.fx * TAU + d.px) * 0.05) % 1 + 1) % 1 * W;
      const dy = ((d.y + Math.sin(t * d.fy * TAU + d.py) * 0.05) % 1 + 1) % 1 * H;
      ctx.globalAlpha = 0.10 + 0.22 * Math.pow(Math.sin(t * d.tw + d.ph) * 0.5 + 0.5, 2);
      ctx.fillStyle = P.ink;
      ctx.beginPath(); ctx.arc(dx, dy, d.s, 0, TAU); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  else if (style === 'ribbon') {
    ctx.globalCompositeOperation = 'lighter';
    const step = Math.max(18, W / 48);
    for (const rb of bgState.ribbons) {
      const yAt = (x) => H * (rb.y + rb.amp * Math.sin(x / W * rb.freq * TAU + t * rb.speed + rb.ph)
        + rb.amp * 0.4 * Math.sin(x / W * rb.freq * 2.7 * TAU - t * rb.speed * 0.6 + rb.ph * 2));
      const bw = BASE * rb.w;
      ctx.beginPath();
      ctx.moveTo(-step, yAt(-step));
      for (let x = 0; x <= W + step; x += step) ctx.lineTo(x, yAt(x));
      for (let x = W + step; x >= -step; x -= step) ctx.lineTo(x, yAt(x) + bw);
      ctx.closePath();
      ctx.fillStyle = rgba(rb.color, rb.a);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(-step, yAt(-step));
      for (let x = 0; x <= W + step; x += step) ctx.lineTo(x, yAt(x));
      ctx.strokeStyle = rgba(rb.color, rb.a * 2.2);
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  else if (style === 'mono') {
    ctx.strokeStyle = rgba(P.ink, 0.07); ctx.lineWidth = 1.4;
    for (const mk of bgState.marks) {
      const s = BASE * mk.s, mx = mk.x * W, my = mk.y * H;
      ctx.beginPath();
      ctx.moveTo(mx - s, my); ctx.lineTo(mx + s, my);
      ctx.moveTo(mx, my - s); ctx.lineTo(mx, my + s);
      ctx.stroke();
    }
    ctx.fillStyle = P.accent;
    ctx.fillRect(0, 0, Math.max(4, BASE * 0.014), H);
    if (idx !== undefined) {
      const num = String(idx + 1).padStart(2, '0');
      ctx.font = fontStr('display', BASE * 0.46);
      ctx.letterSpacing = '0px';
      ctx.lineWidth = Math.max(1.5, BASE * 0.0022);
      ctx.strokeStyle = rgba(P.ink, 0.10 * clamp(idxT / 0.6));
      const w = ctx.measureText(num).width;
      ctx.strokeText(num, W - w - BASE * 0.05, BASE * 0.42);
      const counter = num + ' / ' + String(SLIDES.length).padStart(2, '0');
      ctx.font = fontStr('body', clamp(BASE * 0.019, 11, 22), { w: 600 });
      ctx.letterSpacing = '3px';
      ctx.fillStyle = rgba(P.ink, 0.55);
      ctx.fillText(counter, BASE * 0.05, BASE * 0.055);
    }
  }

  else if (style === 'comic') {
    for (const b of bgState.bursts) {
      ctx.save();
      ctx.translate(W * b.x, H * b.y);
      ctx.rotate(b.rot + t * b.spin);
      ctx.globalAlpha = 0.30;
      ctx.fillStyle = b.color;
      ctx.beginPath();
      const R1 = BASE * b.s, R0 = R1 * 0.44;
      for (let k = 0; k < b.spikes * 2; k++) {
        const rr = k % 2 === 0 ? R1 : R0;
        const a = k / (b.spikes * 2) * TAU;
        ctx[k === 0 ? 'moveTo' : 'lineTo'](Math.cos(a) * rr, Math.sin(a) * rr);
      }
      ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    ctx.save();
    ctx.globalAlpha = 0.55;
    ctx.translate(Math.sin(t * 0.3) * 4, Math.cos(t * 0.22) * 4);
    ctx.fillStyle = ctx.createPattern(bgState.dotPat, 'repeat');
    ctx.fillRect(-30, -30, W + 60, H + 60);
    ctx.restore();
    const inset = margins().x * 0.4;
    ctx.strokeStyle = P.ink; ctx.lineWidth = Math.max(3, BASE * 0.007);
    ctx.strokeRect(inset, inset, W - inset * 2, H - inset * 2);
  }

  else if (style === 'broadcast') {
    const sweepX = ((t * bgState.sweepSpeed * 0.14) % 1.6 - 0.3) * W;
    const sg = ctx.createLinearGradient(sweepX, 0, sweepX + W * 0.5, H);
    sg.addColorStop(0, 'rgba(255,255,255,0)');
    sg.addColorStop(0.5, 'rgba(255,255,255,0.045)');
    sg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = sg; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = P.accent;
    ctx.fillRect(0, 0, W, Math.max(4, BASE * 0.008));
    const barH = clamp(BASE * 0.052, 38, 64);
    const by = H - barH;
    ctx.fillStyle = mixHex(P.bg2, '#000000', 0.25);
    ctx.fillRect(0, by, W, barH);
    ctx.fillStyle = P.accent;
    ctx.fillRect(0, by - Math.max(2, BASE * 0.003), W, Math.max(2, BASE * 0.003));
    const chipTxt = 'DIGEST';
    const chPx = barH * 0.36;
    ctx.font = fontStr('body', chPx, { w: 700 });
    ctx.letterSpacing = (chPx * 0.18) + 'px';
    const chipW = ctx.measureText(chipTxt).width + chPx * 1.6;
    ctx.fillStyle = P.accent;
    ctx.fillRect(0, by, chipW, barH);
    ctx.fillStyle = P.mode === 'light' ? '#ffffff' : P.bg;
    ctx.fillText(chipTxt, chPx * 0.8, by + barH * 0.64);
    ctx.save();
    ctx.beginPath(); ctx.rect(chipW + 8, by, W - chipW - 8, barH); ctx.clip();
    const tPx = barH * 0.38;
    ctx.font = fontStr('body', tPx, { w: 500 });
    ctx.letterSpacing = (tPx * 0.06) + 'px';
    const tw = Math.max(1, ctx.measureText(bgState.tickerText).width);
    const speed = BASE * 0.085;
    let x = chipW + 24 - ((t * speed) % tw);
    ctx.fillStyle = rgba(P.ink, 0.85);
    for (; x < W; x += tw) ctx.fillText(bgState.tickerText, x, by + barH * 0.66);
    ctx.restore();
  }

  else if (style === 'scribble') {
    const m2 = margins();
    ctx.strokeStyle = rgba(P.accent2, 0.30); ctx.lineWidth = 1.4;
    for (let y = m2.top; y < H - m2.x * 0.4; y += BASE * 0.058) {
      ctx.beginPath(); ctx.moveTo(m2.x * 0.35, y); ctx.lineTo(W - m2.x * 0.35, y); ctx.stroke();
    }
    ctx.strokeStyle = rgba(P.accent, 0.35); ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(m2.x * 0.72, 0); ctx.lineTo(m2.x * 0.72, H); ctx.stroke();
    ctx.strokeStyle = rgba(P.ink, 0.20); ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    for (const dd of bgState.doodles) {
      ctx.save();
      ctx.translate(W * dd.x, H * dd.y);
      ctx.rotate(dd.rot + Math.sin(t * 0.8 + dd.ph) * 0.06);
      const s = BASE * dd.s;
      ctx.beginPath();
      if (dd.kind === 'star') {
        for (let k = 0; k < 10; k++) {
          const rr = k % 2 === 0 ? s : s * 0.45;
          const a = k / 10 * TAU;
          ctx[k === 0 ? 'moveTo' : 'lineTo'](Math.cos(a) * rr, Math.sin(a) * rr);
        }
        ctx.closePath();
      } else if (dd.kind === 'spiral') {
        for (let a = 0; a < TAU * 2.4; a += 0.35) {
          const rr = s * a / (TAU * 2.4);
          ctx[a === 0 ? 'moveTo' : 'lineTo'](Math.cos(a) * rr, Math.sin(a) * rr);
        }
      } else if (dd.kind === 'arrow') {
        ctx.moveTo(-s, s * 0.4); ctx.quadraticCurveTo(0, -s * 0.5, s, 0);
        ctx.moveTo(s * 0.5, -s * 0.25); ctx.lineTo(s, 0); ctx.lineTo(s * 0.45, s * 0.35);
      } else if (dd.kind === 'ring') {
        ctx.ellipse(0, 0, s, s * 0.75, 0.3, 0, TAU);
      } else {
        ctx.moveTo(-s, 0);
        for (let k = 1; k <= 4; k++) ctx.lineTo(-s + k * s * 0.5, (k % 2 ? -1 : 1) * s * 0.35);
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  else if (style === 'blueprint') {
    const cell = W / bgState.cells;
    const minor = cell / 4;
    const off = (t * cell * 0.02) % minor;
    ctx.strokeStyle = rgba(P.ink, 0.045); ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = -minor + off; x < W + minor; x += minor) { ctx.moveTo(x, 0); ctx.lineTo(x, H); }
    for (let y = -minor + off; y < H + minor; y += minor) { ctx.moveTo(0, y); ctx.lineTo(W, y); }
    ctx.stroke();
    ctx.strokeStyle = rgba(P.ink, 0.10); ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (let x = -cell + off * 4; x < W + cell; x += cell) { ctx.moveTo(x, 0); ctx.lineTo(x, H); }
    for (let y = -cell + off * 4; y < H + cell; y += cell) { ctx.moveTo(0, y); ctx.lineTo(W, y); }
    ctx.stroke();
    const inset = margins().x * 0.38;
    ctx.strokeStyle = rgba(P.accent, 0.40); ctx.lineWidth = Math.max(1.5, BASE * 0.0024);
    ctx.strokeRect(inset, inset, W - inset * 2, H - inset * 2);
    const tick = BASE * 0.016;
    ctx.strokeStyle = rgba(P.accent, 0.55); ctx.lineWidth = Math.max(1.5, BASE * 0.0028);
    ctx.beginPath();
    for (const [cx, cy] of [[inset, inset], [W - inset, inset], [inset, H - inset], [W - inset, H - inset]]) {
      ctx.moveTo(cx - tick, cy); ctx.lineTo(cx + tick, cy);
      ctx.moveTo(cx, cy - tick); ctx.lineTo(cx, cy + tick);
    }
    ctx.stroke();
    ctx.save();
    ctx.setLineDash([BASE * 0.010, BASE * 0.008]);
    ctx.lineWidth = Math.max(1.2, BASE * 0.0020);
    for (const mk of bgState.marks) {
      ctx.save();
      ctx.translate(W * mk.x, H * mk.y);
      ctx.rotate(mk.rot + t * mk.spin);
      const s = BASE * mk.s;
      const pulse = 0.12 + 0.08 * (Math.sin(t * 0.5 + mk.ph) * 0.5 + 0.5);
      ctx.strokeStyle = rgba(mk.kind === 'arc' ? P.accent2 : P.accent, pulse);
      ctx.beginPath();
      if (mk.kind === 'circle') {
        ctx.arc(0, 0, s, 0, TAU);
        ctx.moveTo(-s * 1.25, 0); ctx.lineTo(s * 1.25, 0);
        ctx.moveTo(0, -s * 1.25); ctx.lineTo(0, s * 1.25);
      } else if (mk.kind === 'rect') {
        ctx.rect(-s, -s * 0.66, s * 2, s * 1.32);
        ctx.moveTo(-s, -s * 0.66); ctx.lineTo(s, s * 0.66);
      } else if (mk.kind === 'cross') {
        ctx.moveTo(-s, 0); ctx.lineTo(s, 0);
        ctx.moveTo(0, -s); ctx.lineTo(0, s);
        ctx.moveTo(0, 0); ctx.arc(0, 0, s * 0.45, 0, TAU);
      } else {
        ctx.arc(0, 0, s, 0.2, Math.PI * 1.2);
        ctx.moveTo(s * 0.7, 0); ctx.lineTo(s * 1.1, 0);
      }
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  else if (style === 'tabloid') {
    const inset = margins().x * 0.4;
    ctx.fillStyle = P.accent;
    ctx.fillRect(0, 0, W, Math.max(3, BASE * 0.006));
    ctx.strokeStyle = rgba(P.ink, 0.75);
    ctx.lineWidth = Math.max(3, BASE * 0.006);
    ctx.beginPath(); ctx.moveTo(inset, inset); ctx.lineTo(W - inset, inset); ctx.stroke();
    ctx.lineWidth = Math.max(1.2, BASE * 0.0018);
    ctx.beginPath(); ctx.moveTo(inset, inset + BASE * 0.012); ctx.lineTo(W - inset, inset + BASE * 0.012); ctx.stroke();
    const lh = BASE * 0.008, gap = BASE * 0.0135;
    for (const col of bgState.cols) {
      const cx = W * col.x, cw = W * col.w;
      let cy = H * col.y;
      for (let k = 0; k < col.lines.length; k++) {
        const shimmer = 0.07 + 0.035 * (Math.sin(t * 0.6 + k * 1.7 + cx) * 0.5 + 0.5);
        ctx.fillStyle = rgba(P.ink, shimmer);
        ctx.fillRect(cx, cy, cw * col.lines[k], lh);
        cy += lh + gap;
      }
    }
    if (BG.stamp) {
      ctx.save();
      ctx.translate(W * bgState.stampX, H * bgState.stampY);
      ctx.rotate(bgState.stampRot + Math.sin(t * 0.4) * 0.04);
      const R = BASE * bgState.stampR;
      ctx.strokeStyle = rgba(P.accent, 0.30);
      ctx.lineWidth = Math.max(2, BASE * 0.0034);
      ctx.setLineDash([BASE * 0.012, BASE * 0.007]);
      ctx.beginPath(); ctx.arc(0, 0, R, 0, TAU); ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath(); ctx.arc(0, 0, R * 0.78, 0, TAU); ctx.stroke();
      ctx.beginPath();
      for (let k = 0; k < 10; k++) {
        const rr = k % 2 === 0 ? R * 0.52 : R * 0.24;
        const a = k / 10 * TAU - Math.PI / 2;
        ctx[k === 0 ? 'moveTo' : 'lineTo'](Math.cos(a) * rr, Math.sin(a) * rr);
      }
      ctx.closePath(); ctx.stroke();
      ctx.restore();
    }
    const bh = BASE * 0.026, bwTot = BASE * 0.095;
    let bx = W - inset - bwTot;
    const by = H - inset - bh;
    ctx.fillStyle = rgba(P.ink, 0.32);
    const unit = bwTot / bgState.bars.length;
    for (const b of bgState.bars) {
      ctx.fillRect(bx, by, Math.max(1, unit * 0.55 * b), bh);
      bx += unit;
    }
  }

  else if (style === 'constellation') {
    const linkD = (BG.link_dist || 0.12) * BASE;
    const pts = bgState.stars.map(s => ({
      x: ((s.x + s.vx * t) % 1 + 1) % 1 * W,
      y: ((s.y + s.vy * t) % 1 + 1) % 1 * H,
      a: 0.35 + 0.65 * Math.pow(Math.sin(t * s.tw + s.ph) * 0.5 + 0.5, 2),
      s: s.s, big: s.big,
    }));
    ctx.strokeStyle = P.accent; ctx.lineWidth = 1;
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        const dx = pts[i].x - pts[j].x, dy = pts[i].y - pts[j].y;
        const d2 = dx * dx + dy * dy;
        if (d2 < linkD * linkD) {
          ctx.globalAlpha = (1 - Math.sqrt(d2) / linkD) * 0.16;
          ctx.beginPath(); ctx.moveTo(pts[i].x, pts[i].y); ctx.lineTo(pts[j].x, pts[j].y); ctx.stroke();
        }
      }
    }
    for (const p of pts) {
      ctx.globalAlpha = p.a;
      ctx.fillStyle = p.big ? P.accent : P.ink;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.s, 0, TAU); ctx.fill();
      if (p.big) {
        const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.s * 9);
        g.addColorStop(0, rgba(P.accent, 0.30 * p.a)); g.addColorStop(1, rgba(P.accent, 0));
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.s * 9, 0, TAU); ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  else if (style === 'neon') {
    const hz = H * 0.62;
    const g = ctx.createRadialGradient(W * bgState.sunX, hz, 0, W * bgState.sunX, hz, BASE * 0.7);
    g.addColorStop(0, rgba(P.accent, 0.20)); g.addColorStop(1, rgba(P.accent, 0));
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    const sunR = BASE * 0.14;
    const sg = ctx.createLinearGradient(0, hz - sunR, 0, hz);
    sg.addColorStop(0, rgba(P.accent2, 0.55)); sg.addColorStop(1, rgba(P.accent, 0.10));
    ctx.save();
    ctx.beginPath(); ctx.arc(W * bgState.sunX, hz - sunR * 0.25, sunR, Math.PI, 0); ctx.closePath();
    ctx.clip();
    ctx.fillStyle = sg; ctx.fillRect(0, hz - sunR * 1.3, W, sunR * 1.3);
    ctx.fillStyle = P.bg;
    for (let k = 0; k < 5; k++) ctx.fillRect(0, hz - sunR * 0.06 - k * sunR * 0.16, W, sunR * (0.02 + k * 0.012));
    ctx.restore();
    ctx.lineWidth = 1.4;
    const vpx = W * bgState.sunX;
    for (let k = -9; k <= 9; k++) {
      const bx = vpx + k * W * 0.16;
      ctx.strokeStyle = rgba(P.accent, 0.10 + 0.10 * (1 - Math.abs(k) / 10));
      ctx.beginPath(); ctx.moveTo(vpx + (bx - vpx) * 0.06, hz); ctx.lineTo(bx, H); ctx.stroke();
    }
    const depth = 14;
    for (let k = 0; k < depth; k++) {
      const z = (k - (t * bgState.speed) % 1) / depth * 6 + 0.12;
      if (z <= 0.02) continue;
      const y = hz + (H - hz) * (0.35 / z);
      if (y > H + 4 || y < hz) continue;
      const a = clamp(0.34 - z * 0.05, 0.03, 0.4);
      ctx.strokeStyle = rgba(P.accent, a);
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    }
    ctx.strokeStyle = rgba(P.accent2, 0.5); ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, hz); ctx.lineTo(W, hz); ctx.stroke();
  }

  else if (style === 'bauhaus') {
    for (const s of bgState.shapes) {
      ctx.save();
      const cx = W * s.x + Math.sin(t * 0.24 + s.ox) * BASE * s.orbit * 3;
      const cy = H * s.y + Math.cos(t * 0.2 + s.ox) * BASE * s.orbit * 3;
      const sz = BASE * s.s;
      ctx.translate(cx, cy); ctx.rotate(s.rot + t * s.spin);
      ctx.fillStyle = 'rgba(0,0,0,0.10)';
      shapePath(ctx, s.kind, sz, BASE * 0.012);
      ctx.fillStyle = s.color;
      shapePath(ctx, s.kind, sz, 0);
      ctx.restore();
    }
  }

  else if (style === 'paper') {
    const m = margins();
    ctx.strokeStyle = rgba(P.ink, 0.14); ctx.lineWidth = 1;
    ctx.strokeRect(m.x * 0.5, m.x * 0.5, W - m.x, H - m.x);
    if (BG.numerals && idx !== undefined) {
      const num = String(idx + 1).padStart(2, '0');
      ctx.font = fontStr('display', BASE * 0.42);
      ctx.letterSpacing = '0px';
      ctx.textBaseline = 'alphabetic';
      const flip = idx % 2 === 0;
      ctx.globalAlpha = 0.07 * clamp(idxT / 0.6);
      ctx.fillStyle = P.ink;
      const w = ctx.measureText(num).width;
      ctx.fillText(num, flip ? W - w - m.x * 0.6 : m.x * 0.6, H - m.x * 0.7);
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = P.accent;
    ctx.fillRect(m.x * 0.5, m.x * 0.5, BASE * 0.07, Math.max(3, BASE * 0.006));
  }

  else if (style === 'terminal') {
    ctx.font = fontStr('body', BASE * 0.024, { w: 500 });
    ctx.letterSpacing = '0px';
    for (const gl of bgState.glyphs) {
      const pulse = Math.pow(Math.sin(t * gl.f * TAU + gl.ph) * 0.5 + 0.5, 6);
      ctx.globalAlpha = (gl.bright ? 0.30 : 0.10) * pulse;
      ctx.fillStyle = P.accent;
      ctx.fillText(gl.c, gl.x * W, gl.y * H);
    }
    ctx.globalAlpha = 0.30;
    ctx.fillStyle = P.accent;
    ctx.font = fontStr('body', clamp(BASE * 0.018, 10, 20), { w: 500 });
    ctx.fillText('slidesmith://' + SEED.toString(16), W * 0.045, H * 0.045);
    ctx.globalAlpha = 1;
    const bandH = H * 0.16;
    const by = ((t * H * 0.045) % (H + bandH)) - bandH;
    const bg2 = ctx.createLinearGradient(0, by, 0, by + bandH);
    bg2.addColorStop(0, rgba(P.accent, 0)); bg2.addColorStop(0.5, rgba(P.accent, 0.045)); bg2.addColorStop(1, rgba(P.accent, 0));
    ctx.fillStyle = bg2; ctx.fillRect(0, by, W, bandH);
  }

  ctx.restore();
}

function shapePath(x2, kind, sz, off) {
  x2.save();
  x2.translate(off, off);
  x2.beginPath();
  if (kind === 'circle') x2.arc(0, 0, sz / 2, 0, TAU);
  else if (kind === 'semi') x2.arc(0, 0, sz / 2, 0, Math.PI);
  else if (kind === 'arc') { x2.arc(0, 0, sz / 2, 0, TAU); x2.arc(0, 0, sz * 0.32, 0, TAU, true); }
  else if (kind === 'bar') x2.rect(-sz * 0.65, -sz * 0.11, sz * 1.3, sz * 0.22);
  else if (kind === 'tri') { x2.moveTo(0, -sz / 2); x2.lineTo(sz / 2, sz / 2); x2.lineTo(-sz / 2, sz / 2); x2.closePath(); }
  x2.fill('evenodd');
  x2.restore();
}

/* ---------------------------------------------------------------- transitions */
function drawLayer(L, alpha, fn) {
  ctx.save();
  ctx.globalAlpha = alpha;
  if (fn) fn();
  ctx.drawImage(L.c, 0, 0, W, H);
  ctx.restore();
}

const TRNG = rngFor('transitions');
const GLITCH_OFFS = Array.from({ length: 48 }, () => (TRNG.f() * 2 - 1));

function drawTransition(name, p, vars) {
  const pe = eCubic(p);
  if (name === 'crossfade') {
    drawLayer(LA, 1 - pe); drawLayer(LB, pe);
  }

  else if (name === 'wipe') {
    const ang = [(-0.35), 0, 0.35, Math.PI / 2][Math.floor(vars.v1 * 4) % 4];
    const diag = Math.sqrt(W * W + H * H);
    drawLayer(LA, 1);
    ctx.save();
    ctx.translate(W / 2, H / 2); ctx.rotate(ang); ctx.translate(-W / 2, -H / 2);
    const edge = -diag * 0.6 + pe * diag * 1.2;
    ctx.beginPath(); ctx.rect(-diag, -diag, edge + diag, diag * 2); ctx.clip();
    ctx.translate(W / 2, H / 2); ctx.rotate(-ang); ctx.translate(-W / 2, -H / 2);
    ctx.drawImage(LB.c, 0, 0, W, H);
    ctx.restore();
    ctx.save();
    ctx.translate(W / 2, H / 2); ctx.rotate(ang); ctx.translate(-W / 2, -H / 2);
    ctx.globalAlpha = Math.sin(Math.PI * p) * 0.7;
    ctx.fillStyle = P.accent;
    ctx.fillRect(edge - 2, -diag, 4, diag * 2);
    ctx.restore();
  }

  else if (name === 'push') {
    const horiz = vars.v1 < 0.6;
    const dir = vars.v2 < 0.5 ? 1 : -1;
    const span = horiz ? W : H;
    const dx = horiz ? -dir * pe * span : 0, dy = horiz ? 0 : -dir * pe * span;
    ctx.save(); ctx.translate(dx * 0.55, dy * 0.55); ctx.globalAlpha = 1 - pe * 0.4; ctx.drawImage(LA.c, 0, 0, W, H); ctx.restore();
    ctx.save(); ctx.translate(dx + (horiz ? dir * span : 0), dy + (horiz ? 0 : dir * span)); ctx.drawImage(LB.c, 0, 0, W, H); ctx.restore();
  }

  else if (name === 'circle') {
    const cx = W * (0.3 + vars.v1 * 0.4), cy = H * (0.35 + vars.v2 * 0.3);
    const maxR = Math.sqrt(Math.max(cx, W - cx) ** 2 + Math.max(cy, H - cy) ** 2);
    drawLayer(LA, 1);
    ctx.save();
    ctx.beginPath(); ctx.arc(cx, cy, Math.max(0.01, pe * maxR), 0, TAU); ctx.clip();
    ctx.drawImage(LB.c, 0, 0, W, H);
    ctx.restore();
    ctx.save();
    ctx.globalAlpha = Math.sin(Math.PI * p) * 0.6;
    ctx.strokeStyle = P.accent; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(cx, cy, Math.max(0.01, pe * maxR), 0, TAU); ctx.stroke();
    ctx.restore();
  }

  else if (name === 'blinds') {
    const n = 6 + Math.floor(vars.v1 * 4);
    drawLayer(LA, 1);
    const bh = H / n;
    for (let i = 0; i < n; i++) {
      const d = (i / n) * 0.35;
      const pb = clamp((p * 1.35 - d) / 1.0);
      if (pb <= 0) continue;
      const e = eCubic(pb);
      const fromLeft = i % 2 === 0;
      ctx.save();
      ctx.beginPath();
      ctx.rect(fromLeft ? 0 : W * (1 - e), i * bh - 0.5, W * e, bh + 1);
      ctx.clip();
      ctx.drawImage(LB.c, 0, 0, W, H);
      ctx.restore();
    }
  }

  else if (name === 'zoom') {
    ctx.save();
    ctx.translate(W / 2, H / 2); ctx.scale(1 + pe * 0.12, 1 + pe * 0.12); ctx.translate(-W / 2, -H / 2);
    ctx.globalAlpha = 1 - pe; ctx.drawImage(LA.c, 0, 0, W, H);
    ctx.restore();
    ctx.save();
    const s2 = 1.1 - pe * 0.1;
    ctx.translate(W / 2, H / 2); ctx.scale(s2, s2); ctx.translate(-W / 2, -H / 2);
    ctx.globalAlpha = pe; ctx.drawImage(LB.c, 0, 0, W, H);
    ctx.restore();
  }

  else if (name === 'glitch') {
    const src = p < 0.5 ? LA : LB;
    const amp = Math.pow(Math.sin(Math.PI * p), 2);
    const fi = Math.floor(p * 22);
    ctx.drawImage(src.c, 0, 0, W, H);
    const slices = 9;
    const sh = H / slices;
    for (let i = 0; i < slices; i++) {
      const o = GLITCH_OFFS[(fi * 7 + i) % GLITCH_OFFS.length] * BASE * 0.05 * amp;
      if (Math.abs(o) < 0.5) continue;
      ctx.drawImage(src.c, 0, i * sh * DPR, W * DPR, sh * DPR, o, i * sh, W, sh);
    }
    ctx.save();
    ctx.globalAlpha = 0.14 * amp;
    ctx.drawImage(src.c, 3 * amp * 4, 0, W, H);
    ctx.drawImage(src.c, -3 * amp * 4, 0, W, H);
    ctx.globalAlpha = 0.5 * amp;
    ctx.fillStyle = P.accent;
    const ry = ((fi * 733) % 97) / 97 * H;
    ctx.fillRect(0, ry, W, 2);
    ctx.restore();
  }

  else {
    drawLayer(LA, 1 - pe); drawLayer(LB, pe);
  }
}

/* ---------------------------------------------------------------- post fx
 * Post-processing used to cost 30-55 ms of every frame: ~60 tiled drawImages
 * for the grain (in `overlay` mode, i.e. a full-frame per-pixel blend each),
 * a pattern fill for the scanlines and a fresh radial gradient for the
 * vignette. All of it is static except the grain's offset, so it is baked once
 * per resize into two device-resolution layers and blitted twice per frame.
 */
let grainLayers = [], grainSeq = [], staticOverlay = null;
const GRAIN_PAD = 256;

function initPost() {
  const dw = Math.max(1, Math.round(W * DPR)), dh = Math.max(1, Math.round(H * DPR));
  grainLayers = []; grainSeq = [];
  const r = rngFor('grain');
  if ((BG.grain || 0) > 0.001) {
    // One 256px noise tile per layer, pre-tiled into a frame-sized canvas with
    // a margin, so the per-frame offset still animates it with ONE drawImage.
    for (let k = 0; k < 3; k++) {
      const tile = document.createElement('canvas');
      tile.width = 256; tile.height = 256;
      const tx = tile.getContext('2d');
      const id = tx.createImageData(256, 256);
      for (let i = 0; i < id.data.length; i += 4) {
        const v = (r.f() * 255) | 0;
        id.data[i] = v; id.data[i + 1] = v; id.data[i + 2] = v; id.data[i + 3] = 255;
      }
      tx.putImageData(id, 0, 0);
      const layer = document.createElement('canvas');
      layer.width = dw + GRAIN_PAD; layer.height = dh + GRAIN_PAD;
      const lx = layer.getContext('2d');
      for (let y = 0; y < layer.height; y += 256) {
        for (let x = 0; x < layer.width; x += 256) lx.drawImage(tile, x, y);
      }
      grainLayers.push(layer);
    }
    for (let i = 0; i < 64; i++) grainSeq.push([r.i(0, GRAIN_PAD - 1), r.i(0, GRAIN_PAD - 1), r.i(0, 2)]);
  }

  // Scanlines + vignette never change: bake both into one layer, alpha included.
  staticOverlay = null;
  const vig = BG.vignette || 0;
  if (BG.scanlines || vig > 0.005) {
    const c = document.createElement('canvas');
    c.width = dw; c.height = dh;
    const x2 = c.getContext('2d');
    if (BG.scanlines) {
      const pat = document.createElement('canvas');
      pat.width = 4; pat.height = 3;
      const px = pat.getContext('2d');
      px.fillStyle = 'rgba(0,0,0,1)';
      px.fillRect(0, 2, 4, 1);
      x2.globalAlpha = BG.scanlines;
      x2.fillStyle = x2.createPattern(pat, 'repeat');
      x2.fillRect(0, 0, dw, dh);
      x2.globalAlpha = 1;
    }
    if (vig > 0.005) {
      const dark = P.mode !== 'light';
      const base = Math.min(dw, dh);
      const g = x2.createRadialGradient(dw / 2, dh / 2, base * 0.35,
                                        dw / 2, dh / 2, Math.max(dw, dh) * 0.75);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, dark ? `rgba(0,0,6,${vig})` : `rgba(46,32,14,${vig})`);
      x2.fillStyle = g; x2.fillRect(0, 0, dw, dh);
    }
    staticOverlay = c;
  }
}

function drawPost(t) {
  const grain = BG.grain || 0;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);          // layers are device-resolution
  if (grain > 0.001 && grainLayers.length) {
    const [ox, oy, ti] = grainSeq[Math.floor(t * 24) % grainSeq.length];
    ctx.globalAlpha = grain;
    ctx.globalCompositeOperation = 'overlay';
    ctx.drawImage(grainLayers[ti], -ox, -oy);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }
  if (staticOverlay) ctx.drawImage(staticOverlay, 0, 0);
  ctx.restore();
}


function drawBrandMark(t, idx) {
  if (!BRAND || SLIDES[idx].kind === 'outro') return;
  const px = clamp(BASE * 0.022, 12, 26);
  ctx.save();
  ctx.globalAlpha = 0.55;
  ctx.letterSpacing = (px * 0.32) + 'px';
  ctx.font = fontStr('display', px);
  const txt = BRAND.toUpperCase();
  const w = ctx.measureText(txt).width;
  ctx.fillStyle = P.mode === 'light' ? P.ink : P.dim;
  ctx.fillText(txt, W / 2 - w / 2, H - margins().bot * 0.42);
  ctx.restore();
}

/* ---------------------------------------------------------------- audio */
let ac = null, master = null, schedTimer = null;
let plan = null;

const MOODS = {
  ambient:   { padType: 'sawtooth', padGain: 0.050, filter: 900,  pluck: 'triangle', pDecay: 0.55, pGain: 0.15, bass: 'held',  hat: 0 },
  warm:      { padType: 'triangle', padGain: 0.075, filter: 1400, pluck: 'marimba',  pDecay: 0.45, pGain: 0.17, bass: 'held',  hat: 0.30 },
  soft:      { padType: 'triangle', padGain: 0.045, filter: 1100, pluck: 'felt',     pDecay: 0.65, pGain: 0.15, bass: 'held',  hat: 0 },
  darksynth: { padType: 'sawtooth', padGain: 0.055, filter: 650,  pluck: 'square',   pDecay: 0.16, pGain: 0.07, bass: 'pulse', hat: 0.75 },
  playful:   { padType: 'triangle', padGain: 0.045, filter: 1600, pluck: 'marimba',  pDecay: 0.30, pGain: 0.17, bass: 'held',  hat: 0.45 },
  spacey:    { padType: 'sawtooth', padGain: 0.060, filter: 600,  pluck: 'sine',     pDecay: 1.1,  pGain: 0.12, bass: 'drone', hat: 0 },
  techy:     { padType: 'triangle', padGain: 0.030, filter: 1000, pluck: 'square',   pDecay: 0.11, pGain: 0.08, bass: 'drone', hat: 0.35 },
};

function midiF(m) { return 440 * Math.pow(2, (m - 69) / 12); }

function buildPlan() {
  const M = SPEC.music;
  if (!M || !M.enabled || NO_MUSIC) return null;
  const r = rngFor('music' + (M.seed || 0));
  const mood = MOODS[M.mood] || MOODS.ambient;
  const stepDur = 60 / M.tempo / 2;
  const totalSteps = Math.ceil(DUR / stepDur) + 8;
  const bars = Math.ceil(totalSteps / 8);
  const mode = M.mode, L = mode.length;
  const degAt = (i) => M.root + mode[((i % L) + L) % L] + 12 * Math.floor(i / L);
  const progPool = [0, 1, 2, 3, 4].slice(0, L);
  const prog = [0];
  for (let i = 1; i < 4; i++) {
    const opts = progPool.filter(d => d !== prog[i - 1]);
    prog.push(opts[r.i(0, opts.length - 1)]);
  }
  const chords = [];
  for (let b = 0; b < bars; b++) {
    const d = prog[b % 4];
    chords.push([degAt(d), degAt(d + 2), degAt(d + 4)]);
  }
  const steps = [];
  for (let k = 0; k < totalSteps; k++) {
    const bar = Math.floor(k / 8);
    const chord = chords[Math.min(bar, chords.length - 1)];
    let pluck = null;
    if (r.chance(M.density)) {
      const oct = r.chance(0.35) ? 24 : 12;
      pluck = (r.chance(0.7) ? chord[r.i(0, 2)] : degAt(prog[bar % 4] + r.i(0, L - 1))) + oct;
    }
    steps.push({
      pluck,
      hat: mood.hat > 0 && (M.mood === 'darksynth' ? k % 2 === 1 : r.chance(mood.hat * 0.5)),
      hatV: r.u(0.5, 1),
    });
  }
  return { stepDur, steps, chords, mood, M };
}

function initAudio() {
  if (!plan || ac) return;
  try {
    ac = new (window.AudioContext || window.webkitAudioContext)();
  } catch (e) { return; }
  const mood = plan.mood;
  master = ac.createGain(); master.gain.value = 0.8;
  const comp = ac.createDynamicsCompressor();
  comp.threshold.value = -20; comp.knee.value = 18; comp.ratio.value = 3;
  comp.attack.value = 0.01; comp.release.value = 0.24;
  master.connect(comp); comp.connect(ac.destination);

  const bus = ac.createGain(); bus.gain.value = 1; bus.connect(master);
  const echo = ac.createDelay(2.0);
  echo.delayTime.value = plan.stepDur * 3;
  const fb = ac.createGain(); fb.gain.value = 0.30;
  const elp = ac.createBiquadFilter(); elp.type = 'lowpass'; elp.frequency.value = 3200;
  echo.connect(fb); fb.connect(elp); elp.connect(echo);
  const wet = ac.createGain(); wet.gain.value = 0.18;
  echo.connect(wet); wet.connect(master);

  const padFilter = ac.createBiquadFilter();
  padFilter.type = 'lowpass'; padFilter.frequency.value = mood.filter; padFilter.Q.value = 0.6;
  const lfo = ac.createOscillator(); lfo.frequency.value = 0.07;
  const lfoG = ac.createGain(); lfoG.gain.value = mood.filter * 0.4;
  lfo.connect(lfoG); lfoG.connect(padFilter.frequency); lfo.start();
  padFilter.connect(bus);

  const noiseBuf = ac.createBuffer(1, ac.sampleRate * 0.2, ac.sampleRate);
  { const d = noiseBuf.getChannelData(0); const nr = rngFor('noise'); for (let i = 0; i < d.length; i++) d[i] = nr.f() * 2 - 1; }

  const t0 = ac.currentTime + 0.12;
  const stepDur = plan.stepDur;
  const barDur = stepDur * 8;
  const endT = t0 + DUR;

  const padVoice = (freq, at, dur) => {
    const g = ac.createGain(); g.gain.value = 0;
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(plan.mood.padGain, at + Math.min(1.2, dur * 0.4));
    g.gain.setValueAtTime(plan.mood.padGain, Math.max(at, at + dur - 0.4));
    g.gain.linearRampToValueAtTime(0.0001, at + dur + 0.3);
    for (const det of [-6, 6]) {
      const o = ac.createOscillator();
      o.type = plan.mood.padType; o.frequency.value = freq; o.detune.value = det;
      o.connect(g); o.start(at); o.stop(at + dur + 0.5);
    }
    g.connect(padFilter);
  };
  const pluckAt = (midi, at, vel) => {
    const f = midiF(midi);
    const g = ac.createGain();
    const peak = plan.mood.pGain * vel;
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(peak, at + 0.010);
    g.gain.exponentialRampToValueAtTime(0.0001, at + plan.mood.pDecay);
    const mk = (type, freq, mult) => {
      const o = ac.createOscillator(); o.type = type; o.frequency.value = freq;
      const og = ac.createGain(); og.gain.value = mult;
      o.connect(og); og.connect(g); o.start(at); o.stop(at + plan.mood.pDecay + 0.1);
    };
    if (plan.mood.pluck === 'marimba') { mk('sine', f, 0.8); mk('sine', f * 3.02, 0.15); }
    else if (plan.mood.pluck === 'felt') { mk('triangle', f, 0.75); mk('sine', f * 2, 0.12); }
    else mk(plan.mood.pluck, f, 0.85);
    g.connect(bus); g.connect(echo);
  };
  const bassAt = (midi, at, dur, gain) => {
    const o = ac.createOscillator(); o.type = 'sine'; o.frequency.value = midiF(midi - 12);
    const g = ac.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(gain, at + 0.06);
    g.gain.setValueAtTime(gain, Math.max(at, at + dur - 0.15));
    g.gain.linearRampToValueAtTime(0.0001, at + dur);
    o.connect(g); g.connect(bus); o.start(at); o.stop(at + dur + 0.1);
  };
  const hatAt = (at, vel) => {
    const src = ac.createBufferSource(); src.buffer = noiseBuf;
    const hp = ac.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 6500;
    const g = ac.createGain();
    g.gain.setValueAtTime(0.045 * vel, at);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 0.045);
    src.connect(hp); hp.connect(g); g.connect(bus);
    src.start(at); src.stop(at + 0.06);
  };

  let bar = 0, step = 0;
  const nBars = Math.ceil(DUR / barDur);
  const schedule = () => {
    const horizon = ac.currentTime + 0.45;
    while (bar < nBars && t0 + bar * barDur < horizon) {
      const at = t0 + bar * barDur;
      if (at < endT - 0.5) {
        const chord = plan.chords[Math.min(bar, plan.chords.length - 1)];
        for (const m of chord) padVoice(midiF(m), at, barDur);
        if (plan.mood.bass === 'held') bassAt(chord[0], at, barDur, 0.13);
        else if (plan.mood.bass === 'drone') bassAt(chord[0], at, barDur + 0.2, 0.11);
      }
      bar++;
    }
    while (step < plan.steps.length && t0 + step * stepDur < horizon) {
      const at = t0 + step * stepDur;
      if (at < endT - 0.6) {
        const st = plan.steps[step];
        if (st.pluck !== null) pluckAt(st.pluck, at, 1);
        if (st.hat) hatAt(at, st.hatV);
        if (plan.mood.bass === 'pulse' && step % 2 === 0) {
          const chord = plan.chords[Math.min(Math.floor(step / 8), plan.chords.length - 1)];
          bassAt(chord[0], at, stepDur * 0.85, 0.12);
        }
      }
      step++;
    }
    if (ac.currentTime > endT + 0.5 && schedTimer) { clearInterval(schedTimer); schedTimer = null; }
  };
  master.gain.setValueAtTime(0.8, endT - 1.0);
  master.gain.linearRampToValueAtTime(0.0001, endT - 0.05);
  schedule();
  schedTimer = setInterval(schedule, 110);
}

function stopAudio() {
  if (schedTimer) { clearInterval(schedTimer); schedTimer = null; }
  if (ac) { try { ac.close(); } catch (e) {} ac = null; master = null; }
}

/* ---------------------------------------------------------------- frame */
function renderFrame(t) {
  t = clamp(t, 0, DUR);
  let trI = -1, trP = 0, trS = null;
  for (let i = 0; i < SLIDES.length - 1; i++) {
    const tr = SLIDES[i].transition;
    if (!tr) continue;
    const b = starts[i + 1], d = tr.dur;
    if (t >= b - d / 2 && t <= b + d / 2) { trI = i; trP = (t - (b - d / 2)) / d; trS = tr; break; }
  }
  const idx = trI >= 0 ? (trP < 0.5 ? trI : trI + 1) : slideAt(t);
  drawBg(t, idx, t - starts[idx]);
  if (trI >= 0) {
    renderSlideLayer(LA, trI, t - starts[trI]);
    renderSlideLayer(LB, trI + 1, Math.max(0, t - starts[trI + 1]));
    drawTransition(trS.type, trP, trS);
  } else {
    renderSlideLayer(LA, idx, t - starts[idx]);
    ctx.drawImage(LA.c, 0, 0, W, H);
  }
  drawPost(t);
  drawBrandMark(t, idx);
  updateHud(t);
}

/* ---------------------------------------------------------------- playback */
let started = false, paused = false, tPlay = 0, lastNow = 0, elapsed = 0;

const $ = (id) => document.getElementById(id);

function updateHud(t) {
  if (HUD_OFF) return;
  const bar = $('barfill');
  if (bar) bar.style.width = (clamp(t / DUR) * 100).toFixed(2) + '%';
}

function start() {
  if (started) return;
  started = true;
  const boot = $('boot');
  if (boot) boot.classList.add('gone');
  const hud = $('hud');
  if (hud && !HUD_OFF) {
    hud.classList.add('on');
    setTimeout(() => { const k = $('keys'); if (k) k.classList.add('ghost'); }, 4200);
  }
  if (!FIXED && !NO_MUSIC) { try { initAudio(); if (ac && ac.state === 'suspended') ac.resume(); } catch (e) {} }
  lastNow = performance.now();
}

function restart() {
  tPlay = 0;
  stopAudio();
  if (started && !FIXED && !NO_MUSIC) { try { initAudio(); } catch (e) {} }
}

function animate() {
  requestAnimationFrame(animate);
  const now = performance.now();
  let dt = (now - lastNow) / 1000;
  lastNow = now;
  if (dt > 0.1) dt = 0.1;
  if (started && !paused) {
    tPlay += dt;
    if (tPlay >= DUR) {
      if (LOOP) restart();
      else tPlay = DUR;
    }
  }
  renderFrame(started ? tPlay : Math.min(0.0, tPlay));
}

/* controls */
window.addEventListener('pointerdown', start);
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space') { if (!started) start(); else { paused = !paused; if (ac) (paused ? ac.suspend() : ac.resume()); const pi = $('paused'); if (pi) pi.style.opacity = paused ? 1 : 0; } e.preventDefault(); }
  else if (e.key === 'ArrowRight') { const i = slideAt(tPlay); tPlay = i < SLIDES.length - 1 ? starts[i + 1] : DUR; }
  else if (e.key === 'ArrowLeft') { const i = slideAt(tPlay); tPlay = tPlay - starts[i] > 0.6 ? starts[i] : starts[Math.max(0, i - 1)]; }
  else if (e.key === 'r' || e.key === 'R') restart();
  else if (e.key === 'l' || e.key === 'L') { LOOP = !LOOP; }
  else if (e.key === 'h' || e.key === 'H') { const hud = $('hud'); if (hud) hud.classList.toggle('on'); }
});

let resizeT = null;
window.addEventListener('resize', () => {
  clearTimeout(resizeT);
  resizeT = setTimeout(() => { sizeAll(); initBg(); initPost(); buildLayouts(); renderFrame(started ? tPlay : 0); }, 140);
});

/* ---------------------------------------------------------------- harness */
window.__start = start;
window.__tick = (dt) => { elapsed = clamp(elapsed + dt, 0, DUR); tPlay = elapsed; if (!started) started = true; renderFrame(elapsed); };
window.__seek = (t) => { elapsed = clamp(t, 0, DUR); tPlay = elapsed; if (!started) started = true; renderFrame(elapsed); };

/* ---------------------------------------------------------------- boot */
async function preloadFonts() {
  const wants = [
    fontStr('display', 64),
    fontStr('display', 64, { i: !!F.display_italic }),
    fontStr('body', 32),
    fontStr('body', 32, { w: 500 }),
    fontStr('body', 32, { w: 600 }),
  ];
  try {
    await Promise.race([
      Promise.allSettled(wants.map(f => document.fonts.load(f, 'AaBb019'))).then(() => document.fonts.ready),
      new Promise(res => setTimeout(res, 2500)),
    ]);
  } catch (e) { /* fallback stacks are fine */ }
}

function preloadImages() {
  const jobs = [];
  SLIDES.forEach((s, i) => {
    if (s.kind !== 'image' && !(s.kind === 'meme' && s.src)) return;
    const src = s.src_data || s.src;
    const el = new Image();
    IMGS[i] = { el, ok: false };
    jobs.push(new Promise((res) => {
      el.onload = () => { IMGS[i].ok = true; res(); };
      el.onerror = () => res();
      el.src = src;
    }));
  });
  return Promise.all(jobs);
}

(async function init() {
  try {
    sizeAll();
    await preloadFonts();
    await preloadImages();
    plan = buildPlan();
    initBg();
    initPost();
    buildLayouts();
    const t0 = parseFloat(PARAMS.get('t') || '0') || 0;
    if (PARAMS.get('slide') !== null) {
      const si = clamp(parseInt(PARAMS.get('slide'), 10) || 0, 0, SLIDES.length - 1);
      tPlay = elapsed = starts[si];
    } else if (t0 > 0) {
      tPlay = elapsed = clamp(t0, 0, DUR);
    }
    renderFrame(tPlay);
    if (!FIXED) animate();
    window.__READY__ = true;
    if (AUTOSTART) setTimeout(start, 120);
  } catch (err) {
    showFatal('ENGINE INIT FAILED', String(err && err.stack || err));
  }
})();

})();
