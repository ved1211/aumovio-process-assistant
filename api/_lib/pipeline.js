// The live AI pipeline: three Claude calls in sequence (analysis, solution, next steps).
// Each call uses its own system prompt and a JSON schema. Each answer is validated;
// if it fails, the call is retried once with a short "return valid JSON only" reminder.

import Anthropic from '@anthropic-ai/sdk';
import {
  SYSTEM_PROMPTS,
  SCHEMAS,
  WORKS_COUNCIL_LINE,
  analysisUserMessage,
  solutionUserMessage,
  nextStepsUserMessage,
} from './prompts.js';
import { validateAnalysis, validateSolution, validateNextSteps } from './validate.js';
import { DIRECT_MODEL } from './provider.js';

export const MODEL = DIRECT_MODEL;
export const MAX_CHARS = 4000;
const CALL_TIMEOUT_MS = 26_000;

export class StageError extends Error {
  constructor(code, stage, message) {
    super(message);
    this.code = code;
    this.stage = stage;
  }
}

const FRIENDLY = {
  invalid_json: 'The AI answer did not have the expected structure, even after a retry.',
  timeout: 'The AI took too long to answer.',
  busy: 'The AI service is busy right now.',
  budget: 'The live demo has used up its AI budget for now.',
  refusal: 'The AI declined to process these notes.',
  config: 'Live mode is not set up correctly on the server.',
  upstream: 'The AI service returned an error.',
  aborted: 'The run was stopped.',
};

function mapSdkError(err, stage) {
  if (err instanceof StageError) return err;
  if (err instanceof Anthropic.APIUserAbortError) return new StageError('aborted', stage, FRIENDLY.aborted);
  if (err instanceof Anthropic.APIConnectionTimeoutError) return new StageError('timeout', stage, FRIENDLY.timeout);
  if (err instanceof Anthropic.APIError && err.status === 402) return new StageError('budget', stage, FRIENDLY.budget);
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    return new StageError('config', stage, FRIENDLY.config);
  }
  if (err instanceof Anthropic.RateLimitError || err instanceof Anthropic.InternalServerError) {
    return new StageError('busy', stage, FRIENDLY.busy);
  }
  if (err instanceof Anthropic.APIConnectionError) return new StageError('upstream', stage, FRIENDLY.upstream);
  if (err instanceof Anthropic.APIError) return new StageError('upstream', stage, FRIENDLY.upstream);
  return new StageError('upstream', stage, FRIENDLY.upstream);
}

async function callStage(client, stage, userMessage, validate, context, { signal, onEvent, model }) {
  let problems = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    if (attempt === 2) onEvent({ type: 'stage', stage, status: 'retrying' });
    const content =
      attempt === 1
        ? userMessage
        : `${userMessage}\n\nYour previous answer could not be used: ${problems.slice(0, 6).join('; ')}. Return valid JSON only, in exactly the requested shape.`;

    let response;
    try {
      response = await client.messages.create(
        {
          model,
          max_tokens: 12000,
          system: SYSTEM_PROMPTS[stage],
          messages: [{ role: 'user', content }],
          output_config: {
            effort: 'low',
            format: { type: 'json_schema', schema: SCHEMAS[stage] },
          },
        },
        { signal, timeout: CALL_TIMEOUT_MS }
      );
    } catch (err) {
      throw mapSdkError(err, stage);
    }

    if (response.stop_reason === 'refusal') throw new StageError('refusal', stage, FRIENDLY.refusal);
    if (response.stop_reason === 'max_tokens') {
      problems = ['the answer was cut off because it was too long, keep it shorter'];
      continue;
    }

    const text = response.content
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('');

    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      problems = ['the answer was not valid JSON'];
      continue;
    }

    const result = validate(parsed, context);
    if (result.ok) return { value: result.value, attempts: attempt, usage: response.usage };
    problems = result.errors;
  }
  throw new StageError('invalid_json', stage, FRIENDLY.invalid_json);
}

/**
 * Runs the three steps in sequence and reports progress through onEvent:
 *   { type: 'stage', stage, status: 'running' | 'retrying' }
 *   { type: 'result', stage, data }
 *   { type: 'done', meta }
 * Throws StageError on failure.
 */
export async function runPipeline(notes, { onEvent = () => {}, signal, client, model = MODEL, provider = 'anthropic' } = {}) {
  client ??= new Anthropic({ maxRetries: 1 });
  const opts = { signal, onEvent, model };
  const started = Date.now();
  const attempts = {};

  onEvent({ type: 'stage', stage: 'analysis', status: 'running' });
  const a = await callStage(client, 'analysis', analysisUserMessage(notes), validateAnalysis, { notes }, opts);
  attempts.analysis = a.attempts;
  onEvent({ type: 'result', stage: 'analysis', data: a.value });

  onEvent({ type: 'stage', stage: 'solution', status: 'running' });
  const s = await callStage(client, 'solution', solutionUserMessage(notes, a.value), validateSolution, { analysis: a.value }, opts);
  attempts.solution = s.attempts;
  onEvent({ type: 'result', stage: 'solution', data: s.value });

  onEvent({ type: 'stage', stage: 'next_steps', status: 'running' });
  const n = await callStage(client, 'next_steps', nextStepsUserMessage(notes, a.value, s.value), validateNextSteps, {}, opts);
  attempts.next_steps = n.attempts;
  n.value.works_council_note = WORKS_COUNCIL_LINE;
  onEvent({ type: 'result', stage: 'next_steps', data: n.value });

  const meta = { model, provider, generated_at: new Date().toISOString(), duration_ms: Date.now() - started, attempts };
  onEvent({ type: 'done', meta });
  return { analysis: a.value, solution: s.value, next_steps: n.value, meta };
}
