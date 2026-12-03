// Glass intro: "Break the old process".
// The old email process is painted on a frosted glass canvas. On click, the glass and its
// text are drawn into one canvas, split into Voronoi shards around the click point, and the
// shards fall away (transform and opacity only). Weak devices, slow frames and
// prefers-reduced-motion get a still cracked image that fades out in 300 ms instead.

const SEEN_KEY = 'iaa-intro-seen';
const CRACK_MS = 120;
const FALL_MS = 1080; // crack + fall stays under 1.3 s
const GRAVITY = 2600; // px/s²

function rememberSeen() {
  try {
    sessionStorage.setItem(SEEN_KEY, '1');
  } catch {
    // storage blocked: the intro may show again on reload, nothing breaks
  }
}

const EMAILS = [
  ['Hiring manager', 'RE: RE: Laptop for new intern?', '09:12'],
  ['IT Service', 'FW: Start date changed??', '09:40'],
  ['Facilities', 'Badge not ready yet', '10:05'],
  ['HR', 'Which Excel is the current one?', '10:31'],
  ['Hiring manager', 'Account still missing on day 1', '11:02'],
  ['IT Service', 'RE: Cost centre for the laptop?', '11:15'],
  ['Hiring manager', 'Is everything ready?', '11:48'],
  ['HR', 'FW: FW: Contract signed?', '13:20'],
  ['Facilities', 'RE: Which gate on day 1?', '14:02'],
];
const SHEETS = [
  'Onboarding_v3_final.xlsx',
  'Onboarding_v3_final_NEW.xlsx',
  'IT_requests_own_list.xlsx',
  'Badges_Q1.xlsx',
  'Interns_master (2).xlsx',
];
const CELLS = [
  ['Name', 'Start', 'Laptop', 'Badge', 'Account'],
  ['Intern A', '01.02.', '?', 'late', 'missing'],
  ['Intern B', '15.02.', 'ordered', '?', '?'],
  ['Intern C', 'changed', 'tbd', 'ok', 'missing'],
  ['Intern D', '01.03.', '?', '?', 'tbd'],
  ['Intern E', '??', 'ask IT', 'late', '?'],
];

function palette(dark) {
  return dark
    ? {
        base: '#0A3D3F',
        card: '#155357',
        cardHead: '#1B6064',
        line: 'rgba(228,241,238,0.2)',
        text: '#E4F1EE',
        soft: 'rgba(228,241,238,0.62)',
        frost: 'rgba(10,61,63,0.5)',
        clear: 'rgba(10,61,63,0.9)',
        sheen: 0.12,
        edge: 'rgba(228,241,238,0.45)',
        dot: '#E4F1EE',
      }
    : {
        base: '#CFE4DF',
        card: '#FFFFFF',
        cardHead: '#CFE4DF',
        line: 'rgba(10,61,63,0.2)',
        text: '#10201F',
        soft: 'rgba(16,32,31,0.6)',
        frost: 'rgba(228,241,238,0.28)',
        clear: 'rgba(228,241,238,0.9)',
        sheen: 0.45,
        edge: 'rgba(255,255,255,0.95)',
        dot: '#0A3D3F',
      };
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function clipText(ctx, text, max) {
  if (ctx.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(t + '…').width > max) t = t.slice(0, -1);
  return t + '…';
}

function drawInbox(ctx, C, x, y, w, rows, angle, title) {
  const rowH = 50;
  const h = 44 + rows.length * rowH;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate((angle * Math.PI) / 180);
  ctx.shadowColor = 'rgba(10,61,63,0.2)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 6;
  roundRect(ctx, 0, 0, w, h, 12);
  ctx.fillStyle = C.card;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.strokeStyle = C.line;
  ctx.stroke();
  ctx.fillStyle = C.text;
  ctx.font = '600 14px "Space Grotesk", system-ui, sans-serif';
  ctx.fillText(title, 18, 28);
  ctx.font = '600 13px Inter, system-ui, sans-serif';
  ctx.fillStyle = C.soft;
  ctx.textAlign = 'right';
  ctx.fillText(`${rows.length} unread`, w - 18, 28);
  ctx.textAlign = 'left';
  rows.forEach(([from, subject, time], i) => {
    const ry = 44 + i * rowH;
    ctx.fillStyle = C.line;
    ctx.fillRect(14, ry, w - 28, 1);
    ctx.fillStyle = C.dot;
    ctx.beginPath();
    ctx.arc(22, ry + 25, 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = C.text;
    ctx.font = '600 13px Inter, system-ui, sans-serif';
    ctx.fillText(clipText(ctx, from, w - 110), 36, ry + 20);
    ctx.font = '400 13px Inter, system-ui, sans-serif';
    ctx.fillText(clipText(ctx, subject, w - 60), 36, ry + 38);
    ctx.fillStyle = C.soft;
    ctx.textAlign = 'right';
    ctx.fillText(time, w - 16, ry + 20);
    ctx.textAlign = 'left';
  });
  ctx.restore();
}

function drawSheet(ctx, C, x, y, w, angle, name, seed) {
  const colW = w / 5;
  const rowH = 26;
  const h = 34 + CELLS.length * rowH + 8;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate((angle * Math.PI) / 180);
  ctx.shadowColor = 'rgba(10,61,63,0.2)';
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 5;
  roundRect(ctx, 0, 0, w, h, 8);
  ctx.fillStyle = C.card;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.strokeStyle = C.line;
  ctx.stroke();
  ctx.fillStyle = C.text;
  ctx.font = '600 13px Inter, system-ui, sans-serif';
  ctx.fillText(clipText(ctx, name, w - 24), 12, 22);
  CELLS.forEach((row, r) => {
    const ry = 34 + r * rowH;
    if (r === 0) {
      ctx.fillStyle = C.cardHead;
      ctx.fillRect(0, ry, w, rowH);
    }
    row.forEach((cell, c) => {
      ctx.fillStyle = r === 0 ? C.text : (r + c + seed) % 4 === 0 ? C.text : C.soft;
      ctx.font = `${r === 0 ? 600 : 400} 13px Inter, system-ui, sans-serif`;
      ctx.fillText(clipText(ctx, cell, colW - 10), c * colW + 6, ry + 18);
    });
    ctx.fillStyle = C.line;
    ctx.fillRect(0, ry + rowH, w, 1);
  });
  for (let c = 1; c < 5; c++) {
    ctx.fillStyle = C.line;
    ctx.fillRect(c * colW, 34, 1, CELLS.length * rowH);
  }
  ctx.restore();
}

function drawSticky(ctx, x, y, size, angle) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate((angle * Math.PI) / 180);
  ctx.shadowColor = 'rgba(10,61,63,0.25)';
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 6;
  const g = ctx.createLinearGradient(0, 0, 0, size);
  g.addColorStop(0, '#F5EE6A');
  g.addColorStop(1, '#F2E94E');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = 'rgba(10,61,63,0.06)';
  ctx.fillRect(0, 0, size, size * 0.14);
  ctx.fillStyle = '#10201F';
  ctx.font = `700 ${size > 130 ? 28 : 24}px "Space Grotesk", system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText('Laptop?!', size / 2, size * 0.52);
  ctx.strokeStyle = '#10201F';
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(size * 0.2, size * 0.66);
  ctx.quadraticCurveTo(size * 0.5, size * 0.6, size * 0.8, size * 0.68);
  ctx.stroke();
  ctx.restore();
}

let noiseTile = null;
function noise() {
  if (noiseTile) return noiseTile;
  noiseTile = document.createElement('canvas');
  noiseTile.width = noiseTile.height = 96;
  const nctx = noiseTile.getContext('2d');
  const img = nctx.createImageData(96, 96);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = Math.random() * 255;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = Math.random() < 0.5 ? 10 : 0;
  }
  nctx.putImageData(img, 0, 0);
  return noiseTile;
}

function supportsFilter(ctx) {
  try {
    ctx.filter = 'blur(2px)';
    const ok = ctx.filter === 'blur(2px)';
    ctx.filter = 'none';
    return ok;
  } catch {
    return false;
  }
}

// Paints the whole glass scene. ctx is already scaled for device pixels.
export function paintGlass(ctx, W, H, dpr, dark) {
  const C = palette(dark);
  const small = W < 600;
  const mid = W < 960;

  // 1. Messy layer on its own canvas, so it can be blurred.
  const m = document.createElement('canvas');
  m.width = Math.ceil(W * dpr);
  m.height = Math.ceil(H * dpr);
  const mc = m.getContext('2d');
  mc.scale(dpr, dpr);
  mc.fillStyle = C.base;
  mc.fillRect(0, 0, W, H);

  if (small) {
    drawInbox(mc, C, -18, H * 0.05, W * 0.86, EMAILS.slice(0, 7), -2, 'Inbox, HR');
    drawSheet(mc, C, W * 0.08, H * 0.62, W * 0.9, 3, SHEETS[0], 0);
    drawSheet(mc, C, -W * 0.2, H * 0.7, W * 0.8, -4, SHEETS[1], 1);
    drawSheet(mc, C, W * 0.35, H * 0.76, W * 0.8, 2, SHEETS[2], 2);
    drawSheet(mc, C, W * 0.05, H * 0.84, W * 0.85, -2, SHEETS[3], 3);
    drawSheet(mc, C, W * 0.4, H * 0.9, W * 0.7, 5, SHEETS[4], 1);
  } else {
    const inboxW = Math.min(440, W * (mid ? 0.48 : 0.34));
    drawInbox(mc, C, W * 0.03, H * 0.06, inboxW, EMAILS, -1.5, 'Inbox, HR');
    drawInbox(mc, C, W * (mid ? 0.1 : 0.12), H * 0.56, Math.min(380, W * 0.4), EMAILS.slice(2, 8), 2.2, 'Inbox, IT Service');
    const sw = Math.min(380, W * (mid ? 0.46 : 0.3));
    drawSheet(mc, C, W * 0.56, H * 0.07, sw, -3, SHEETS[0], 0);
    drawSheet(mc, C, W * 0.62, H * 0.24, sw, 2.5, SHEETS[1], 1);
    drawSheet(mc, C, W * 0.55, H * 0.44, sw, -1.5, SHEETS[2], 2);
    drawSheet(mc, C, W * 0.66, H * 0.6, sw, 4, SHEETS[3], 3);
    drawSheet(mc, C, W * 0.5, H * 0.72, sw, -4, SHEETS[4], 1);
  }

  // 2. Blur the messy layer onto the glass.
  const blur = small ? 2 : 2.6;
  if (supportsFilter(ctx)) {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.filter = `blur(${blur * dpr}px)`;
    ctx.drawImage(m, 0, 0);
    ctx.restore();
  } else {
    // Fallback blur: scale down, then up with smoothing.
    const s = document.createElement('canvas');
    s.width = Math.ceil((W * dpr) / 3);
    s.height = Math.ceil((H * dpr) / 3);
    const sc = s.getContext('2d');
    sc.imageSmoothingQuality = 'high';
    sc.drawImage(m, 0, 0, s.width, s.height);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(s, 0, 0, W * dpr, H * dpr);
    ctx.restore();
  }

  // 3. Frost over everything, clearer behind the title.
  ctx.fillStyle = C.frost;
  ctx.fillRect(0, 0, W, H);
  const rx = Math.min(W * (small ? 0.62 : 0.42), 560);
  const ry = Math.min(H * (small ? 0.3 : 0.36), 320);
  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.scale(1, ry / rx);
  const clear = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
  clear.addColorStop(0, C.clear);
  clear.addColorStop(0.62, C.clear);
  clear.addColorStop(1, dark ? 'rgba(10,61,63,0)' : 'rgba(228,241,238,0)');
  ctx.fillStyle = clear;
  ctx.fillRect(-rx, -rx, rx * 2, rx * 2);
  ctx.restore();

  // 4. Light: diagonal sheen, soft reflections, grain, bright edge.
  const sheen = ctx.createLinearGradient(0, 0, W, H);
  const a = C.sheen;
  sheen.addColorStop(0, 'rgba(255,255,255,0)');
  sheen.addColorStop(0.3, 'rgba(255,255,255,0)');
  sheen.addColorStop(0.37, `rgba(255,255,255,${0.32 * a})`);
  sheen.addColorStop(0.41, `rgba(255,255,255,${0.06 * a})`);
  sheen.addColorStop(0.46, `rgba(255,255,255,${0.2 * a})`);
  sheen.addColorStop(0.53, 'rgba(255,255,255,0)');
  sheen.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, W, H);

  const refl = ctx.createRadialGradient(W * 0.08, H * 0.02, 0, W * 0.08, H * 0.02, Math.max(W, H) * 0.55);
  refl.addColorStop(0, `rgba(255,255,255,${0.5 * a})`);
  refl.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = refl;
  ctx.fillRect(0, 0, W, H);
  const refl2 = ctx.createRadialGradient(W * 0.95, H * 0.98, 0, W * 0.95, H * 0.98, Math.max(W, H) * 0.4);
  refl2.addColorStop(0, `rgba(255,255,255,${0.25 * a})`);
  refl2.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = refl2;
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = ctx.createPattern(noise(), 'repeat');
  ctx.fillRect(0, 0, W, H);

  ctx.strokeStyle = C.edge;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(0.75, 0.75, W - 1.5, H - 1.5);
  ctx.strokeStyle = dark ? 'rgba(228,241,238,0.12)' : 'rgba(255,255,255,0.45)';
  ctx.lineWidth = 1;
  ctx.strokeRect(4.5, 4.5, W - 9, H - 9);

  // 5. Sticky note stuck on the glass (sharp).
  if (small) drawSticky(ctx, W - 112, H * 0.035 + 44, 96, 7);
  else drawSticky(ctx, W * (mid ? 0.74 : 0.82), H * 0.1, 150, 7);
}

// ---------- geometry ----------
function clipPolygon(poly, px, py, nx, ny) {
  // Keep the part where (x - px) * nx + (y - py) * ny <= 0
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const da = (a[0] - px) * nx + (a[1] - py) * ny;
    const db = (b[0] - px) * nx + (b[1] - py) * ny;
    if (da <= 0) out.push(a);
    if ((da <= 0) !== (db <= 0)) {
      const t = da / (da - db);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return out;
}

function polygonArea(poly) {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i];
    const [x2, y2] = poly[(i + 1) % poly.length];
    s += x1 * y2 - x2 * y1;
  }
  return Math.abs(s) / 2;
}

export function makeSeeds(p, W, H) {
  const maxR = Math.hypot(Math.max(p.x, W - p.x), Math.max(p.y, H - p.y));
  const rings = [
    [0.035, 5],
    [0.09, 8],
    [0.17, 10],
    [0.29, 12],
    [0.45, 13],
    [0.66, 13],
    [0.9, 12],
  ];
  const pts = [];
  const inside = (x, y) => x > 2 && y > 2 && x < W - 2 && y < H - 2;
  rings.forEach(([r, n], k) => {
    const offset = Math.random() * Math.PI * 2;
    for (let i = 0; i < n; i++) {
      const ang = offset + ((i + 0.2 + Math.random() * 0.6) / n) * Math.PI * 2;
      const rad = r * maxR * (0.82 + Math.random() * 0.36) + (k === 0 ? 4 : 0);
      const x = p.x + Math.cos(ang) * rad;
      const y = p.y + Math.sin(ang) * rad;
      if (inside(x, y)) pts.push([x, y]);
    }
  });
  let guard = 0;
  while (pts.length < 46 && guard++ < 500) {
    const ang = Math.random() * Math.PI * 2;
    const rad = Math.sqrt(Math.random()) * maxR;
    const x = p.x + Math.cos(ang) * rad;
    const y = p.y + Math.sin(ang) * rad;
    if (inside(x, y)) pts.push([x, y]);
  }
  return pts.slice(0, 58);
}

export function voronoi(seeds, W, H) {
  const rect = [[0, 0], [W, 0], [W, H], [0, H]];
  const cells = [];
  seeds.forEach((s, i) => {
    let poly = rect;
    for (let j = 0; j < seeds.length && poly.length; j++) {
      if (i === j) continue;
      const t = seeds[j];
      poly = clipPolygon(poly, (s[0] + t[0]) / 2, (s[1] + t[1]) / 2, t[0] - s[0], t[1] - s[1]);
    }
    if (poly.length >= 3 && polygonArea(poly) > 12) cells.push({ seed: s, poly });
  });
  return cells;
}

// ---------- DOM text to canvas ----------
function fontOf(cs) {
  return `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
}

function paintText(ctx, el) {
  const cs = getComputedStyle(el);
  if (cs.visibility === 'hidden' || cs.display === 'none') return;
  ctx.font = fontOf(cs);
  ctx.fillStyle = cs.color;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  if ('letterSpacing' in ctx) ctx.letterSpacing = cs.letterSpacing === 'normal' ? '0px' : cs.letterSpacing;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const re = /\S+/g;
    let m;
    while ((m = re.exec(node.nodeValue))) {
      range.setStart(node, m.index);
      range.setEnd(node, m.index + m[0].length);
      const r = range.getClientRects()[0];
      if (r) ctx.fillText(m[0], r.left, r.top + r.height / 2);
    }
  }
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
}

function paintBox(ctx, el, radius) {
  const cs = getComputedStyle(el);
  const r = el.getBoundingClientRect();
  roundRect(ctx, r.left, r.top, r.width, r.height, Math.min(radius, r.height / 2));
  ctx.fillStyle = cs.backgroundColor;
  ctx.fill();
}

// ---------- the intro ----------
export function initGlass({ onDone }) {
  const html = document.documentElement;
  const root = document.getElementById('glass');
  const app = document.getElementById('app');
  if (!root || !html.classList.contains('intro-on')) {
    onDone({ shown: false });
    return;
  }
  window.__introReady = true;

  const canvas = root.querySelector('.glass-canvas');
  const btn = root.querySelector('#break-btn');
  const skip = root.querySelector('#glass-skip');
  const counter = root.querySelector('#glass-counter');
  const title = root.querySelector('#glass-title');
  const sub = root.querySelector('#glass-sub');

  const forced = new URLSearchParams(location.search).get('intro');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const darkQuery = matchMedia('(prefers-color-scheme: dark)');
  const lowMemory = typeof navigator.deviceMemory === 'number' && navigator.deviceMemory <= 4;
  const fewCores = typeof navigator.hardwareConcurrency === 'number' && navigator.hardwareConcurrency <= 4;
  let lite = forced === 'lite' || (forced !== 'full' && (reduced || lowMemory || fewCores));
  const reasons = [];
  if (forced === 'lite') reasons.push('forced');
  if (reduced) reasons.push('reduced-motion');
  if (lowMemory) reasons.push('device-memory');
  if (fewCores) reasons.push('cpu-cores');

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  let W = 0;
  let H = 0;
  let busy = false;
  let done = false;
  let resizeTimer = 0;

  app.inert = true;
  html.dataset.intro = lite ? 'lite' : 'full';
  html.dataset.introReason = reasons.join(' ') || 'none';

  function paint() {
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = Math.ceil(W * dpr);
    canvas.height = Math.ceil(H * dpr);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    paintGlass(ctx, W, H, dpr, darkQuery.matches);
    root.classList.add('is-painted');
  }

  function measureFrames() {
    if (forced) return;
    const deltas = [];
    let last = null;
    const tick = (t) => {
      if (done || busy) return;
      if (last !== null) deltas.push(t - last);
      last = t;
      if (deltas.length < 10) {
        requestAnimationFrame(tick);
        return;
      }
      const avg = deltas.reduce((s, d) => s + d, 0) / deltas.length;
      html.dataset.introFrameMs = avg.toFixed(1);
      if (avg > 22 && !lite) {
        lite = true;
        reasons.push('slow-frames');
        html.dataset.intro = 'lite';
        html.dataset.introReason = reasons.join(' ');
      }
    };
    requestAnimationFrame(tick);
  }

  const fontsReady = document.fonts
    ? Promise.race([
        Promise.all([
          document.fonts.load('700 48px "Space Grotesk"'),
          document.fonts.load('600 14px "Space Grotesk"'),
          document.fonts.load('400 13px Inter'),
          document.fonts.load('600 13px Inter'),
        ]),
        new Promise((r) => setTimeout(r, 1200)),
      ])
    : Promise.resolve();

  fontsReady.then(() => {
    if (done) return;
    paint();
    // Let the first paint settle, then measure.
    setTimeout(measureFrames, 120);
  });

  window.addEventListener('resize', onResize);
  darkQuery.addEventListener?.('change', onResize);
  function onResize() {
    if (busy || done) return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(paint, 120);
  }

  function onKey(e) {
    if (e.key === 'Escape') skipIntro();
  }
  document.addEventListener('keydown', onKey);

  btn.addEventListener('click', (e) => {
    const r = btn.getBoundingClientRect();
    const fromKeyboard = e.detail === 0 || (e.clientX === 0 && e.clientY === 0);
    const point = fromKeyboard ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : { x: e.clientX, y: e.clientY };
    breakGlass(point);
  });
  skip.addEventListener('click', skipIntro);

  function skipIntro() {
    if (busy || done) return;
    busy = true;
    rememberSeen();
    if (reduced) return finish('skip');
    root.classList.add('is-skipping');
    setTimeout(() => finish('skip'), 210);
  }

  function breakGlass(p) {
    if (busy || done) return;
    busy = true;
    rememberSeen();
    if (!W) paint();
    if (lite) crackAndFade(p);
    else shatter(p);
  }

  function crackLayer() {
    const c = document.createElement('canvas');
    c.className = 'glass-cracks';
    c.width = Math.ceil(W * dpr);
    c.height = Math.ceil(H * dpr);
    c.style.width = `${W}px`;
    c.style.height = `${H}px`;
    root.appendChild(c);
    const ctx = c.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return ctx;
  }

  function edgesOf(cells, p) {
    const edges = [];
    cells.forEach(({ poly }) => {
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i];
        const b = poly[(i + 1) % poly.length];
        // skip edges on the viewport border
        if ((a[0] < 1 && b[0] < 1) || (a[1] < 1 && b[1] < 1) || (a[0] > W - 1 && b[0] > W - 1) || (a[1] > H - 1 && b[1] > H - 1)) continue;
        const mx = (a[0] + b[0]) / 2 - p.x;
        const my = (a[1] + b[1]) / 2 - p.y;
        edges.push({ a, b, d: Math.hypot(mx, my) });
      }
    });
    return edges.sort((x, y) => x.d - y.d);
  }

  function strokeCrack(ctx, e) {
    ctx.beginPath();
    ctx.moveTo(e.a[0], e.a[1]);
    ctx.lineTo(e.b[0], e.b[1]);
    ctx.strokeStyle = 'rgba(10,61,63,0.35)';
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.95)';
    ctx.lineWidth = 1.1;
    ctx.stroke();
  }

  // Still image fallback: cracks appear at once, then the glass fades out in 300 ms.
  function crackAndFade(p) {
    const cells = voronoi(makeSeeds(p, W, H), W, H);
    const ctx = crackLayer();
    edgesOf(cells, p).forEach((e) => strokeCrack(ctx, e));
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        root.classList.add('is-fading');
        setTimeout(() => finish('lite'), 320);
      });
    });
  }

  // Draw the glass canvas plus the text and button on top into one image.
  function composite() {
    const c = document.createElement('canvas');
    c.width = canvas.width;
    c.height = canvas.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(canvas, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    paintBox(ctx, counter, 999);
    const dot = counter.querySelector('.glass-counter-dot');
    if (dot) paintBox(ctx, dot, 99);
    paintText(ctx, counter);
    paintText(ctx, title);
    paintText(ctx, sub);
    paintBox(ctx, btn, 999);
    paintText(ctx, btn);
    paintText(ctx, skip);
    return c;
  }

  function shatter(p) {
    const comp = composite();
    const maxR = Math.hypot(Math.max(p.x, W - p.x), Math.max(p.y, H - p.y));
    const cells = voronoi(makeSeeds(p, W, H), W, H);
    const layer = document.createElement('div');
    layer.className = 'glass-shards';

    const shards = cells.map(({ poly }) => {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      let cx = 0;
      let cy = 0;
      poly.forEach(([x, y]) => {
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
        cx += x;
        cy += y;
      });
      cx /= poly.length;
      cy /= poly.length;
      const bx = Math.max(0, Math.floor(minX));
      const by = Math.max(0, Math.floor(minY));
      const bw = Math.max(1, Math.min(W, Math.ceil(maxX)) - bx);
      const bh = Math.max(1, Math.min(H, Math.ceil(maxY)) - by);

      const el = document.createElement('canvas');
      el.className = 'shard';
      el.width = Math.ceil(bw * dpr);
      el.height = Math.ceil(bh * dpr);
      el.style.left = `${bx}px`;
      el.style.top = `${by}px`;
      el.style.width = `${bw}px`;
      el.style.height = `${bh}px`;
      el.style.transformOrigin = `${cx - bx}px ${cy - by}px`;
      const ctx = el.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, -bx * dpr, -by * dpr);
      ctx.beginPath();
      poly.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.save();
      ctx.clip();
      ctx.drawImage(comp, bx * dpr, by * dpr, bw * dpr, bh * dpr, bx, by, bw, bh);
      // a little light on each piece, like thick glass
      const g = ctx.createLinearGradient(bx, by, bx + bw, by + bh);
      g.addColorStop(0, 'rgba(255,255,255,0.18)');
      g.addColorStop(0.5, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(bx, by, bw, bh);
      ctx.restore();
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      layer.appendChild(el);

      const dx = cx - p.x;
      const dy = cy - p.y;
      const dist = Math.hypot(dx, dy) || 1;
      const near = 1 - Math.min(1, dist / maxR);
      const speed = 160 + near * 560 + Math.random() * 120;
      const spin = 70 + near * 260;
      return {
        el,
        vx: (dx / dist) * speed,
        vy: (dy / dist) * speed - (120 + Math.random() * 200),
        rz: (Math.random() - 0.5) * 2 * spin,
        rx: (Math.random() - 0.5) * 2 * 200,
        ry: (Math.random() - 0.5) * 2 * 200,
        delay: (dist / maxR) * 110,
      };
    });
    root.appendChild(layer);
    root.dataset.shards = String(shards.length);

    const crack = crackLayer();
    const edges = edgesOf(cells, p);
    let drawn = 0;
    const t0 = performance.now();
    let swapped = false;

    const frame = (now) => {
      const t = now - t0;
      if (t < CRACK_MS) {
        // crack lines spread out from the click point
        const reach = (t / CRACK_MS) * maxR * 1.05;
        while (drawn < edges.length && edges[drawn].d <= reach) strokeCrack(crack, edges[drawn++]);
        if (drawn < 6) {
          const flash = crack.createRadialGradient(p.x, p.y, 0, p.x, p.y, 60);
          flash.addColorStop(0, 'rgba(255,255,255,0.5)');
          flash.addColorStop(1, 'rgba(255,255,255,0)');
          crack.fillStyle = flash;
          crack.fillRect(p.x - 60, p.y - 60, 120, 120);
        }
        requestAnimationFrame(frame);
        return;
      }
      if (!swapped) {
        swapped = true;
        root.classList.add('is-shattering');
        crack.canvas.remove();
      }
      const tf = t - CRACK_MS;
      let alive = false;
      shards.forEach((s) => {
        const life = FALL_MS - s.delay;
        const local = Math.max(0, tf - s.delay);
        const k = Math.min(1, local / life);
        if (k < 1) alive = true;
        const sec = local / 1000;
        const x = s.vx * sec;
        const y = s.vy * sec + 0.5 * GRAVITY * sec * sec;
        const opacity = k < 0.45 ? 1 : Math.max(0, 1 - (k - 0.45) / 0.55);
        s.el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) rotateX(${(s.rx * sec).toFixed(1)}deg) rotateY(${(s.ry * sec).toFixed(1)}deg) rotateZ(${(s.rz * sec).toFixed(1)}deg)`;
        s.el.style.opacity = opacity.toFixed(3);
      });
      if (alive && tf < FALL_MS + 40) requestAnimationFrame(frame);
      else finish('shatter');
    };
    requestAnimationFrame(frame);
  }

  function finish(reason) {
    if (done) return;
    done = true;
    rememberSeen();
    window.removeEventListener('resize', onResize);
    document.removeEventListener('keydown', onKey);
    darkQuery.removeEventListener?.('change', onResize);
    // Clean up: release canvas memory, then remove the layer from the DOM.
    root.querySelectorAll('canvas').forEach((c) => {
      c.width = 0;
      c.height = 0;
    });
    root.remove();
    html.classList.remove('intro-on');
    html.classList.add('intro-done');
    html.dataset.introEnded = reason;
    app.inert = false;
    document.getElementById('page-title')?.focus({ preventScroll: true });
    onDone({ shown: true, reason });
  }

  // keyboard users land on the button
  if (document.activeElement !== btn) btn.focus({ preventScroll: true });
}
