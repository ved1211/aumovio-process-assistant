// Swimlane diagram drawn as SVG at real pixel size.
// Lanes are columns (one per role), time runs top to bottom, one row per step order.
// Labels sit inside boxes. Connectors run only through the gaps between rows and along
// lane edges, so they never cross a box or a label. A ResizeObserver redraws on resize.
// Below 600px the CSS shows a stacked list instead (actors as sections). The same list
// is the screen reader version on wider screens.

const NS = 'http://www.w3.org/2000/svg';
const FONT_BOX = '500 13px Inter, ui-sans-serif, system-ui, sans-serif';
const FONT_TOOL = '400 13px Inter, ui-sans-serif, system-ui, sans-serif';
const FONT_HEAD = '600 14px "Space Grotesk", ui-sans-serif, system-ui, sans-serif';

const MIN_LANE = 136;
const PAD_X = 12; // gap between lane edge and box
const ROW_GAP = 40; // channel for connectors
const LINE_H = 17;
const MAX_LINES = 4;

let measureCtx = null;
function textWidth(text, font) {
  measureCtx ??= document.createElement('canvas').getContext('2d');
  measureCtx.font = font;
  return measureCtx.measureText(text).width;
}

export function wrapText(text, font, maxWidth, maxLines = MAX_LINES) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (!line || textWidth(test, font) <= maxWidth) {
      line = test;
    } else {
      lines.push(line);
      line = word;
    }
    // hard-break very long single words
    while (textWidth(line, font) > maxWidth && line.length > 4) {
      let cut = line.length - 1;
      while (cut > 1 && textWidth(line.slice(0, cut) + '-', font) > maxWidth) cut--;
      lines.push(line.slice(0, cut) + '-');
      line = line.slice(cut);
    }
  }
  if (line) lines.push(line);
  let truncated = false;
  if (lines.length > maxLines) {
    truncated = true;
    lines.length = maxLines;
    let last = lines[maxLines - 1];
    while (last.length > 1 && textWidth(last + '…', font) > maxWidth) last = last.slice(0, -1).trimEnd();
    lines[maxLines - 1] = last + '…';
  }
  return { lines, truncated };
}

// Predecessors: explicit "after" links, or every step in the previous order group.
export function predecessors(steps) {
  const byId = new Map(steps.map((s) => [s.id, s]));
  const byOrder = new Map();
  steps.forEach((s) => {
    if (!byOrder.has(s.order)) byOrder.set(s.order, []);
    byOrder.get(s.order).push(s);
  });
  const orders = [...byOrder.keys()].sort((a, b) => a - b);
  const preds = new Map();
  steps.forEach((s) => {
    let list = (s.after || []).map((id) => byId.get(id)).filter((p) => p && p.order < s.order);
    if (!list.length) {
      const i = orders.indexOf(s.order);
      if (i > 0) list = byOrder.get(orders[i - 1]);
    }
    preds.set(s.id, list);
  });
  return preds;
}

export function isAutomated(step) {
  return /automated flow/i.test(step.actor) || /^power automate$/i.test(step.tool || '');
}

const isFlowLane = (step) => /automated flow/i.test(step.actor);

// A handoff is a link where one person has to pass work or information to another person.
// Links to or from the automated flow are not counted: the system passes the task on.
export function isHandoff(from, to) {
  return from.actor !== to.actor && !isFlowLane(from) && !isFlowLane(to);
}

export function countHandoffs(steps) {
  const preds = predecessors(steps);
  let n = 0;
  steps.forEach((s) => preds.get(s.id).forEach((p) => isHandoff(p, s) && n++));
  return n;
}

function svg(tag, attrs = {}, parent) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (parent) parent.appendChild(node);
  return node;
}

function roundedPath(points, r = 7) {
  // Orthogonal polyline with rounded corners.
  const pts = points.filter((p, i) => i === 0 || p[0] !== points[i - 1][0] || p[1] !== points[i - 1][1]);
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i - 1];
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[i + 1];
    const l1 = Math.hypot(x1 - x0, y1 - y0);
    const l2 = Math.hypot(x2 - x1, y2 - y1);
    const rr = Math.min(r, l1 / 2, l2 / 2);
    const ax = x1 - ((x1 - x0) / l1) * rr;
    const ay = y1 - ((y1 - y0) / l1) * rr;
    const bx = x1 + ((x2 - x1) / l2) * rr;
    const by = y1 + ((y2 - y1) / l2) * rr;
    d += ` L${ax},${ay} Q${x1},${y1} ${bx},${by}`;
  }
  const last = pts[pts.length - 1];
  d += ` L${last[0]},${last[1]}`;
  return d;
}

export function layout(model, availableWidth) {
  const actors = model.actors;
  const n = Math.max(actors.length, 1);
  const width = Math.max(Math.floor(availableWidth), n * MIN_LANE);
  const laneW = width / n;
  const boxW = laneW - PAD_X * 2;
  const textW = boxW - 24;
  const laneIndex = new Map(actors.map((a, i) => [a, i]));

  // Lane headers
  const heads = actors.map((a) => wrapText(a, FONT_HEAD, laneW - 20, 2).lines);
  const headH = 18 + Math.max(...heads.map((l) => l.length)) * 18;

  // Rows: by order; a second step of the same actor in the same order goes to a sub-row.
  const sorted = [...model.steps].sort((a, b) => a.order - b.order);
  const rows = [];
  let current = null;
  let currentOrder = null;
  sorted.forEach((s) => {
    if (s.order !== currentOrder) {
      currentOrder = s.order;
      current = [[]];
      rows.push(current);
    }
    let sub = current.find((r) => !r.some((x) => x.actor === s.actor));
    if (!sub) {
      sub = [];
      current.push(sub);
    }
    sub.push(s);
  });
  const flatRows = rows.flat();

  const painsByStep = new Map();
  (model.pains || []).forEach((p) => {
    if (!painsByStep.has(p.step_id)) painsByStep.set(p.step_id, []);
    painsByStep.get(p.step_id).push(p);
  });

  const boxes = new Map();
  let y = headH + 24;
  const rowTops = [];
  const rowBottoms = [];
  flatRows.forEach((row, r) => {
    const items = row.map((s) => {
      const lane = laneIndex.get(s.actor) ?? 0;
      const { lines, truncated } = wrapText(s.action, FONT_BOX, textW);
      const tool = wrapText(s.tool || '', FONT_TOOL, textW, 1).lines[0] || '';
      const h = 12 + lines.length * LINE_H + 4 + 16 + 11;
      return { s, lane, lines, truncated, tool, h };
    });
    const rowH = Math.max(58, ...items.map((i) => i.h));
    rowTops.push(y);
    items.forEach((i) => {
      const x = i.lane * laneW + PAD_X;
      const by = y + (rowH - i.h) / 2;
      boxes.set(i.s.id, {
        ...i,
        row: r,
        x,
        y: by,
        w: boxW,
        cx: x + boxW / 2,
        top: by,
        bottom: by + i.h,
        pains: painsByStep.get(i.s.id) || [],
      });
    });
    y += rowH;
    rowBottoms.push(y);
    y += ROW_GAP;
  });
  const height = y - ROW_GAP + 24;

  // Connectors
  const preds = predecessors(model.steps);
  const channelSources = new Map(); // channel index -> list of source ids, for small offsets
  const edges = [];
  model.steps.forEach((s) => {
    const b = boxes.get(s.id);
    (preds.get(s.id) || []).forEach((p) => {
      const a = boxes.get(p.id);
      if (!a || !b || b.row <= a.row) return;
      const ch = a.row;
      if (!channelSources.has(ch)) channelSources.set(ch, []);
      const list = channelSources.get(ch);
      if (!list.includes(p.id)) list.push(p.id);
      edges.push({ a, b, ch, src: p.id, handoff: isHandoff(p, s) });
    });
  });

  const paths = edges.map(({ a, b, ch, src }) => {
    const list = channelSources.get(ch);
    const k = list.indexOf(src);
    const offset = (k - (list.length - 1) / 2) * 7;
    const yc1 = rowBottoms[a.row] + ROW_GAP / 2 + offset;
    if (b.row === a.row + 1) {
      if (a.lane === b.lane) return [[a.cx, a.bottom], [b.cx, b.top]];
      return [[a.cx, a.bottom], [a.cx, yc1], [b.cx, yc1], [b.cx, b.top]];
    }
    // Long link: drop into the channel, run along a lane edge, then into the target.
    const yc2 = rowTops[b.row] - ROW_GAP / 2 + offset;
    let xb;
    if (b.lane > a.lane) xb = b.lane * laneW + 5;
    else if (b.lane < a.lane) xb = (b.lane + 1) * laneW - 5;
    else xb = (b.lane + 1) * laneW - 5;
    return [[a.cx, a.bottom], [a.cx, yc1], [xb, yc1], [xb, yc2], [b.cx, yc2], [b.cx, b.top]];
  });

  return { width, height, laneW, headH, heads, boxes, paths, edges };
}

export function renderSvg(model, availableWidth) {
  const L = layout(model, availableWidth);
  const root = svg('svg', {
    width: L.width,
    height: L.height,
    viewBox: `0 0 ${L.width} ${L.height}`,
    'aria-hidden': 'true',
    focusable: 'false',
  });
  const uid = Math.random().toString(36).slice(2, 8);
  const defs = svg('defs', {}, root);
  const marker = svg('marker', { id: `arr-${uid}`, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' }, defs);
  svg('path', { d: 'M0,0 L10,5 L0,10 z', class: 'sl-arrow' }, marker);

  // Lanes and headers
  model.actors.forEach((actor, i) => {
    const x = i * L.laneW;
    svg('rect', { x, y: 0, width: L.laneW, height: L.height, class: i % 2 ? 'sl-lane-b' : 'sl-lane-a' }, root);
    if (i > 0) svg('line', { x1: x, y1: 0, x2: x, y2: L.height, class: 'sl-lane-line' }, root);
    svg('rect', { x: x + 4, y: 4, width: L.laneW - 8, height: L.headH - 8, rx: 8, class: 'sl-head' }, root);
    const t = svg('text', { x: x + L.laneW / 2, y: 0, 'text-anchor': 'middle', class: 'sl-head-text' }, root);
    const lines = L.heads[i];
    const startY = L.headH / 2 - ((lines.length - 1) * 18) / 2 + 5;
    lines.forEach((line, j) => {
      const span = svg('tspan', { x: x + L.laneW / 2, y: startY + j * 18 }, t);
      span.textContent = line;
    });
  });

  // Connectors under the boxes
  const edgeGroup = svg('g', {}, root);
  L.paths.forEach((pts) => {
    svg('path', { d: roundedPath(pts), class: 'sl-edge', 'marker-end': `url(#arr-${uid})` }, edgeGroup);
  });

  // Boxes
  L.boxes.forEach((b) => {
    const auto = isAutomated(b.s);
    const g = svg('g', { class: auto ? 'is-auto-g' : '' }, root);
    const cls = ['sl-box', b.pains.length ? 'is-pain' : '', auto ? 'is-auto' : ''].filter(Boolean).join(' ');
    svg('rect', { x: b.x, y: b.y, width: b.w, height: b.h, rx: 10, class: cls }, g);
    if (b.truncated) {
      const title = svg('title', {}, g);
      title.textContent = b.s.action;
    }
    const text = svg('text', { class: 'sl-text' }, g);
    b.lines.forEach((line, j) => {
      const span = svg('tspan', { x: b.x + 12, y: b.y + 12 + 12 + j * LINE_H }, text);
      span.textContent = line;
    });
    if (b.tool) {
      const tool = svg('text', { x: b.x + 12, y: b.y + 12 + b.lines.length * LINE_H + 4 + 12, class: 'sl-tool' }, g);
      tool.textContent = b.tool;
    }
    // Pain point markers on the top edge, right side, away from the incoming connector.
    const fit = Math.max(1, Math.floor((b.w / 2 - 22) / 24) + 1);
    const shown = b.pains.slice(0, fit);
    shown.forEach((p, j) => {
      const cx = b.x + b.w - 14 - j * 24;
      const label = j === fit - 1 && b.pains.length > fit ? `+${b.pains.length - fit + 1}` : p.id.replace(/^P/, '');
      svg('circle', { cx, cy: b.y, r: 10.5, class: 'sl-pain' }, g);
      const t = svg('text', { x: cx, y: b.y + 4.5, 'text-anchor': 'middle', class: 'sl-pain-text' }, g);
      t.textContent = label;
    });
  });

  return { svg: root, layout: L };
}

// Stacked list: actors as sections. Visible below 600px, screen reader text above.
export function renderList(model, { caption }) {
  const wrap = document.createElement('div');
  wrap.className = 'sl-list';
  const h = document.createElement('p');
  h.className = 'sr-only';
  h.textContent = caption;
  wrap.appendChild(h);
  const sorted = [...model.steps].sort((a, b) => a.order - b.order);
  const number = new Map(sorted.map((s, i) => [s.id, i + 1]));
  const painsByStep = new Map();
  (model.pains || []).forEach((p) => {
    if (!painsByStep.has(p.step_id)) painsByStep.set(p.step_id, []);
    painsByStep.get(p.step_id).push(p);
  });

  model.actors.forEach((actor) => {
    const steps = sorted.filter((s) => s.actor === actor);
    if (!steps.length) return;
    const section = document.createElement('section');
    section.className = 'sl-section';
    const head = document.createElement('h4');
    head.className = 'sl-section-head';
    head.textContent = actor;
    section.appendChild(head);
    const ol = document.createElement('ol');
    steps.forEach((s) => {
      const li = document.createElement('li');
      const pains = painsByStep.get(s.id) || [];
      li.className = ['sl-item', pains.length ? 'is-pain' : '', isAutomated(s) ? 'is-auto' : ''].filter(Boolean).join(' ');
      const num = document.createElement('span');
      num.className = 'sl-item-num';
      num.textContent = `Step ${number.get(s.id)}`;
      const action = document.createElement('span');
      action.className = 'sl-item-action';
      action.textContent = s.action;
      const tool = document.createElement('span');
      tool.className = 'sl-item-tool';
      tool.textContent = s.tool && s.tool !== 'None' ? `Tool: ${s.tool}` : 'No tool';
      pains.forEach((p) => {
        const dot = document.createElement('span');
        dot.className = 'mini-dot';
        dot.setAttribute('aria-hidden', 'true');
        dot.textContent = p.id.replace(/^P/, '');
        const sr = document.createElement('span');
        sr.className = 'sr-only';
        sr.textContent = `Pain point ${p.id.replace(/^P/, '')}`;
        tool.append(dot, sr);
      });
      li.append(num, action, tool);
      ol.appendChild(li);
    });
    section.appendChild(ol);
    wrap.appendChild(section);
  });
  return wrap;
}

export class Swimlane {
  constructor(host, { caption = 'Process map' } = {}) {
    this.host = host;
    this.caption = caption;
    this.model = null;
    this.fixedWidth = null;
    this.lastWidth = 0;
    this.host.classList.add('sl');
    this.scroll = document.createElement('div');
    this.scroll.className = 'sl-scroll';
    this.hint = document.createElement('p');
    this.hint.className = 'sl-hint';
    this.hint.textContent = 'Scroll sideways to see all roles.';
    this.listSlot = document.createElement('div');
    this.host.append(this.scroll, this.hint, this.listSlot);
    this.frame = 0;
    this.observer = new ResizeObserver(() => {
      cancelAnimationFrame(this.frame);
      this.frame = requestAnimationFrame(() => {
        const w = this.host.clientWidth;
        if (Math.abs(w - this.lastWidth) >= 1) this.draw();
      });
    });
    this.observer.observe(this.host);
  }

  set(model) {
    this.model = model;
    this.draw();
    const list = renderList(model, { caption: this.caption });
    this.listSlot.replaceChildren(list);
  }

  draw() {
    if (!this.model || !this.host.isConnected) return;
    const width = this.fixedWidth ?? this.host.clientWidth;
    if (!width) return;
    this.lastWidth = width;
    const { svg: node, layout: L } = renderSvg(this.model, width);
    this.scroll.replaceChildren(node);
    const overflow = L.width > width + 1;
    this.scroll.dataset.overflow = String(overflow);
    if (overflow) {
      this.scroll.tabIndex = 0;
      this.scroll.setAttribute('role', 'region');
      this.scroll.setAttribute('aria-label', `${this.caption}, scrolls sideways`);
    } else {
      this.scroll.removeAttribute('tabindex');
      this.scroll.removeAttribute('role');
      this.scroll.removeAttribute('aria-label');
    }
    this.handoffs = L.edges.filter((e) => e.handoff).length;
  }

  // Used for printing: draw at a fixed width, then go back.
  drawAt(width) {
    this.fixedWidth = width;
    this.draw();
  }

  release() {
    this.fixedWidth = null;
    this.draw();
  }
}
