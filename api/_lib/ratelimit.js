// Rate limit: max 5 live runs per IP per hour, plus a daily cap for all visitors together.
// Uses Upstash Redis (REST) when UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN are set
// (or KV_REST_API_URL and KV_REST_API_TOKEN, the names the Vercel Marketplace integration uses).
// Otherwise it falls back to an in-memory counter. That fallback is per server instance and
// resets on a cold start, so it is a soft limit only (see README).
// IP addresses are hashed before they are stored.

export const RUNS_PER_HOUR = 5;
const WINDOW_SECONDS = 3600;
const DAY_SECONDS = 86400;

const memory = new Map();

async function hashIp(ip) {
  const data = new TextEncoder().encode(`aumovio-process-assistant:${ip}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest).slice(0, 12), (b) => b.toString(16).padStart(2, '0')).join('');
}

function upstashConfig() {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  return url && token ? { url, token } : null;
}

async function upstash(commands) {
  const { url, token } = upstashConfig();
  const res = await fetch(`${url.replace(/\/$/, '')}/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(commands),
    signal: AbortSignal.timeout(3000),
  });
  if (!res.ok) throw new Error(`Upstash ${res.status}`);
  const out = await res.json();
  return out.map((r) => r.result);
}

function memoryCount(key, windowSeconds) {
  const now = Date.now();
  let entry = memory.get(key);
  if (!entry || entry.reset <= now) {
    entry = { count: 0, reset: now + windowSeconds * 1000 };
    memory.set(key, entry);
  }
  entry.count += 1;
  if (memory.size > 5000) {
    for (const [k, v] of memory) if (v.reset <= now) memory.delete(k);
  }
  return { count: entry.count, ttl: Math.ceil((entry.reset - now) / 1000) };
}

export async function checkRateLimit(ip) {
  const dailyLimit = Number(process.env.DAILY_RUN_LIMIT) || 200;
  const ipKey = `rl:ip:${await hashIp(ip || 'unknown')}`;
  const dayKey = `rl:day:${new Date().toISOString().slice(0, 10)}`;

  if (upstashConfig()) {
    try {
      const [, ipCount, ipTtl, , dayCount] = await upstash([
        ['SET', ipKey, '0', 'EX', String(WINDOW_SECONDS), 'NX'],
        ['INCR', ipKey],
        ['TTL', ipKey],
        ['SET', dayKey, '0', 'EX', String(DAY_SECONDS), 'NX'],
        ['INCR', dayKey],
      ]);
      return {
        allowed: ipCount <= RUNS_PER_HOUR && dayCount <= dailyLimit,
        reason: ipCount > RUNS_PER_HOUR ? 'ip' : dayCount > dailyLimit ? 'daily' : null,
        retryAfter: ipTtl > 0 ? ipTtl : WINDOW_SECONDS,
        store: 'upstash',
      };
    } catch {
      // Redis unreachable: fall through to the in-memory limit instead of failing the run.
    }
  }

  const ipResult = memoryCount(ipKey, WINDOW_SECONDS);
  const dayResult = memoryCount(dayKey, DAY_SECONDS);
  return {
    allowed: ipResult.count <= RUNS_PER_HOUR && dayResult.count <= dailyLimit,
    reason: ipResult.count > RUNS_PER_HOUR ? 'ip' : dayResult.count > dailyLimit ? 'daily' : null,
    retryAfter: ipResult.ttl,
    store: 'memory',
  };
}
