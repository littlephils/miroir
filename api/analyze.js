// Vercel serverless function — proxies skin-analysis requests to the
// Anthropic API with the API key held server-side. The browser calls
// /api/analyze (same-origin), so the key is never shipped to the client.
//
// Per-IP rate limiting protects against runaway billing. It uses a durable
// store (Upstash Redis / Vercel KV) when configured via env vars, and falls
// back to a best-effort in-memory limiter otherwise. No npm dependencies.

const PER_MIN = Number(process.env.RATE_LIMIT_PER_MINUTE || 6)
const PER_DAY = Number(process.env.RATE_LIMIT_PER_DAY || 60)

// Works with both direct Upstash and Vercel KV (same REST API underneath).
const KV_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL
const KV_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN

// In-memory fallback. Only persists within a warm instance — best-effort,
// but still stops button-mashing and simple loops when KV isn't set up.
const memStore = new Map() // key -> { count, reset }

function memCount(key, windowSec) {
  const now = Date.now()
  if (memStore.size > 5000) {
    for (const [k, v] of memStore) if (now > v.reset) memStore.delete(k)
  }
  let entry = memStore.get(key)
  if (!entry || now > entry.reset) {
    entry = { count: 0, reset: now + windowSec * 1000 }
    memStore.set(key, entry)
  }
  entry.count += 1
  return entry.count
}

// Increment a counter with a fixed expiry window; returns the new count.
async function kvCount(key, windowSec) {
  const res = await fetch(`${KV_URL}/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${KV_TOKEN}` },
    body: JSON.stringify([
      ['INCR', key],
      ['EXPIRE', key, windowSec, 'NX'], // set TTL only on first hit
    ]),
  })
  if (!res.ok) throw new Error(`KV error ${res.status}`)
  const data = await res.json()
  return data[0].result
}

async function count(key, windowSec) {
  if (KV_URL && KV_TOKEN) {
    try {
      return await kvCount(key, windowSec)
    } catch {
      // KV unreachable — degrade to in-memory rather than failing open.
    }
  }
  return memCount(key, windowSec)
}

async function rateLimit(ip) {
  const windows = [
    { name: 'min', limit: PER_MIN, sec: 60 },
    { name: 'day', limit: PER_DAY, sec: 86400 },
  ]
  for (const w of windows) {
    const n = await count(`rl:${w.name}:${ip}`, w.sec)
    if (n > w.limit) return { ok: false, retryAfter: w.sec }
  }
  return { ok: true }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: { message: 'Method not allowed' } })
    return
  }

  // Enforce the limit before doing anything that costs money.
  const ip =
    (req.headers['x-forwarded-for'] || '').split(',')[0].trim() ||
    req.headers['x-real-ip'] ||
    'unknown'
  const limit = await rateLimit(ip)
  if (!limit.ok) {
    res.setHeader('Retry-After', String(limit.retryAfter))
    res.status(429).json({
      error: { message: 'Too many requests. Please wait a bit and try again.' },
    })
    return
  }

  const apiKey = process.env.ANTHROPIC_API_KEY
  if (!apiKey) {
    res.status(500).json({ error: { message: 'Server is missing ANTHROPIC_API_KEY.' } })
    return
  }

  try {
    const body = typeof req.body === 'string' ? req.body : JSON.stringify(req.body)
    const upstream = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body,
    })
    const data = await upstream.json()
    res.status(upstream.status).json(data)
  } catch (err) {
    res.status(502).json({ error: { message: err.message || 'Upstream request failed.' } })
  }
}
