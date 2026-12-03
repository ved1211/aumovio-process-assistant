// Offline checks for the API: input limits, rate limit, JSON validation and the retry.
// Uses a fake Claude client, so no API key and no cost. Run: npm run test:api
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runPipeline, StageError } from '../api/_lib/pipeline.js';
import { validateAnalysis, validateSolution, validateNextSteps, cleanText } from '../api/_lib/validate.js';

const example = JSON.parse(readFileSync(new URL('../data/example-result.json', import.meta.url), 'utf8'));
const notes = readFileSync(new URL('../data/example-notes.txt', import.meta.url), 'utf8');
let passed = 0;
const ok = (name) => {
  passed++;
  console.log(`  ok  ${name}`);
};

// 1. Text cleaning removes em dashes
assert.equal(cleanText('Fast — and clear'), 'Fast, and clear');
ok('em dashes are removed from AI text');

// 2. The saved example passes its own validators
const a = validateAnalysis(example.analysis, { notes });
assert.ok(a.ok, JSON.stringify(a.errors));
const s = validateSolution(example.solution, { analysis: a.value });
assert.ok(s.ok, JSON.stringify(s.errors));
const n = validateNextSteps(example.next_steps);
assert.ok(n.ok, JSON.stringify(n.errors));
ok('saved example passes all three validators');
assert.ok(a.value.pain_points.every((p) => p.quote_found), 'every evidence quote must appear in the notes');
ok('every evidence quote in the example appears word for word in the notes');
const total = n.value.workshop.agenda.reduce((t, b) => t + b.minutes, 0);
assert.equal(total, 90);
ok('workshop agenda adds up to 90 minutes');

// 3. Pipeline: invalid JSON first, valid on retry
function fakeClient(answers) {
  const calls = [];
  return {
    calls,
    messages: {
      async create(params) {
        calls.push(params);
        const next = answers.shift();
        return { stop_reason: 'end_turn', content: [{ type: 'text', text: typeof next === 'string' ? next : JSON.stringify(next) }], usage: {} };
      },
    },
  };
}
const raw = JSON.parse(readFileSync(new URL('../data/example-result.raw.json', import.meta.url), 'utf8'));
const client = fakeClient(['{not json', raw.analysis, raw.solution, raw.next_steps]);
const events = [];
const result = await runPipeline(notes, { client, onEvent: (e) => events.push(e) });
assert.equal(client.calls.length, 4);
assert.match(client.calls[1].messages[0].content, /Return valid JSON only/);
assert.ok(events.some((e) => e.type === 'stage' && e.status === 'retrying'));
assert.equal(result.meta.attempts.analysis, 2);
assert.equal(result.next_steps.works_council_note.includes('Betriebsrat'), true);
ok('invalid JSON triggers exactly one retry with the reminder');

// 4. Pipeline: two bad answers -> friendly error
try {
  await runPipeline(notes, { client: fakeClient(['nope', '{"actors": []}']) });
  assert.fail('should throw');
} catch (err) {
  assert.ok(err instanceof StageError);
  assert.equal(err.code, 'invalid_json');
  assert.equal(err.stage, 'analysis');
}
ok('second invalid answer stops with a friendly invalid_json error');

// 5. Each call uses a JSON schema and its own system prompt
assert.ok(client.calls.every((c) => c.output_config?.format?.type === 'json_schema'));
assert.equal(new Set(client.calls.map((c) => c.system)).size, 3);
assert.ok(client.calls.every((c) => c.model === 'claude-haiku-5-5'));
ok('three different system prompts, all with a JSON schema, model claude-haiku-5-5');

// 6. Endpoint: limits and errors (no network needed for these paths)
const { POST } = await import('../api/analyze.js');
const req = (body, headers = {}) =>
  new Request('https://example.test/api/analyze', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-real-ip': '203.0.113.7', ...headers },
    body: JSON.stringify(body),
  });

delete process.env.ANTHROPIC_API_KEY;
let res = await POST(req({ notes }));
assert.equal(res.status, 503);
ok('no API key: 503 with a friendly message');

process.env.ANTHROPIC_API_KEY = 'test-placeholder';
res = await POST(req({ notes: 'x'.repeat(4001) }));
assert.equal(res.status, 413);
assert.match((await res.json()).message, /limit is 4,000/);
ok('more than 4,000 characters: 413 with a friendly message');

res = await POST(req({ notes }, { origin: 'https://evil.example' }));
assert.equal(res.status, 403);
ok('cross-site request: 403');

// Rate limit: 5 runs allowed, the 6th is refused. The pipeline is stubbed by a short body
// check first, so we only count requests here.
const { checkRateLimit } = await import('../api/_lib/ratelimit.js');
const results = [];
for (let i = 0; i < 6; i++) results.push((await checkRateLimit('198.51.100.9')).allowed);
assert.deepEqual(results, [true, true, true, true, true, false]);
ok('rate limit: 5 runs per hour per IP, the 6th is refused (in-memory fallback)');

console.log(`\n${passed} checks passed`);
