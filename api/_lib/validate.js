// Checks that each AI response has the expected shape and meaning, and normalises it.
// Small problems are fixed in code (ids, ordering, dashes). Real problems are returned as
// errors, which makes the pipeline retry once with a "return valid JSON only" reminder.

const MAX_TEXT = 400;

// Remove em and en dashes, trim, and cap the length of every string.
export function cleanText(value, max = MAX_TEXT) {
  if (typeof value !== 'string') return '';
  let s = value
    .replace(/\s*—\s*/g, ', ')
    .replace(/\s+–\s+/g, ' to ')
    .replace(/–/g, '-')
    .replace(/[\u0000-\u0008\u000B-\u001F]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (s.length > max) s = s.slice(0, max - 1).trimEnd() + '…';
  return s;
}

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const arr = (v) => (Array.isArray(v) ? v : []);
const norm = (s, max = MAX_TEXT) => cleanText(s, max).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function canonicalActor(name, actors) {
  const n = norm(name);
  return actors.find((a) => norm(a) === n) || null;
}

// Shared step checks for today's and the proposed process.
function normaliseSteps(rawSteps, actors, toolKey, errors, label, { min, max }) {
  const steps = arr(rawSteps).filter(isObj);
  if (steps.length < min) errors.push(`${label}: expected at least ${min} steps, got ${steps.length}`);
  if (steps.length > 16) errors.push(`${label}: too many steps (${steps.length})`);

  const seen = new Set();
  const out = [];
  steps.slice(0, Math.max(max, 1)).forEach((s, i) => {
    let id = cleanText(s.id, 12) || `S${i + 1}`;
    if (seen.has(id)) id = `${id}_${i + 1}`;
    seen.add(id);
    let actor = canonicalActor(s.actor, actors);
    if (!actor) {
      const name = cleanText(s.actor, 40);
      if (!name) {
        errors.push(`${label}: step ${id} has no actor`);
        return;
      }
      actors.push(name); // keep the step, add the missing lane
      actor = name;
    }
    const action = cleanText(s.action, 90);
    if (!action) errors.push(`${label}: step ${id} has no action`);
    const order = Number.isFinite(Number(s.order)) ? Math.max(1, Math.round(Number(s.order))) : i + 1;
    out.push({
      id,
      actor,
      action,
      [toolKey]: cleanText(s[toolKey], 32) || 'None',
      order,
      after: arr(s.after).map((a) => cleanText(String(a), 12)).filter(Boolean),
    });
  });

  // Dense order: 1, 2, 3 ... without gaps.
  const orders = [...new Set(out.map((s) => s.order))].sort((a, b) => a - b);
  out.forEach((s) => (s.order = orders.indexOf(s.order) + 1));

  // Keep only links to earlier steps that exist.
  const byId = new Map(out.map((s) => [s.id, s]));
  out.forEach((s) => {
    s.after = [...new Set(s.after)].filter((a) => byId.has(a) && byId.get(a).order < s.order);
  });

  out.sort((a, b) => a.order - b.order || actors.indexOf(a.actor) - actors.indexOf(b.actor));
  return out;
}

export function validateAnalysis(raw, { notes = '' } = {}) {
  const errors = [];
  if (!isObj(raw)) return { ok: false, errors: ['answer is not a JSON object'] };

  const actors = [];
  arr(raw.actors).forEach((a) => {
    const name = cleanText(a, 40);
    if (name && !actors.some((x) => norm(x) === norm(name))) actors.push(name);
  });
  if (actors.length < 2) errors.push('actors: expected at least 2 roles');

  const steps = normaliseSteps(raw.steps, actors, 'tool_today', errors, 'steps', { min: 4, max: 14 });
  const stepIds = new Set(steps.map((s) => s.id));

  const pains = arr(raw.pain_points).filter(isObj);
  const notesText = notes ? norm(notes, Infinity) : ''; // the notes are not capped, so late quotes are found too
  if (pains.length < 2) errors.push(`pain_points: expected at least 2, got ${pains.length}`);
  const pain_points = [];
  pains.slice(0, 10).forEach((p) => {
    const step_id = cleanText(p.step_id, 12);
    if (!stepIds.has(step_id)) {
      errors.push(`pain_points: step_id "${step_id}" does not match any step id`);
      return;
    }
    const impact = ['high', 'medium', 'low'].includes(p.impact) ? p.impact : 'medium';
    const quote = cleanText(p.evidence_quote, 200).replace(/^["'“‘]+|["'”’]+$/g, '');
    pain_points.push({
      id: '',
      step_id,
      description: cleanText(p.description, 220),
      impact,
      evidence_quote: quote,
      source: cleanText(p.source, 60),
      quote_found: notes ? notesText.includes(norm(quote)) : null,
    });
  });
  // Number pain points in process order so the diagram reads 1, 2, 3 from top to bottom.
  const stepRank = new Map(steps.map((s, i) => [s.id, i]));
  pain_points.sort((a, b) => stepRank.get(a.step_id) - stepRank.get(b.step_id));
  pain_points.forEach((p, i) => (p.id = `P${i + 1}`));

  const questions = arr(raw.follow_up_questions)
    .filter(isObj)
    .map((q) => ({ to: cleanText(q.to, 40), question: cleanText(q.question, 240) }))
    .filter((q) => q.question);
  if (questions.length < 3) errors.push(`follow_up_questions: expected 3 to 5, got ${questions.length}`);

  if (errors.length) return { ok: false, errors };

  // The solution step receives this normalised analysis, so it sees the new P1, P2 ids.
  return {
    ok: true,
    value: {
      process_name: cleanText(raw.process_name, 60) || 'Current process',
      summary: cleanText(raw.summary, 300),
      actors: actors.filter((a) => steps.some((s) => s.actor === a)),
      steps,
      pain_points,
      follow_up_questions: questions.slice(0, 5),
    },
  };
}

const IMPACTS = [0.25, 0.5, 1, 2, 3];
const CONFIDENCES = [0.5, 0.8, 1];
const nearest = (v, list) => list.reduce((best, x) => (Math.abs(x - v) < Math.abs(best - v) ? x : best), list[0]);

export function riceScore({ reach, impact, confidence, effort }) {
  return Math.round(((reach * impact * confidence) / effort) * 10) / 10;
}

export function validateSolution(raw, { analysis }) {
  const errors = [];
  if (!isObj(raw)) return { ok: false, errors: ['answer is not a JSON object'] };
  const painIds = new Set(analysis.pain_points.map((p) => p.id));

  const imps = arr(raw.improvements).filter(isObj);
  if (imps.length < 3) errors.push(`improvements: expected 4 to 6, got ${imps.length}`);
  const improvements = imps.slice(0, 6).map((m, i) => {
    let confidence = Number(m.confidence);
    if (confidence > 1) confidence = confidence / 100;
    const item = {
      id: `I${i + 1}`,
      title: cleanText(m.title, 70),
      what_changes: cleanText(m.what_changes, 260),
      tool: cleanText(m.tool, 40),
      pain_points_solved: [...new Set(arr(m.pain_points_solved).map((x) => cleanText(String(x), 8)))].filter((x) => painIds.has(x)),
      reach: Math.max(1, Math.round(Number(m.reach) || 0)),
      impact: nearest(Number(m.impact) || 1, IMPACTS),
      confidence: nearest(Number.isFinite(confidence) ? confidence : 0.8, CONFIDENCES),
      effort: Math.max(0.25, Math.round((Number(m.effort) || 1) * 4) / 4),
    };
    if (!item.title || !item.what_changes) errors.push(`improvements: item ${i + 1} is missing a title or description`);
    // Recalculate RICE in code instead of trusting the model's arithmetic.
    item.rice_score = riceScore(item);
    return item;
  });
  improvements.sort((a, b) => b.rice_score - a.rice_score);

  const actors = [...analysis.actors];
  const proposed_steps = normaliseSteps(raw.proposed_steps, actors, 'tool', errors, 'proposed_steps', { min: 4, max: 12 });
  // Put the "Automated flow" lane second, next to the lane that triggers it, so its links
  // do not cross every other lane in the diagram.
  const flowIndex = actors.findIndex((x) => /automated flow/i.test(x));
  if (flowIndex > 1) {
    actors.splice(1, 0, ...actors.splice(flowIndex, 1));
    proposed_steps.sort((x, y) => x.order - y.order || actors.indexOf(x.actor) - actors.indexOf(y.actor));
  }

  const est = isObj(raw.estimates) ? raw.estimates : {};
  const today = Math.max(0, Math.round(Number(est.manual_emails_today) || 0));
  const proposed = Math.max(0, Math.round(Number(est.manual_emails_proposed) || 0));
  if (!today) errors.push('estimates: manual_emails_today is missing');
  if (proposed > today) errors.push('estimates: manual_emails_proposed should not be higher than today');

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      improvements,
      proposed_actors: actors.filter((a) => proposed_steps.some((s) => s.actor === a)),
      proposed_steps,
      estimates: { manual_emails_today: today, manual_emails_proposed: proposed, basis: cleanText(est.basis, 240) },
      assumptions: arr(raw.assumptions).map((a) => cleanText(a, 200)).filter(Boolean).slice(0, 3),
    },
  };
}

export function validateNextSteps(raw) {
  const errors = [];
  if (!isObj(raw) || !isObj(raw.workshop) || !isObj(raw.summary)) {
    return { ok: false, errors: ['answer needs a workshop object and a summary object'] };
  }
  const w = raw.workshop;
  const agenda = arr(w.agenda)
    .filter(isObj)
    .slice(0, 8)
    .map((b) => ({
      minutes: Math.max(1, Math.round(Number(b.minutes) || 0)),
      title: cleanText(b.title, 60),
      activity: cleanText(b.activity, 240),
      output: cleanText(b.output, 160),
    }));
  if (agenda.length < 5) errors.push(`workshop.agenda: expected 6 or 7 blocks, got ${agenda.length}`);
  const total = agenda.reduce((sum, b) => sum + b.minutes, 0);
  if (agenda.length && total !== 90) {
    const diff = 90 - total;
    const last = agenda[agenda.length - 1];
    // Small timing slips are fixed on the last block. Larger ones trigger a retry.
    if (Math.abs(diff) <= 10 && last.minutes + diff >= 3) last.minutes += diff;
    else errors.push(`workshop.agenda: minutes add up to ${total}, not 90`);
  }

  const s = raw.summary;
  const pilot_plan = arr(s.pilot_plan).map((p) => cleanText(p, 160)).filter(Boolean).slice(0, 6);
  const success_measures = arr(s.success_measures)
    .filter(isObj)
    .map((m) => ({ measure: cleanText(m.measure, 90), today: cleanText(m.today, 60), target: cleanText(m.target, 60) }))
    .filter((m) => m.measure)
    .slice(0, 5);
  if (pilot_plan.length < 3) errors.push('summary.pilot_plan: expected 4 steps');
  if (success_measures.length < 3) errors.push('summary.success_measures: expected 3 measures');
  for (const key of ['headline', 'problem', 'solution']) {
    if (!cleanText(s[key])) errors.push(`summary.${key} is missing`);
  }

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      workshop: {
        title: cleanText(w.title, 80),
        goal: cleanText(w.goal, 220),
        participants: arr(w.participants).map((p) => cleanText(p, 40)).filter(Boolean).slice(0, 8),
        agenda,
      },
      summary: {
        headline: cleanText(s.headline, 140),
        problem: cleanText(s.problem, 320),
        solution: cleanText(s.solution, 320),
        pilot_plan,
        success_measures,
        decision_needed: cleanText(s.decision_needed, 220),
      },
    },
  };
}
