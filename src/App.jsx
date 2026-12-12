import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase, supabaseConfigError } from './lib/supabaseClient'
import { invokeGmailSync } from './lib/gmailSync'
import Dashboard from './components/Dashboard'
import { STATUSES, useApplications } from './hooks/useApplications'

function App() {
  const [user, setUser] = useState(null)
  const [syncing, setSyncing] = useState(false)
  const [message, setMessage] = useState('')
  const [authReady, setAuthReady] = useState(false)
  const [tokenCapturePending, setTokenCapturePending] = useState(false)
  const [autoSync, setAutoSync] = useState(() => localStorage.getItem('jobtracker-auto-sync') !== 'false')
  const [showAddForm, setShowAddForm] = useState(false)
  const autoSyncedUsers = useRef(new Set())
  const { applications, loading, error, refresh, update, remove, add } = useApplications(user?.id)

  const storeProviderRefreshToken = useCallback(async (session) => {
    if (!session?.provider_refresh_token) return
    try {
      await invokeGmailSync({ action: 'store-token', providerRefreshToken: session.provider_refresh_token })
    } catch (invokeError) {
      setMessage(`Could not save Gmail access securely: ${invokeError.message}`)
    }
  }, [])

  useEffect(() => {
    if (!supabase) return undefined
    let alive = true
    supabase.auth.getSession().then(async ({ data }) => {
      if (!alive) return
      setUser(data.session?.user ?? null)
      if (data.session?.provider_refresh_token) {
        setTokenCapturePending(true)
        await storeProviderRefreshToken(data.session)
        setTokenCapturePending(false)
      }
      setAuthReady(true)
    })
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      setUser(session?.user ?? null)
      if (session?.provider_refresh_token) {
        // Defer network work until Supabase has finished its auth-state callback.
        setTokenCapturePending(true)
        setTimeout(async () => {
          await storeProviderRefreshToken(session)
          setTokenCapturePending(false)
          setAuthReady(true)
        }, 0)
      } else if (event !== 'INITIAL_SESSION') {
        setAuthReady(true)
      }
      if (!session) { setMessage(''); setAuthReady(true) }
    })
    return () => { alive = false; subscription.unsubscribe() }
  }, [storeProviderRefreshToken])

  const login = async () => {
    if (!supabase) return
    setMessage('')
    const { error: loginError } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: window.location.origin,
        scopes: 'https://www.googleapis.com/auth/gmail.readonly',
        queryParams: { access_type: 'offline', prompt: 'consent' },
      },
    })
    if (loginError) setMessage(loginError.message)
  }

  const sync = useCallback(async () => {
    setSyncing(true)
    setMessage('Checking up to 15 recent emails. Gemini calls are spaced out, so the first sync can take about a minute…')
    try {
      const data = await invokeGmailSync({ action: 'sync' })
      const summary = `Sync complete: checked ${data?.checked ?? 0} Gmail messages; added ${data?.inserted ?? 0} new application(s). ${data?.skipped ?? 0} were already tracked, filtered, or not job-related.`
      setMessage(data?.warning ? `${data.warning} ${summary}` : summary)
      await refresh()
    } catch (syncError) {
      setMessage(syncError.message || 'Sync failed. Please reconnect Google and try again.')
    } finally { setSyncing(false) }
  }, [refresh])

  useEffect(() => { localStorage.setItem('jobtracker-auto-sync', String(autoSync)) }, [autoSync])
  useEffect(() => {
    if (!autoSync || !user || !authReady || tokenCapturePending || loading || autoSyncedUsers.current.has(user.id)) return
    autoSyncedUsers.current.add(user.id)
    sync()
  }, [autoSync, user, authReady, tokenCapturePending, loading, sync])

  const updateApplication = async (id, fields) => {
    try { await update(id, fields) } catch (err) { setMessage(`Update failed: ${err.message}`); throw err }
  }

  const deleteApplication = async (id) => {
    if (!window.confirm('Delete this application?')) return
    try { await remove(id) } catch (err) { setMessage(`Delete failed: ${err.message}`) }
  }

  const signOut = async () => { await supabase.auth.signOut() }
  const counts = Object.fromEntries(STATUSES.map(s => [s.id, applications.filter(a => a.status === s.id).length]))

  const saveManualApplication = async (event) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    try {
      await add({ company: form.get('company'), role: form.get('role'), status: form.get('status') })
      setShowAddForm(false)
      setMessage('Application added.')
    } catch (err) { setMessage(`Could not add application: ${err.message}`) }
  }

  return (
    <main className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-col gap-4 px-4 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div><p className="text-xs font-semibold uppercase tracking-[0.2em] text-indigo-600">Personal workspace</p><h1 className="mt-1 text-2xl font-bold tracking-tight">Job application tracker</h1></div>
          {user ? <div className="flex flex-wrap items-center gap-2"><span className="mr-2 text-sm text-slate-600">{user.email}</span><button onClick={sync} disabled={syncing} className="button-primary">{syncing ? 'Syncing…' : 'Sync Gmail'}</button><button onClick={signOut} className="button-muted">Sign out</button></div> : <button onClick={login} className="button-primary">Continue with Google</button>}
        </div>
      </header>
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
        {supabaseConfigError ? <section role="alert" className="mx-auto mt-16 max-w-xl rounded-2xl border border-amber-200 bg-amber-50 p-6 text-amber-950"><h2 className="font-semibold">Supabase is not configured</h2><p className="mt-2 text-sm leading-6">{supabaseConfigError} Copy the values from your Supabase project’s Connect dialog or API Keys settings.</p></section> : !user ? <section className="mx-auto mt-16 max-w-lg rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm"><div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-indigo-50 text-xl">✉</div><h2 className="mt-4 text-xl font-semibold">Keep every application in view</h2><p className="mt-2 text-sm leading-6 text-slate-600">Sign in with Google to scan recent Gmail metadata and organize application updates. Email bodies are not fetched.</p><button onClick={login} className="button-primary mt-6">Sign in with Google</button></section> : <>
          <section className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">{STATUSES.map(s => <div key={s.id} className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-sm text-slate-500">{s.label}</p><p className="mt-1 text-2xl font-bold">{counts[s.id]}</p></div>)}</section>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={autoSync} onChange={e => setAutoSync(e.target.checked)} className="accent-indigo-600" /> Auto-sync on page load</label><button className="button-muted" onClick={() => setShowAddForm(value => !value)}>{showAddForm ? 'Close form' : '＋ Add application'}</button></div>
          {showAddForm && <form onSubmit={saveManualApplication} className="mb-5 grid gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-4"><input required name="company" className="field" placeholder="Company"/><input name="role" className="field" placeholder="Role"/><select name="status" className="field">{STATUSES.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}</select><button className="button-primary">Save application</button></form>}
          {message && <div role="status" className="mb-5 rounded-xl border border-indigo-100 bg-indigo-50 px-4 py-3 text-sm text-indigo-900">{message}</div>}
          {error && <div role="alert" className="mb-5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">Could not load applications: {error}</div>}
          {loading ? <p className="py-12 text-center text-slate-500">Loading your applications…</p> : <Dashboard applications={applications} onUpdate={updateApplication} onDelete={deleteApplication} />}
          {!loading && applications.length === 0 && <p className="mt-6 text-center text-sm text-slate-500">No applications yet. Sync Gmail to find application emails.</p>}
        </>}
      </div>
    </main>
  )
}

export default App
