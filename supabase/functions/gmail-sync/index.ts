import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const blockedSenders = ['naukri.com', 'jobs2web.com', 'indeed.com', 'cutshort.io', 'substack.com', 'icici.bank.in', 'leetcode.com', 'quora.com', 'supabase.com']
const noisySubjects = ['new job opportunities', 'jobs matching your search', 'job alert', 'jobs for you', 'recommended jobs', 'new jobs posted']
const allowedStatuses = new Set(['applied', 'in_progress', 'rejected', 'selected'])
const retryableGeminiStatuses = new Set([429, 500, 502, 503, 504])
const MAX_SYNC_MS = 90_000
const MAX_HTTP_REQUEST_MS = 15_000

class GeminiApiError extends Error {
  status: number
  retryAfter: string | null

  constructor(status: number, retryAfter: string | null) {
    super(`Gemini returned HTTP ${status}`)
    this.status = status
    this.retryAfter = retryAfter
  }
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
}

async function fetchWithTimeout(input: RequestInfo | URL, init: RequestInit = {}, timeoutMs = MAX_HTTP_REQUEST_MS) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new DOMException('Request timed out', 'TimeoutError')), timeoutMs)
  try {
    const response = await fetch(input, { ...init, signal: controller.signal })
    const clearTimer = () => clearTimeout(timer)
    for (const method of ['arrayBuffer', 'blob', 'formData', 'json', 'text'] as const) {
      const consume = response[method].bind(response)
      Object.defineProperty(response, method, {
        configurable: true,
        value: async (...args: Parameters<Response[typeof method]>) => {
          try { return await consume(...args) } finally { clearTimer() }
        },
      })
    }
    return response
  } catch (error) {
    clearTimeout(timer)
    throw error
  }
}

function bytesToBase64(bytes: Uint8Array) {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}
function base64ToBytes(value: string) {
  return Uint8Array.from(atob(value), char => char.charCodeAt(0))
}

async function encryptionKey() {
  const raw = Deno.env.get('TOKEN_ENCRYPTION_KEY')
  if (!raw) throw new Error('TOKEN_ENCRYPTION_KEY is not configured')
  const keyBytes = base64ToBytes(raw)
  if (keyBytes.length !== 32) throw new Error('TOKEN_ENCRYPTION_KEY must be base64 for exactly 32 random bytes')
  return crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

async function encryptToken(token: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await encryptionKey(), new TextEncoder().encode(token))
  return `${bytesToBase64(iv)}.${bytesToBase64(new Uint8Array(encrypted))}`
}

async function decryptToken(value: string) {
  const [ivText, encryptedText] = value.split('.')
  if (!ivText || !encryptedText) throw new Error('Stored Google token has an invalid format')
  const decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: base64ToBytes(ivText) }, await encryptionKey(), base64ToBytes(encryptedText))
  return new TextDecoder().decode(decrypted)
}

async function classify(subject: string, snippet: string, from: string, timeoutMs: number) {
  const apiKey = Deno.env.get('GEMINI_API_KEY')
  if (!apiKey) throw new Error('GEMINI_API_KEY is not configured')
  const prompt = `Classify whether this email is about a job application the recipient personally submitted. Never treat job alerts, newsletters, recommendations, or marketing as relevant.\nSubject: ${subject}\nSender: ${from}\nSnippet: ${snippet}\nReturn only JSON. If irrelevant: {"relevant":false}. If relevant: {"relevant":true,"company":"name","role":"title or empty string","status":"applied|in_progress|rejected|selected"}. Use applied for receipt, in_progress for interview or assessment, rejected for rejection, selected for an offer.`
  const response = await fetchWithTimeout(`https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json' } }),
  }, timeoutMs)
  if (!response.ok) {
    const error = new GeminiApiError(response.status, response.headers.get('Retry-After'))
    await response.text().catch(() => '')
    throw error
  }
  const body = await response.json()
  const output = body.candidates?.[0]?.content?.parts?.[0]?.text
  if (!output) throw new Error('Gemini returned an empty classification')
  const result = JSON.parse(output)
  if (!result.relevant) return null
  const status = allowedStatuses.has(result.status) ? result.status : 'applied'
  return { company: String(result.company ?? 'Unknown company').slice(0, 200), role: String(result.role ?? '').slice(0, 200), status }
}

function retryDelayMs(error: GeminiApiError, attempt: number) {
  if (error.retryAfter) {
    const seconds = Number(error.retryAfter)
    const retryAt = Number.isNaN(seconds) ? Date.parse(error.retryAfter) : Date.now() + seconds * 1000
    if (Number.isFinite(retryAt)) return Math.min(15_000, Math.max(0, retryAt - Date.now()))
  }
  return 1000 * (2 ** (attempt - 1))
}

async function classifyWithRetry(subject: string, snippet: string, from: string, deadline: number) {
  const maxAttempts = 3
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const remainingMs = deadline - Date.now()
      if (remainingMs <= 0) throw new Error('Sync deadline reached')
      return await classify(subject, snippet, from, Math.min(20_000, remainingMs))
    } catch (error) {
      const retryableStatus = error instanceof GeminiApiError && retryableGeminiStatuses.has(error.status)
      const retryableNetworkError = error instanceof TypeError || (error instanceof DOMException && ['TimeoutError', 'AbortError'].includes(error.name))
      if ((!retryableStatus && !retryableNetworkError) || attempt === maxAttempts) throw error
      const wait = error instanceof GeminiApiError ? retryDelayMs(error, attempt) : 1000 * (2 ** (attempt - 1))
      if (Date.now() + wait >= deadline) throw new Error('Sync deadline reached while retrying Gemini')
      await new Promise(resolve => setTimeout(resolve, wait))
    }
  }
  return null
}

async function main(request: Request) {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const authHeader = request.headers.get('Authorization')
  if (!authHeader?.startsWith('Bearer ')) return json({ error: 'Sign in is required' }, 401)
  const supabaseUrl = Deno.env.get('SUPABASE_URL')!
  const anonKey = Deno.env.get('SUPABASE_PUBLISHABLE_KEY') ?? Deno.env.get('SUPABASE_ANON_KEY')!
  const serviceKey = Deno.env.get('SUPABASE_SECRET_KEY') ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  let deadline = Number.POSITIVE_INFINITY
  const timeoutFetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const remaining = deadline - Date.now()
    if (remaining <= 0) throw new DOMException('Sync deadline reached', 'TimeoutError')
    return fetchWithTimeout(input, init, Math.min(MAX_HTTP_REQUEST_MS, remaining))
  }
  const userClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authHeader }, fetch: timeoutFetch } })
  const { data: { user }, error: userError } = await userClient.auth.getUser()
  if (userError || !user) return json({ error: 'Invalid session. Sign in again.' }, 401)
  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: timeoutFetch } })

  try {
    const input = await request.json()
    if (input.action === 'store-token') {
      if (typeof input.providerRefreshToken !== 'string' || input.providerRefreshToken.length < 20) return json({ error: 'Google did not return a refresh token. Reconnect Google and grant Gmail access.' }, 400)
      const encrypted_refresh_token = await encryptToken(input.providerRefreshToken)
      const { error } = await admin.from('google_provider_tokens').upsert({ user_id: user.id, encrypted_refresh_token, updated_at: new Date().toISOString() })
      if (error) throw error
      return json({ stored: true })
    }
    if (input.action !== 'sync') return json({ error: 'Unsupported action' }, 400)

    // A newly issued provider refresh token can be stored and used in the same call.
    let storedToken: string | null = null
    if (typeof input.providerRefreshToken === 'string') {
      storedToken = await encryptToken(input.providerRefreshToken)
      const { error } = await admin.from('google_provider_tokens').upsert({ user_id: user.id, encrypted_refresh_token: storedToken, updated_at: new Date().toISOString() })
      if (error) throw error
    } else {
      const { data, error } = await admin.from('google_provider_tokens').select('encrypted_refresh_token').eq('user_id', user.id).maybeSingle()
      if (error) throw error
      storedToken = data?.encrypted_refresh_token ?? null
    }
    if (!storedToken) return json({ error: 'Gmail is not connected yet. Sign out, sign in again, and grant Gmail access.' }, 400)

    const clientId = Deno.env.get('GOOGLE_CLIENT_ID')
    const clientSecret = Deno.env.get('GOOGLE_CLIENT_SECRET')
    if (!clientId || !clientSecret) throw new Error('Google OAuth client secrets are not configured')
    const refreshToken = await decryptToken(storedToken)
    deadline = Date.now() + MAX_SYNC_MS
    const tokenResponse = await fetchWithTimeout('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token' }),
    }, Math.min(MAX_HTTP_REQUEST_MS, deadline - Date.now()))
    const tokenData = await tokenResponse.json()
    if (!tokenResponse.ok || !tokenData.access_token) {
      const detail = tokenData.error === 'invalid_grant' ? 'Google refresh token expired or was revoked. Reconnect Google to continue.' : 'Google could not refresh access. Reconnect Google and try again.'
      return json({ error: detail }, 401)
    }

    const headers = { Authorization: `Bearer ${tokenData.access_token}` }
    const listResponse = await fetchWithTimeout('https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=15&q=' + encodeURIComponent('(job OR application OR interview OR position) newer_than:90d'), { headers }, Math.min(MAX_HTTP_REQUEST_MS, deadline - Date.now()))
    if (!listResponse.ok) {
      const status = listResponse.status
      await listResponse.text().catch(() => '')
      return json({ error: `Gmail returned HTTP ${status}` }, status === 401 ? 401 : 502)
    }
    const listData = await listResponse.json()
    let inserted = 0
    let skipped = 0
    let failed = 0
    let warning: string | undefined
    let geminiCalls = 0
    for (const [messageIndex, message] of (listData.messages ?? []).entries()) {
      if (Date.now() >= deadline) {
        failed++
        warning = 'Sync reached its 90-second time limit. Completed results were saved; run Sync Gmail again for the remaining messages.'
        break
      }
      const existing = await admin.from('applications').select('id').eq('user_id', user.id).eq('email_thread_id', message.threadId).maybeSingle()
      if (existing.error) {
        failed++
        warning = 'Could not check existing application records. Check the database connection and try again.'
        break
      }
      if (existing.data) { skipped++; continue }

      let detailResponse: Response
      let detail: any
      try {
        detailResponse = await fetchWithTimeout(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(message.id)}?format=metadata&metadataHeaders=Subject&metadataHeaders=From`, { headers }, Math.min(MAX_HTTP_REQUEST_MS, deadline - Date.now()))
        if (detailResponse.ok) detail = await detailResponse.json()
      } catch {
        failed++
        warning = 'Gmail stopped responding before the sync finished. Completed results were saved; try syncing again.'
        break
      }
      if (!detailResponse.ok) { await detailResponse.text().catch(() => ''); skipped++; continue }
      const messageHeaders = detail.payload?.headers ?? []
      const subject = messageHeaders.find((h: { name: string }) => h.name.toLowerCase() === 'subject')?.value ?? ''
      const from = messageHeaders.find((h: { name: string }) => h.name.toLowerCase() === 'from')?.value ?? ''
      const snippet = String(detail.snippet ?? '').slice(0, 2000)
      const loweredSubject = subject.toLowerCase()
      if (!subject || !from || blockedSenders.some(pattern => from.toLowerCase().includes(pattern)) || noisySubjects.some(pattern => loweredSubject.includes(pattern))) { skipped++; continue }

      // Keep Gemini calls below the free tier's request-per-minute threshold.
      if (geminiCalls > 0) await new Promise(resolve => setTimeout(resolve, 4000))
      geminiCalls++
      let result
      try {
        result = await classifyWithRetry(subject, snippet, from, deadline)
      } catch (error) {
        failed++
        const status = error instanceof GeminiApiError ? error.status : undefined
        console.warn(`Gemini classification stopped after retries${status ? ` (HTTP ${status})` : ''}`)
        warning = error instanceof Error && error.message.includes('deadline')
          ? 'Sync reached its time limit. Completed results were saved; run Sync Gmail again for the remaining messages.'
          : status === 503
          ? 'Gemini is temporarily overloaded. Sync saved any completed results; try again shortly.'
          : status
            ? `Gemini classification failed (HTTP ${status}). Check the API key and try again.`
            : 'Gemini classification failed after retries. Try syncing again.'
        // Avoid sending the remaining batch while Gemini is failing; earlier results are still saved below.
        if (messageIndex < listData.messages.length - 1) warning += ' Remaining emails were left for the next sync.'
        break
      }
      if (!result) { skipped++; continue }
      const { data, error } = await admin.from('applications').upsert({ user_id: user.id, company: result.company, role: result.role, status: result.status, email_thread_id: message.threadId, source_snippet: snippet, last_updated: new Date().toISOString() }, { onConflict: 'user_id,email_thread_id', ignoreDuplicates: true }).select('id')
      if (error) {
        failed++
        warning = 'Could not save a classified application. Check the database migration and run Sync Gmail again.'
        break
      }
      inserted += data?.length ?? 0
    }
    return json({ inserted, skipped, failed, checked: (listData.messages ?? []).length, warning })
  } catch (error) {
    console.error('gmail-sync error', error instanceof Error ? error.message : error)
    return json({ error: error instanceof Error ? error.message : 'Sync failed' }, 500)
  }
}

if (Deno.env.get('LOCAL_DEV') === 'true') {
  Deno.serve({ hostname: '127.0.0.1', port: 8000 }, main)
} else {
  Deno.serve(main)
}
