import { supabase } from './supabaseClient'

export async function invokeGmailSync(body) {
  const localFunctionUrl = import.meta.env.DEV && import.meta.env.VITE_GMAIL_SYNC_URL

  if (localFunctionUrl) {
    const { data: { session }, error: sessionError } = await supabase.auth.getSession()
    if (sessionError) throw sessionError
    if (!session?.access_token) throw new Error('Your session expired. Sign in again.')

    const controller = new AbortController()
    const timeoutMs = body.action === 'sync' ? 120_000 : 20_000
    const timeout = setTimeout(() => controller.abort(), timeoutMs)
    let response
    let result
    try {
      response = await fetch(localFunctionUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      })
      result = await response.json().catch(() => ({}))
    } catch (error) {
      if (controller.signal.aborted) {
        throw new Error(body.action === 'sync'
          ? 'Sync timed out after two minutes. Check the dev:sync terminal, then try again.'
          : 'Saving Gmail access timed out. Check the dev:sync terminal and sign in again.', { cause: error })
      }
      throw error
    } finally {
      clearTimeout(timeout)
    }
    if (!response.ok) throw new Error(result.error || `Local Gmail function returned HTTP ${response.status}`)
    return result
  }

  const { data, error } = await supabase.functions.invoke('gmail-sync', { body })
  if (error) throw error
  return data
}
