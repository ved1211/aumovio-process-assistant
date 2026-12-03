// POST /api/analyze
// Body: { "notes": "..." }  (max 4,000 characters)
// Response: newline-delimited JSON (one event per line), so the page can show each step
// as soon as it is ready. Errors before the run starts are plain JSON with a status code.

import { runPipeline, MAX_CHARS, StageError } from './_lib/pipeline.js';
import { checkRateLimit } from './_lib/ratelimit.js';
import { resolveProvider, createClient } from './_lib/provider.js';

const MESSAGES = {
  rate_limited: 'You have reached the limit of 5 live runs per hour. Try the example in the meantime.',
  daily_limit: 'The live demo has reached its daily limit. Try the example in the meantime.',
  not_configured: 'Live mode is not switched on right now. The example still works.',
  empty: 'Please add some interview notes first.',
  too_short: 'Please add a bit more detail. A few sentences per interview work best.',
  bad_request: 'The request could not be read. Please reload the page and try again.',
  forbidden: 'This endpoint only accepts requests from the prototype page.',
};

function json(status, body, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
  });
}

function clientIp(request) {
  const real = request.headers.get('x-real-ip');
  if (real) return real.trim();
  const fwd = request.headers.get('x-forwarded-for');
  return fwd ? fwd.split(',')[0].trim() : 'unknown';
}

function sameOrigin(request) {
  const origin = request.headers.get('origin');
  if (!origin) return true; // non-browser clients; still rate limited
  try {
    const host = request.headers.get('x-forwarded-host') || request.headers.get('host');
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

// GET /api/analyze tells the page whether live runs are switched on.
export function GET(request) {
  return json(200, { live: Boolean(resolveProvider(request)) });
}

export async function POST(request) {
  if (!sameOrigin(request)) return json(403, { error: 'forbidden', message: MESSAGES.forbidden });
  const provider = resolveProvider(request);
  if (!provider) return json(503, { error: 'not_configured', message: MESSAGES.not_configured });

  const length = Number(request.headers.get('content-length') || 0);
  if (length > 32_000) return tooLong(length);

  let body;
  try {
    body = await request.json();
  } catch {
    return json(400, { error: 'bad_request', message: MESSAGES.bad_request });
  }

  const notes = typeof body?.notes === 'string' ? body.notes.replace(/\r\n/g, '\n').trim() : '';
  if (!notes) return json(400, { error: 'empty', message: MESSAGES.empty });
  if (notes.length > MAX_CHARS) return tooLong(notes.length);
  if (notes.length < 120) return json(400, { error: 'too_short', message: MESSAGES.too_short });

  const limit = await checkRateLimit(clientIp(request));
  if (!limit.allowed) {
    const code = limit.reason === 'daily' ? 'daily_limit' : 'rate_limited';
    return json(429, { error: code, message: MESSAGES[code] }, { 'Retry-After': String(limit.retryAfter) });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event) => {
        try {
          controller.enqueue(encoder.encode(JSON.stringify(event) + '\n'));
        } catch {
          // client went away
        }
      };
      try {
        await runPipeline(notes, {
          onEvent: send,
          signal: request.signal,
          client: createClient(provider),
          model: provider.model,
          provider: provider.kind,
        });
      } catch (err) {
        const e = err instanceof StageError ? err : new StageError('upstream', null, 'Something went wrong on the server.');
        if (!(err instanceof StageError)) console.error('analyze: unexpected error', err);
        send({ type: 'error', stage: e.stage, code: e.code, message: e.message });
      } finally {
        try {
          controller.close();
        } catch {
          // already closed
        }
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no',
      'X-RateLimit-Store': limit.store,
    },
  });
}

function tooLong(count) {
  return json(413, {
    error: 'too_long',
    message: `Your notes have ${count.toLocaleString('en-US')} characters. The limit is 4,000. Please shorten them and try again.`,
  });
}
