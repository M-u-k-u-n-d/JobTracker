import { useEffect, useState } from 'react'
import { supabase } from './lib/supabaseClient'

// --- Cheap pre-filters (run before we ever call the LLM, to save API calls) ---

const BLOCKED_SENDER_PATTERNS = [
  'naukri.com',
  'jobs2web.com',
  'indeed.com',
  'cutshort.io',
  'substack.com',
  'icici.bank.in',
  'leetcode.com',
  'quora.com',
  'supabase.com',
]

function isBlockedSender(fromValue) {
  const lower = fromValue.toLowerCase()
  return BLOCKED_SENDER_PATTERNS.some(pattern => lower.includes(pattern))
}

const NOISE_SUBJECT_PATTERNS = [
  'new job opportunities', 'jobs matching your search', 'job alert',
  'jobs for you', 'recommended jobs', 'new jobs posted',
]

function isNoiseSubject(subject) {
  const lower = subject.toLowerCase()
  return NOISE_SUBJECT_PATTERNS.some(pattern => lower.includes(pattern))
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

// --- LLM-based classification (replaces old keyword rules + regex company extraction) ---

async function classifyEmailWithLLM(subject, snippet, from) {
  const apiKey = import.meta.env.VITE_GEMINI_API_KEY
  const prompt = `You are classifying an email to determine if it relates to a job application the recipient (Mukund) submitted.

Email subject: "${subject}"
Email sender: "${from}"
Email snippet: "${snippet}"

If this email is NOT about a job application Mukund personally submitted (e.g. it's a newsletter, job recommendation/alert, unrelated notification, or generic marketing), respond with exactly:
{"relevant": false}

If it IS about a job application Mukund submitted, respond with exactly this JSON shape (no extra text, no markdown fences):
{"relevant": true, "company": "<company name>", "role": "<job role/title if mentioned, else empty string>", "status": "<one of: applied, in_progress, rejected, selected>"}

Rules for status:
- "applied" = application received/submitted confirmation
- "in_progress" = interview invite, assessment, next steps, screening call
- "rejected" = not moving forward, unfortunately, other candidates chosen
- "selected" = offer, welcome to the team, joining formalities

Respond with ONLY the JSON object, nothing else.`

  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
        }),
      }
    )

    if (!response.ok) {
      const errorBody = await response.text()
      console.error(`Gemini API error (status ${response.status}) for subject: ${subject}`)
      console.error('Error details:', errorBody)
      return null
    }

    const data = await response.json()
    const textOutput = data.candidates?.[0]?.content?.parts?.[0]?.text

    if (!textOutput) {
      console.error('Unexpected Gemini response:', data)
      return null
    }

    const cleaned = textOutput.replace(/```json|```/g, '').trim()
    return JSON.parse(cleaned)
  } catch (err) {
    console.error('LLM classification failed:', err)
    return null
  }
}

// --- Supabase helpers ---

async function emailAlreadyExists(threadId) {
  const { data, error } = await supabase
    .from('applications')
    .select('id')
    .eq('email_thread_id', threadId)
    .limit(1)

  if (error) {
    console.error('Dedupe check failed:', error)
    return false
  }
  return data.length > 0
}

async function saveApplication({ company, role, status, snippet, threadId, userId }) {
  const { error } = await supabase.from('applications').insert({
    company,
    role,
    status,
    email_thread_id: threadId,
    source_snippet: snippet,
    last_updated: new Date().toISOString(),
    user_id: userId,
  })

  if (error) console.error('Insert failed:', error)
}

// --- Component ---

function App() {
  const [user, setUser] = useState(null)
  const [syncing, setSyncing] = useState(false)

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      setUser(data.user)
    })

    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null)
    })

    return () => listener.subscription.unsubscribe()
  }, [])

  const handleLogin = async () => {
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        scopes: 'https://www.googleapis.com/auth/gmail.readonly',
        queryParams: {
          access_type: 'offline',
          prompt: 'consent',
        },
      },
    })
    if (error) console.error('Login error:', error)
  }

  const handleLogout = async () => {
    await supabase.auth.signOut()
  }

  const syncEmails = async () => {
    setSyncing(true)
    const { data: { session } } = await supabase.auth.getSession()
    const token = session?.provider_token

    if (!token) {
      console.error('No provider token found — try signing out and in again')
      setSyncing(false)
      return
    }

    const listResponse = await fetch(
      'https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=15&q=(job OR application OR interview OR position) newer_than:90d',
      { headers: { Authorization: `Bearer ${token}` } }
    )
    const listData = await listResponse.json()

    if (!listData.messages) {
      console.log('No messages found:', listData)
      setSyncing(false)
      return
    }

    const results = []
    for (const msg of listData.messages) {
      const detailResponse = await fetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${msg.id}?format=metadata&metadataHeaders=Subject&metadataHeaders=From`,
        { headers: { Authorization: `Bearer ${token}` } }
      )
      const detail = await detailResponse.json()

      const subject = detail.payload?.headers?.find(h => h.name === 'Subject')?.value
      const from = detail.payload?.headers?.find(h => h.name === 'From')?.value

      // Cheap filters first — skip obvious noise before spending an LLM call on it
      if (subject && from && !isBlockedSender(from) && !isNoiseSubject(subject)) {
        const classification = await classifyEmailWithLLM(subject, detail.snippet, from)
        await delay(4000) // stay under free-tier requests-per-minute limits

        if (classification === null) {
          // API call failed (rate limit, network error, bad parse) — NOT the same as "not relevant"
          console.warn(`Skipped due to API error: ${subject}`)
          results.push({ subject, from, company: null, role: null, status: 'error - retry needed' })
        } else if (classification.relevant) {
          const alreadyExists = await emailAlreadyExists(msg.threadId)
          if (!alreadyExists) {
            await saveApplication({
              company: classification.company,
              role: classification.role,
              status: classification.status,
              snippet: detail.snippet,
              threadId: msg.threadId,
              userId: user.id,
            })
          }
          results.push({
            subject,
            from,
            company: classification.company,
            role: classification.role,
            status: classification.status,
          })
        } else {
          results.push({ subject, from, company: null, role: null, status: 'not relevant' })
        }
      }
    }

    console.table(results)
    setSyncing(false)
  }

  const listAvailableModels = async () => {
    const apiKey = import.meta.env.VITE_GEMINI_API_KEY
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`
    )
    const data = await response.json()
    console.log('Available models:', data)
  }

  return (
    <div className="p-8">
      <h1 className="text-3xl font-bold text-blue-600 mb-4">Job Tracker</h1>
      {user ? (
        <div>
          <p className="mb-2">Signed in as: {user.email}</p>
          <button onClick={handleLogout} className="bg-gray-600 text-white px-4 py-2 rounded">
            Sign out
          </button>
          <button
            onClick={syncEmails}
            disabled={syncing}
            className="bg-purple-600 text-white px-4 py-2 rounded ml-2 disabled:opacity-50"
          >
            {syncing ? 'Syncing...' : 'Sync Emails'}
          </button>
          <button onClick={listAvailableModels} className="bg-yellow-600 text-white px-4 py-2 rounded ml-2">
            List Models
          </button>
        </div>
      ) : (
        <button onClick={handleLogin} className="bg-blue-600 text-white px-4 py-2 rounded hover:bg-blue-700">
          Sign in with Google
        </button>
      )}
    </div>
  )
}

export default App
