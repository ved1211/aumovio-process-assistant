# From interview to automation

A working AI prototype by Ved Gawade for the AUMOVIO Internship - Digital Projects (REF82110H).

It turns stakeholder interview notes into four things:

1. A process analysis: steps, handoffs and pain points, each backed by a quote from the notes.
2. A swimlane map of the process today and the proposed process.
3. Four to six Microsoft 365 improvements, ranked with RICE.
4. A 90 minute workshop agenda and a one-slide summary for a decision.

The example uses three fictional interviews about intern onboarding. No internal AUMOVIO information is used.

**Public demo: live mode is off.** The public demo shows a saved example and costs nothing to run. Live mode, the code that calls Claude Haiku 5.5 for new notes, is fully built and tested offline, and switches on as soon as a key is set (see below).

## How it works

- `index.html`, `css/` and `js/` are a static page with no build step.
- `api/analyze.js` is a Vercel Node function. It calls the Anthropic Messages API three times in sequence (analysis, solution, next steps). Each call has its own system prompt and a strict JSON schema.
- Every answer is checked in code (`api/_lib/validate.js`). RICE scores are recalculated, quotes are checked against the notes, and the agenda must add up to 90 minutes. If a check fails, the call is retried once with a "return valid JSON only" reminder. If that also fails, the page shows a friendly error and offers the example.
- Results stream to the page as NDJSON, so each step shows its own loading state. The page inserts AI output as text only, never as HTML.
- The API key stays on the server. It is never sent to the browser.

## Run it locally

Requires Node 20 or newer.

```bash
npm install
npm run dev
```

Then open http://localhost:4173. The example works without a key.

For live runs, create `.env.local` (it is git-ignored) with:

```
ANTHROPIC_API_KEY=your key
```

`GET /api/analyze` returns `{ "live": true }` or `{ "live": false }`. The page uses it to show or hide "Run live".

The local server reads `.env.local`, serves the page with the same headers as `vercel.json`, and runs `/api/analyze` the way Vercel does.

Offline checks for the validation, retry and rate limit code (no API calls):

```bash
npm run test:api
```

## Deploy on Vercel

1. Import the GitHub repo into Vercel. No framework preset, no build command, output directory is the repo root.
2. Add the environment variables below under Project Settings, Environment Variables.
3. Deploy.

| Variable | Required | What it does |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | For live runs | Key for the Anthropic API (model `claude-haiku-5-5`). With no provider set, live mode is off and the page shows only the example. |
| `AI_GATEWAY_API_KEY` | Alternative | Calls Claude through Vercel AI Gateway (model `anthropic/claude-haiku-5.5`) instead. |
| `USE_AI_GATEWAY` | Alternative | Set to `1` to use Vercel AI Gateway with the project's own OIDC token, so no key is needed. Claude models need purchased gateway credit; the gateway's free tier does not include them. |
| `LIVE_MODE` | No | Set to `off` to switch live runs off even when a key is set. |
| `UPSTASH_REDIS_REST_URL` | Recommended | Upstash Redis REST URL for the rate limit. |
| `UPSTASH_REDIS_REST_TOKEN` | Recommended | Upstash Redis REST token. |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | Alternative | Set automatically if you add Upstash through the Vercel Marketplace. Used when the two variables above are missing. |
| `DAILY_RUN_LIMIT` | No | Cap on live runs per day across all visitors. Default 50. |

**Rate limit.** Each visitor gets 5 live runs per hour. IP addresses are hashed before they are stored. With the two Upstash variables set, the limit is shared across all server instances. Without them, the function falls back to an in-memory counter. That counter resets when an instance restarts and is not shared between instances, so it only slows down casual misuse. Set up Upstash (the free tier is enough) before you share the link widely. The response header `X-RateLimit-Store` shows which store is active.

**Spending limit.** Before switching live mode on, set a monthly spending limit in the Anthropic Console (or a budget in Vercel AI Gateway) and leave auto-reload off. One run is three Claude Haiku 5.5 calls and costs well under 1 cent. The rate limit protects against casual misuse, not against a determined attacker. When prepaid credit runs out, live runs stop with a friendly message and the page offers the example.

## Example mode

"Run the example" plays back `data/example-result.json` over about 6 seconds.

How the saved example was made: the public demo has no paid API access, so the example was not produced by an API call. Claude (Opus 5.5, in Claude Code) wrote the three answers from the same three system prompts and user messages that live mode sends, in the same order, each step using the validated output of the step before. The answers then went through the same validators as live answers (`api/_lib/validate.js`), and were read by hand. The unedited answers are in `data/example-result.raw.json`. No hand edits were needed (`meta.hand_edits` is empty). The page says this in one line next to the result.

To make a new example with a live run:

```bash
# with ANTHROPIC_API_KEY in your shell or in .env.local
npm run example

# or against a deployed site
node scripts/generate-example.mjs --endpoint https://your-site.vercel.app/api/analyze
```

This writes `data/example-result.raw.json`. Read it, fix anything wrong, copy it to `data/example-result.json`, note your edits in `meta.hand_edits`, then run `npm run test:api`.

## Test switches

- `?intro=full` always plays the glass shatter.
- `?intro=lite` always uses the still fallback.
- `?intro=reset` shows the intro again, as on a first visit.

The intro shows once per browser tab session. It switches to the still fallback on its own when the device reports reduced motion, 4 GB of memory or less, 4 CPU cores or less, or when the first 10 frames average more than 22 ms.

## Privacy and assets

- No analytics, no cookies, no tracking, no external images.
- Fonts are Space Grotesk and Inter from Google Fonts (SIL Open Font License). They are self-hosted in `fonts/` so that the page makes no requests to third parties.
- The notes a visitor types are sent to the Anthropic API for the live run and are not stored by this app.

## Project layout

```
index.html            page
css/styles.css        all styles, including dark mode and print
js/app.js             page logic, example playback, live streaming
js/swimlane.js        swimlane SVG and the stacked list for phones
js/glass.js           glass shatter intro
api/analyze.js        Vercel function
api/_lib/             prompts, schemas, validation, pipeline, rate limit
data/                 example notes and the saved example result
scripts/              dev server, example generator, offline checks
assets/               link preview image and icons
```
