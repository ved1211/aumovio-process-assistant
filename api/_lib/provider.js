// Decides how live mode reaches Claude Haiku 5.5. With none of these set, live mode is off
// and the page shows only the saved example (this is how the public demo runs, at no cost).
//
// 1. ANTHROPIC_API_KEY: call the Anthropic API directly (model claude-haiku-5-5).
// 2. AI_GATEWAY_API_KEY, or USE_AI_GATEWAY=1 on Vercel: call Claude through Vercel AI Gateway
//    (model anthropic/claude-haiku-5.5). USE_AI_GATEWAY=1 signs in with the project's own
//    Vercel OIDC token, so no key is needed. Claude models need purchased gateway credit;
//    the free tier does not include them. When the credit is used up, the gateway answers
//    402 and the page offers the saved example instead.
// LIVE_MODE=off switches live runs off in all cases.

import Anthropic from '@anthropic-ai/sdk';

export const DIRECT_MODEL = 'claude-haiku-5-5';
export const GATEWAY_MODEL = 'anthropic/claude-haiku-5.5';
export const GATEWAY_URL = 'https://ai-gateway.vercel.sh';

export function resolveProvider(request) {
  if ((process.env.LIVE_MODE || '').toLowerCase() === 'off') return null;
  if (process.env.ANTHROPIC_API_KEY) return { kind: 'anthropic', model: DIRECT_MODEL };
  if (!process.env.AI_GATEWAY_API_KEY && process.env.USE_AI_GATEWAY !== '1') return null;
  const token =
    process.env.AI_GATEWAY_API_KEY ||
    request?.headers?.get?.('x-vercel-oidc-token') ||
    process.env.VERCEL_OIDC_TOKEN;
  if (token) return { kind: 'gateway', model: GATEWAY_MODEL, token };
  return null;
}

export function createClient(provider) {
  if (provider.kind === 'anthropic') return new Anthropic({ maxRetries: 1 });
  return new Anthropic({ apiKey: null, authToken: provider.token, baseURL: GATEWAY_URL, maxRetries: 1 });
}
