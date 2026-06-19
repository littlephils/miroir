# MIROIR

A single-page skin-analysis web app. Upload a face photo (or use your camera)
and Claude returns a structured, ingredient-based skincare reading.

Built with **Vite + React**, styled to a fixed visual design, with a **Vercel
serverless function** proxying the **Anthropic API** so the API key stays
server-side and is never shipped to the browser.

## How it works

```
Browser ──POST /api/analyze──▶ Serverless function ──▶ Anthropic API
  (downscaled JPEG,              (injects ANTHROPIC_API_KEY,
   same-origin, no key)           per-IP rate limit, then forwards)
```

- **Upload / camera** → the image is downscaled to ≤1568px JPEG client-side
  (keeps payloads small, stays under the API's image-size limit).
- **`POST /api/analyze`** → same-origin call. In production this is
  [`api/analyze.js`](api/analyze.js); in local dev a Vite middleware mirrors it
  (see [`vite.config.js`](vite.config.js)). Either way the key never reaches the
  client.
- **Model:** `claude-haiku-4-5` vision call. A safety system prompt keeps
  recommendations conservative and advises consulting a dermatologist; the UI
  shows an informational-only disclaimer.

## Local development

```bash
bun install            # or npm install
cp .env.example .env.local
# edit .env.local → set ANTHROPIC_API_KEY=sk-ant-...
bun run dev            # http://localhost:5173
```

The dev server reads `ANTHROPIC_API_KEY` from `.env.local` and proxies
`/api/analyze` to Anthropic for you. `.env.local` is gitignored — never commit it.

## Deploy to Vercel

1. **Import** this repo in the Vercel dashboard (**Add New → Project**). Vercel
   auto-detects Vite (builds to `dist`) and registers `api/analyze.js` as a
   function — no config needed.
2. **Environment Variables** (Settings → Environment Variables):

   | Name | Required | Notes |
   |------|----------|-------|
   | `ANTHROPIC_API_KEY` | **Yes** | Your Anthropic key. Without it the function returns 500. Set for Production (+ Preview). |
   | `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | No | Durable rate limiting across instances. Vercel KV's `KV_REST_API_URL` / `KV_REST_API_TOKEN` also work. |
   | `RATE_LIMIT_PER_MINUTE` | No | Default `6`. |
   | `RATE_LIMIT_PER_DAY` | No | Default `60`. |

3. **Deploy.**

## Rate limiting

`api/analyze.js` enforces a per-IP limit (default **6/min**, **60/day**) *before*
any Anthropic call, to cap runaway billing on the public endpoint. It uses
Upstash Redis / Vercel KV when configured, and a best-effort in-memory limiter
otherwise. Over the limit returns `429` with `Retry-After`.

## Project structure

```
api/analyze.js     Vercel serverless function (proxy + rate limit)
src/App.jsx        App: upload, camera, loading, results screens
src/index.css      All visual styling
vite.config.js     Vite config + dev middleware mirroring /api/analyze
.env.example       Required/optional environment variables
```

## Privacy

Photos are analyzed on request and never stored. The recommendations are for
informational purposes only and are not a substitute for professional
dermatological advice.
