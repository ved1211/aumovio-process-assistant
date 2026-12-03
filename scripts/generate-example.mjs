// Runs the real AI pipeline once on the three example interviews and saves the raw output.
//
//   Local (needs ANTHROPIC_API_KEY, AI_GATEWAY_API_KEY or VERCEL_OIDC_TOKEN in the environment
//   or in .env.local; `vercel env pull` writes a fresh VERCEL_OIDC_TOKEN):
//     node scripts/generate-example.mjs
//   Against a deployed site (the key stays on Vercel):
//     node scripts/generate-example.mjs --endpoint https://your-site.vercel.app/api/analyze
//
// Output: data/example-result.raw.json (unedited). After checking it by hand, copy it to
// data/example-result.json and record every manual change in meta.hand_edits.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const notes = readFileSync(new URL('data/example-notes.txt', root), 'utf8').trim();
const endpointIndex = process.argv.indexOf('--endpoint');
const endpoint = endpointIndex > -1 ? process.argv[endpointIndex + 1] : null;

async function runRemote(url) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ notes }),
  });
  if (!res.ok) throw new Error(`${res.status}: ${await res.text()}`);
  const out = {};
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of res.body) {
    buffer += decoder.decode(chunk, { stream: true });
    let i;
    while ((i = buffer.indexOf('\n')) > -1) {
      const line = buffer.slice(0, i).trim();
      buffer = buffer.slice(i + 1);
      if (!line) continue;
      const event = JSON.parse(line);
      console.log(new Date().toISOString().slice(11, 19), event.type, event.stage || '', event.status || '');
      if (event.type === 'result') out[event.stage] = event.data;
      if (event.type === 'done') out.meta = event.meta;
      if (event.type === 'error') throw new Error(`${event.stage}: ${event.code} ${event.message}`);
    }
  }
  return out;
}

async function runLocal() {
  if (existsSync(new URL('.env.local', root))) {
    for (const line of readFileSync(new URL('.env.local', root), 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  }
  const { resolveProvider, createClient } = await import('../api/_lib/provider.js');
  const provider = resolveProvider(null);
  if (!provider) throw new Error('No ANTHROPIC_API_KEY, AI_GATEWAY_API_KEY or VERCEL_OIDC_TOKEN (environment or .env.local).');
  console.log(`Using ${provider.kind} (${provider.model})`);
  const { runPipeline } = await import('../api/_lib/pipeline.js');
  return runPipeline(notes, {
    client: createClient(provider),
    model: provider.model,
    provider: provider.kind,
    onEvent: (e) => console.log(new Date().toISOString().slice(11, 19), e.type, e.stage || '', e.status || ''),
  });
}

const result = endpoint ? await runRemote(endpoint) : await runLocal();
const output = {
  meta: { ...result.meta, source: endpoint ? 'deployed /api/analyze' : 'local pipeline' },
  notes,
  analysis: result.analysis,
  solution: result.solution,
  next_steps: result.next_steps,
};
writeFileSync(new URL('data/example-result.raw.json', root), JSON.stringify(output, null, 2) + '\n');
console.log('\nSaved data/example-result.raw.json');
