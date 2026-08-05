import { useEffect, useState } from 'react'
import { supabase } from './lib/supabaseClient'

// --- Classification logic ---

const BLOCKED_SENDER_PATTERNS = [
  'naukri.com',
  'jobs2web.com',
  'linkedin.com',
  'indeed.com',
  'cutshort.io',
  'substack.com',
  'custcomm.icici.bank.in',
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

const STATUS_RULES = [
  {
    status: 'rejected',
    keywords: [
      'unfortunately', 'not moving forward', 'other candidates',
      'not selected', 'decided not to proceed', 'regret to inform',
    ],
  },
  {
    status: 'selected',
    keywords: [
      'pleased to offer', 'offer letter', 'welcome to', 'joining checkpoint',
      'congratulations', 'excited to extend',
    ],
  },
  {
    status: 'in_progress',
    keywords: [
      'interview', 'schedule a call', 'next steps', 'assessment',
      'online test', 'technical round', 'move forward with your application',
    ],
  },
  {
    status: 'applied',
    keywords: [
      'received your application', 'received your job application',
      'application was submitted', 'successfully submitted',
      'thank you for applying', 'application has been received',
    ],
  },
]

function classifyEmail(subject, snippet) {
  const text = `${subject} ${snippet}`.toLowerCase()

  for (const rule of STATUS_RULES) {
    if (rule.keywords.some(keyword => text.includes(keyword))) {
      return rule.status
    }
  }
  return null
}

// --- Component ---

function App() {
  const [user, setUser] = useState(null)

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

  const fetchEmailSamples = async () => {
    const { data: { session } } = await supabase.auth.getSession()
    const token = session?.provider_token

    if (!token) {
      console.error('No provider token found — try signing out and in again')
      return
    }

    const listResponse = await fetch(
      'https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=15&q=(job OR application OR interview OR position) newer_than:90d',
      { headers: { Authorization: `Bearer ${token}` } }
    )
    const listData = await listResponse.json()

    if (!listData.messages) {
      console.log('No messages found:', listData)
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

      if (!isBlockedSender(from) && !isNoiseSubject(subject)) {
        const status = classifyEmail(subject, detail.snippet)
        results.push({
          subject,
          from,
          snippet: detail.snippet,
          status,
        })
      }
    }

    console.table(results)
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
          <button onClick={fetchEmailSamples} className="bg-purple-600 text-white px-4 py-2 rounded ml-2">
            Fetch Email Samples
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