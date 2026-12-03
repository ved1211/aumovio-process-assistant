// From interview to automation: page logic.
// Example mode loads a saved result written by Claude from the live-mode prompts.
// Live mode (when switched on) streams three Claude steps from /api/analyze.
// All AI output is inserted as text (textContent), never as HTML.

import { initGlass } from './glass.js';
import { Swimlane, countHandoffs } from './swimlane.js';
import { openAllForPrint, restoreAfterPrint } from './more.js';

const MAX_CHARS = 4000;
const STEP_TIMEOUT_MS = 30_000;
const STAGES = ['analysis', 'solution', 'next_steps'];
const STAGE_NAMES = { analysis: 'process analysis', solution: 'digital solution', next_steps: 'next steps' };
const STAGE_NUMBER = { analysis: 2, solution: 3, next_steps: 4 };
const WORKS_COUNCIL_LINE =
  'Tools that could be used to monitor employee performance need early involvement of the works council (Betriebsrat) and data protection.';
const EXAMPLE_LINE = {
  off: 'Example written by Claude from the same three prompts as live mode, then checked by code and by hand. Live runs are switched off in this public demo.',
  on: 'Example written by Claude from the same three prompts as live mode, then checked by code and by hand. Edit the notes and click “Run live” for a new live AI run.',
};
const NOTES_HELP = {
  off: 'Live AI runs are switched off in this public demo, so it costs nothing to run. You can still edit the notes. The code for live runs is in the GitHub repo.',
  on: 'Edit the notes to switch on “Run live”. Live runs call the Claude API, maximum 5 per hour.',
  own: 'Paste or type your own interview notes over the example, then click “Run live”. Maximum 4,000 characters and 5 live runs per hour.',
};

const $ = (sel, root = document) => root.querySelector(sel);
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

// Small safe element builder: strings become text nodes, never HTML.
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === false || value == null) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const fmt = (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
const firstSentence = (text) => (String(text).match(/^.*?[.!?](?=\s|$)/) || [String(text)])[0];
// "What changes" has one or two sentences; the last one usually says what it achieves.
const effectLine = (text) => {
  const parts = String(text).match(/[^.!?]+[.!?]+(?=\s|$)/g) || [String(text)];
  return parts[parts.length - 1].trim();
};
const IMPACT_ORDER = { high: 0, medium: 1, low: 2 };

// Quotes on the short cards stay at 15 words or fewer (the checks already ask for 4 to 15).
function shortQuote(quote, max = 15) {
  const words = String(quote).trim().split(/\s+/);
  return words.length <= max ? words.join(' ') : `${words.slice(0, max).join(' ')} …`;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
function chevron() {
  const svgEl = document.createElementNS(SVG_NS, 'svg');
  svgEl.setAttribute('class', 'more-chev');
  svgEl.setAttribute('viewBox', '0 0 16 16');
  svgEl.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', 'M3.5 6l4.5 4.5L12.5 6');
  svgEl.append(path);
  return svgEl;
}

// A collapsible section. The label reads "Show ..." when closed and "Hide ..." when open.
function more(label, ...children) {
  return el('details', { class: 'more' },
    el('summary', {},
      el('span', { class: 'more-show', text: label }),
      el('span', { class: 'more-hide', text: label.replace(/^Show\b/, 'Hide') }),
      chevron()),
    el('div', { class: 'more-body' }, ...children));
}

// ---------- elements ----------
const notesEl = $('#notes');
const countEl = $('#notes-count');
const errorEl = $('#notes-error');
const runLiveBtn = $('#run-live');
const resetBtn = $('#reset-notes');
const restoreBtn = $('#restore-draft');
const runExampleBtn = $('#run-example');
const useOwnBtn = $('#use-own');
const statusEl = $('#result-status');
const liveStatus = $('#live-status');
const runPanel = $('.run-panel');
const runMode = $('#run-mode');
const runSource = $('#run-source');
const outputs = Object.fromEntries(STAGES.map((s) => [s, $(`#out-${s}`)]));

const state = {
  running: false,
  runId: 0,
  source: null,
  exampleNotes: notesEl.defaultValue.replace(/\r\n/g, '\n').trim(),
  draft: null,
  result: {},
  lanes: { today: null, compare: null },
  compareMode: 'proposed',
  live: false, // the public demo runs without live mode; /api/analyze says if it is on
};
const exampleLine = () => (state.live ? EXAMPLE_LINE.on : EXAMPLE_LINE.off);

const examplePromise = fetch('/data/example-result.json', { cache: 'no-cache' }).then((r) => {
  if (!r.ok) throw new Error(`example ${r.status}`);
  return r.json();
});
let exampleData = null;
examplePromise.then((d) => (exampleData = d)).catch(() => {});

function announce(text) {
  liveStatus.textContent = '';
  setTimeout(() => (liveStatus.textContent = text), 30);
}

// ---------- notes ----------
const notesChanged = () => notesEl.value.replace(/\r\n/g, '\n').trim() !== state.exampleNotes;

function updateNotesUi() {
  const n = notesEl.value.trim().length;
  const over = n > MAX_CHARS;
  countEl.textContent = `${fmt(n)} / 4,000 characters`;
  countEl.dataset.over = String(over);
  const changed = notesChanged();
  runLiveBtn.hidden = !changed || !state.live;
  resetBtn.hidden = !changed;
  restoreBtn.hidden = changed || !state.draft;
  runLiveBtn.setAttribute('aria-disabled', String(over || state.running));
  if (over) {
    showNotesError(`Your notes have ${fmt(n)} characters. The limit is 4,000, so please shorten them by ${fmt(n - MAX_CHARS)} characters.`);
  } else if (errorEl.dataset.kind === 'length') {
    showNotesError('');
  }
}

function showNotesError(text, kind = 'length', action = null) {
  errorEl.replaceChildren();
  errorEl.dataset.kind = text ? kind : '';
  if (!text) return;
  errorEl.append(el('span', { text }));
  if (action) errorEl.append(' ', action);
}

notesEl.addEventListener('input', updateNotesUi);

resetBtn.addEventListener('click', () => {
  state.draft = notesEl.value;
  notesEl.value = state.exampleNotes;
  showNotesError('');
  updateNotesUi();
  notesEl.focus();
});
restoreBtn.addEventListener('click', () => {
  if (!state.draft) return;
  notesEl.value = state.draft;
  updateNotesUi();
  notesEl.focus();
});

useOwnBtn.addEventListener('click', () => {
  $('#step-1').scrollIntoView({ behavior: reducedMotion.matches ? 'auto' : 'smooth', block: 'start' });
  notesEl.focus({ preventScroll: true });
  if (state.live) notesEl.select();
  $('#notes-help').textContent = state.live ? NOTES_HELP.own : NOTES_HELP.off;
});

// ---------- run panel ----------
function setRunStep(stage, runState, text) {
  const li = runPanel.querySelector(`[data-stage="${stage}"]`);
  if (!li) return;
  li.dataset.state = runState;
  li.querySelector('.run-state').textContent = text;
}

function resetRunPanel(mode) {
  runPanel.dataset.busy = 'true';
  runMode.textContent = mode === 'live' ? 'Live run' : 'Example';
  STAGES.forEach((s) => setRunStep(s, 'waiting', 'Waiting'));
  $('#run-result').dataset.ready = 'false';
  $('#run-top').replaceChildren(el('span', { class: 'run-placeholder', text: 'Appears after step 3' }));
  ['#run-pains', '#run-handoffs', '#run-emails'].forEach((id) => $(id).replaceChildren(...pending()));
}

// Placeholder for a number that is still being worked out: a quiet bar, never a dash.
const pending = () => [el('span', { class: 'run-wait', 'aria-hidden': 'true' }), el('span', { class: 'sr-only', text: 'Pending' })];

// The source line lives in the run card. The steps section repeats it only for live runs.
function setStatus(text, mode) {
  runSource.textContent = text;
  runSource.dataset.mode = mode;
  statusEl.textContent = mode === 'live' ? text : '';
  statusEl.dataset.mode = mode;
}

// ---------- step output states ----------
function showRunning(stage, label) {
  const out = outputs[stage];
  out.dataset.state = 'running';
  out.replaceChildren(
    el('div', { class: 'step-running', role: 'status' },
      el('p', { text: label }),
      el('div', { class: 'skeleton' }),
      el('div', { class: 'skeleton' }),
      el('div', { class: 'skeleton' }))
  );
}

function showIdle(stage, text) {
  const out = outputs[stage];
  out.dataset.state = 'idle';
  out.replaceChildren(el('p', { class: 'step-idle', text }));
}

function showStepError(stage, message, { offerExample = true } = {}) {
  const out = outputs[stage];
  out.dataset.state = 'error';
  out.replaceChildren(
    el('div', { class: 'step-error', role: 'alert' },
      el('p', { text: message }),
      offerExample ? el('button', { type: 'button', class: 'btn btn-quiet', onclick: () => runExample(), text: 'Show the example instead' }) : null)
  );
}

function resetOutputs() {
  showIdle('analysis', 'Waiting for the run.');
  showIdle('solution', 'Waiting for the analysis.');
  showIdle('next_steps', 'Waiting for the solution.');
  state.result = {};
  state.lanes = { today: null, compare: null };
}

// ---------- rendering: step 2 ----------
function painQuote(p, short) {
  if (!p.evidence_quote) return null;
  return el('figure', { class: 'quote' },
    el('blockquote', {}, el('p', { text: `“${short ? shortQuote(p.evidence_quote) : p.evidence_quote}”` })),
    p.source ? el('figcaption', { text: p.source }) : null);
}

function painNumber(p) {
  return p.id.replace(/^P/, '');
}

// Short card: number, one line and the quote.
function painCard(p) {
  const num = painNumber(p);
  return el('li', { class: 'pain pain-card' },
    el('span', { class: 'pain-dot', 'aria-hidden': 'true', text: num }),
    el('div', {},
      el('p', { class: 'pain-desc' }, el('span', { class: 'sr-only', text: `Pain point ${num}: ` }), p.description),
      painQuote(p, true)));
}

// Full entry: also the impact and the step where it happens.
function painItem(p, stepById) {
  const num = painNumber(p);
  const step = stepById.get(p.step_id);
  return el('li', { class: 'pain' },
    el('span', { class: 'pain-dot', 'aria-hidden': 'true', text: num }),
    el('div', {},
      el('p', { class: 'pain-desc' }, el('span', { class: 'sr-only', text: `Pain point ${num}: ` }), p.description),
      el('p', { class: 'pain-meta' },
        el('span', { class: `chip chip-${p.impact}`, text: `${p.impact[0].toUpperCase()}${p.impact.slice(1)} impact` }),
        step ? el('span', { text: `At: ${step.actor}, ${step.action.toLowerCase()}` }) : null),
      painQuote(p, false)));
}

function renderAnalysis(a, { animate = true } = {}) {
  const out = outputs.analysis;
  const stepById = new Map(a.steps.map((s) => [s.id, s]));
  const host = el('div', { class: 'diagram' });
  const cls = (n) => (animate ? `reveal reveal-${n}` : '');
  // Top 3 by impact; ties keep the order of the process.
  const ranked = a.pain_points
    .map((p, i) => ({ p, i }))
    .sort((x, y) => (IMPACT_ORDER[x.p.impact] ?? 3) - (IMPACT_ORDER[y.p.impact] ?? 3) || x.i - y.i)
    .map((x) => x.p);
  const top = ranked.slice(0, 3);
  const rest = a.pain_points.filter((p) => !top.includes(p));

  out.dataset.state = 'done';
  out.replaceChildren(
    el('div', { class: `panel ${cls(1)}` },
      el('div', { class: 'panel-head' },
        el('div', {},
          el('h4', { class: 'panel-title', text: `Today: ${a.process_name}` }),
          el('p', { class: 'panel-sub', text: a.summary })),
        el('p', { class: 'legend', 'aria-hidden': 'true' },
          el('span', {}, el('span', { class: 'legend-box' }), 'Step and tool used today'),
          el('span', {}, el('span', { class: 'legend-dot' }), 'Pain point'))),
      host),
    el('section', { class: `panel ${cls(2)}`, 'aria-labelledby': 'pain-title' },
      el('h4', { class: 'panel-title', id: 'pain-title', text: rest.length ? `Top ${top.length} pain points` : `${top.length} pain points` }),
      el('p', { class: 'panel-sub', text: 'Ranked by impact. Numbers match the coral markers in the map.' }),
      el('ol', { class: 'pain-cards' }, top.map(painCard)),
      rest.length
        ? more(`Show all ${a.pain_points.length} pain points`,
            el('ol', { class: 'pain-list' }, rest.map((p) => painItem(p, stepById))))
        : null,
      a.follow_up_questions.length
        ? more('Show follow-up questions',
            el('p', { class: 'panel-sub', text: 'Gaps in the notes that I would close before designing anything.' }),
            el('ol', { class: 'q-list' },
              a.follow_up_questions.map((q) =>
                el('li', { class: 'q-item' },
                  el('div', {},
                    q.to ? el('p', { class: 'q-to', text: `Ask ${q.to}` }) : null,
                    el('p', { text: q.question }))))))
        : null)
  );

  state.lanes.today = new Swimlane(host, { caption: `Today's process: ${a.process_name}` });
  state.lanes.today.set({ actors: a.actors, steps: a.steps.map((s) => ({ ...s, tool: s.tool_today })), pains: a.pain_points });
}

// ---------- rendering: step 3 ----------
function animateNumber(node, to) {
  const from = Number(node.dataset.value ?? to);
  node.dataset.value = String(to);
  if (reducedMotion.matches || from === to) {
    node.textContent = String(to);
    return;
  }
  const start = performance.now();
  const tick = (now) => {
    const k = Math.min(1, (now - start) / 320);
    node.textContent = String(Math.round(from + (to - from) * (1 - (1 - k) ** 3)));
    if (k < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function renderSolution(s, a, { animate = true } = {}) {
  const out = outputs.solution;
  const cls = (n) => (animate ? `reveal reveal-${n}` : '');
  const todaySteps = a.steps.map((x) => ({ ...x, tool: x.tool_today }));
  // Lanes for the proposed process: the validator's order (flow lane next to its trigger),
  // or today's roles first and any new one such as "Automated flow" after them.
  const proposedActors = [...(s.proposed_actors || []), ...a.actors, ...s.proposed_steps.map((x) => x.actor)]
    .filter((actor, i, all) => all.indexOf(actor) === i)
    .filter((actor) => s.proposed_steps.some((x) => x.actor === actor));
  const metrics = {
    today: { handoffs: countHandoffs(todaySteps), emails: s.estimates.manual_emails_today },
    proposed: { handoffs: countHandoffs(s.proposed_steps), emails: s.estimates.manual_emails_proposed },
  };
  state.result.metrics = metrics;

  const handoffNum = el('span', { class: 'counter-num' });
  const handoffDelta = el('span', { class: 'counter-delta' });
  const emailNum = el('span', { class: 'counter-num' });
  const emailDelta = el('span', { class: 'counter-delta' });
  const host = el('div', { class: 'diagram' });
  const legend = el('p', { class: 'legend', 'aria-hidden': 'true' });
  const btnToday = el('button', { type: 'button', 'aria-pressed': 'false', text: 'Today' });
  const btnProposed = el('button', { type: 'button', 'aria-pressed': 'true', text: 'Proposed' });
  const mapTitle = el('h4', { class: 'panel-title' });

  const lane = { current: null };
  function apply(mode, { speak = false } = {}) {
    state.compareMode = mode;
    btnToday.setAttribute('aria-pressed', String(mode === 'today'));
    btnProposed.setAttribute('aria-pressed', String(mode === 'proposed'));
    const m = metrics[mode];
    animateNumber(handoffNum, m.handoffs);
    animateNumber(emailNum, m.emails);
    if (mode === 'proposed') {
      handoffDelta.textContent = `today ${metrics.today.handoffs}`;
      emailDelta.textContent = `today ${metrics.today.emails}`;
      mapTitle.textContent = 'Proposed process';
      legend.replaceChildren(
        el('span', {}, el('span', { class: 'legend-box' }), 'Person does the step'),
        el('span', {}, el('span', { class: 'legend-auto' }), 'Automated flow, person stays in charge'));
      lane.current.set({ actors: proposedActors, steps: s.proposed_steps, pains: [] });
    } else {
      handoffDelta.textContent = `proposed ${metrics.proposed.handoffs}`;
      emailDelta.textContent = `proposed ${metrics.proposed.emails}`;
      mapTitle.textContent = `Today: ${a.process_name}`;
      legend.replaceChildren(
        el('span', {}, el('span', { class: 'legend-box' }), 'Step and tool used today'),
        el('span', {}, el('span', { class: 'legend-dot' }), 'Pain point'));
      lane.current.set({ actors: a.actors, steps: todaySteps, pains: a.pain_points });
    }
    if (speak) announce(`Showing the ${mode === 'today' ? "today's" : 'proposed'} process. Handoffs ${m.handoffs}, manual emails per onboarding ${m.emails}, estimated.`);
  }
  btnToday.addEventListener('click', () => apply('today', { speak: true }));
  btnProposed.addEventListener('click', () => apply('proposed', { speak: true }));

  const painById = new Map(a.pain_points.map((p) => [p.id, p]));
  const rows = s.improvements.map((m, i) =>
    el('tr', { class: i === 0 ? 'rice-top' : '' },
      el('td', { class: 'cell-rank' }, el('span', { class: 'rank', text: String(i + 1) })),
      el('td', {},
        el('p', { class: 'rice-title', text: m.title }),
        el('p', { class: 'rice-what', text: m.what_changes })),
      el('td', { 'data-label': 'Tool', text: m.tool }),
      el('td', { 'data-label': 'Solves' },
        el('span', { class: 'rice-solves' },
          m.pain_points_solved.length
            ? m.pain_points_solved.map((id) =>
                el('span', { class: 'mini-dot', title: painById.get(id)?.description || id, text: id.replace(/^P/, '') }))
            : el('span', { text: 'None' }))),
      el('td', { class: 'num', 'data-label': 'R', text: fmt(m.reach) }),
      el('td', { class: 'num', 'data-label': 'I', text: fmt(m.impact) }),
      el('td', { class: 'num', 'data-label': 'C', text: `${Math.round(m.confidence * 100)}%` }),
      el('td', { class: 'num', 'data-label': 'E', text: fmt(m.effort) }),
      el('td', { class: 'num', 'data-label': 'RICE' }, el('span', { class: 'rice-score', text: fmt(m.rice_score) })))
  );

  out.dataset.state = 'done';
  out.replaceChildren(
    el('div', { class: `panel ${cls(1)}` },
      el('div', { class: 'compare-head' },
        el('div', {},
          el('dl', { class: 'counters' },
            el('div', { class: 'counter' }, el('dt', { text: 'Handoffs' }), el('dd', {}, handoffNum, handoffDelta)),
            el('div', { class: 'counter' }, el('dt', { text: 'Manual emails per onboarding' }), el('dd', {}, emailNum, emailDelta))),
          el('p', { class: 'estimated', text: 'Estimated. A handoff is a point in the map where one person has to pass work to another person.' })),
        el('div', { class: 'toggle', role: 'group', 'aria-label': 'Show process' }, btnToday, btnProposed)),
      el('div', { class: 'panel-head' }, mapTitle, legend),
      host),
    el('section', { class: `panel ${cls(2)}`, 'aria-labelledby': 'imp-title' },
      el('h4', { class: 'panel-title', id: 'imp-title', text: s.improvements.length > 3 ? `Top 3 of ${s.improvements.length} improvements with Microsoft 365` : `${s.improvements.length} improvements with Microsoft 365` }),
      el('p', { class: 'panel-sub', text: 'Ranked by RICE score, highest first.' }),
      el('ol', { class: 'imp-cards' },
        s.improvements.slice(0, 3).map((m, i) =>
          el('li', { class: `imp-card${i === 0 ? ' rice-top' : ''}` },
            el('div', { class: 'imp-top' },
              el('span', { class: 'imp-rank' }, el('span', { class: 'sr-only', text: 'Rank ' }), String(i + 1)),
              el('span', { class: 'imp-score' }, 'RICE', el('span', { class: 'rice-score', text: fmt(m.rice_score) }))),
            el('p', { class: 'rice-title', text: m.title }),
            el('p', {}, el('span', { class: 'chip', text: m.tool })),
            el('p', { class: 'imp-effect', text: effectLine(m.what_changes) })))),
      more('Show full ranking',
        el('p', { class: 'rice-formula', text: 'RICE = Reach × Impact × Confidence ÷ Effort. Reach is onboardings per year, Impact runs from 0.25 to 3, Effort is in person-weeks. Scores are calculated in code.' }),
        el('table', { class: 'rice-table' },
          el('caption', { class: 'sr-only', text: 'Improvements ranked by RICE score' }),
          el('thead', {},
            el('tr', {},
              el('th', { scope: 'col', text: '#' }),
              el('th', { scope: 'col', text: 'Improvement' }),
              el('th', { scope: 'col', text: 'Tool' }),
              el('th', { scope: 'col', text: 'Solves' }),
              el('th', { scope: 'col', class: 'num' }, el('abbr', { title: 'Reach', text: 'R' })),
              el('th', { scope: 'col', class: 'num' }, el('abbr', { title: 'Impact', text: 'I' })),
              el('th', { scope: 'col', class: 'num' }, el('abbr', { title: 'Confidence', text: 'C' })),
              el('th', { scope: 'col', class: 'num' }, el('abbr', { title: 'Effort', text: 'E' })),
              el('th', { scope: 'col', class: 'num', text: 'RICE' }))),
          el('tbody', {}, rows)),
        el('ul', { class: 'assumptions' },
          s.assumptions.map((x) => el('li', { text: `Assumption: ${x}` })),
          s.estimates.basis ? el('li', { text: `How the emails were estimated: ${s.estimates.basis}` }) : null)))
  );

  lane.current = new Swimlane(host, { caption: 'Process map, today or proposed' });
  state.lanes.compare = { lane: lane.current, apply };
  apply('proposed');
}

// ---------- rendering: step 4 ----------
function agendaText(w) {
  let t = 0;
  const lines = [`${w.title} (90 minutes)`, `Goal: ${w.goal}`, `Participants: ${w.participants.join(', ')}`, ''];
  w.agenda.forEach((b) => {
    lines.push(`${t} to ${t + b.minutes} min  ${b.title}`);
    lines.push(`  What happens: ${b.activity}`);
    lines.push(`  Output: ${b.output}`);
    t += b.minutes;
  });
  return lines.join('\n');
}

function summaryText(s) {
  return [
    s.headline,
    '',
    `Problem: ${s.problem}`,
    `Proposed solution: ${s.solution}`,
    '',
    'Pilot plan:',
    ...s.pilot_plan.map((p, i) => `${i + 1}. ${p}`),
    '',
    'Success measures:',
    ...s.success_measures.map((m) => `- ${m.measure}: today ${m.today}, target ${m.target}`),
    '',
    `Decision needed: ${s.decision_needed}`,
    '',
    `Note: ${WORKS_COUNCIL_LINE}`,
  ].join('\n');
}

async function copyText(text, statusNode, slot) {
  const done = () => {
    statusNode.textContent = 'Copied';
    clearTimeout(statusNode._t);
    statusNode._t = setTimeout(() => (statusNode.textContent = ''), 2500);
  };
  try {
    if (!navigator.clipboard?.writeText) throw new Error('no clipboard');
    await navigator.clipboard.writeText(text);
    return done();
  } catch {
    // Fallback 1: old copy command
    const ta = el('textarea', { class: 'sr-only', 'aria-hidden': 'true', tabindex: '-1' });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    ta.remove();
    if (ok) return done();
    // Fallback 2: show the text selected, so it can be copied by hand
    const box = el('textarea', { readonly: true, 'aria-label': 'Text to copy' });
    box.value = text;
    slot.replaceChildren(el('div', { class: 'copy-fallback' },
      el('p', { class: 'small', text: 'Copying is blocked in this browser. The text below is selected: press Ctrl+C or Cmd+C.' }), box));
    box.focus();
    box.select();
    statusNode.textContent = '';
  }
}

function infoIcon() {
  const NS = 'http://www.w3.org/2000/svg';
  const svgEl = document.createElementNS(NS, 'svg');
  svgEl.setAttribute('viewBox', '0 0 20 20');
  svgEl.setAttribute('aria-hidden', 'true');
  const c = document.createElementNS(NS, 'circle');
  c.setAttribute('cx', '10'); c.setAttribute('cy', '10'); c.setAttribute('r', '8.2'); c.setAttribute('class', 'wc-icon');
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', 'M10 9v5M10 6.2v.1'); p.setAttribute('class', 'wc-icon'); p.setAttribute('stroke-linecap', 'round');
  svgEl.append(c, p);
  return svgEl;
}

function renderNextSteps(n, { animate = true } = {}) {
  const out = outputs.next_steps;
  const cls = (k) => (animate ? `reveal reveal-${k}` : '');
  const w = n.workshop;
  const s = n.summary;
  let t = 0;
  const times = w.agenda.map((b) => {
    const from = t;
    t += b.minutes;
    return `${from} to ${t} min`;
  });
  // The slide preview: at most 4 short bullets. The full text sits under "Show the full summary".
  const bullets = [
    ['Problem', firstSentence(s.problem)],
    ['Solution', firstSentence(s.solution)],
    ['Pilot', s.pilot_plan[0]],
    ['Decision', s.decision_needed],
  ].filter(([, text]) => text).slice(0, 4);

  const agendaStatus = el('span', { class: 'copy-status', role: 'status' });
  const agendaSlot = el('div');
  const summaryStatus = el('span', { class: 'copy-status', role: 'status' });
  const summarySlot = el('div');

  out.dataset.state = 'done';
  out.replaceChildren(
    el('div', { class: 'grid-2' },
      el('section', { class: `panel ${cls(1)}`, 'aria-labelledby': 'agenda-title' },
        el('p', { class: 'slide-kicker', text: 'Workshop agenda, 90 minutes' }),
        el('h4', { class: 'slide-headline', id: 'agenda-title', text: w.title }),
        el('ol', { class: 'agenda agenda-compact' },
          w.agenda.map((b, i) =>
            el('li', { class: 'agenda-item' },
              el('p', { class: 'agenda-time', text: times[i] }),
              el('p', { class: 'agenda-title', text: b.title })))),
        more('Show workshop details',
          el('div', { class: 'meta-list' },
            el('p', { text: `Goal: ${w.goal}` }),
            el('p', { text: `Participants: ${w.participants.join(', ')}` })),
          el('ol', { class: 'agenda-details' },
            w.agenda.map((b) =>
              el('li', {},
                el('p', { class: 'agenda-title', text: b.title }),
                el('p', { class: 'agenda-activity', text: b.activity }),
                el('p', { class: 'agenda-output', text: `Output: ${b.output}` }))))),
        el('div', { class: 'copy-row' },
          el('button', { type: 'button', class: 'btn btn-quiet btn-small', text: 'Copy agenda', onclick: () => copyText(agendaText(w), agendaStatus, agendaSlot) }),
          agendaStatus),
        agendaSlot),
      el('section', { class: `panel slide ${cls(2)}`, 'aria-labelledby': 'slide-title' },
        el('p', { class: 'slide-kicker', text: 'One-slide summary for the manager' }),
        el('div', { class: 'slide-frame' },
          el('h4', { class: 'slide-headline', id: 'slide-title', text: s.headline }),
          el('ul', { class: 'slide-bullets' },
            bullets.map(([label, text]) => el('li', {}, el('strong', { text: `${label}: ` }), text)))),
        el('p', { class: 'wc-note' }, infoIcon(), el('span', { text: WORKS_COUNCIL_LINE })),
        more('Show the full summary',
          el('div', { class: 'slide-grid' },
            el('div', { class: 'slide-block' }, el('h4', { text: 'Problem' }), el('p', { text: s.problem })),
            el('div', { class: 'slide-block' }, el('h4', { text: 'Proposed solution' }), el('p', { text: s.solution }))),
          el('div', { class: 'slide-block' },
            el('h4', { text: 'Pilot plan' }),
            el('ol', {}, s.pilot_plan.map((p) => el('li', { text: p })))),
          el('div', { class: 'slide-block' },
            el('h4', { text: 'Success measures' }),
            el('table', { class: 'measures' },
              el('thead', {}, el('tr', {}, el('th', { scope: 'col', text: 'Measure' }), el('th', { scope: 'col', text: 'Today' }), el('th', { scope: 'col', text: 'Target' }))),
              el('tbody', {}, s.success_measures.map((m) => el('tr', {}, el('td', { text: m.measure }), el('td', { text: m.today }), el('td', { text: m.target })))))),
          s.decision_needed ? el('p', { class: 'decision' }, el('strong', { text: 'Decision needed: ' }), s.decision_needed) : null),
        el('div', { class: 'copy-row' },
          el('button', { type: 'button', class: 'btn btn-quiet btn-small', text: 'Copy summary', onclick: () => copyText(summaryText(s), summaryStatus, summarySlot) }),
          summaryStatus),
        summarySlot))
  );
}

// ---------- run summary in the header ----------
function updateRunSummary() {
  const { analysis: a, solution: s } = state.result;
  if (a) $('#run-pains').textContent = `${a.pain_points.length} in ${a.steps.length} steps`;
  if (s && state.result.metrics) {
    const m = state.result.metrics;
    $('#run-handoffs').textContent = `${m.today.handoffs} → ${m.proposed.handoffs}`;
    $('#run-emails').textContent = `${m.today.emails} → ${m.proposed.emails}`;
    const top = s.improvements[0];
    $('#run-top').replaceChildren(
      el('span', { class: 'hl', text: top.title }),
      el('span', { class: 'hl-meta', text: `${top.tool} · RICE ${fmt(top.rice_score)} · handoffs and emails estimated` })
    );
    $('#run-result').dataset.ready = 'true';
  }
}

function render(stage, data, opts) {
  state.result[stage] = data;
  if (stage === 'analysis') renderAnalysis(data, opts);
  if (stage === 'solution') renderSolution(data, state.result.analysis, opts);
  if (stage === 'next_steps') renderNextSteps(data, opts);
  updateRunSummary();
}

// ---------- example mode ----------
async function runExample() {
  if (state.running) return;
  const id = ++state.runId;
  state.running = true;
  state.source = 'example';
  showNotesError('');
  if (notesChanged()) {
    state.draft = notesEl.value;
    notesEl.value = state.exampleNotes;
  }
  updateNotesUi();
  runExampleBtn.setAttribute('aria-disabled', 'true');
  resetRunPanel('example');
  resetOutputs();
  setStatus(exampleLine(), 'example');
  setRunStep('notes', 'done', '3 interviews');

  let data;
  try {
    data = await examplePromise;
  } catch {
    showStepError('analysis', 'The saved example could not be loaded. Please reload the page.', { offerExample: false });
    finishRun();
    return;
  }

  const pace = { analysis: 1700, solution: 2000, next_steps: 1700 };
  for (const stage of STAGES) {
    if (id !== state.runId) return;
    setRunStep(stage, 'running', 'Running');
    showRunning(stage, `Running step ${STAGE_NUMBER[stage]} of 4: ${STAGE_NAMES[stage]}`);
    announce(`Step ${STAGE_NUMBER[stage]} of 4 running: ${STAGE_NAMES[stage]}.`);
    await wait(pace[stage]);
    if (id !== state.runId) return;
    render(stage, data[stage]);
    setRunStep(stage, 'done', stageDoneText(stage));
  }
  announce('Example complete. All four steps are shown.');
  finishRun();
}

function stageDoneText(stage) {
  const r = state.result;
  if (stage === 'analysis') return `${r.analysis.pain_points.length} pain points`;
  if (stage === 'solution') return `${r.solution.improvements.length} ideas ranked`;
  return 'Workshop and summary';
}

function finishRun() {
  state.running = false;
  updateRunSummary();
  runPanel.dataset.busy = 'false';
  runExampleBtn.setAttribute('aria-disabled', 'false');
  updateNotesUi();
}

// Instant render without animation, used for print.
function renderAllNow(data) {
  state.result = {};
  STAGES.forEach((stage) => {
    render(stage, data[stage], { animate: false });
    setRunStep(stage, 'done', stageDoneText(stage));
  });
}

// ---------- live mode ----------
class LiveError extends Error {
  constructor(code, message, stage) {
    super(message);
    this.code = code;
    this.stage = stage;
  }
}

async function runLive() {
  if (state.running || runLiveBtn.getAttribute('aria-disabled') === 'true') return;
  const notes = notesEl.value.replace(/\r\n/g, '\n').trim();
  if (notes.length > MAX_CHARS) {
    updateNotesUi();
    return;
  }
  if (notes.length < 120) {
    showNotesError('Please add a bit more detail. A few sentences per interview work best.', 'input');
    return;
  }

  const id = ++state.runId;
  const before = { status: runSource.textContent, mode: runSource.dataset.mode || 'example', badge: runMode.textContent, source: state.source };
  state.running = true;
  state.source = 'live';
  showNotesError('');
  updateNotesUi();
  runPanel.dataset.busy = 'true';
  runMode.textContent = 'Starting';
  setStatus('Starting a live run with the Claude API.', 'live');
  announce('Starting a live run.');

  const controller = new AbortController();
  let timer = 0;
  let timedOut = false;
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, STEP_TIMEOUT_MS);
  };
  let currentStage = 'analysis';
  const started = performance.now();

  try {
    arm();
    const res = await fetch('/api/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ notes }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new LiveError(body.error || `http_${res.status}`, body.message || 'The live run could not start. Please try again later.', null);
    }

    resetRunPanel('live');
    resetOutputs();
    setRunStep('notes', 'done', `${fmt(notes.length)} characters`);

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finished = false;
    while (!finished) {
      const { value, done } = await reader.read();
      if (done) break;
      arm();
      buffer += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buffer.indexOf('\n')) > -1) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line) continue;
        let event;
        try {
          event = JSON.parse(line);
        } catch {
          continue;
        }
        if (id !== state.runId) return;
        if (event.type === 'stage') {
          currentStage = event.stage;
          const retry = event.status === 'retrying';
          setRunStep(event.stage, 'running', retry ? 'Retrying' : 'Running');
          showRunning(event.stage, retry
            ? `Step ${STAGE_NUMBER[event.stage]} of 4: the answer had the wrong shape, retrying once`
            : `Running step ${STAGE_NUMBER[event.stage]} of 4 live: ${STAGE_NAMES[event.stage]}`);
          announce(`Step ${STAGE_NUMBER[event.stage]} of 4 ${retry ? 'retrying' : 'running'}: ${STAGE_NAMES[event.stage]}.`);
        } else if (event.type === 'result') {
          render(event.stage, event.data);
          setRunStep(event.stage, 'done', stageDoneText(event.stage));
        } else if (event.type === 'error') {
          throw new LiveError(event.code, event.message, event.stage);
        } else if (event.type === 'done') {
          finished = true;
          const secs = Math.round((performance.now() - started) / 1000);
          setStatus(`Live result from Claude Haiku 5.5, generated just now in ${secs} seconds. Check it before you use it.`, 'live');
          runMode.textContent = 'Live run';
          announce('Live run complete. All four steps are shown.');
        }
      }
    }
    if (!finished) throw new LiveError('incomplete', 'The connection closed before the run finished.', currentStage);
  } catch (err) {
    if (id !== state.runId) return;
    let code = err.code || 'network';
    let message = err.message;
    if (timedOut) {
      code = 'timeout';
      message = 'One step took longer than 30 seconds, so the live run stopped.';
    } else if (!(err instanceof LiveError)) {
      message = 'The live run lost its connection.';
    }
    handleLiveError(code, message, err.stage || currentStage, before);
  } finally {
    clearTimeout(timer);
    if (id === state.runId) finishRun();
  }
}

function handleLiveError(code, message, stage, before) {
  const exampleBtn = el('button', { type: 'button', class: 'btn btn-quiet btn-small', text: 'Show the example', onclick: () => runExample() });
  const preStart = ['rate_limited', 'daily_limit', 'too_long', 'too_short', 'empty', 'not_configured', 'forbidden', 'bad_request'].includes(code) || code.startsWith('http_');
  if (preStart) {
    // Nothing was reset, so the previous result stays on screen.
    showNotesError(message, 'live', ['rate_limited', 'daily_limit', 'not_configured'].includes(code) || code.startsWith('http_') ? exampleBtn : null);
    setStatus(before.status, before.mode);
    runMode.textContent = before.badge;
    state.source = before.source;
    announce(message);
    return;
  }
  const target = STAGES.includes(stage) ? stage : 'analysis';
  const friendly =
    code === 'budget'
      ? `${message} The saved example still works.`
      : `${message} You can try again in a moment, or look at the saved example.`;
  setRunStep(target, 'error', 'Stopped');
  showStepError(target, friendly);
  STAGES.slice(STAGES.indexOf(target) + 1).forEach((s) => showIdle(s, 'Not reached in this run.'));
  setStatus('The live run stopped. The saved example still works.', 'live');
  runMode.textContent = 'Stopped';
  announce(friendly);
}

runLiveBtn.addEventListener('click', runLive);
runExampleBtn.addEventListener('click', () => {
  if (runExampleBtn.getAttribute('aria-disabled') === 'true') return;
  runExample();
});

// ---------- print: four steps, proposed process, A4 ----------
let printNotes = null;
let printStatus = false;
window.addEventListener('beforeprint', () => {
  if (!state.result.next_steps && exampleData && !state.running) renderAllNow(exampleData);
  openAllForPrint();
  // The run card does not print, so the source line goes above the steps on paper.
  printStatus = !statusEl.textContent;
  if (printStatus) statusEl.textContent = runSource.textContent;
  state.lanes.compare?.apply('proposed');
  const width = 680;
  state.lanes.today?.drawAt(width);
  state.lanes.compare?.lane.drawAt(width);
  printNotes?.remove();
  printNotes = el('div', { class: 'notes-print', text: notesEl.value });
  notesEl.after(printNotes);
});
window.addEventListener('afterprint', () => {
  restoreAfterPrint();
  if (printStatus) statusEl.textContent = '';
  printStatus = false;
  state.lanes.today?.release();
  state.lanes.compare?.lane.release();
  printNotes?.remove();
});

// ---------- start ----------
updateNotesUi();
fetch('/api/analyze', { cache: 'no-store' })
  .then((r) => (r.ok ? r.json() : null))
  .then((d) => {
    if (!d || d.live !== true) return;
    state.live = true;
    $('#notes-help').textContent = NOTES_HELP.on;
    if (runSource.dataset.mode === 'example' || !runSource.dataset.mode) setStatus(exampleLine(), 'example');
    updateNotesUi();
  })
  .catch(() => {});
initGlass({
  onDone: () => {
    // The app starts the example on its own once the glass is gone (or was skipped before).
    runExample();
  },
});
